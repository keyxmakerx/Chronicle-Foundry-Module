/**
 * Chronicle Sync - Sync Manager
 *
 * Orchestrates sync state across all sync modules (journals, maps, calendar).
 * Manages the API client lifecycle, initial sync on connect, and coordinates
 * conflict resolution.
 */

import { noticeText } from './_escape-html.mjs';
import { loadRulesGlossary } from './rule-cards.mjs';
import { ChronicleAPI } from './api-client.mjs';
import { buildMonsterBody } from './monster-report.mjs';
import { changesMonsterList } from './_monster-report.mjs';
import { STAT_BLOCK_FROM_FLAG } from './_npc-stat-block.mjs';
import { PlayerActivity, PlayerReporter, buildPlayerReport, reasonFromError, WORLD_APPLY_FAILED, REPORT_INTERVAL_MS, EVENT_DEBOUNCE_MS } from './_player-report.mjs';
import { buildSceneReport, folderPath, sidebarOrder, SCENE_HOOKS } from './_scene-report.mjs';
import { AvatarSync } from './avatar-sync.mjs';
import { walkSyncPull, PULL_PAGE_SIZE } from './_sync-pull-walk.mjs';
import { HistoryReporter, activityToEvent, describeMessage, resourceIdOf, resourceNameOf } from './_history-report.mjs';
import { walkChangeFeed, cursorFor, feedForArea, FEED_PAGE_SIZE, FEED_SETTLE_MS } from './_change-feed.mjs';
import { getSetting, setSetting, isConfigured, getSyncDirections, getExcludedTags, getUserMappings, setUserMappings } from './settings.mjs';
import { memberKey } from './_member-mapping.mjs';
import { planMemberMatches } from './_member-match.mjs';
import { FLAG_SCOPE, MODULE_ID, syncOptions } from './constants.mjs';
import { EFFECT_LOOKS_SETTING, EFFECT_LOOKS_WS } from './condition-looks.mjs';
import { RIDE_RULE_SETTING } from './riding.mjs';
import { rideChoiceOf, shouldSaveRideRule } from './_riding.mjs';
import { flagRemoval } from './_flag-removal.mjs';
import { LINK_FLAGS } from './_set-aside.mjs';
import LinkRecord from './link-record.mjs';
import { CREATURE_FLAG, unlinkCreature } from './creature-sync.mjs';
import { fetchChronicleVersion } from './_chronicle-version.mjs';
import { checkVendoredAssets } from './_vendor-check.mjs';
import { connectionAction } from './_connection-change.mjs';
import { RemovedLinks, REMOVED_LINKS_SETTING } from './_removed-links.mjs';
import { pushGate, pullGate, parseHeld, holdChange, dropHeld, refusedForGood } from './_held-changes.mjs';

/**
 * How long the connection must stay continuously connected after a reconnect
 * before we re-pull. Debouncing collapses a flapping connection's repeated
 * reconnect events into a single re-pull once the link has settled.
 * @type {number}
 */
const RECONNECT_RESYNC_DEBOUNCE_MS = 3000;

/** How long another GM's client gives the active GM's to make a new document first. */
const SECOND_GM_WAIT_MS = 4000;

/** Pause before a kept change is tried again while connected, doubling up to the longest. */
const KEPT_RETRY_MIN_MS = 30000;
const KEPT_RETRY_MAX_MS = 5 * 60000;

/** 403 answers in a row after which a kept change is given up. */
const KEPT_DENIED_MAX = 5;

/** Waits before a failed catch-up is tried again while still connected. */
const SYNC_RETRY_DELAYS_MS = [30_000, 60_000, 120_000];

/** How often queued sync-history events are sent to Chronicle. */
const HISTORY_FLUSH_MS = 15_000;

/** A burst of actor changes (an import, a cleanup) sends one monster report. */
const MONSTER_DEBOUNCE_MS = 10_000;

/** A Foundry user added or renamed is matched to members after this pause. */
const REMATCH_DEBOUNCE_MS = 1_000;
/** Members are read again for a claimant with no Foundry user at most this often. */
const MEMBER_REFRESH_MIN_MS = 120_000;

export { memberKey };

/**
 * SyncManager coordinates all Chronicle sync operations.
 * It owns the API client and delegates to feature-specific sync modules.
 */
export class SyncManager {
  constructor() {
    /** @type {ChronicleAPI} */
    this.api = new ChronicleAPI();

    /** Shows members' Chronicle pictures as their Foundry avatars (GM only). */
    this._avatars = new AvatarSync();

    /**
     * Reports what only this world sees to Chronicle's sync history. Every
     * write is noted so Chronicle's echo of it isn't reported as a change.
     */
    this._history = new HistoryReporter({ send: (body) => this.api.post('/sync/history', body) });
    this.api.onWrite = (path) => this._history.beginWrite(path);
    /** @type {ReturnType<typeof setInterval>|null} */
    this._historyTimer = null;

    /**
     * Which Foundry player last changed or failed to change what. Chronicle
     * only sees this client's key, so this world reports it (see
     * _player-report.mjs). Only the GM client runs a SyncManager.
     */
    this.playerActivity = new PlayerActivity();
    this._players = new PlayerReporter({
      send: (body) => this.api.reportPlayers(body),
      build: () => buildPlayerReport({
        users: (game.users?.contents ?? []).map((u) => ({ id: u.id, name: u.name, active: u.active, isGM: u.isGM })),
        mappings: getUserMappings(),
        activityFor: (id) => this.playerActivity.get(id),
      }),
      log: (msg, err) => console.debug(`Chronicle: ${msg}`, err ?? ''),
    });
    /** @type {ReturnType<typeof setInterval>|null} */
    this._playerTimer = null;
    /** @type {ReturnType<typeof setTimeout>|null} */
    this._playerDebounce = null;
    /** @type {Array<[string, Function]>} Foundry hooks to remove on stop. */
    this._playerHooks = [];

    /**
     * Which monsters this world can place, for Chronicle's AI connection
     * (see monster-report.mjs). Sent on connect and when actors come, go or
     * are renamed, only when the list changed.
     */
    this._monsters = new PlayerReporter({
      send: (body) => this.api.reportMonsters(body),
      build: () => buildMonsterBody(this.api, { fresh: this._monstersFresh }),
      log: (msg, err) => console.debug(`Chronicle: ${msg}`, err ?? ''),
      label: 'monster report',
    });
    this._monstersFresh = true;
    /** @type {ReturnType<typeof setTimeout>|null} */
    this._monsterDebounce = null;

    /**
     * Which scenes this world has, so Chronicle can tell which maps exist in
     * Foundry (see _scene-report.mjs). Sent on connect and soon after a
     * scene or folder changes; an unchanged list is not sent again.
     */
    this._scenes = new PlayerReporter({
      label: 'scene report',
      send: (body) => this.api.reportScenes(body),
      build: () => buildSceneReport(sidebarOrder(game.scenes).map((s) => ({
        id: s.id, name: s.name, folder: folderPath(s.folder), active: s.active, navigation: s.navigation,
      }))),
      log: (msg, err) => console.debug(`Chronicle: ${msg}`, err ?? ''),
    });
    /** @type {ReturnType<typeof setTimeout>|null} */
    this._sceneDebounce = null;

    /** @type {Array<object>} Registered sync modules. */
    this._modules = [];

    /** Record of the links a GM's sync made, checked on each connect. */
    this._linkRecord = new LinkRecord();

    /** @type {Array<object>|null} Foundry changes waiting for "Sync now"; read from the setting on first use. */
    this._held = null;
    /** Which document held a page Chronicle deleted. */
    this.removedLinks = new RemovedLinks({
      get: () => getSetting(REMOVED_LINKS_SETTING),
      set: (json) => setSetting(REMOVED_LINKS_SETTING, json),
    });
    /** Key -> the send under way for a kept change, so two triggers send it once. */
    this._sendingKept = new Map();
    /** Key -> how often in a row Chronicle answered a kept change with 403. */
    this._deniedKept = new Map();
    /** Timer and pause (ms) before kept changes are tried again while connected. */
    this._keptTimer = null;
    this._keptPause = KEPT_RETRY_MIN_MS;
    /** @type {Promise<void>} Saves of the waiting list, one after another. */
    this._heldSave = Promise.resolve();
    /** @type {Set<string>} Chronicle changes that arrived while live sync is off. */
    this._heldIncoming = new Set();
    /** @type {boolean} A "Sync now" pass is running, so nothing waits. */
    this._syncingNow = false;

    /** @type {boolean} Whether initial sync has completed. */
    this._initialSyncDone = false;

    /** @type {boolean} Whether start() got as far as connecting. */
    this._started = false;
    /** @type {string|null} The campaign the running sync was started for. */
    this._startedCampaign = null;
    /** @type {Promise<void>|null} A start in progress, so two never overlap. */
    this._startPromise = null;

    /** @type {string|null} The connected Chronicle's version, read on connect. */
    this._chronicleVersion = null;
    /** @type {{reported: boolean, engines: string[]}|null} */
    this._vendorCheck = null;

    /** @type {boolean} Whether we've seen a disconnect since the last (re)sync. */
    this._sawDisconnect = false;

    /** @type {ReturnType<typeof setTimeout>|null} Debounce timer for reconnect re-pull. */
    this._reconnectResyncTimer = null;

    /** @type {Array<{time: number, type: string, message: string}>} Recent activity log. */
    this._activityLog = [];

    /**
     * @type {Array<object>} Chronicle members that could NOT be auto-matched to
     * a Foundry user on the last `fetchAndCacheMembers`. Surfaced in the
     * Players tab of Chronicle settings so the operator can link them by hand — a
     * per-player grant on an unmatched member is silently dropped otherwise.
     */
    this._unmatchedMembers = [];

    /**
     * @type {number} Count of DM-only / private entities synced this session
     * that landed hidden-from-players (ownership.default = NONE) because the
     * `dmOnlyHidden` setting is on. Surfaced on the Overview so a correctly-
     * hidden private entity isn't mistaken for "didn't sync".
     */
    this._dmOnlyHiddenCount = 0;

    /** @type {number} Maximum activity log entries. */
    this._maxLogEntries = 100;

    /** @type {string|null} Matched Chronicle system ID, or null if no match. */
    this._matchedSystem = null;

    /** @type {string|null} Foundry's game.system.id. */
    this._foundrySystemId = null;

    /** @type {Array<object>|null} Cached Chronicle campaign members. */
    this._members = null;

    /** @type {boolean} Whether the player-character-claiming addon is enabled for this campaign. */
    this._pcClaimingEnabled = false;
  }

