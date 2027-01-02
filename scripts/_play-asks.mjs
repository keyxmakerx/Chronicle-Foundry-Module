/**
 * Chronicle Sync - asking the Director to allow an ability (pure)
 *
 * When something stops a hero's ability, its player asks and the Director
 * answers from their own screen. These check what crosses the socket: an ask
 * counts only from somebody who plays that hero, and an answer only from a
 * Director, for the ask that is still open.
 */

export const PLAY_ASK = 'play:ask';
export const PLAY_ANSWER = 'play:answer';
export const PLAY_TAKEN_BACK = 'play:back';

/** What can stop an ability, as `playChecks` names it. */
const WHYS = new Set(['NotYourTurn', 'ActionGone', 'TriggerGone', 'CantPay', 'StateForbids', 'TooFar', 'NoLine']);
/** Open asks kept for one player; an older one gives way. */
const MOST = 3;

const id = (v) => (typeof v === 'string' && /^[\w.-]{1,200}$/.test(v) ? v : '');

/**
 * A player's ask, or null when it isn't one the Director should see.
 * @param {object} msg
 * @param {string} senderId  from the socket, never from the message
 * @param {(senderId: string, itemUuid: string) => {name: string, ability: string}|null} known
 *   the ability in this world, null unless it is a hero's and the sender plays them
 */
export function readAsk(msg, senderId, known) {
  const ask = id(msg?.askId);
  const item = id(msg?.item);
  if (msg?.type !== PLAY_ASK || !ask || !item || !WHYS.has(msg.why)) return null;
  const here = known(senderId, item);
  return here ? { id: ask, from: senderId, item, why: msg.why, ...here } : null;
}

/** The list with one more ask: the same ability asked twice is one line. */
export function addAsk(list, ask) {
  const rest = list.filter((a) => a.from !== ask.from || (a.id !== ask.id && a.item !== ask.item));
  const own = rest.filter((a) => a.from === ask.from);
  const drop = own.length >= MOST ? own[0] : null;
  return [...rest.filter((a) => a !== drop), ask];
}

/** The list without one ask, which only its own asker takes back. */
export function dropAsk(list, askId, from) {
  return list.filter((a) => a.id !== askId || (from !== undefined && a.from !== from));
}

/**
 * A Director's answer to the ask open here, or null.
 * @returns {boolean|null}  whether it is allowed
 */
export function readAnswer(msg, { fromGM, userId, askId }) {
  if (msg?.type !== PLAY_ANSWER || !fromGM || msg.toUserId !== userId || !askId || msg.askId !== askId) return null;
  return msg.yes === true;
}
