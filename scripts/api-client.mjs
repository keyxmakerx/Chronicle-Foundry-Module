/**
 * Chronicle Sync - API Client
 *
 * Handles both REST API calls and WebSocket connection to the Chronicle server.
 * Provides auto-reconnect with exponential backoff for WebSocket, a message
 * queue for offline buffering, health metrics, error logging, and a retry
 * queue for failed write operations.
 */

import { getSetting } from './settings.mjs';
import { describeCampaignIdError } from './_settings-validation.mjs';
import {
  MODULE_VERSION_HEADER,
  markModuleVersionHeaderRefused,
  moduleVersionHeaders,
  shouldRetryWithoutVersionHeader,
} from './_module-version.mjs';
import { isKeyLockedError, worldIdentityHeaders, worldIdentityQuery, currentWorldIdentity } from './_world-identity.mjs';
import { MAX_RATE_LIMIT_RETRIES, RateLimitGate, parseRetryAfter } from './_rate-limit-gate.mjs';
import { SocketFailureWatch, socketFailureStep } from './_socket-failure.mjs';
import { runConnectionTest, stepText } from './_connection-test.mjs';
import { escapeHtml } from './_escape-html.mjs';

/**
 * Validate the campaignId setting and abort with a clear notification if
 * invalid. Called at every outbound Chronicle API boundary so a typo or
 * misconfiguration surfaces as an operator-actionable message instead of
 * a confusing Chronicle 404 / URL escape.
 *
 * @param {string} campaignId
 * @returns {string} The validated campaignId (passthrough on success).
 * @throws {Error} If campaignId is invalid.
 */
function _validateCampaignIdOrThrow(campaignId) {
  const err = describeCampaignIdError(campaignId);
  if (err) {
    try { ui?.notifications?.error?.(err); } catch { /* notifications not ready */ }
    throw new Error(err);
  }
  return campaignId;
}

/** How long a request may take before it is given up; uploads and pictures get longer. */
export const REQUEST_TIMEOUT_MS = 30_000;
export const TRANSFER_TIMEOUT_MS = 120_000;

/**
 * Mark a change that got no answer. Chronicle may have made it before the
 * connection dropped, so nothing sends it again by itself, and whoever
 * pressed for it is told to check first rather than that it failed.
 * @param {any} err - What fetch threw.
 * @param {string} method
 * @returns {any} the same error
 */
function noteUnanswered(err, method) {
  if (method === 'GET' || !err || typeof err !== 'object') return err;
  err.unanswered = true;
  err.serverMessage = globalThis.game?.i18n?.localize?.('CHRONICLE.Unanswered') || 'No answer from Chronicle.';
  return err;
}

/**
 * Fetch options that give a stalled request up after `ms`, so one hung call
 * (a proxy holding the connection open) cannot stop everything queued behind
 * it. A caller's own signal is kept.
 * @param {object} options
 * @param {number} ms
 * @returns {object}
 */
function withTimeout(options, ms) {
  if (options?.signal || typeof AbortSignal?.timeout !== 'function') return options;
  return { ...options, signal: AbortSignal.timeout(ms) };
}

/**
 * Allowed WebSocket message type prefixes.
 * Messages with types not matching any prefix are ignored with a console warning, to prevent
 * unexpected handler invocations from malformed or spoofed messages.
 * @type {ReadonlyArray<string>}
 */
const ALLOWED_WS_TYPE_PREFIXES = Object.freeze([
  'entity.', 'entity_type.',
  'map.',
  'marker.',
  'drawing.',
  'token.',
  'layer.',
  'fog.',
  'note.',
  'calendar.',
  'relation.',
  'sync.',
  'stash.',
  'downtime.',
  'npc.',
  'system_state.',
  // How the campaign's conditions look on tokens changed (no payload): read again.
  'effect_looks.',
  // The table rules were saved in Chronicle (no payload): read the campaign again.
  'table_rules.',
  'hero_layers.',
  'creature_add.',
  'roll.',
  'cutscene.',
  // A page tracker changed (no payload), and a Homebrew ask was made or
  // answered (the run id and state only): screens read the lists again.
  'trackers.',
  'worked_out.',
  // A talk with an NPC looks different to someone (no payload): each screen reads its own side.
  'talk.',
  // What a character may say changed (the page id only): their lines are read again.
  'sayings.',
  // A player's hand went up or came down (member id, up, go).
  'hand.',
  'homebrew.',
  // Someone's view of the card decks changed (no payload): hands are read again.
  'decks.',
  // A campaign entry was made, saved or deleted: the field only, Directors and keys only.
  'system_entry.',
  // A shop's wares changed: the shop page id only, no payload.
  'shop.',
  // The quest board's live refresh: the board or quest that changed, no secrets.
  'quest.', 'notice_boards.',
]);

/**
 * Types the module knows and deliberately does not use: dropped without the
 * unknown-type warning, so each one is not a console line per event.
 * @type {ReadonlySet<string>}
 */
const IGNORED_WS_TYPES = new Set(['page.changed', 'hex.changed']);

/**
 * Check whether a WebSocket message type is in the allowlist.
 * @param {string} type
 * @returns {boolean}
 */