  /**
   * Register a sync module (e.g., JournalSync, MapSync).
   * Modules must implement: init(api), onMessage(msg), destroy().
   * If the module declares a `_syncManager` field, a back-reference is bound
   * so the module can reach SyncManager-level helpers (e.g., user mappings).
   * @param {object} module
   */
  registerModule(module) {
    if (Object.prototype.hasOwnProperty.call(module, '_syncManager')) {
      module._syncManager = this;
    }
    this._modules.push(module);
  }

  /**
   * Start the sync manager. Connects to Chronicle and performs initial sync.
   * Only runs for GMs when the module is configured. Safe to call again: a
   * start that stopped early (not set up, sync off) runs afresh, and one
   * that got as far as connecting is never repeated, since repeating it
   * would initialise every part twice.
   */
  async start() {
    if (this._started) return;
    this._startPromise ??= this._startOnce().finally(() => { this._startPromise = null; });
    return this._startPromise;
  }

  /**
   * Pick up a connection saved in Settings without reloading Foundry.
   * @returns {Promise<'started'|'reconnected'|'reload'|'off'>} 'off' when
   *   sync didn't start (not set up, switched off, or not the GM)
   */
  async applyConnection() {
    if (!game.user.isGM) return 'off';
    const action = connectionAction({
      started: this._started, startedCampaign: this._startedCampaign, campaign: getSetting('campaignId'),
    });
    if (action === 'reload') return 'reload';
    if (action === 'start') {
      await this.start();
      return this._started ? 'started' : 'off';
    }
    this.api.disconnect();
    this.api.connect();
    this.logActivity('connect', 'Reconnected with the connection saved in Settings');
    return 'reconnected';
  }

  /** The body of start(); see there. @private */
  async _startOnce() {
    if (!game.user.isGM) {
      console.debug('Chronicle: Non-GM user, skipping sync');
      return;
    }

    // Every GM client records its own link writes, sync running or not: a
    // link a GM removes by hand must leave the record too.
    this._linkRecord.start();

    if (!isConfigured()) {
      console.warn('Chronicle: Module not configured. Set URL, API key, and campaign ID in settings.');
      ui.notifications.warn('Chronicle Sync is not set up yet. Open Chronicle settings to connect.');
      return;
    }

    if (!getSetting('syncEnabled')) {
      console.debug('Chronicle: Sync disabled in settings');
      return;
    }

    // Undo any link no GM made before a module's hooks, a pull or a socket
    // message can use it.
    await this._checkLinks();

    // Detect game system and match against Chronicle systems.
    await this._detectSystem();
    // Rules at hand reads the system's glossary; it never holds up the connect.
    loadRulesGlossary(this.api);

    // Detect enabled addons (player-character-claiming, etc.) so modules can
    // read isPcClaimingEnabled() during their init() call below.
    await this._fetchAddons();

    this._historyTimer ??= setInterval(() => { this._history.flush(); }, HISTORY_FLUSH_MS);
    this._startPlayerReporting();
    // The system is known now, so the monster list can say what a monster is.
    this._reportMonsters({ fresh: true });

    // Initialize all registered modules.
    for (const mod of this._modules) {
      if (typeof mod.init === 'function') {
        try {
          await mod.init(this.api);
        } catch (err) {
          console.error(`Chronicle: Module ${mod.constructor.name} failed to initialize`, err);
        }
      }
    }

    // Again now the modules' link guards are on: a link changed while the
    // lookups above were in flight was seen by neither the first check nor a
    // guard.
    await this._checkLinks();

    // Listen for all WebSocket messages and route to modules.
    this.api.on('*', (msg) => this._routeMessage(msg));

    // Listen for connection state changes (must be registered BEFORE connect).
    this.api.on('sync.status', (msg) => this._onSyncStatus(msg));

    // Re-pull on reconnect, driven off the connection state machine rather
    // than the server's sync.status shape. The first connect is handled by
    // the sync.status listener above; this only fires for genuine reconnects
    // after a drop, so changes made on Chronicle during the disconnect
    // window aren't lost until a world reload.
    this.api.onStateChange((state) => this._onConnectionStateChange(state));

    this._started = true;
    this._startedCampaign = getSetting('campaignId');

    // Connect WebSocket.
    this.api.connect();

    console.debug('Chronicle: Sync manager started');
  }

  /**
   * Whether players can open a Chronicle page. False when journal sync isn't
   * loaded or doesn't know the page: callers write into documents every
   * player reads.
   * @param {string} entityId
   * @returns {boolean}
   */
  playersCanOpenPage(entityId) {
    const journals = this._modules.find((m) => typeof m.playersCanOpenPage === 'function');
    return journals ? journals.playersCanOpenPage(entityId) === true : false;
  }

  /**
   * Whether anything in the world still names a picture copy. True when that
   * can't be told, so callers never blank a picture that is in use.
   * @param {string} mediaId
   * @returns {boolean}
   */
  pictureInUse(mediaId) {
    const journals = this._modules.find((m) => typeof m.pictureInUse === 'function');
    return journals ? journals.pictureInUse(mediaId) !== false : true;
  }

  /** The connected Chronicle's version, or null before it is known. */
  getChronicleVersion() {
    return this._chronicleVersion;
  }

  /**
   * Whether this module's copies of Chronicle's page code match the ones
   * Chronicle serves, or null before it is known.
   * @returns {{reported: boolean, engines: string[]}|null}
   */
  getVendorCheck() {
    return this._vendorCheck;
  }

  /**
   * Handle a `sync.status` event from the API client and fire the one-time
   * initial sync on the first 'connected'.
   *
   * Client emit shapes are inconsistent — `sync.status` is unwrapped
   * (`{ status }`) while `sync.retryComplete` uses `{ payload }` — so this
   * reads `status` from both shapes rather than assuming one. Idempotent:
   * `_initialSyncDone` latches it to a single run; `_onConnectionStateChange`
   * owns subsequent re-pulls.
   * @param {{status?: string, payload?: {status?: string}}} msg
   * @private
   */
  async _onSyncStatus(msg) {
    const status = msg?.status ?? msg?.payload?.status;
    if (status === 'connected') {
      this._connectedAt ??= Date.now();
      fetchChronicleVersion(getSetting('apiUrl')).then((v) => { this._chronicleVersion = v; });
      checkVendoredAssets(this.api).then((r) => { this._vendorCheck = r; });
    }
    if (status === 'connected' && !this._initialSyncDone) {
      // Latched only on success: a failed first sync is retried on the next
      // 'connected', not skipped until the connection drops.
      const ok = await this._performInitialSync();
      if (ok !== false) this._initialSyncDone = true;
    }
  }

  /**
   * React to WebSocket connection-state transitions for the reconnect re-pull.
   *
   * - Any drop ('disconnected' / 'reconnecting') arms `_sawDisconnect`.
   * - A return to 'connected' after a drop, once the initial sync has already
   *   happened, schedules a debounced re-pull to catch Chronicle edits made
   *   during the disconnect window.
   *
   * The first connect (before initial sync completes) is intentionally
   * ignored here — `_performInitialSync` handles it via the sync.status
   * listener — so we never double-sync on startup.
   *
   * @param {string} state - New connection state.
   * @private
   */
  _onConnectionStateChange(state) {
    if (state === 'disconnected' || state === 'reconnecting') {
      if (this._connectedAt) this.logActivity('disconnect', 'Lost the connection to Chronicle');
      this._sawDisconnect = true;
      this._connectedAt = null;
      return;
    }
    if (state === 'connected') {
      this._connectedAt ??= Date.now();
      this._history.flush();
      this._players.report({ force: true });
      this._reportMonsters({ fresh: true });
      this._scenes.report({ force: true });
    }
    if (state === 'connected' && this._initialSyncDone && this._sawDisconnect) {
      this._scheduleReconnectResync();
    }
  }

