/**
 * The Satchel's Trackers tab relay, as pure decisions.
 *
 * Players hold no API key, so their tab asks the active GM's client over the
 * module socket and the GM's client reads Chronicle's board for the asker's
 * own member. As with cut scenes and Stashes:
 *
 *  - who is asking comes from the Foundry user id the socket layer gives the
 *    listener, never from the payload;
 *  - the member read is the one that user is matched to in `userMappings`,
 *    so a request cannot name another member;
 *  - the answer is rebuilt from the fields the tab draws, with nothing that
 *    is the Director's alone, and travels sealed to the asking client's
 *    one-off key (_stash-crypto.mjs);
 *  - a change notice carries no data at all.
 *
 * tools/test-trackers-relay.mjs pins these.
 */

import { chronicleUserFor } from './_stash-relay.mjs';
import { isPublicJwk } from './_stash-crypto.mjs';
import { playerBoard } from './_tracker-view.mjs';

/** Module-socket message types, all under the module channel. */
export const TRACKERS_MSG = Object.freeze({
  LIST: 'trackers:list',
  LIST_REPLY: 'trackers:list-reply',
  CHANGED: 'trackers:changed',
});

/** Chronicle's live message that some tracker changed. */
export const TRACKERS_WS = 'trackers.changed';

/** Live messages after which a board may read differently: a layout may keep the trackers. */
export const BOARD_MAY_CHANGE = Object.freeze([TRACKERS_WS, 'entity_type.updated']);

/** The Director's whole board. */
export const BOARD_PATH = '/trackers/board';

const REQUEST_ID = /^[A-Za-z0-9]{8,32}$/;

/** @param {any} msg @returns {boolean} */
export function isTrackersMessage(msg) {
  return !!msg && typeof msg === 'object' && typeof msg.type === 'string' && msg.type.startsWith('trackers:');
}

/** Whether a string can be a request id from `PendingRequests`. */
export function isRequestId(id) {
  return typeof id === 'string' && REQUEST_ID.test(id);
}

/**
 * The sync API path for what one member may see.
 * @param {string} member - Chronicle member id
 */
export function memberBoardPath(member) {
  return `${BOARD_PATH}?user=${encodeURIComponent(member)}`;
}

/**
 * Whether the GM's client answers a player's request, and for which member.
 * A GM asks Chronicle directly (Table tools), so a GM sender is refused.
 * @param {{requestId?: any, publicKey?: any}} data
 * @param {{senderId: string, senderIsGM: boolean, mappings: Object<string,string>}} who
 * @returns {{ok: true, member: string, path: string}|{ok: false, code: string}}
 */
export function planBoardAsk(data, { senderId, senderIsGM, mappings }) {
  if (!isRequestId(data?.requestId) || !isPublicJwk(data?.publicKey)) return { ok: false, code: 'bad_request' };
  if (!senderId || senderIsGM) return { ok: false, code: 'not_player' };
  const member = chronicleUserFor(mappings, senderId);
  if (!member) return { ok: false, code: 'no_mapping' };
  return { ok: true, member, path: memberBoardPath(member) };
}

/**
 * The error code a failed board read is answered with.
 * @param {any} err
 * @returns {{code: string}}
 */
export function boardErrorFrom(err) {
  const status = Number(err?.status);
  if (status === 403) return { code: 'off' };
  if (status === 404) return { code: 'missing' };
  return { code: 'unreachable' };
}

/**
 * The sealed body the GM's client sends back for a board read.
 * @param {{body?: any, error?: any}} read
 */
export function boardReply({ body, error }) {
  if (error) return { ok: false, error: boardErrorFrom(error) };
  return { ok: true, data: playerBoard(body).data };
}

/**
 * A reply as the player's client takes it: the board rebuilt again, so a
 * reply from a client that is not trusted cannot put anything else on screen.
 * @param {any} reply
 * @returns {{ok: true, data: object[]}|{ok: false, error: {code: string}}}
 */
export function readReply(reply) {
  if (reply?.ok === true) return { ok: true, data: playerBoard({ data: reply.data }).data };
  const code = typeof reply?.error?.code === 'string' ? reply.error.code : 'unreachable';
  return { ok: false, error: { code: code.slice(0, 40) } };
}