function _isAllowedMessageType(type) {
  return ALLOWED_WS_TYPE_PREFIXES.some((prefix) => type.startsWith(prefix));
}

/**
 * Error thrown when a PUT/POST request conflicts with a concurrent edit.
 * The Chronicle API returns 409 when `expected_updated_at` is stale.
 */
export class ConflictError extends Error {
  /**
   * @param {object} data - Parsed response body from the 409 response.
   */
  constructor(data) {
    super(data?.message || 'This page was changed by someone else');
    this.name = 'ConflictError';
    this.status = 409;
    this.data = data;
  }
}

// --- Case conversion helpers for Notes API ---
// Notes responses use camelCase keys; requests use snake_case.

/**
 * Convert an object's keys from camelCase to snake_case (shallow).
 * @param {object} obj
 * @returns {object}
 */
function camelToSnake(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return obj;
  const result = {};
  for (const [key, value] of Object.entries(obj)) {
    const snakeKey = key.replace(/[A-Z]/g, (ch) => `_${ch.toLowerCase()}`);
    result[snakeKey] = value;
  }
  return result;
}

/**
 * Convert an object's keys from snake_case to camelCase (shallow).
 * @param {object} obj
 * @returns {object}
 */
function snakeToCamel(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return obj;
  const result = {};
  for (const [key, value] of Object.entries(obj)) {
    const camelKey = key.replace(/_([a-z])/g, (_, ch) => ch.toUpperCase());
    result[camelKey] = value;
  }
  return result;
}

/**
 * Strip authorization headers and signed-URL tokens from a text payload
 * before it lands in the in-memory error log. Defense-in-depth for the
 * theoretical case where Chronicle's error body echoes the request
 * — e.g. `"Invalid token: Bearer abc123..."` would leak the apiKey into
 * the dashboard's diagnostics panel without this scrub.
 *
 * Patterns scrubbed:
 *   - `Bearer <token>` (any non-whitespace token after Bearer)
 *   - `?token=<value>` query-param tokens (used on WS connect + manifest URLs)
 *
 * Exported for the regression test at tools/test-api-client-secrets.mjs.
 *
 * @param {string} text - The text to scrub.
 * @returns {string} The scrubbed text. Non-string inputs returned as-is.
 */