  /**
   * Whether another GM is the active one. Every GM's client runs sync, and
   * the active GM's may not, so the others act too but give it time first.
   * @private
   */
  _isSecondGM() {
    const active = game.users?.activeGM;
    return !!active && active.id !== game.user?.id;
  }

  /**
   * Wait before making a document for a page Chronicle just made, unless this
   * is the active GM's client. Two clients would otherwise each make one; the
   * caller looks for an existing one again afterwards.
   */
  async letActiveGMGoFirst() {
    if (this._isSecondGM()) await new Promise((resolve) => { setTimeout(resolve, SECOND_GM_WAIT_MS); });
  }

  /**
   * Debounce a reconnect re-pull. Each reconnect 'connected' event resets the
   * timer, so a flapping connection only triggers one re-pull after it has
   * been stable for `RECONNECT_RESYNC_DEBOUNCE_MS`.
   * @private
   */
  _scheduleReconnectResync() {
    if (this._reconnectResyncTimer) clearTimeout(this._reconnectResyncTimer);
    this._reconnectResyncTimer = setTimeout(() => {
      this._reconnectResyncTimer = null;
      this._resyncAfterReconnect();
    }, RECONNECT_RESYNC_DEBOUNCE_MS + (this._isSecondGM() ? SECOND_GM_WAIT_MS : 0));
  }

  /**
   * Re-pull after a reconnect. Resets the disconnect flag and re-runs the
   * initial-sync pull. That pull is a delta (`/sync/pull?since=lastSyncTime`),
   * so it's cheap even on large worlds — only mappings changed during the
   * disconnect are fetched. We call `_performInitialSync` directly rather than
   * toggling `_initialSyncDone`, so we don't race the sync.status first-sync
   * listener.
   * @private
   */
  async _resyncAfterReconnect() {
    this._sawDisconnect = false;
    try {
      const ok = await this._performInitialSync();
      if (ok !== false) {
        this.logActivity('connect', 'Reconnected — fetched again the changes made during the disconnect');
      }
    } catch (err) {
      console.warn('Chronicle: Reconnect re-pull failed', err);
    }
  }

  /**
   * Copy the campaign's effect looks (Chronicle's `effect_looks` setting) into
   * the world, where every client's condition looks read them: on connect and
   * whenever Chronicle says they were saved. A failure
   * keeps the last copy: the looks are cosmetic and never hold up a sync.
   */
  async fetchEffectLooks() {
    try {
      const campaign = await this.api.get('');
      const looks = campaign?.effect_looks && typeof campaign.effect_looks === 'object' ? campaign.effect_looks : {};
      let kept = null;
      try { kept = game.settings.get(MODULE_ID, EFFECT_LOOKS_SETTING); } catch { return; }
      if (JSON.stringify(kept ?? {}) !== JSON.stringify(looks)) await game.settings.set(MODULE_ID, EFFECT_LOOKS_SETTING, looks);
      await this._keepTableRules(campaign);
    } catch (err) {
      console.warn('Chronicle: could not read the campaign\'s effect looks', err);
    }
  }

  /**
   * Run one riding-rule step after the ones before it. Reads from Chronicle
   * and saves to it go through this one chain, so an answer that arrives late
   * can never undo a newer choice, and "is this Chronicle's value already?"
   * is decided only once the step before has finished.
   */
  _rideStep(step) {
    const run = (this._rideChain ?? Promise.resolve()).then(step, step);
    this._rideChain = run.catch(() => {});
    return run;
  }

  /**
   * Copy the campaign's table rules (house rules such as riding size) into
   * the world setting every client's Mount button reads. A Chronicle too old
   * to send `table_rules` leaves the setting as it is. The value is noted as
   * Chronicle's first, so the setting's onChange does not send it back.
   */
  _keepTableRules(campaign) {
    const rules = campaign?.table_rules;
    if (!rules || typeof rules !== 'object') return Promise.resolve();
    const next = rideChoiceOf(rules);
    return this._rideStep(async () => {
      this._rideRuleFromChronicle = next;
      let kept = null;
      try { kept = game.settings.get(MODULE_ID, RIDE_RULE_SETTING); } catch { return; }
      if (kept !== next) await game.settings.set(MODULE_ID, RIDE_RULE_SETTING, next);
    });
  }

  /**
   * Save a GM's change to the riding rule in Foundry's settings back to
   * Chronicle, so the rule reads the same on both sides. Only the active GM
   * sends it, and a value Chronicle already holds is not sent. A refusal puts
   * the setting back to Chronicle's rule, when one is known, and says so.
   * @param {string} value
   */
  saveRideRule(value) {
    const activeGM = !!game.user?.isGM && game.users?.activeGM?.id === game.user.id;
    if (!activeGM) return Promise.resolve();
    return this._rideStep(async () => {
      if (!shouldSaveRideRule({ activeGM, value, fromChronicle: this._rideRuleFromChronicle })) return;
      try {
        const saved = await this.api.put('/table-rules', { ride_same_size: value === 'same' });
        this._rideRuleFromChronicle = rideChoiceOf(saved);
      } catch (err) {
        console.warn('Chronicle: could not save the riding rule', err);
        const back = this._rideRuleFromChronicle;
        const undo = !!back && back !== value;
        ui.notifications?.warn(game.i18n.localize(undo ? 'CHRONICLE.Riding.Rule.NotSaved' : 'CHRONICLE.Riding.Rule.NotSavedYet'));
        if (undo) await game.settings.set(MODULE_ID, RIDE_RULE_SETTING, back);
      }
    });
  }

  /**
   * Keep the Director's mount mark on the creature's Chronicle page, where it
   * lives. A creature that follows no page keeps it in this world only. On a
   * failure the flag stays (the table keeps playing) and the GM is told it
   * will not survive the next pull.
   */
  async saveMountMark(actor, on) {
    const entityId = actor?.getFlag?.(FLAG_SCOPE, CREATURE_FLAG);
    if (!game.user?.isGM || !entityId) return;
    // One after another, so a quick on-then-off reaches Chronicle in order.
    const step = (this._markChain ?? Promise.resolve()).then(async () => {
      try {
        await this.api.put(`/entities/${entityId}/fields`, { fields_data: { rideable: on ? true : null } });
      } catch (err) {
        console.warn('Chronicle: could not save the mount mark', err);
        ui.notifications?.warn(game.i18n.format('CHRONICLE.Riding.Mark.NotSaved', { name: noticeText(actor.name) }));
      }
    });
    this._markChain = step;
    return step;
  }

  /**
   * Fetch campaign members from Chronicle and auto-match them to Foundry
   * users (`_member-match.mjs`), storing new links in `userMappings`.
   *
   * After the auto-match, any Chronicle member that could NOT be linked to a
   * Foundry user is surfaced — a `ui.notifications.warn` + a dashboard
   * `warning` activity entry listing each unmatched member — and cached on
   * `_unmatchedMembers` for Chronicle settings (Players). This must stay visible:
   * an unmatched member's per-user permission grants are silently dropped on
   * both push and pull.
   */
  async fetchAndCacheMembers() {
    try {
      const result = await this.api.get('/members');
      const members = result?.data || result || [];
      this._members = Array.isArray(members) ? members : [];
      this._membersReadAt = Date.now();
      const mappings = await this._matchMembers();

      // A cosmetic extra: never held up or failed by it.
      this._avatars.apply(this._members, mappings, memberKey)
        .catch((err) => console.warn('Chronicle: avatar sync failed', err));

      console.debug(`Chronicle: Fetched ${this._members.length} campaign members`);
    } catch (err) {
      // Surface the failure so the operator knows per-user permission mapping
      // is unavailable this session. Mappings remain whatever was persisted.
      console.warn('Chronicle: Failed to fetch campaign members', err);
      this._members = [];
      this._unmatchedMembers = [];
      this.logActivity('warning', 'Failed to fetch campaign members — per-user permission mapping is unavailable this session');
      ui.notifications?.warn?.('Chronicle: Could not fetch campaign members. Per-player permission mapping is unavailable — see the sync dashboard.');
    }
  }

  /**
   * Link the cached members that have no live Foundry user yet, save any new
   * links, and report who is still unlinked. `quiet` skips the pop-up when
   * nothing new was found (a re-match after a user edit).
   * @param {{quiet?: boolean}} [opts]
   * @returns {Promise<Object<string,string>>} the mappings now saved
   * @private
   */
  async _matchMembers({ quiet = false } = {}) {
    const mappings = getUserMappings();
    const users = (game.users?.contents ?? Array.from(game.users ?? []))
      .map((u) => ({ id: u.id, name: u.name, isGM: !!u.isGM }));
    const { add, how, unmatched } = planMemberMatches({
      members: this._members || [],
      mappings,
      users,
      keyOf: memberKey,
      evidence: this._memberEvidence(),
    });
    const keys = Object.keys(add);
    if (keys.length > 0) {
      Object.assign(mappings, add);
      await setUserMappings(mappings);
      const fromSetup = keys.filter((k) => how[k] === 'setup').length;
      const detail = fromSetup ? ` (${fromSetup} from who owns their character in Foundry)` : '';
      this.logActivity('connect', `Auto-matched ${keys.length} Chronicle member${keys.length === 1 ? '' : 's'} to Foundry users${detail}`);
    }
    const before = new Set((this._unmatchedMembers || []).map(memberKey));
    this._unmatchedMembers = unmatched;
    if (!quiet || unmatched.some((m) => !before.has(memberKey(m)))) this._reportUnmatchedMembers(unmatched);
    return mappings;
  }

