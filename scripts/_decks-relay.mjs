/**
 * The Satchel's Cards tab relay, as pure decisions.
 *
 * Players hold no API key, so their tab asks the active GM's client over the
 * module socket, and the GM's client calls Chronicle as the asker's own
 * member (`?user=`). The same rules as the trackers relay:
 *
 *  - who is asking comes from the Foundry user id the socket layer gives the
 *    listener, never from the payload;
 *  - the member is the one that user is matched to in `userMappings`;
 *  - only a player's moves (turn, peek, show, play) and a draw are relayed, with
 *    ids checked before they reach a path;
 *  - the answer is rebuilt from what the tab draws and travels sealed to the
 *    asking client's one-off key; a change notice carries no data.
 *
 * Chronicle checks every move again for that member. tools/test-decks-relay.mjs
 * pins these.
 */

import { chronicleUserFor } from './_stash-relay.mjs';
import { isPublicJwk } from './_stash-crypto.mjs';
import { cleanFace, cleanHand, cleanLook, isDeckId } from './_deck-view.mjs';

/** Module-socket message types, all under the module channel. */
export const DECKS_MSG = Object.freeze({
  ASK: 'decks:ask',
  REPLY: 'decks:reply',
  CHANGED: 'decks:changed',
});

/** Chronicle's live message that someone's view of the decks changed. */
export const DECKS_WS = 'decks.changed';

/**
 * The moves a player's client may ask the GM's client to make. A discard is
 * offered only on a deck that allows it, and so is a peek at a face-down
 * card; Chronicle checks both again.
 */
export const PLAYER_VERBS = Object.freeze(['turn', 'peek', 'show', 'play', 'discard']);

const REQUEST_ID = /^[A-Za-z0-9]{8,32}$/;

/** @param {any} msg @returns {boolean} */
export function isDecksMessage(msg) {
  return !!msg && typeof msg === 'object' && typeof msg.type === 'string' && msg.type.startsWith('decks:');
}

/** Whether a string can be a request id from `PendingRequests`. */
export function isRequestId(v) {
  return typeof v === 'string' && REQUEST_ID.test(v);
}

const as = (member) => `?user=${encodeURIComponent(member)}`;

/**
 * The call a player's ask turns into, or null when the ask is malformed.
 * @param {{op?: any, deckId?: any, copyId?: any, verb?: any, heroId?: any, pick?: any, askKey?: any}} data
 * @param {string} member
 * @returns {{method: 'get'|'post', path: string, body?: object}|null}
 */
export function deckCall(data, member) {
  switch (data?.op) {
    case 'hand':
      return { method: 'get', path: `/decks/hand${as(member)}` };
    case 'move':
      if (!PLAYER_VERBS.includes(data.verb) || !isDeckId(data.deckId) || !isDeckId(data.copyId)) return null;
      return { method: 'post', path: `/decks/${data.deckId}/copies/${data.copyId}/${data.verb}${as(member)}`, body: {} };
    case 'draw':
      if (!isDeckId(data.deckId) || !isDeckId(data.heroId)) return null;
      // Picking from an ask that offers a few cards names a place, never a card.
      if (data.pick !== undefined && data.pick !== null) {
        if (!Number.isInteger(data.pick) || data.pick < 1 || data.pick > 5 || !isDeckId(data.askKey)) return null;
        return { method: 'post', path: `/decks/${data.deckId}/draw${as(member)}`, body: { heroId: data.heroId, pick: data.pick, askKey: data.askKey } };
      }
      return { method: 'post', path: `/decks/${data.deckId}/draw${as(member)}`, body: { heroId: data.heroId } };
    default:
      return null;
  }
}

/**
 * Whether the GM's client answers a player's ask, and with which call.
 * @param {object} data
 * @param {{senderId: string, senderIsGM: boolean, mappings: Object<string,string>}} who
 * @returns {{ok: true, member: string, call: object}|{ok: false, code: string}}
 */
export function planDeckAsk(data, { senderId, senderIsGM, mappings }) {
  if (!isRequestId(data?.requestId) || !isPublicJwk(data?.publicKey)) return { ok: false, code: 'bad_request' };
  if (!senderId || senderIsGM) return { ok: false, code: 'not_player' };
  const member = chronicleUserFor(mappings, senderId);
  if (!member) return { ok: false, code: 'no_mapping' };
  const call = deckCall(data, member);
  // The asker can be answered, so a malformed move is told rather than dropped.
  if (!call) return { ok: false, code: 'bad_move' };
  return { ok: true, member, call };
}

/**
 * The error code a failed call is answered with. Chronicle's own sentence
 * for a refused move (409, 422) is kept, short, so the player is told why.
 * @param {any} err
 * @returns {{code: string, message?: string}}
 */
export function deckErrorFrom(err) {
  const status = Number(err?.status);
  if (status === 403) return { code: 'refused' };
  if (status === 404) return { code: 'missing' };
  if (status === 409 || status === 422) {
    // A 409 carries Chronicle's sentence as the message; a 422 as serverMessage.
    const raw = typeof err?.serverMessage === 'string' ? err.serverMessage
      : status === 409 && typeof err?.data?.message === 'string' ? err.data.message : '';
    const message = raw.slice(0, 200);
    return message ? { code: 'conflict', message } : { code: 'conflict' };
  }
  return { code: 'unreachable' };
}

/**
 * The sealed body the GM's client sends back.
 * @param {'hand'|'move'|'draw'} op
 * @param {{body?: any, error?: any}} result
 * @param {string} [verb] - the move made, when op is 'move'
 */
export function deckReply(op, { body, error }, verb = '') {
  if (error) return { ok: false, error: deckErrorFrom(error) };
  if (op === 'hand') return { ok: true, hand: cleanHand(body) };
  // Only a peek's answer carries a face, with the look that names its kind;
  // every other move is read again.
  if (verb === 'peek') return { ok: true, face: cleanFace(body?.face), look: cleanLook(body?.look) };
  return { ok: true };
}

/**
 * A reply as the player's client takes it: rebuilt again, so a reply from a
 * client that is not trusted cannot put anything else on screen.
 * @param {any} reply
 */
export function readDeckReply(reply) {
  if (reply?.ok === true) {
    if (reply.hand) return { ok: true, hand: cleanHand(reply.hand) };
    const face = cleanFace(reply.face);
    return face ? { ok: true, face, look: cleanLook(reply.look) } : { ok: true };
  }
  const code = typeof reply?.error?.code === 'string' ? reply.error.code.slice(0, 40) : 'unreachable';
  const message = typeof reply?.error?.message === 'string' ? reply.error.message.slice(0, 200) : '';
  return { ok: false, error: message ? { code, message } : { code } };
}
