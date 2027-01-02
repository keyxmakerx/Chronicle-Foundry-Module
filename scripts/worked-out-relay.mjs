/**
 * Chronicle Sync - what the party has worked out, for the player's own screen
 *
 * A player's client asks the active GM's for the lines Chronicle shows that
 * player, keeps them in memory only and asks again whenever it is told they
 * may differ. Nothing is written to a setting, a flag or the chat. The rules
 * are in _worked-out-relay.mjs.
 */

import { MODULE_ID } from './constants.mjs';
import { getSetting, getUserMappings } from './settings.mjs';
import { log } from './logger.mjs';
import { PendingRequests, isAnsweringGM } from './_stash-relay.mjs';
import { decryptReply, encryptReply, generateRequestKeys } from './_stash-crypto.mjs';
import { makeAskLimiter } from './_quest-relay.mjs';
import { isRequestId } from './_trackers-relay.mjs';
import { WORKED_OUT_MSG, afterReply, askAgainAfter, isWorkedOutMessage, planWorkedOutAsk, workedOutReply } from './_worked-out-relay.mjs';

const CHANNEL = `module.${MODULE_ID}`;
/** Fired on a player's client when the lines it holds have changed. */
export const WORKED_OUT_HOOK = 'chronicleWorkedOutChanged';
/** How long page edits settle before every player asks again. */
const SOON_MS = 5000;

/** An open panel reads again this often: Chronicle says nothing when a player's role changes. */
const WATCH_MS = 3 * 60 * 1000;

const askLimit = makeAskLimiter();
const pending = new PendingRequests({ timeoutMs: 10000 });
/** Each waiting request's private key, by request id. */
const keys = new Map();
/** @type {WorkedOutRelay|null} */
let instance = null;
/** What Chronicle shows this player, as last told. */
let held = [];
let asking = false;
let again = false;

const isActiveGM = () => isAnsweringGM(game.user, game.users?.activeGM);

/** The groups this player may read now. */
export const workedOut = () => held;

async function askOnce() {
  const pair = await generateRequestKeys();
  const { id, promise } = pending.create();
  keys.set(id, pair.privateKey);
  try {
    // The GM's client takes the asker from the socket layer, so no id is sent.
    game.socket.emit(CHANNEL, { type: WORKED_OUT_MSG.LIST, requestId: id, publicKey: pair.publicJwk });
    return await promise;
  } finally {
    keys.delete(id);
  }
}

/** Ask again; a change heard meanwhile asks once more after it. */
async function refresh() {
  if (game.user.isGM || !game.users.activeGM || !getSetting('campaignId')) return;
  if (asking) { again = true; return; }
  asking = true;
  try {
    do {
      again = false;
      const next = afterReply(held, await askOnce());
      if (JSON.stringify(next) !== JSON.stringify(held)) {
        held = next;
        Hooks.callAll(WORKED_OUT_HOOK);
      }
    } while (again);
  } catch (err) {
    log.debug('What the party has worked out could not be read', err);
  } finally {
    asking = false;
  }
}

/** Read now and keep reading while a panel is open. @returns {() => void} stops it */
export function watchWorkedOut() {
  refresh();
  const timer = setInterval(refresh, WATCH_MS);
  return () => clearInterval(timer);
}

function settleSealed(data) {
  const key = isRequestId(data.requestId) ? keys.get(data.requestId) : null;
  if (!key) return;
  decryptReply(key, data.envelope).then(
    (body) => pending.settle(data.requestId, body && typeof body === 'object' ? body : { ok: false }),
    () => pending.settle(data.requestId, { ok: false }),
  );
}

/** The GM side, a SyncManager module. */
export class WorkedOutRelay {
  constructor() {
    this._api = null;
    this._timer = null;
    instance = this;
  }

  /** @param {import('./api-client.mjs').ChronicleAPI} api */
  async init(api) {
    this._api = api;
    // Players who asked before this client could answer ask once more.
    this._knock();
  }

  destroy() {
    clearTimeout(this._timer);
    if (instance === this) instance = null;
  }

  _knock() {
    clearTimeout(this._timer);
    this._timer = null;
    if (isActiveGM()) game.socket.emit(CHANNEL, { type: WORKED_OUT_MSG.CHANGED });
  }

  /** @param {object} msg - a Chronicle WebSocket message */
  onMessage(msg) {
    const when = askAgainAfter(msg?.type);
    if (when === 'now') this._knock();
    else if (when === 'soon') this._timer ??= setTimeout(() => this._knock(), SOON_MS);
  }

  /**
   * A player's client asks.
   * @param {object} data
   * @param {string} senderId - Foundry user id from the socket layer
   */
  async handleList(data, senderId) {
    if (!isActiveGM() || !askLimit(senderId)) return;
    const plan = planWorkedOutAsk(data, {
      senderId, senderIsGM: game.users.get(senderId)?.isGM === true, mappings: getUserMappings(),
    });
    if (!plan.ok && plan.code === 'bad_request') return;
    let body;
    if (!plan.ok) body = { ok: false, gone: true };
    else if (!this._api) body = { ok: false, gone: false };
    else {
      let read;
      try {
        read = { body: await this._api.get(plan.path) };
      } catch (err) {
        // Off, or a Chronicle without the route: an ordinary answer, not a fault to list.
        if (err?.status === 404 || err?.status === 403) this._api.dropLastErrorLogEntry?.({ path: plan.path, status: err.status });
        read = { error: err };
      }
      body = workedOutReply(read);
    }
    try {
      const envelope = await encryptReply(data.publicKey, body);
      game.socket.emit(CHANNEL, { type: WORKED_OUT_MSG.LIST_REPLY, requestId: data.requestId, toUserId: senderId, envelope }, { recipients: [senderId] });
    } catch (err) {
      console.warn('Chronicle: could not seal what a player has worked out', err?.message);
    }
  }
}

/** Listen on the module socket and read once. Called once at ready on every client. */
export function registerWorkedOut() {
  game.socket.on(CHANNEL, (data, senderId) => {
    if (!isWorkedOutMessage(data)) return;
    // Notices and answers count only from a GM, so a player cannot forge one.
    const fromGM = game.users.get(senderId)?.isGM === true;
    if (data.type === WORKED_OUT_MSG.LIST) instance?.handleList(data, senderId);
    else if (!fromGM) return;
    else if (data.type === WORKED_OUT_MSG.CHANGED) refresh();
    else if (data.toUserId === game.user.id) settleSealed(data);
  });
  Hooks.on('userConnected', (user, connected) => { if (connected && user?.isGM) refresh(); });
  refresh();
}