  /**
   * Per member, the players the GM already gave that member's character to
   * in Foundry: explicit Owner on the linked actor, or the actor as their
   * assigned character. An actor everyone owns says nothing about anyone.
   * @returns {Map<string, Set<string>>}
   * @private
   */
  _memberEvidence() {
    const out = new Map();
    const owner = CONST?.DOCUMENT_OWNERSHIP_LEVELS?.OWNER ?? 3;
    const users = game.users?.contents ?? Array.from(game.users ?? []);
    const players = users.filter((u) => !u.isGM);
    const byCharacter = new Map();
    for (const m of this._members || []) {
      if (m?.character_entity_id && memberKey(m)) byCharacter.set(m.character_entity_id, memberKey(m));
    }
    for (const actor of game.actors?.contents ?? []) {
      const entityId = actor.getFlag?.(FLAG_SCOPE, 'entityId');
      if (!entityId) continue;
      // Chronicle's member list says whose character this is; the actor's
      // owner flag is a player-writable cache and proves nothing.
      const key = byCharacter.get(entityId);
      if (!key) continue;
      const ids = out.get(key) ?? new Set();
      const ownership = actor.ownership ?? {};
      if ((ownership.default ?? 0) < owner) {
        for (const u of players) if ((ownership[u.id] ?? 0) >= owner) ids.add(u.id);
      }
      for (const u of players) if (u.character?.id === actor.id) ids.add(u.id);
      if (ids.size) out.set(key, ids);
    }
    return out;
  }

  /**
   * Match members again after a Foundry user was added or renamed, or a GM
   * changed a link, then give claimed characters to their players. Uses the
   * members already read; coalesces a burst into one pass.
   * @private
   */
  _rematchSoon() {
    if (!this._members) return;
    if (this._rematchTimer) clearTimeout(this._rematchTimer);
    this._rematchTimer = setTimeout(async () => {
      this._rematchTimer = null;
      try {
        await this._matchMembers({ quiet: true });
        await this._reconcileOwnership();
      } catch (err) {
        console.warn('Chronicle: could not match members again', err);
      }
    }, REMATCH_DEBOUNCE_MS);
  }

  /**
   * A character's Chronicle owner has no Foundry user: they may have joined
   * the campaign since connect. Read the members again (at most every two
   * minutes), match, and apply claims.
   * @returns {Promise<void>}
   */
  async refreshMembersForClaim() {
    if (this._memberRefresh) return this._memberRefresh;
    if (Date.now() - (this._membersReadAt ?? 0) < MEMBER_REFRESH_MIN_MS) return undefined;
    this._memberRefresh = (async () => {
      const before = JSON.stringify(getUserMappings());
      await this.fetchAndCacheMembers();
      if (JSON.stringify(getUserMappings()) !== before) await this._reconcileOwnership();
    })().finally(() => { this._memberRefresh = null; });
    return this._memberRefresh;
  }

  /** Every module that applies Chronicle claims re-applies them. @private */
  async _reconcileOwnership() {
    for (const mod of this._modules) {
      if (typeof mod.reconcileOwnership !== 'function') continue;
      try {
        await mod.reconcileOwnership();
      } catch (err) {
        console.warn(`Chronicle: ${mod.constructor.name} could not apply owners`, err);
      }
    }
  }

  /**
   * Surface the list of Chronicle members that could not be auto-matched to a
   * Foundry user. Warns once with a names list (truncated for readability) and
   * logs a dashboard `warning` entry. No-op when everything matched.
   * @param {Array<object>} unmatched
   * @private
   */
  _reportUnmatchedMembers(unmatched) {
    if (!unmatched || unmatched.length === 0) return;
    const names = unmatched.map((m) => m.display_name || memberKey(m) || 'unknown');
    const shown = names.slice(0, 8).join(', ');
    const extra = names.length > 8 ? ` (+${names.length - 8} more)` : '';
    const summary = `${unmatched.length} Chronicle member${unmatched.length === 1 ? '' : 's'} could not be matched to a Foundry user: ${shown}${extra}`;
    this.logActivity('warning', `${summary}. Link them in Chronicle Sync, under Settings, Players — their per-player permissions won't sync until mapped.`);
    ui.notifications?.warn?.(`Chronicle: ${noticeText(summary)}. Link them in Chronicle Sync, under Settings, Players.`);
  }

  /**
   * Chronicle members that could not be auto-matched to a Foundry user on the
   * last fetch. Drives the "Not linked" badges in Chronicle settings (Players).
   * @returns {Array<object>}
   */
  getUnmatchedMembers() {
    return this._unmatchedMembers || [];
  }

  /**
   * Number of DM-only / private entities synced this session that landed
   * hidden-from-players because `dmOnlyHidden` is on.
   * @returns {number}
   */
  getDmOnlyHiddenCount() {
    return this._dmOnlyHiddenCount;
  }

  /**
   * Record that a DM-only / private entity synced hidden-from-players. Called
   * by JournalSync when it builds an ownership with `default = NONE` for a
   * private entity under the `dmOnlyHidden` setting.
   */
  noteDmOnlyHidden() {
    this._dmOnlyHiddenCount += 1;
  }

  /**
   * Get cached campaign members.
   * @returns {Array<object>}
   */
  getMembers() {
    return this._members || [];
  }

  /**
   * Get the Foundry user ID mapped to a Chronicle user ID.
   * @param {string} chronicleUserId
   * @returns {string|null}
   */
  getFoundryUserId(chronicleUserId) {
    const mappings = getUserMappings();
    return mappings[chronicleUserId] || null;
  }

  /**
   * Get the Chronicle user ID mapped to a Foundry user ID.
   * @param {string} foundryUserId
   * @returns {string|null}
   */
  getChronicleUserId(foundryUserId) {
    const mappings = getUserMappings();
    for (const [cId, fId] of Object.entries(mappings)) {
      if (fId === foundryUserId) return cId;
    }
    return null;
  }

  /**
   * Note the outcome of a push to Chronicle for the Foundry user whose change
   * it was. Never throws: it must not get in the way of a sync.
   * @param {string} userId - Foundry user id from the change hook.
   * @param {unknown} [err] - Set for a failed push; only its HTTP status is kept.
   */
  recordUserOutcome(userId, err) {
    try {
      if (err === undefined) this.playerActivity.recordChange(userId);
      else this.playerActivity.recordFailure(userId, reasonFromError(err));
    } catch { /* never block a sync */ }
  }

  /**
   * Note the outcome of applying Chronicle's changes in this world, against
   * the GM user this client runs as: that sync goes through their world, so
   * Chronicle's Players in Foundry table shows it on their row. Never throws.
   * @param {boolean} ok
   */
  recordWorldOutcome(ok) {
    try {
      const gmId = game.user?.id;
      if (ok) this.playerActivity.recordChange(gmId);
      else this.playerActivity.recordFailure(gmId, WORLD_APPLY_FAILED);
    } catch { /* never block a sync */ }
  }

  /**
   * Start telling Chronicle about the world's players. A login or logout, a
   * user edit or a mapping change reports soon after; otherwise a report
   * goes out every few minutes, and only when something changed.
   * @private
   */
  _startPlayerReporting() {
    if (this._playerTimer) return;
    const soon = () => this._schedulePlayerReport();
    for (const [name, fn] of [
      ['userConnected', soon],
      ['updateUser', soon],
      ['createUser', soon],
      ['deleteUser', soon],
      ['chronicleUserMappingsChanged', soon],
      // A player added or renamed may now match a member; a GM's own link
      // gives that member's claimed character to them now, not next connect.
      ['createUser', () => this._rematchSoon()],
      ['updateUser', (_user, change) => { if (change && ('name' in change || 'character' in change)) this._rematchSoon(); }],
      ['chronicleUserMappingsChanged', () => this._rematchSoon()],
      // A player's request relayed through this GM client, done or failed.
      ['chronicleRelayOutcome', (userId, err) => this.recordUserOutcome(userId, err)],
      // The monster list changes when actors come, go, are renamed or are given a stat block.
      ['createActor', () => this._scheduleMonsterReport()],
      ['deleteActor', () => this._scheduleMonsterReport()],
      ['updateActor', (_doc, change) => { if (changesMonsterList(change, FLAG_SCOPE, STAT_BLOCK_FROM_FLAG)) this._scheduleMonsterReport(); }],
    ]) {
      Hooks.on(name, fn);
      this._playerHooks.push([name, fn]);
    }
    const scenesSoon = () => this._scheduleSceneReport();
    for (const name of SCENE_HOOKS) {
      Hooks.on(name, scenesSoon);
      this._playerHooks.push([name, scenesSoon]);
    }
    this._playerTimer = setInterval(() => {
      // Activity changes are picked up here, not one report per synced change.
      this._players.report();
    }, REPORT_INTERVAL_MS);
  }