export function _scrubAuthHeaders(text) {
  if (typeof text !== 'string') return text;
  return text
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/(\?|&)token=[^&\s"'<>]+/gi, '$1token=[redacted]');
}

/**
 * ChronicleAPI handles all communication with the Chronicle backend.
 * Combines REST fetch calls and a persistent WebSocket connection.
 */
export class ChronicleAPI {
  constructor() {
    /** @type {WebSocket|null} */
    this._ws = null;

    /** @type {((path: string) => void)|null} Called before every write request. */
    this.onWrite = null;

    /** @type {Map<string, Set<Function>>} */
    this._listeners = new Map();

    /** @type {Array<object>} Messages queued while disconnected. */
    this._messageQueue = [];

    /** @type {number} Current reconnect delay in ms. */
    this._reconnectDelay = 1000;

    /** @type {number|null} Reconnect timer ID. */
    this._reconnectTimer = null;

    /** @type {boolean} Whether we should be connected. */
    this._shouldConnect = false;

    /** @type {string} Connection state: 'disconnected' | 'connecting' | 'connected'. */
    this.state = 'disconnected';

    /** @type {Set<Function>} Callbacks invoked when connection state changes. */
    this._stateChangeCallbacks = new Set();

    // --- Health metrics ---

    /** @type {object} Connection and sync health metrics. */
    this.health = {
      /** Total successful REST API calls this session. */
      restSuccessCount: 0,
      /** Total failed REST API calls this session. */
      restErrorCount: 0,
      /** Total WebSocket reconnection attempts this session. */
      reconnectAttempts: 0,
      /** Timestamp (ms) of when the current connection was established. */
      connectedSince: null,
      /** Total time connected (ms), excluding current connection. */
      totalConnectedMs: 0,
      /** Timestamp (ms) of when this API client was created (session start). */
      sessionStart: Date.now(),
      /** Timestamp (ms) of last successful REST call. */
      lastRestSuccess: null,
      /** Timestamp (ms) of last REST error. */
      lastRestError: null,
    };

    /** @type {Array<{time: number, level: string, method: string, path: string, status: number|null, message: string}>} */
    this._errorLog = [];

    /** @type {number} Maximum error log entries. */
    this._maxErrorLogEntries = 50;

    /** @type {Array<{method: string, path: string, body: string|null, retries: number, maxRetries: number}>} */
    this._retryQueue = [];

    /** @type {boolean} Whether we're currently processing the retry queue. */
    this._retryProcessing = false;
    /** When each waiting write last went through on a later try, by `METHOD path`. */
    this._replayedAt = new Map();

    /** Shared pause after a 429, so a burst waits instead of failing call by call. */
    this.rateLimit = new RateLimitGate();

    /** Failed live-connection opens in a row, so the GM is told why once. */
    this._socketWatch = new SocketFailureWatch();
  }

  // --- REST API ---

  /**
   * Make an authenticated REST API call to Chronicle.
   * Tracks health metrics and logs errors.
   * @param {string} path - API path (e.g., '/entities').
   * @param {object} [options] - Fetch options.
   * @returns {Promise<any>} Parsed JSON response.
   */
  async fetch(path, options = {}) {
    const baseUrl = getSetting('apiUrl').replace(/\/+$/, '');
    const campaignId = _validateCampaignIdOrThrow(getSetting('campaignId'));
    const url = `${baseUrl}/api/v1/campaigns/${campaignId}${path}`;
    const method = options.method || 'GET';
    // Lets the sync history tell this world's own writes from new changes;
    // `onWrite` may return a function that takes the response when it ends.
    let ended = null;
    if (method !== 'GET' && typeof this.onWrite === 'function') {
      try { ended = this.onWrite(path); } catch { /* never block a request */ }
    }
    if (typeof ended !== 'function') return this._request(url, method, path, options);
    let data;
    try {
      data = await this._request(url, method, path, options);
      return data;
    } finally {
      try { ended(data); } catch { /* never block a request */ }
    }
  }

  /** One request to Chronicle; `fetch` wraps it. @private */
  async _request(url, method, path, rawOptions) {
    // `onHeaders` is ours, not a fetch option: it hands a caller the headers of
    // a successful answer (a filtered list says so in one).
    const { onHeaders, ...options } = rawOptions;
    const apiKey = getSetting('apiKey');

    const headers = {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      ...moduleVersionHeaders(),
      ...worldIdentityHeaders(),
      ...options.headers,
    };

    let response;
    for (let attempt = 0; ; attempt++) {
      await this.rateLimit.wait();
      try {
        try {
          response = await fetch(url, withTimeout({ ...options, headers }, REQUEST_TIMEOUT_MS));
        } catch (err) {
          if (!shouldRetryWithoutVersionHeader(err, headers, method)) throw err;
          markModuleVersionHeaderRefused();
          const { [MODULE_VERSION_HEADER]: _dropped, ...withoutVersion } = headers;
          response = await fetch(url, withTimeout({ ...options, headers: withoutVersion }, REQUEST_TIMEOUT_MS));
        }
      } catch (err) {
        // Network error (no response at all).
        noteUnanswered(err, method);
        this.health.restErrorCount++;
        this.health.lastRestError = Date.now();
        this._logError('error', method, path, null, err.message || 'Network error');
        throw err;
      }
      if (!this._noteRateLimit(response)) break;
      // Chronicle refuses a rate-limited request before running it, so
      // sending it again after the pause is safe for writes too.
      if (attempt >= MAX_RATE_LIMIT_RETRIES) break;
      await response.text().catch(() => {});
    }

    if (!response.ok) {
      const errorBody = await response.text();
      this.health.restErrorCount++;
      this.health.lastRestError = Date.now();
      this._logError('error', method, path, response.status, errorBody);

      // Throw ConflictError for 409 so callers can handle optimistic concurrency.
      if (response.status === 409) {
        let data;
        try { data = JSON.parse(errorBody); } catch { data = { message: errorBody }; }
        throw new ConflictError(data);
      }

      // Attach status/code/serverMessage to the error as structured fields
      // rather than making callers regex them out of the message. The
      // message text is unchanged so existing regex fallbacks still work.
      const err = new Error(`Chronicle API error ${response.status}: ${errorBody}`);
      err.status = response.status;
      try {
        const parsed = JSON.parse(errorBody);
        if (parsed && typeof parsed.error === 'string') err.code = parsed.error;
        if (parsed && typeof parsed.message === 'string') err.serverMessage = parsed.message;
      } catch {
        // Not JSON — a plain-text body or an HTML error page from a proxy.
        // status alone still classifies it.
      }
      if (isKeyLockedError(err)) this._noteKeyLocked();
      throw err;
    }

    // Success.
    this.health.restSuccessCount++;
    this.health.lastRestSuccess = Date.now();
    this._keyLockedNoted = false;

    if (typeof onHeaders === 'function') {
      try { onHeaders(response.headers); } catch { /* a caller's callback never fails the request */ }
    }

    // Handle 204 No Content.
    if (response.status === 204) return null;

    // Parse JSON response safely.
    const text = await response.text().catch((err) => { throw noteUnanswered(err, method); });
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch (err) {
      this._logError('warn', method, path, response.status, 'Invalid JSON response body');
      return null;
    }
  }

  /**
   * Tell the GM, once per session, that Chronicle has locked this key to a
   * different Foundry world. Every later request is refused the same way, so
   * repeating the toast would only bury it.
   * @private
   */
  _noteKeyLocked() {
    if (this._keyLockedNoted) return;
    this._keyLockedNoted = true;
    try {
      ui?.notifications?.error?.(game.i18n.localize('CHRONICLE.KeyLocked.Notice'), { permanent: true });
    } catch { /* notifications not ready */ }
  }

  /**
   * GET request to the Chronicle API.
   * @param {string} path
   * @returns {Promise<any>}
   */
  async get(path) {
    return this.fetch(path, { method: 'GET' });
  }

  /**
   * POST request to the Chronicle API.
   * @param {string} path
   * @param {object} body
   * @returns {Promise<any>}
   */
  async post(path, body) {
    return this.fetch(path, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  /**
   * Report the world's Foundry players (GM or owner key only; 403 or 404
   * means the route is closed to this key or absent on an older Chronicle).
   * @param {{players: Array<object>}} body
   * @returns {Promise<{stored: number}|null>}
   */
  async reportPlayers(body) {
    return this.post('/sync/players', body);
  }

  /**
   * Report the monsters this world can place (GM or owner key only; 403 or
   * 404 means the route is closed to this key or absent on an older Chronicle).
   * @param {{monsters: Array<object>, truncated: boolean}} body
   * @returns {Promise<{stored: number}|null>}
   */
  async reportMonsters(body) {
    return this.post('/sync/monsters', body);
  }

  /**
   * Report the world's scenes (GM or owner key only; 403 or 404 means the
   * route is closed to this key or absent on an older Chronicle).
   * @param {{scenes: Array<object>, truncated: boolean}} body
   * @returns {Promise<{stored: number}|null>}
   */
  async reportScenes(body) {
    return this.post('/sync/scenes', body);
  }

  /**
   * PUT request to the Chronicle API.
   * @param {string} path
   * @param {object} body
   * @returns {Promise<any>}
   */
  async put(path, body) {
    return this.fetch(path, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  }

  /**
   * PATCH request to the Chronicle API.
   * @param {string} path
   * @param {object} body
   * @returns {Promise<any>}
   */
  async patch(path, body) {
    return this.fetch(path, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  }

  /**
   * DELETE request to the Chronicle API.
   * @param {string} path
   * @returns {Promise<any>}
   */
  async delete(path) {
    return this.fetch(path, { method: 'DELETE' });
  }

  /**
   * Pause every later request when Chronicle answered 429. Pictures and
   * uploads are not resent (their callers retry), but they still close the
   * gate so the rest of a burst waits instead of being refused too.
   * @param {Response} response
   * @returns {boolean} whether it was a 429
   * @private
   */
  _noteRateLimit(response) {
    if (response?.status !== 429) return false;
    this.rateLimit.block(parseRetryAfter(response.headers?.get?.('Retry-After')));
    return true;
  }

  /**
   * GET a binary resource (a picture) from the Chronicle API.
   * @param {string} path - API path relative to the campaign.
   * @returns {Promise<Blob>}
   */
  async getBlob(path) {
    const baseUrl = getSetting('apiUrl').replace(/\/+$/, '');
    const apiKey = getSetting('apiKey');
    const campaignId = _validateCampaignIdOrThrow(getSetting('campaignId'));

    const url = `${baseUrl}/api/v1/campaigns/${campaignId}${path}`;
    const headers = { 'Authorization': `Bearer ${apiKey}`, ...moduleVersionHeaders(), ...worldIdentityHeaders() };
    let response;
    await this.rateLimit.wait();
    try {
      try {
        response = await fetch(url, withTimeout({ method: 'GET', headers }, TRANSFER_TIMEOUT_MS));
      } catch (err) {
        if (!shouldRetryWithoutVersionHeader(err, headers, 'GET')) throw err;
        markModuleVersionHeaderRefused();
        const { [MODULE_VERSION_HEADER]: _dropped, ...withoutVersion } = headers;
        response = await fetch(url, withTimeout({ method: 'GET', headers: withoutVersion }, TRANSFER_TIMEOUT_MS));
      }
    } catch (err) {
      this.health.restErrorCount++;
      this.health.lastRestError = Date.now();
      this._logError('error', 'GET', path, null, err.message || 'Network error');
      throw err;
    }

    if (!response.ok) {
      this._noteRateLimit(response);
      this.health.restErrorCount++;
      this.health.lastRestError = Date.now();
      this._logError('error', 'GET', path, response.status, 'Binary fetch failed');
      const err = new Error(`Chronicle API error ${response.status}`);
      err.status = response.status;
      throw err;
    }

    this.health.restSuccessCount++;
    this.health.lastRestSuccess = Date.now();
    return response.blob();
  }

  /**
   * Upload a file to the Chronicle media API.
   * @param {File|Blob} file
   * @param {string} [filename]
   * @returns {Promise<any>}
   */
  async uploadMedia(file, filename) {
    const baseUrl = getSetting('apiUrl').replace(/\/+$/, '');
    const apiKey = getSetting('apiKey');
    const campaignId = _validateCampaignIdOrThrow(getSetting('campaignId'));

    const formData = new FormData();
    formData.append('file', file, filename || file.name);

    const url = `${baseUrl}/api/v1/campaigns/${campaignId}/media`;
    const headers = { 'Authorization': `Bearer ${apiKey}`, ...moduleVersionHeaders(), ...worldIdentityHeaders() };
    await this.rateLimit.wait();
    const response = await fetch(url, withTimeout({ method: 'POST', headers, body: formData }, TRANSFER_TIMEOUT_MS));

    if (!response.ok) {
      this._noteRateLimit(response);
      this.health.restErrorCount++;
      this.health.lastRestError = Date.now();
      this._logError('error', 'POST', '/media', response.status, 'Media upload failed');
      throw new Error(`Media upload failed: ${response.status}`);
    }

    this.health.restSuccessCount++;
    this.health.lastRestSuccess = Date.now();
    return response.json();
  }

  // --- Wizard / Import API convenience methods ---
  // These wrap new Chronicle API endpoints needed by the import wizard.
  // Endpoints may not be deployed yet; callers handle errors gracefully.

  /**
   * Fetch enabled addons for the current campaign.
   * @returns {Promise<Array<{slug: string, name: string, category: string, enabled: boolean}>>}
   */
  async getAddons() {
    return this.get('/addons');
  }

  /**
   * Fetch all tags for the current campaign.
   * @returns {Promise<Array>}
   */
  async getTags() {
    return this.get('/tags');
  }

  /**
   * Create a new tag in the current campaign.
   * @param {{ name: string, color?: string, dm_only?: boolean }} body
   * @returns {Promise<object>}
   */
  async createTag(body) {
    return this.post('/tags', body);
  }

  /**
   * Bulk assign/remove tags on multiple entities.
   * Automatically batches requests to stay within the 200-entity limit.
   * @param {{ entity_ids: string[], tag_ids: number[], action: 'add'|'remove'|'set' }} body
   * @returns {Promise<object[]>} Array of batch results.
   */
  async bulkAssignTags(body) {
    const BATCH_SIZE = 200;
    const { entity_ids, ...rest } = body;
    const results = [];
    for (let i = 0; i < entity_ids.length; i += BATCH_SIZE) {
      const batch = entity_ids.slice(i, i + BATCH_SIZE);
      const result = await this.post('/entities/bulk-tags', { entity_ids: batch, ...rest });
      results.push(result);
    }
    return results;
  }

  /**
   * Bulk update entity type for multiple entities.
   * @param {{ entity_ids: string[], entity_type_id: number }} body
   * @returns {Promise<object>}
   */
  async bulkUpdateEntityType(body) {
    return this.post('/entities/bulk-update', body);
  }

  /**
   * Create a new entity type in the current campaign.
   * @param {{ name: string, name_plural?: string, icon?: string, color?: string }} body
   * @returns {Promise<object>}
   */
  async createEntityType(body) {
    return this.post('/entity-types', body);
  }

  /**
   * Create a relation on an entity.
   * Relation types use forward/reverse string labels (e.g., "parent of" / "child of"),
   * not numeric IDs.
   * @param {string} entityId
   * @param {{ target_entity_id: string, relation_type: string, metadata?: object }} body
   * @returns {Promise<object>}
   */
  async createRelation(entityId, body) {
    return this.post(`/entities/${entityId}/relations`, body);
  }

  // --- Retry queue ---

  /**
   * Queue a failed write operation for retry on reconnect.
   * Only queues POST/PUT/PATCH/DELETE — never retries GETs.
   * @param {string} method - HTTP method.
   * @param {string} path - API path.
   * @param {object|null} body - Request body (will be JSON-stringified).
   * @param {number} [maxRetries=3] - Maximum retry attempts.
   * @param {{onConflict?: (body: object|null) => Promise<void>, run?: () => Promise<void>}} [opts] -
   *   `onConflict` takes a 409 on replay (the page changed in Chronicle
   *   meanwhile) the way a live push would; without it a 409 is final.
   *   `run` replaces the plain resend: it sends the change itself, read
   *   fresh, and throws when it did not get through.
   */
  queueForRetry(method, path, body = null, maxRetries = 3, { onConflict, run } = {}) {
    if (method === 'GET') return; // Never retry reads.
    // A newer write to the same place replaces the older one, so a replay
    // never sends a stale body after (or instead of) a newer one.
    this.clearRetry(method, path);
    if (this._retryQueue.length >= 50) {
      // Cap queue size to prevent memory issues.
      this._logError('warn', method, path, null, 'Retry queue full, dropping operation');
      return;
    }
    this._retryQueue.push({
      method,
      path,
      body: body ? JSON.stringify(body) : null,
      retries: 0,
      maxRetries,
      // The write belongs to the campaign it was made in; the path alone
      // would land on whichever campaign is set when it replays.
      campaignId: getSetting('campaignId'),
      onConflict: typeof onConflict === 'function' ? onConflict : null,
      run: typeof run === 'function' ? run : null,
    });
    console.debug(`Chronicle: Queued ${method} ${path} for retry (${this._retryQueue.length} pending)`);
  }

  /**
   * Drop a queued write once a newer one to the same place has gone through.
   * @param {string} method
   * @param {string} path
   */
  clearRetry(method, path) {
    this._retryQueue = this._retryQueue.filter((q) => q.method !== method || q.path !== path);
  }

  /**
   * Process the retry queue. Called after reconnection.
   * @returns {Promise<{success: number, failed: number}>}
   */
  async processRetryQueue() {
    if (this._retryProcessing || this._retryQueue.length === 0) {
      return { success: 0, failed: 0 };
    }

    this._retryProcessing = true;
    let success = 0;
    let failed = 0;

    // Process a snapshot of the queue.
    const pending = [...this._retryQueue];
    this._retryQueue = [];

    for (const item of pending) {
      if (item.campaignId !== getSetting('campaignId')) {
        failed++;
        this._logError('warn', item.method, item.path, null,
          'Dropped a queued write: the campaign changed since it was made');
        continue;
      }
      try {
        if (item.run) await item.run();
        else {
          await this.fetch(item.path, {
            method: item.method,
            body: item.body,
          });
        }
        this._replayedAt.set(`${item.method} ${item.path}`, Date.now());
        success++;
      } catch (err) {
        if (err instanceof ConflictError) {
          // Retrying the same version check can only 409 again.
          try {
            if (!item.onConflict) throw err;
            await item.onConflict(item.body ? JSON.parse(item.body) : null);
            this._replayedAt.set(`${item.method} ${item.path}`, Date.now());
            success++;
          } catch (conflictErr) {
            failed++;
            this._logError('error', item.method, item.path, 409,
              `Changed in Chronicle while queued; not replayed: ${conflictErr.message}`);
          }
          continue;
        }
        item.retries++;
        if (item.retries < item.maxRetries) {
          this._retryQueue.push(item);
          console.warn(`Chronicle: Retry ${item.retries}/${item.maxRetries} failed for ${item.method} ${item.path}`);
        } else {
          failed++;
          this._logError('error', item.method, item.path, null,
            `Permanently failed after ${item.maxRetries} retries: ${err.message}`);
        }
      }
    }

    this._retryProcessing = false;

    if (success > 0 || failed > 0) {
      console.debug(`Chronicle: Retry queue processed — ${success} succeeded, ${failed} permanently failed, ${this._retryQueue.length} remaining`);
    }

    return { success, failed };
  }

  /**
   * Get the number of pending retry operations.
   * @returns {number}
   */
  getRetryQueueSize() {
    return this._retryQueue.length;
  }

  /**
   * The waiting writes, safe to show: method, path and attempt counts only.
   * The body is left out because it can hold page text.
   * @returns {{method: string, path: string, retries: number, maxRetries: number}[]}
   */
  getRetryQueue() {
    return this._retryQueue.map(({ method, path, retries, maxRetries }) => ({ method, path, retries, maxRetries }));
  }

  /**
   * When a waiting write last went through on a later try, or 0. The error
   * log keeps the failure that queued it, so this is how a reader tells that
   * failure was made good.
   * @param {string} method
   * @param {string} path
   * @returns {number} epoch ms
   */
  getReplayedAt(method, path) {
    return this._replayedAt.get(`${method} ${path}`) ?? 0;
  }

  // --- Health & error log ---

  /**
   * Log a REST API error for dashboard display.
   * @param {string} level - 'error' or 'warn'.
   * @param {string} method - HTTP method.
   * @param {string} path - API path.
   * @param {number|null} status - HTTP status code.
   * @param {string} message - Error message.
   * @private
   */
  _logError(level, method, path, status, message) {
    const scrubbed = _scrubAuthHeaders(message);

    // Coalesce an identical repeat into the newest entry instead of
    // unshifting a duplicate. This log is one 50-entry ring shared by every
    // subsystem (dashboard "Recent sync errors" + diagnostics bundle), so an
    // endpoint failing in a loop must not flush out other subsystems' errors.
    // Only the newest entry coalesces, so an alternating A,B,A,B pattern
    // still records both.
    const head = this._errorLog[0];
    if (head && head.level === level && head.method === method
      && head.path === path && head.status === status && head.message === (
        scrubbed.length > 200 ? scrubbed.substring(0, 200) + '…' : scrubbed
      )) {
      head.count = (head.count || 1) + 1;
      head.time = Date.now();
      head.timeFormatted = new Date().toLocaleTimeString();
      return;
    }

    this._errorLog.unshift({
      time: Date.now(),
      timeFormatted: new Date().toLocaleTimeString(),
      level,
      method,
      path,
      status,
      count: 1,
      message: scrubbed.length > 200 ? scrubbed.substring(0, 200) + '…' : scrubbed,
    });
    if (this._errorLog.length > this._maxErrorLogEntries) {
      this._errorLog.length = this._maxErrorLogEntries;
    }
  }

  /**
   * Drop the most-recent error-log entry if it matches the given criteria.
   * Used by SyncManager.findMapping (benign lookup 404) and ensureMapping
   * (absorbed mapping-already-exists conflict — 409, or 400 on older
   * deployments) to keep expected/handled non-OK responses out of the
   * dashboard error log.
   *
   * Also rolls back the `restErrorCount` health metric so the dashboard's
   * error count stays accurate.
   *
   * @param {{path?: string|RegExp, status?: number|number[], messageIncludes?: string}} match
   * @returns {boolean} True if an entry was removed.
   */
  dropLastErrorLogEntry(match = {}) {
    const top = this._errorLog[0];
    if (!top) return false;

    if (match.status != null) {
      const statuses = Array.isArray(match.status) ? match.status : [match.status];
      if (!statuses.includes(top.status)) return false;
    }
    if (match.path != null) {
      const ok = typeof match.path === 'string'
        ? top.path === match.path
        : match.path.test(top.path);
      if (!ok) return false;
    }
    if (match.messageIncludes && !top.message.includes(match.messageIncludes)) {
      return false;
    }

    this._errorLog.shift();
    if (this.health.restErrorCount > 0) this.health.restErrorCount--;
    return true;
  }

  /**
   * Get the error log entries for dashboard display.
   * @returns {Array<{time: number, level: string, method: string, path: string, status: number|null, message: string}>}
   */
  getErrorLog() {
    return this._errorLog;
  }

  /**
   * Clear the error log.
   */
  clearErrorLog() {
    this._errorLog = [];
  }

  /**
   * Get connection uptime percentage for the current session.
   * @returns {number} 0-100 percentage.
   */
  getUptimePercent() {
    let connectedMs = this.health.totalConnectedMs;

    if (this.health.connectedSince) {
      connectedMs += Date.now() - this.health.connectedSince;
    }

    const sessionDuration = Date.now() - this.health.sessionStart;

    if (sessionDuration <= 0) return 100;
    return Math.min(100, Math.round((connectedMs / sessionDuration) * 100));
  }

  // --- WebSocket ---

  /**
   * Connect to the Chronicle WebSocket server.
   * Auto-reconnects with exponential backoff on disconnect.
   */
  connect() {
    this._shouldConnect = true;
    this._socketWatch.reset();
    this._doConnect();
  }

  /** Whether the client means to be connected; false after disconnect(). */
  get wantsConnection() {
    return this._shouldConnect;
  }

  /**
   * Disconnect from the Chronicle WebSocket server.
   */
  disconnect() {
    this._shouldConnect = false;
    this._clearReconnect();
    if (this._ws) {
      // Track connected time before disconnecting.
      if (this.health.connectedSince) {
        this.health.totalConnectedMs += Date.now() - this.health.connectedSince;
        this.health.connectedSince = null;
      }
      this._ws.close(1000, 'Client disconnect');
      this._ws = null;
    }
    this._setState('disconnected');
  }

  /**
   * Send a message over the WebSocket connection.
   * If disconnected, queues the message for delivery on reconnect.
   * @param {object} message
   */
  send(message) {
    if (this._ws && this._ws.readyState === WebSocket.OPEN) {
      this._ws.send(JSON.stringify(message));
    } else {
      this._messageQueue.push(message);
      // Cap queue to prevent unbounded growth during long disconnects.
      if (this._messageQueue.length > 100) {
        const dropped = this._messageQueue.shift();
        console.warn('Chronicle: Offline message queue full — oldest message dropped:', dropped?.type || 'unknown');
      }
    }
  }

  /**
   * Register a listener for a specific message type.
   * @param {string} type - Message type (e.g., 'entity.updated').
   * @param {Function} callback
   */
  on(type, callback) {
    if (!this._listeners.has(type)) {
      this._listeners.set(type, new Set());
    }
    this._listeners.get(type).add(callback);
  }

  /**
   * Remove a listener for a specific message type.
   * @param {string} type
   * @param {Function} callback
   */
  off(type, callback) {
    const listeners = this._listeners.get(type);
    if (listeners) {
      listeners.delete(callback);
    }
  }

  /**
   * Internal: establish the WebSocket connection.
   * @private
   */
  _doConnect() {
    if (this._ws) return;

    const baseUrl = getSetting('apiUrl').replace(/\/+$/, '');
    const apiKey = getSetting('apiKey');

    // Authenticate via query parameter — the server expects the token in the
    // URL at connection time (not as a post-connect message).
    // `client=foundry-module` is consumed by the Chronicle server for the
    // "Connected to Foundry" presence pill on map detail pages.
    const wsUrl = baseUrl.replace(/^http/, 'ws')
      + `/ws?token=${encodeURIComponent(apiKey)}&client=foundry-module${worldIdentityQuery(currentWorldIdentity())}`;

    this._setState('connecting');

    let ws;
    try {
      ws = new WebSocket(wsUrl);
      this._ws = ws;
    } catch (err) {
      console.error('Chronicle: WebSocket creation failed', err);
      this._logError('error', 'WS', '/ws', null, err.message || 'WebSocket creation failed');
      this._scheduleReconnect();
      return;
    }

    // Each handler acts only while its socket is still the current one. Saving
    // new settings closes the old socket and opens a new one at once; the old
    // one's close arrives later and must not clear or reconnect the new one.
    const current = () => this._ws === ws;
    let opened = false;

    ws.onopen = async () => {
      if (!current()) return;
      opened = true;
      console.debug('Chronicle: WebSocket connected');
      if (this._socketWatch.opened()) {
        try { ui?.notifications?.info?.(game.i18n.localize('CHRONICLE.SocketFailure.Back')); } catch { /* not ready */ }
      }

      this._setState('connected');
      this._reconnectDelay = 1000; // Reset backoff.
      this.health.connectedSince = Date.now();

      // Flush queued messages.
      while (this._messageQueue.length > 0) {
        const msg = this._messageQueue.shift();
        ws.send(JSON.stringify(msg));
      }

      // Process retry queue on reconnect.
      if (this._retryQueue.length > 0) {
        const result = await this.processRetryQueue();
        if (result.success > 0 || result.failed > 0) {
          this._emit('sync.retryComplete', { payload: result });
        }
      }

      // Notify listeners, unless the socket was replaced during the retries.
      if (!current()) return;
      this._emit('sync.status', { status: 'connected' });
    };

    ws.onclose = (event) => {
      console.debug(`Chronicle: WebSocket closed (code=${event.code})`);
      if (!current()) return;
      this._ws = null;

      // Track connected time.
      if (this.health.connectedSince) {
        this.health.totalConnectedMs += Date.now() - this.health.connectedSince;
        this.health.connectedSince = null;
      }

      this._setState('disconnected');

      if (!opened && this._shouldConnect && this._socketWatch.failedBeforeOpen()) {
        this._reportSocketFailure().catch((err) => console.warn('Chronicle: connection check failed', err));
      }

      if (this._shouldConnect && event.code !== 1000) {
        this._scheduleReconnect();
      }
    };

    ws.onerror = (error) => {
      console.error('Chronicle: WebSocket error', error);
      this._logError('error', 'WS', '/ws', null, 'WebSocket connection error');
      // onclose will fire after onerror, triggering reconnect.
    };

    ws.onmessage = (event) => {
      if (!current()) return;
      try {
        const msg = JSON.parse(event.data);
        if (msg.type && IGNORED_WS_TYPES.has(msg.type)) return;
        if (!msg.type || !_isAllowedMessageType(msg.type)) {
          console.warn(`Chronicle: Ignoring unknown WebSocket message type: ${msg.type}`);
          return;
        }
        this._emit(msg.type, msg);
      } catch (err) {
        console.warn('Chronicle: Invalid WebSocket message', err);
      }
    };
  }

  /**
   * Tell the GM, once per failing streak, why the live connection won't
   * open. The reason comes from the Test connection check over HTTP, since
   * the browser keeps a refused socket's reason to itself. A key locked to
   * another world has its own notice already, so it isn't repeated.
   * @private
   */
  async _reportSocketFailure() {
    if (this._keyLockedNoted) return;
    const steps = await runConnectionTest({
      baseUrl: getSetting('apiUrl'),
      apiKey: getSetting('apiKey'),
      campaignId: getSetting('campaignId'),
      origin: globalThis.window?.location?.origin,
      extraHeaders: worldIdentityHeaders(),
      fetchImpl: (...args) => fetch(...args),
    });
    if (!this._shouldConnect || this.state === 'connected') return;
    const step = socketFailureStep(steps);
    const format = (key, data) => game.i18n.format(key, data);
    const reason = step.code === 'SocketRefused'
      ? game.i18n.localize('CHRONICLE.SocketFailure.SocketRefused')
      : stepText(step, format);
    this._logError('error', 'WS', '/ws', null, `Live connection refused: ${reason}`);
    // The reason can carry Chronicle's own words (a status text, a system
    // name), and Foundry renders a notification as HTML.
    const notice = game.i18n.format('CHRONICLE.SocketFailure.Notice', { reason: escapeHtml(reason) });
    try {
      ui?.notifications?.error?.(notice, { permanent: true });
    } catch { /* notifications not ready */ }
  }

  /**
   * Schedule a reconnection attempt with exponential backoff.
   * @private
   */
  _scheduleReconnect() {
    this._clearReconnect();
    this._setState('reconnecting');
    this.health.reconnectAttempts++;

    const delay = Math.min(this._reconnectDelay, 30000); // Cap at 30s.
    console.debug(`Chronicle: Reconnecting in ${delay}ms (attempt ${this.health.reconnectAttempts})`);

    this._reconnectTimer = setTimeout(() => {
      this._reconnectTimer = null;
      this._doConnect();
    }, delay);

    this._reconnectDelay *= 2; // Exponential backoff.
  }

  /**
   * Clear any pending reconnect timer.
   * @private
   */
  _clearReconnect() {
    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
  }

  /**
   * Register a callback for connection state changes.
   * The callback receives the new state string as its argument.
   * @param {Function} callback - Called with (newState: string).
   */
  onStateChange(callback) {
    this._stateChangeCallbacks.add(callback);
  }

  /**
   * Remove a previously registered state change callback.
   * @param {Function} callback
   */
  offStateChange(callback) {
    this._stateChangeCallbacks.delete(callback);
  }

  /**
   * Update connection state and notify registered callbacks.
   * @param {string} state
   * @private
   */
  _setState(state) {
    const prev = this.state;
    this.state = state;
    if (prev !== state) {
      for (const cb of this._stateChangeCallbacks) {
        try {
          cb(state);
        } catch (err) {
          console.error('Chronicle: State change callback error', err);
        }
      }
    }
  }

  /**
   * Emit a message to registered listeners.
   * @param {string} type
   * @param {object} data
   * @private
   */
  _emit(type, data) {
    const listeners = this._listeners.get(type);
    if (listeners) {
      for (const cb of listeners) {
        try {
          cb(data);
        } catch (err) {
          console.error(`Chronicle: Listener error for ${type}`, err);
        }
      }
    }

    // Also emit to wildcard listeners.
    const wildcardListeners = this._listeners.get('*');
    if (wildcardListeners) {
      for (const cb of wildcardListeners) {
        try {
          cb(data);
        } catch (err) {
          console.error('Chronicle: Wildcard listener error', err);
        }
      }
    }
  }
}
