/**
 * Chronicle Sync - Trackers relay
 *
 * Chronicle's page trackers reach the Satchel's Trackers tab through the
 * active GM's client, since a player holds no API key. The tab asks over the
 * module socket (`trackers:list`) with a one-off public key; the GM's client
 * reads `GET /trackers/board?user=` for the member the sender is matched to
 * and answers sealed to that key. When Chronicle says a tracker changed
 * (`trackers.changed`) the GM's client knocks every client with no data
 * (`trackers:changed`), and an open tab asks again. Nothing is written to a
 * Foundry document. The rules are in _trackers-relay.mjs.
 */

import { MODULE_ID } from './constants.mjs';
import { getUserMappings } from './settings.mjs';
import { PendingRequests, isAnsweringGM } from './_stash-relay.mjs';
import { decryptReply, encryptReply, generateRequestKeys } from './_stash-crypto.mjs';
import { makeAskLimiter } from './_quest-relay.mjs';
import {
  TRACKERS_MSG, BOARD_MAY_CHANGE, boardReply, isRequestId, isTrackersMessage, planBoardAsk, readReply,
} from './_trackers-relay.mjs';

const CHANNEL = `module.${MODULE_ID}`;

/** Hook fired on this client when the trackers may have changed. */
export const TRACKERS_CHANGED_HOOK = 'chronicleTrackersChanged';

/** Each request spends the GM's key and rate budget; a looping client is cut off. */
const askLimit = makeAskLimiter();

const pending = new PendingRequests({ timeoutMs: 10000 });

/** Player side: each waiting request's private key, by request id. */
const keys = new Map();

/** @type {TrackersRelay|null} */
let instance = null;

function isActiveGM() {
  return isAnsweringGM(game.user, game.users?.activeGM);
}

/**
 * A player's board: Chronicle's, through the active GM's client.
 * @returns {Promise<{ok: true, data: object[]}|{ok: false, error: {code: string}}>}
 */
export async function askTrackers() {
  if (!game.users.activeGM) return { ok: false, error: { code: 'no_gm' } };
  let pair;
  try {
    pair = await generateRequestKeys();
  } catch {
    return { ok: false, error: { code: 'unreachable' } };
  }
  const { id, promise } = pending.create();
  keys.set(id, pair.privateKey);
  promise.then(() => keys.delete(id));
  // No user id goes in the payload: the GM's client takes the asker from the
  // socket layer and seals the answer to this key alone.
  game.socket.emit(CHANNEL, { type: TRACKERS_MSG.LIST, requestId: id, publicKey: pair.publicJwk });
  return readReply(await promise);
}

function settleSealed(data) {
  const key = isRequestId(data.requestId) ? keys.get(data.requestId) : null;
  if (!key) return;
  decryptReply(key, data.envelope).then(
    (body) => pending.settle(data.requestId, body && typeof body === 'object' ? body : { ok: false }),
    () => pending.settle(data.requestId, { ok: false, error: { code: 'unreachable' } }),
  );
}

/**
 * The GM side, a SyncManager module: tells this client's own windows and,
 * from the active GM, every player's client that trackers changed, and
 * answers players' asks.
 */
export class TrackersRelay {
  constructor() {
    /** @type {import('./api-client.mjs').ChronicleAPI|null} */
    this._api = null;
    instance = this;
  }

  /** @param {import('./api-client.mjs').ChronicleAPI} api */
  async init(api) {
    this._api = api;
  }

  destroy() {
    if (instance === this) instance = null;
  }

  /** @param {object} msg - a Chronicle WebSocket message */
  onMessage(msg) {
    if (!BOARD_MAY_CHANGE.includes(msg?.type)) return;
    Hooks.callAll(TRACKERS_CHANGED_HOOK);
    if (isActiveGM()) game.socket.emit(CHANNEL, { type: TRACKERS_MSG.CHANGED });
  }

  /**
   * A player's client asks for its board.
   * @param {object} data
   * @param {string} senderId - Foundry user id from the socket layer
   */
  async handleList(data, senderId) {
    if (!isActiveGM() || !askLimit(senderId)) return;
    const plan = planBoardAsk(data, {
      senderId, senderIsGM: game.users.get(senderId)?.isGM === true, mappings: getUserMappings(),
    });
    if (!plan.ok && plan.code === 'bad_request') return;
    let body;
    if (!plan.ok) body = { ok: false, error: { code: plan.code } };
    else if (!this._api) body = { ok: false, error: { code: 'gm_not_ready' } };
    else {
      let read;
      try {
        read = { body: await this._api.get(plan.path) };
      } catch (err) {
        if (err?.status === 404 || err?.status === 403) this._api.dropLastErrorLogEntry?.({ path: plan.path, status: err.status });
        read = { error: err };
      }
      body = boardReply(read);
    }
    try {
      const envelope = await encryptReply(data.publicKey, body);
      game.socket.emit(CHANNEL, { type: TRACKERS_MSG.LIST_REPLY, requestId: data.requestId, toUserId: senderId, envelope }, { recipients: [senderId] });
    } catch (err) {
      console.warn('Chronicle: could not seal a trackers answer', err?.message);
    }
  }
}

/**
 * Listen on the module socket. Called once at ready on every client; the
 * second argument Foundry gives a socket listener is the sender's user id.
 */
export function registerTrackers() {
  game.socket.on(CHANNEL, (data, senderId) => {
    if (!isTrackersMessage(data)) return;
    // Notices and answers count only from a GM, so a player cannot forge one.
    const fromGM = game.users.get(senderId)?.isGM === true;
    switch (data.type) {
      case TRACKERS_MSG.LIST:
        if (isActiveGM()) instance?.handleList(data, senderId);
        break;
      case TRACKERS_MSG.CHANGED:
        if (fromGM) Hooks.callAll(TRACKERS_CHANGED_HOOK);
        break;
      case TRACKERS_MSG.LIST_REPLY:
        if (fromGM && data.toUserId === game.user.id) settleSealed(data);
        break;
    }
  });
}