  /** Send the monster list; `fresh` reads the compendiums again. @private */
  async _reportMonsters({ fresh = false } = {}) {
    this._monstersFresh = fresh;
    try {
      await this._monsters.report({ force: fresh });
    } finally {
      this._monstersFresh = false;
    }
  }

  /** Coalesce a burst of actor changes into one monster report. @private */
  _scheduleMonsterReport() {
    if (this._monsterDebounce) clearTimeout(this._monsterDebounce);
    this._monsterDebounce = setTimeout(() => {
      this._monsterDebounce = null;
      this._reportMonsters();
    }, MONSTER_DEBOUNCE_MS);
  }

  /** Coalesce a burst of user events into one report. @private */
  _schedulePlayerReport() {
    if (this._playerDebounce) clearTimeout(this._playerDebounce);
    this._playerDebounce = setTimeout(() => {
      this._playerDebounce = null;
      this._players.report();
    }, EVENT_DEBOUNCE_MS);
  }

  /** Coalesce a burst of scene edits (an import, a folder drag) into one report. @private */
  _scheduleSceneReport() {
    if (this._sceneDebounce) clearTimeout(this._sceneDebounce);
    this._sceneDebounce = setTimeout(() => {
      this._sceneDebounce = null;
      this._scenes.report();
    }, EVENT_DEBOUNCE_MS);
  }

  /**
   * Stop the sync manager and disconnect.
   */
  stop() {
    this.api.disconnect();
    this._linkRecord.stop();
    for (const [name, fn] of this._playerHooks) Hooks.off(name, fn);
    this._playerHooks = [];
    if (this._playerTimer) { clearInterval(this._playerTimer); this._playerTimer = null; }
    if (this._playerDebounce) { clearTimeout(this._playerDebounce); this._playerDebounce = null; }
    if (this._monsterDebounce) { clearTimeout(this._monsterDebounce); this._monsterDebounce = null; }
    if (this._sceneDebounce) { clearTimeout(this._sceneDebounce); this._sceneDebounce = null; }
    if (this._rematchTimer) { clearTimeout(this._rematchTimer); this._rematchTimer = null; }
    if (this._keptTimer) { clearTimeout(this._keptTimer); this._keptTimer = null; }
    for (const mod of this._modules) {
      if (typeof mod.destroy === 'function') {
        mod.destroy();
      }
    }
    this._modules = [];
    this._initialSyncDone = false;
    this._sawDisconnect = false;
    this._started = false;
    this._startedCampaign = null;
    if (this._historyTimer) {
      clearInterval(this._historyTimer);
      this._historyTimer = null;
    }
    if (this._reconnectResyncTimer) {
      clearTimeout(this._reconnectResyncTimer);
      this._reconnectResyncTimer = null;
    }
    if (this._syncRetryTimer) { clearTimeout(this._syncRetryTimer); this._syncRetryTimer = null; }
    this._syncRetries = 0;
    console.debug('Chronicle: Sync manager stopped');
  }

  /**
   * Returns the matched Chronicle system ID, or null if no match.
   * @returns {string|null}
   */
  getMatchedSystem() {
    return this._matchedSystem;
  }

  /**
   * Returns Foundry's game.system.id.
   * @returns {string|null}
   */
  getFoundrySystemId() {
    return this._foundrySystemId;
  }

  /**
   * Whether the player-character-claiming addon is enabled for this campaign.
   * Populated by `_fetchAddons()` during `start()`, before any module `init()`.
   * @returns {boolean}
   */
  isPcClaimingEnabled() {
    return this._pcClaimingEnabled;
  }

  /**
   * Fetch the campaign's enabled addons and cache whether the
   * player-character-claiming addon is active.
   * A Chronicle without the endpoint leaves claiming off.
   * @private
   */
  async _fetchAddons() {
    try {
      const addons = await this.api.getAddons();
      const list = Array.isArray(addons) ? addons : (addons?.data ?? []);
      this._pcClaimingEnabled = list.some(
        (a) => a.slug === 'player-character-claiming' && a.enabled !== false
      );
      console.debug(`Chronicle: player-character-claiming addon ${this._pcClaimingEnabled ? 'enabled' : 'disabled'}`);
      if (this._pcClaimingEnabled) {
        this.logActivity('connect', 'Player Character Claiming addon detected');
      }
    } catch {
      // Addon endpoint not available — claiming feature stays off.
      this._pcClaimingEnabled = false;
    }
  }

  /**
   * Detect the Foundry game system and match it against Chronicle systems.
   * Queries the /systems API endpoint which returns foundry_system_id on each
   * system. Matching is fully API-driven so any installed system package
   * (including custom-uploaded ones) works automatically.
   * @private
   */
  async _detectSystem() {
    this._foundrySystemId = game.system?.id || null;

    if (!this._foundrySystemId) {
      console.debug('Chronicle: No Foundry game system detected');
      return;
    }

    try {
      // Query Chronicle for available systems. Each system includes
      // foundry_system_id from its manifest for automatic matching.
      const result = await this.api.get('/systems');
      const systems = result.data || [];

      // Log API response for debugging system matching issues.
      console.debug(`Chronicle: /systems API returned ${systems.length} system(s)`);
      for (const s of systems) {
        console.debug(`  - ${s.id} (foundry_id: ${s.foundry_system_id ?? 'MISSING'}, enabled: ${s.enabled})`);
      }
      console.debug(`Chronicle: Looking for foundry_system_id: "${this._foundrySystemId}"`);

      // Match by foundry_system_id returned from the API.
      const match = systems.find(
        (s) => s.foundry_system_id === this._foundrySystemId && s.enabled
      );

      if (match) {
        this._matchedSystem = match.id;
        await setSetting('detectedSystem', match.id);
        this.logActivity('connect', `Game system matched: ${match.name}`);
        console.debug(`Chronicle: System matched — Foundry "${this._foundrySystemId}" → Chronicle "${match.id}"`);
      } else {
        await setSetting('detectedSystem', '');
        // Provide diagnostic info about why matching failed.
        const byFoundryId = systems.find(s => s.foundry_system_id === this._foundrySystemId);
        if (byFoundryId && !byFoundryId.enabled) {
          console.warn(`Chronicle: System "${byFoundryId.id}" matches Foundry system "${this._foundrySystemId}" but is not enabled for this campaign`);
          this.logActivity('warning', `System "${byFoundryId.name}" found but not enabled for this campaign`);
        } else if (systems.length > 0) {
          const ids = systems.map(s => s.foundry_system_id || '(none)').join(', ');
          console.warn(`Chronicle: No system has foundry_system_id="${this._foundrySystemId}". Available: ${ids}`);
          this.logActivity('warning', `No Chronicle system matches Foundry system "${this._foundrySystemId}"`);
        } else {
          console.warn('Chronicle: No game systems installed in Chronicle');
          this.logActivity('warning', 'No game systems installed in Chronicle');
        }
      }
    } catch (err) {
      console.warn('Chronicle: Failed to detect system match', err);
      // Fall back to local setting if API call fails.
      const cached = getSetting('detectedSystem');
      if (cached) {
        this._matchedSystem = cached;
      }
    }
  }

  /**
   * Read Chronicle's change feed for this connect.
   *
   * With a saved cursor: the changes after it (`delta`), or `full` when the
   * feed no longer reaches back that far. With none: walk to the head first
   * (`full`), so the rescan that follows is covered from there on. Null when
   * the server has no feed or this key may not read it (older Chronicle, a
   * player's key): areas then rescan and no cursor is saved.
   *
   * @param {{seq: number}|null} cursor
   * @returns {Promise<{mode: 'delta'|'full', changes: object[], next: number, complete: boolean, types: string[]|null}|null>}
   * @private
   */
  async _readChangeFeed(cursor) {
    // The feed holds back its newest rows for a moment (see FEED_SETTLE_MS).
    // Edits from just before the socket opened would be missing from a read
    // made right away, and live delivery never saw them; wait them out.
    const wait = FEED_SETTLE_MS - (Date.now() - (this._connectedAt ?? 0));
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    try {
      const walked = await walkChangeFeed(
        (since) => this.api.get(`/sync/changes?since=${since}&limit=${FEED_PAGE_SIZE}`),
        cursor ? cursor.seq : 0,
      );
      const mode = cursor && !walked.resetRequired ? 'delta' : 'full';
      return { mode, changes: mode === 'delta' ? walked.changes : [], next: walked.next, complete: walked.complete, types: walked.types };
    } catch (err) {
      console.debug('Chronicle: change feed unavailable; areas will rescan', err?.status ?? err);
      return null;
    }
  }

