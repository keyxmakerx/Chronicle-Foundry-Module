/**
 * Chronicle Sync - Card decks relay
 *
 * Chronicle's card decks reach the Satchel's Cards tab through the active
 * GM's client, since a player holds no API key. The tab asks over the module
 * socket (`decks:ask`, with an op of hand, move or draw) with a one-off public
 * key; the GM's client calls Chronicle as the member the sender is matched to
 * and answers sealed to that key. When Chronicle says the decks changed
 * (`decks.changed`) the GM's client knocks every client with no data
 * (`decks:changed`), and an open tab asks again. A played card's effect on a
 * hero is Chronicle's to apply; the sheet change arrives through the normal
 * actor sync. Nothing here writes a Foundry document. The rules are in
 * _decks-relay.mjs.
 */

import { MODULE_ID } from './constants.mjs';
import { getUserMappings } from './settings.mjs';
import { PendingRequests, isAnsweringGM } from './_stash-relay.mjs';
import { decryptReply, encryptReply, generateRequestKeys } from './_stash-crypto.mjs';
import { makeAskLimiter } from './_quest-relay.mjs';
import {
  DECKS_MSG, DECKS_WS, deckReply, isDecksMessage, isRequestId, planDeckAsk, readDeckReply,
} from './_decks-relay.mjs';

const CHANNEL = `module.${MODULE_ID}`;

/** Hook fired on this client when the decks may have changed. */
export const DECKS_CHANGED_HOOK = 'chronicleDecksChanged';

/** Each request spends the GM's key and rate budget; a looping client is cut off. */
const askLimit = makeAskLimiter();

const pending = new PendingRequests({ timeoutMs: 10000 });

/** Player side: each waiting request's private key, by request id. */
const keys = new Map();

/** @type {DecksRelay|null} */
let instance = null;

function isActiveGM() {
  return isAnsweringGM(game.user, game.users?.activeGM);
}

/**
 * A player's ask, answered through the active GM's client.
 * @param {{op: 'hand'|'move'|'draw', deckId?: string, copyId?: string, verb?: string, heroId?: string, pick?: number, askKey?: string}} ask
 * @returns {Promise<{ok: true, hand?: object, face?: object, look?: object}|{ok: false, error: {code: string, message?: string}}>}
 */
export async function askDecks(ask) {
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
  game.socket.emit(CHANNEL, {
    type: DECKS_MSG.ASK, requestId: id, publicKey: pair.publicJwk,
    op: ask.op, deckId: ask.deckId, copyId: ask.copyId, verb: ask.verb, heroId: ask.heroId,
    pick: ask.pick, askKey: ask.askKey,
  });
  return readDeckReply(await promise);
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
 * from the active GM, every player's client that the decks changed, and
 * answers players' asks.
 */
export class DecksRelay {
  constructor() {
    /** @type {import('./api-client.mjs').ChronicleAPI|null} */
    this._api = null;
    instance = this;
  }

  /** @param {import('./api-client.mjs').ChronicleAPI} api */
  async init(api) {
    this._api = api;
    // Views read before the key was ready (the card hand at ready) read again now.
    Hooks.callAll(DECKS_CHANGED_HOOK);
    if (isActiveGM()) game.socket.emit(CHANNEL, { type: DECKS_MSG.CHANGED });
  }

  destroy() {
    if (instance === this) instance = null;
  }

  /** @param {object} msg - a Chronicle WebSocket message */
  onMessage(msg) {
    if (msg?.type !== DECKS_WS) return;
    Hooks.callAll(DECKS_CHANGED_HOOK);
    if (isActiveGM()) game.socket.emit(CHANNEL, { type: DECKS_MSG.CHANGED });
  }

  /**
   * A player's client asks.
   * @param {object} data
   * @param {string} senderId - Foundry user id from the socket layer
   */
  async handleAsk(data, senderId) {
    if (!isActiveGM() || !askLimit(senderId)) return;
    const plan = planDeckAsk(data, {
      senderId, senderIsGM: game.users.get(senderId)?.isGM === true, mappings: getUserMappings(),
    });
    if (!plan.ok && plan.code === 'bad_request') return;
    let body;
    if (!plan.ok) body = { ok: false, error: { code: plan.code } };
    else if (!this._api) body = { ok: false, error: { code: 'gm_not_ready' } };
    else {
      const { method, path, body: payload } = plan.call;
      let result;
      try {
        result = { body: method === 'get' ? await this._api.get(path) : await this._api.post(path, payload) };
      } catch (err) {
        if ([403, 404, 409, 422].includes(err?.status)) this._api.dropLastErrorLogEntry?.({ path, status: err.status });
        result = { error: err };
      }
      body = deckReply(data.op, result, data.op === 'move' ? data.verb : '');
    }
    try {
      const envelope = await encryptReply(data.publicKey, body);
      game.socket.emit(CHANNEL, { type: DECKS_MSG.REPLY, requestId: data.requestId, toUserId: senderId, envelope }, { recipients: [senderId] });
    } catch (err) {
      console.warn('Chronicle: could not seal a card decks answer', err?.message);
    }
  }
}

/**
 * Listen on the module socket. Called once at ready on every client; the
 * second argument Foundry gives a socket listener is the sender's user id.
 */
export function registerDecks() {
  game.socket.on(CHANNEL, (data, senderId) => {
    if (!isDecksMessage(data)) return;
    // Notices and answers count only from a GM, so a player cannot forge one.
    const fromGM = game.users.get(senderId)?.isGM === true;
    switch (data.type) {
      case DECKS_MSG.ASK:
        if (isActiveGM()) instance?.handleAsk(data, senderId);
        break;
      case DECKS_MSG.CHANGED:
        if (fromGM) Hooks.callAll(DECKS_CHANGED_HOOK);
        break;
      case DECKS_MSG.REPLY:
        if (fromGM && data.toUserId === game.user.id) settleSealed(data);
        break;
    }
  });
}