  /**
   * Undo links no GM's sync made (see link-record.mjs). A failure is logged,
   * never a reason not to start.
   * @private
   */
  async _checkLinks() {
    try {
      await this._linkRecord.checkLinks(async (kind, doc) => {
        if (kind === 'journals') {
          await doc.update(flagRemoval(FLAG_SCOPE, ...LINK_FLAGS, 'pushedPermissions'), syncOptions());
          return;
        }
        if (kind === 'creatures') {
          await unlinkCreature(doc);
          return;
        }
        const actors = this._modules.find((m) => typeof m._unlinkCopy === 'function');
        if (actors) await actors._unlinkCopy(doc);
        else await doc.update(flagRemoval(FLAG_SCOPE, 'entityId', 'lastSync', 'chronicleUpdatedAt'), syncOptions());
      });
    } catch (err) {
      console.warn('Chronicle: link check failed', err);
    }
  }

  /**
   * Perform initial sync: pull all changes since last sync time.
   * @returns {Promise<boolean>} true when the whole pull was applied and the
   *   sync time saved; false when it failed or was cut short.
   * @private
   */
  _performInitialSync() {
    // One pass at a time: the first connect and a reconnect can both ask, and
    // two passes would apply the same changes twice and race the cursor.
    this._syncPass ??= this._runInitialSync()
      .then((ok) => { this._noteSyncPass(ok); return ok; })
      .finally(() => { this._syncPass = null; });
    return this._syncPass;
  }

  /**
   * A failed catch-up is tried again while the connection stays up (after 30
   * seconds, then one and two minutes), since nothing else would until the
   * socket next drops. A pass that works clears the count.
   * @param {boolean} ok
   * @private
   */
  _noteSyncPass(ok) {
    if (this._syncRetryTimer) { clearTimeout(this._syncRetryTimer); this._syncRetryTimer = null; }
    if (ok !== false) { this._syncRetries = 0; return; }
    const delay = SYNC_RETRY_DELAYS_MS[this._syncRetries ?? 0];
    if (!delay || !this._started) return;
    this._syncRetries = (this._syncRetries ?? 0) + 1;
    this._syncRetryTimer = setTimeout(async () => {
      this._syncRetryTimer = null;
      if (!this._started || this.api.state !== 'connected') return;
      const again = await this._performInitialSync();
      if (again !== false) this._initialSyncDone = true;
    }, delay);
  }

  /** The body of `_performInitialSync`. @private */
  async _runInitialSync() {
    const lastSync = getSetting('lastSyncTime') || '1970-01-01T00:00:00Z';
    // While live sync is off, an automatic pass only serves the parts that
    // never wait. Nothing is read for the others and the cursor stays, so
    // "Sync now" starts from where the last full pass ended.
    if (this._modules.some((mod) => this.pullGateFor(mod) === 'hold')) return this._runWaitingPass();

    try {
      console.debug(`Chronicle: Initial sync from ${lastSync}`);
      ui.notifications.info('Chronicle: Syncing...', { permanent: false });

      // Fetch campaign members for user ID mapping.
      await this.fetchAndCacheMembers();
      // How the campaign's conditions look on tokens; every client draws from it.
      await this.fetchEffectLooks();

      // Before anything is pulled, or Chronicle's older value would replace
      // what a failed push left only here.
      await this._sendKept();

      // Pull sync mappings modified since last sync, following has_more.
      const result = await walkSyncPull(
        (since) => this.api.get(`/sync/pull?since=${encodeURIComponent(since)}&limit=${PULL_PAGE_SIZE}`),
        lastSync,
      );

      if (result.mappings.length > 0) {
        console.debug(`Chronicle: Received ${result.mappings.length} mapping updates`);

        // Route each mapping to the appropriate module.
        for (const mapping of result.mappings) {
          for (const mod of this._modules) {
            if (typeof mod.onSyncMapping === 'function' && this.pullGateFor(mod) === 'apply') {
              await mod.onSyncMapping(mapping);
            }
          }
        }
      }

      // Read the change feed before any module applies, so whatever changes
      // during this pass is after the cursor and replays next time.
      const campaignId = getSetting('campaignId');
      const cursor = cursorFor(getSetting('changeFeedCursor'), campaignId);
      const feed = await this._readChangeFeed(cursor);

      // Let each module perform its own initial sync (e.g., calendar structure).
      // Isolated per module, mirroring the onPostInitialSync loop below: one
      // module throwing here must not abort the pass for the rest, or skip
      // the `lastSyncTime` write and re-pull from the same point forever.
      // A module that uses the feed (`feedArea`) gets its changes or a full
      // rescan; the cursor records only the areas that applied cleanly.
      const feedAreas = [];
      let feedFailed = false;
      for (const mod of this._modules) {
        // A part set to "From Foundry" takes nothing; its feed area is left
        // out of the cursor, so it rescans in full once it takes changes again.
        if (typeof mod.onInitialSync === 'function' && this.pullGateFor(mod) === 'apply') {
          const area = mod.feedArea && mod.feedActive?.() ? mod.feedArea : null;
          try {
            await mod.onInitialSync(area ? { feed: feedForArea(feed, cursor, area, mod.feedType) } : undefined);
            if (area) feedAreas.push(area);
          } catch (err) {
            if (area) feedFailed = true;
            console.warn(`Chronicle: ${mod.constructor.name}.onInitialSync failed`, err);
            this.logActivity('error', `${mod.constructor.name} initial sync failed`);
            this.recordWorldOutcome(false);
          }
        }
      }
      if (feed && !feedFailed) {
        // A walk cut short keeps the old "created after": pages created in
        // the unread part are still new when the next connect reads them.
        const createdAfter = feed.complete
          ? (result.serverTime || new Date().toISOString())
          : (cursor?.createdAfter ?? null);
        await setSetting('changeFeedCursor', { campaignId, seq: feed.next, areas: feedAreas, createdAfter, types: feed.types || [] });
      }

      // Post-pass: modules that need to coordinate with each other after
      // the first sync (e.g., journal-sync deletes character duplicates
      // once actor-sync has materialized its actors).
      for (const mod of this._modules) {
        if (typeof mod.onPostInitialSync === 'function' && this.pullGateFor(mod) === 'apply') {
          try {
            await mod.onPostInitialSync();
          } catch (err) {
            console.warn(`Chronicle: ${mod.constructor.name}.onPostInitialSync failed`, err);
          }
        }
      }

      if (!result.complete) {
        // Keep the old starting point: the next pull re-reads from it rather
        // than skipping what this one never reached.
        console.warn('Chronicle: Initial sync pull stopped early; sync time not advanced');
        this.logActivity('error', 'Initial sync incomplete — will retry');
        return false;
      }

      // The first page's server_time, so changes made mid-walk are re-read.
      await setSetting('lastSyncTime', result.serverTime || new Date().toISOString());
      this._heldIncoming.clear();
      this._heldChanged();

      // A routine success: History has it, no toast.
      this.logActivity('connect', `Initial sync complete (${result.mappings.length} mappings)`);
      return true;
    } catch (err) {
      console.error('Chronicle: Initial sync failed', err);
      this.logActivity('error', `Initial sync failed: ${err.message || 'Unknown error'}`);
      ui.notifications.error(game.i18n.format('CHRONICLE.Notifications.InitialSyncFailed', { message: noticeText(err?.message || 'Unknown error') }));
      return false;
    }
  }

  /**
   * Route an incoming WebSocket message to all registered modules.
   * @param {object} msg
   * @private
   */
  _routeMessage(msg) {
    // The looks are read again whatever the sync directions: they only change
    // how conditions are drawn, as on connect.
    if (msg?.type === EFFECT_LOOKS_WS || msg?.type === 'table_rules.changed') { this.fetchEffectLooks(); return; }
    const started = Date.now();
    const runs = [];
    let waiting = false;
    for (const mod of this._modules) {
      if (typeof mod.onMessage === 'function') {
        // A part that takes nothing from Chronicle, or is waiting for "Sync
        // now", does not see the message; the next catch-up reads it again.
        const gate = this.pullGateFor(mod);
        if (gate !== 'apply') { waiting ||= gate === 'hold'; continue; }
        try {
          runs.push(Promise.resolve(mod.onMessage(msg)));
        } catch (err) {
          console.error(`Chronicle: Module message handler error`, err);
          runs.push(Promise.reject(err));
        }
      }
    }
    if (waiting) {
      this._noteHeldIncoming(msg);
      if (!runs.length) return;
    }
    this._recordApplied(msg, started, runs);
  }

  /**
   * Add a history row for a change Chronicle sent, once every module has
   * handled it, with the first failure if any. This world's own writes
   * coming back are not changes and are skipped.
   * @param {object} msg
   * @param {number} started - epoch ms
   * @param {Promise<any>[]} runs - each module's handling
   * @returns {Promise<void>}
   * @private
   */
  async _recordApplied(msg, started, runs) {
    const results = await Promise.allSettled(runs);
    const failed = results.find((r) => r.status === 'rejected');
    if (failed) console.error('Chronicle: Module message handler error', failed.reason);
    const what = describeMessage(msg?.type);
    if (!what) return;
    const id = resourceIdOf(msg);
    await this._history.writesSettled();
    if (this._history.isEcho(id)) return;
    this.recordWorldOutcome(!failed);
    const reason = failed ? (failed.reason?.message || String(failed.reason)) : '';
    this._history.add({
      at: new Date(started).toISOString(),
      direction: 'to_foundry',
      kind: what.kind,
      resourceId: id,
      name: resourceNameOf(msg).slice(0, 200),
      action: what.action,
      call: `ws ${msg.type}`,
      status: failed ? 'failed' : 'ok',
      ok: !failed,
      durationMs: Date.now() - started,
      message: reason.slice(0, 500),
    });
  }

  /**
   * Add an entry to the activity log.
   * @param {string} type - Log type: 'pull', 'push', 'update', 'link', 'unlink', 'connect', 'error'.
   * @param {string} message - Human-readable description.
   * @param {object} [historyEvent] - The row Chronicle's sync history gets
   *   instead of the one the type implies, for entries it reads differently
   *   (a settled conflict).
   */
  logActivity(type, message, historyEvent) {
    const time = Date.now();
    this._activityLog.unshift({
      time,
      type,
      message,
      timeFormatted: new Date(time).toLocaleTimeString(),
    });
    this._history?.add(historyEvent ?? activityToEvent(type, message, time));
    if (this._activityLog.length > this._maxLogEntries) {
      this._activityLog.length = this._maxLogEntries;
    }
  }

  /**
   * Get the activity log entries.
   * @returns {Array<{time: number, type: string, message: string, timeFormatted: string}>}
   */
  getActivityLog() {
    return this._activityLog;
  }

  /**
   * Clear the activity log.
   */
  clearActivityLog() {
    this._activityLog = [];
  }

  /**
   * Idempotent sync-mapping POST.
   *
   * 1. Look up an existing mapping for `(chronicle_type, chronicle_id)`; if
   *    found, return it without a POST.
   * 2. Otherwise POST `/sync/mappings`.
   * 3. If the POST reports a conflict ("already exists"), refetch via
   *    `findMapping` — covers the race window between our GET and POST
   *    where a concurrent client created the mapping — and strip the
   *    absorbed error from the api-client's logged errors.
   * 4. Any other failure propagates.
   *
   * @param {object} payload - `{chronicle_type, chronicle_id, external_system, external_id, sync_direction, sync_metadata?}`
   * @returns {Promise<object|null>}
   */
  async ensureMapping(payload) {
    const ctype = payload?.chronicle_type;
    const cid = payload?.chronicle_id;

    if (ctype && cid) {
      const existing = await this.findMapping(ctype, cid);
      if (existing) return existing;
    }

    try {
      return await this.api.post('/sync/mappings', payload);
    } catch (err) {
      if (this._isMappingConflict(err)) {
        // Absorbed conflict — strip the logged conflict (409, or 400 on older
        // deployments) from the dashboard error log and return the
        // freshly-fetched mapping.
        this.api.dropLastErrorLogEntry?.({
          status: [400, 409],
          path: '/sync/mappings',
          messageIncludes: 'already exists',
        });
        if (ctype && cid) return await this.findMapping(ctype, cid);
        return null;
      }
      throw err;
    }
  }

  /**
   * Detect Chronicle's mapping-already-exists conflict (HTTP 409, or a
   * generic 400 on older deployments). The "already exists" substring is the
   * real discriminator, so unrelated 409s (e.g. optimistic-concurrency
   * conflicts) are NOT absorbed.
   * @param {Error} err
   * @returns {boolean}
   * @private
   */
  _isMappingConflict(err) {
    const msg = err?.message || '';
    if (!/already exists/i.test(msg)) return false;
    return err?.status === 409
      || err?.name === 'ConflictError'
      || /Chronicle API error 40[09]/.test(msg);
  }

  /**
   * Get the sync direction for a given sync type.
   * Returns "both", "pull", "push", or "off".
   * @param {string} syncType - One of: journals, maps, calendar, characters, shops.
   * @returns {string}
   */
  getSyncDirection(syncType) {
    const directions = getSyncDirections();
    return directions[syncType] || 'both';
  }

  /**
   * Check if a sync type allows pulling from Chronicle to Foundry.
   * @param {string} syncType
   * @returns {boolean}
   */
  canPull(syncType) {
    const dir = this.getSyncDirection(syncType);
    return dir === 'both' || dir === 'pull';
  }

  /**
   * Check if a sync type allows pushing from Foundry to Chronicle.
   * @param {string} syncType
   * @returns {boolean}
   */
  canPush(syncType) {
    const dir = this.getSyncDirection(syncType);
    return dir === 'both' || dir === 'push';
  }

  /**
   * Check if auto-sync on change is enabled.
   * @returns {boolean}
   */
  isAutoSync() {
    return getSetting('autoSync') !== false;
  }

  /**
   * What to do with a Foundry change in this part: 'send' it, 'hold' it for
   * "Sync now", or 'drop' it (the part is set to "From Chronicle").
   * @param {string} part
   * @returns {'send'|'hold'|'drop'}
   */
  pushGate(part) {
    return pushGate(this.getSyncDirection(part), this._syncingNow || this.isAutoSync(), part);
  }

  /**
   * What to do with a Chronicle change in this part: 'apply' it, 'hold' it
   * for "Sync now", or 'drop' it (the part is set to "From Foundry").
   * @param {string} part
   * @returns {'apply'|'hold'|'drop'}
   */
  pullGate(part) {
    return pullGate(this.getSyncDirection(part), this._syncingNow || this.isAutoSync(), part);
  }

  /** `pullGate` for a module; one that names no part always applies. */
  pullGateFor(mod) {
    return mod?.syncPart ? this.pullGate(mod.syncPart) : 'apply';
  }

  /** The Foundry changes waiting for "Sync now", oldest first. */
  heldChanges() {
    this._held ??= parseHeld(getSetting('heldChanges'));
    return this._held;
  }

  /** The waiting change for one document, if any. */
  heldFor(key) {
    return this.heldChanges().find((r) => r.key === key) ?? null;
  }

  /**
   * Keep a Foundry change for "Sync now". One document has one entry.
   * @param {{key: string, part: string, kind: string, label?: string, data?: object}} change
   * @param {(before: object, next: object) => object} [merge]
   */
  holdChange(change, merge) {
    this._held = holdChange(this.heldChanges(), change, merge);
    this._saveHeld();
  }

  /**
   * Keep a Foundry change Chronicle could not be reached for, so neither a
   * reload nor the next pull loses it. It is sent again on the next connect,
   * before anything is pulled, and every so often while connected.
   * @param {{key: string, part: string, kind: string, label?: string, data?: object}} change
   * @param {Error} err - why it failed.
   * @param {{merge?: Function, call?: {method: string, path: string}}} [opts] -
   *   `call` names the write, for the Health tab's list of waiting changes.
   * @returns {boolean} false when Chronicle refused it, so sending the same
   *   again would only be refused again.
   */
  keepUnsent(change, err, { merge, call } = {}) {
    if (refusedForGood(err)) return false;
    this.holdChange({ ...change, data: { ...change.data, unsent: true } }, merge);
    if (call) {
      this.api?.queueForRetry?.(call.method, call.path, null, undefined, { run: () => this._sendOneKept(change.key, { rethrow: true }) });
    }
    this._scheduleKept();
    return true;
  }

  /** Try the kept changes again soon: a push has just gone through. */
  sendKept() {
    if (this.heldChanges().some((c) => c.data.unsent)) this._sendKept();
  }

  /** @private */
  _scheduleKept() {
    if (this._keptTimer || !this._started) return;
    this._keptTimer = setTimeout(async () => {
      this._keptTimer = null;
      this._keptPause = Math.min(this._keptPause * 2, KEPT_RETRY_MAX_MS);
      // While disconnected, the connect sends them.
      if (this.api?.state === 'connected') await this._sendKept();
      if (this.heldChanges().some((c) => c.data.unsent)) this._scheduleKept();
      else this._keptPause = KEPT_RETRY_MIN_MS;
    }, this._keptPause);
  }

  /** Send every kept change whose part sends now. Failures stay kept. @private */
  async _sendKept() {
    for (const change of [...this.heldChanges()]) {
      if (!change.data.unsent) continue;
      const gate = this.pushGate(change.part);
      if (gate === 'send') await this._sendOneKept(change.key);
      // The part now only takes from Chronicle.
      else if (gate === 'drop') this.dropHeld(change.key);
    }
  }

  /**
   * @param {string} key
   * @param {{rethrow?: boolean}} [opts]
   * @private
   */
  async _sendOneKept(key, { rethrow = false } = {}) {
    const running = this._sendingKept.get(key) ?? this._runOneKept(key).finally(() => this._sendingKept.delete(key));
    this._sendingKept.set(key, running);
    const err = await running;
    if (err && rethrow) throw err;
  }

  /** @returns {Promise<Error|null>} the failure, if any. @private */
  async _runOneKept(key) {
    const change = this.heldFor(key);
    if (!change || this.pushGate(change.part) !== 'send') return null;
    const mod = this._modules.find((m) => m.heldKinds?.includes(change.kind));
    if (mod?.isSending?.(key)) return null;
    try {
      if (mod) await mod.sendHeld(change);
    } catch (err) {
      // A 403 can be a key blocked for now or a page it may never write, so it
      // gets a few tries: kept for ever, it would hold back Chronicle's text.
      const denied = err?.status === 403 ? (this._deniedKept.get(key) ?? 0) + 1 : 0;
      this._deniedKept.set(key, denied);
      if (!refusedForGood(err) && denied < KEPT_DENIED_MAX) return err;
      this._deniedKept.delete(key);
      console.warn(`Chronicle: refused the kept change to "${change.label}"`, err);
      this.logActivity('error', `"${change.label}" was not sent: Chronicle refused it (${err?.message || 'unknown error'})`);
      this.dropHeld(key);
      return err;
    }
    // A newer change kept while this one was on its way still waits.
    if (this.heldFor(key) === change) this.dropHeld(key);
    return null;
  }

  /**
   * Whether a page of this name may be one a failed create made after all: a
   * create of that kind is kept, and its retry looks for the page and links it.
   */
  isKeptCreate(kind, name) {
    return this.heldChanges().some((c) => c.kind === kind && c.data.unsent && c.label === name);
  }

  /** Forget one part of a waiting change that a newer send has made old. */
  forgetHeld(key, field) {
    const change = this.heldFor(key);
    if (!change || !(field in change.data)) return;
    const { [field]: _old, ...data } = change.data;
    this.holdChange({ ...change, data });
  }

  /** Forget a waiting change (its document is gone, or it was sent). */
  dropHeld(key) {
    const next = dropHeld(this.heldChanges(), key);
    if (next === this._held) return;
    this._held = next;
    this._saveHeld();
  }

  /** How many changes are waiting on each side. Chronicle's count is only what arrived while connected. */
  heldCounts() {
    return { foundry: this.heldChanges().length, chronicle: this._heldIncoming.size };
  }

  /** @private */
  _saveHeld() {
    const json = JSON.stringify(this._held);
    this._heldSave = this._heldSave
      .then(() => setSetting('heldChanges', json))
      .catch((err) => console.warn('Chronicle: could not save the waiting changes', err));
    this._heldChanged();
  }

  /** @private */
  _heldChanged() {
    Hooks.callAll?.('chronicleHeldChanged', this.heldCounts());
  }

  /** @private */
  _noteHeldIncoming(msg) {
    const what = describeMessage(msg?.type);
    if (!what) return;
    const before = this._heldIncoming.size;
    this._heldIncoming.add(`${what.kind}:${resourceIdOf(msg) || msg.type}`);
    if (this._heldIncoming.size !== before) this._heldChanged();
  }

  /**
   * An automatic pass while live sync is off: only the parts that never
   * wait catch up, and nothing about the waiting parts is read or saved.
   * @returns {Promise<boolean>}
   * @private
   */
  async _runWaitingPass() {
    await this.fetchAndCacheMembers().catch(() => {});
    // The campaign's looks and table rules are settings, not synced pages, so
    // a held pull still reads them: Mount must follow the table's rule.
    await this.fetchEffectLooks();
    for (const hook of ['onInitialSync', 'onPostInitialSync']) {
      for (const mod of this._modules) {
        if (typeof mod[hook] !== 'function' || this.pullGateFor(mod) !== 'apply') continue;
        try {
          await mod[hook]();
        } catch (err) {
          console.warn(`Chronicle: ${mod.constructor.name}.${hook} failed`, err);
        }
      }
    }
    return true;
  }

  /**
   * Creature sync switched on while connected: start it now and bring in its
   * pages, as a connect would. Before the first connect there is nothing to
   * do; the connect starts it.
   */
  async startCreatureSync() {
    const mod = this._modules.find((m) => m.feedArea === 'creatures');
    if (!mod || !this.api || !this._initialSyncDone) return;
    await mod.init(this.api);
    if (mod.feedActive?.()) await mod.onInitialSync({ feed: { mode: 'full' } });
  }

  /**
   * "Sync now": send every waiting Foundry change, then bring in Chronicle's.
   * Foundry's go first, with the version each document last saw, so a page
   * changed on both sides goes through the GM's conflict setting. A change
   * that fails stays in the list.
   * @returns {Promise<{sent: number, failed: number, pulled: boolean}>}
   */
  async syncNow() {
    if (this._syncingNow) return { sent: 0, failed: 0, pulled: false };
    this._syncingNow = true;
    let sent = 0;
    let failed = 0;
    try {
      for (const change of [...this.heldChanges()]) {
        const mod = this._modules.find((m) => m.heldKinds?.includes(change.kind));
        try {
          if (mod && this.pushGate(change.part) === 'send') await mod.sendHeld(change);
          // A change no part answers for, or whose part no longer sends, is dropped.
          this.dropHeld(change.key);
          sent += 1;
        } catch (err) {
          failed += 1;
          console.warn(`Chronicle: could not send the waiting change to "${change.label}"`, err);
          this.logActivity('error', `Sync now: "${change.label}" was not sent (${err?.message || 'unknown error'})`);
        }
      }
      await this._heldSave;
      // A pass already running was started before the changes above were sent.
      if (this._syncPass) await this._syncPass.catch(() => {});
      const pulled = (await this._performInitialSync()) !== false;
      this.logActivity('connect', `Sync now: ${sent} sent, ${failed} failed`);
      return { sent, failed, pulled };
    } finally {
      this._syncingNow = false;
      this._heldChanged();
    }
  }

  /**
   * Check if an entity should be excluded from sync based on tag or name rules.
   * @param {object} entity - Entity with name and tags array.
   * @returns {boolean} True if the entity should be excluded.
   */
  isExcludedByRules(entity) {
    // Tag-based exclusion.
    const excludedTags = getExcludedTags();
    if (excludedTags.length > 0 && entity.tags) {
      const entityTags = Array.isArray(entity.tags)
        ? entity.tags.map(t => (typeof t === 'string' ? t : t.name || '').toLowerCase())
        : [];
      const excluded = excludedTags.map(t => t.toLowerCase());
      if (entityTags.some(t => excluded.includes(t))) return true;
    }

    // Name pattern exclusion.
    const namePattern = getSetting('excludedNamePattern');
    if (namePattern && entity.name) {
      if (entity.name.toLowerCase().includes(namePattern.toLowerCase())) return true;
    }

    return false;
  }

  /**
   * Execute a single import plan item from the import wizard.
   * Delegates to the appropriate sync module method based on item type.
   * @param {{ type: string, data: object }} item - Import plan item.
   */
  async runWizardImport(item) {
    switch (item.type) {
      case 'create-tag': {
        await this.api.createTag(item.data);
        break;
      }
      case 'push-journal': {
        const journal = game.journal.get(item.data.journalId);
        if (!journal) throw new Error(`Journal ${item.data.journalId} not found`);
        const journalSync = this._modules.find((m) => m.constructor.name === 'JournalSync');
        if (!journalSync) throw new Error('JournalSync module not loaded');
        await journalSync._handleCreateJournal(journal, {}, game.user.id);
        break;
      }
      case 'push-actor': {
        const actor = game.actors.get(item.data.actorId);
        if (!actor) throw new Error(`Actor ${item.data.actorId} not found`);
        const actorSync = this._modules.find((m) => m.constructor.name === 'ActorSync');
        if (!actorSync) throw new Error('ActorSync module not loaded');
        await actorSync._handleCreateActor(actor, {}, game.user.id);
        break;
      }
      case 'assign-tags': {
        await this.api.bulkAssignTags(item.data);
        break;
      }
      default:
        throw new Error(`Unknown import item type: ${item.type}`);
    }
  }

  /**
   * Look up a sync mapping by Chronicle identity.
   * @param {string} chronicleType
   * @param {string} chronicleId
   * @returns {Promise<object|null>}
   */
  async findMapping(chronicleType, chronicleId) {
    try {
      return await this.api.get(
        `/sync/lookup?chronicle_type=${encodeURIComponent(chronicleType)}&chronicle_id=${encodeURIComponent(chronicleId)}`
      );
    } catch {
      // A 404 here is the expected "no mapping yet" response — the caller
      // (ensureMapping) creates the mapping next. api-client.fetch logs every
      // non-OK response before throwing, so scrub this benign 404 from the
      // dashboard "Recent sync errors" log (and roll back restErrorCount). A
      // real 500/network error won't match the criteria, so it still surfaces.
      this.api.dropLastErrorLogEntry?.({
        status: 404,
        path: /\/sync\/lookup/,
        messageIncludes: 'sync mapping not found',
      });
      return null;
    }
  }

  /**
   * Look up a sync mapping by Foundry document ID.
   * @param {string} externalId - Foundry document ID.
   * @returns {Promise<object|null>}
   */
  async findMappingByExternal(externalId) {
    try {
      return await this.api.get(
        `/sync/lookup?external_system=foundry&external_id=${encodeURIComponent(externalId)}`
      );
    } catch {
      // Benign "no mapping yet" 404 — scrub it from the dashboard error log
      // (see findMapping above for rationale).
      this.api.dropLastErrorLogEntry?.({
        status: 404,
        path: /\/sync\/lookup/,
        messageIncludes: 'sync mapping not found',
      });
      return null;
    }
  }
}
