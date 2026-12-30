/**
 * Letters one hero holds, as pure decisions.
 *
 * A letter is a Chronicle page the Director hands to one hero. Which letters
 * are out, and who has them, is one world setting every client can read, so
 * it holds the outside of the letter only: never its words, its page's name,
 * or the page's id. `page` is a keyed hash of the id, since a synced page's
 * journal carries its id on every client. The words go from the GM's client to the asking client alone,
 * sealed, each time the letter is opened. tools/test-letter.mjs pins these rules.
 */

import { cleanText } from './_montage.mjs';
import { isPublicJwk } from './_stash-crypto.mjs';

export const LETTER_MSG = Object.freeze({
  READ: 'letter:read', PASS: 'letter:pass', SHOW: 'letter:show', REPLY: 'letter:reply',
});

export const MAX_LETTERS = 30;
export const MAX_OUTSIDE = 120;
/** A page past this is a book, not a letter, and too big for one message. */
export const MAX_LETTER_CHARS = 60000;

const ID_RE = /^[A-Za-z0-9-]{1,64}$/;
const isId = (v) => typeof v === 'string' && ID_RE.test(v);

/** The letters that are out, junk left aside. */
export function lettersIn(state) {
  return (Array.isArray(state?.list) ? state.list : [])
    .filter((l) => l && isId(l.id) && isId(l.page) && isId(l.holder))
    .map((l) => ({ id: l.id, page: l.page, holder: l.holder, outside: cleanText(l.outside, MAX_OUTSIDE), shown: l.shown === true }));
}

const stateOf = (list) => ({ v: 1, list });

/** Hands a page to a hero. A page already out moves to them instead. */
export function hand(state, { id, page, holder, outside }) {
  if (!isId(id) || !isId(page) || !isId(holder)) return null;
  const list = lettersIn(state).filter((l) => l.page !== page);
  if (list.length >= MAX_LETTERS) return null;
  return stateOf([...list, { id, page, holder, outside: cleanText(outside, MAX_OUTSIDE), shown: false }]);
}

export function pass(state, id, holder) {
  const list = lettersIn(state);
  const l = list.find((x) => x.id === id);
  if (!l || !isId(holder) || l.holder === holder) return null;
  return stateOf(list.map((x) => (x === l ? { ...x, holder } : x)));
}

export function show(state, id) {
  const list = lettersIn(state);
  const l = list.find((x) => x.id === id);
  if (!l || l.shown) return null;
  return stateOf(list.map((x) => (x === l ? { ...x, shown: true } : x)));
}

export function takeBack(state, id) {
  const list = lettersIn(state);
  const next = list.filter((x) => x.id !== id);
  return next.length === list.length ? null : stateOf(next);
}

/**
 * Whether a player may do what a message asks, from the letters as they are
 * now. `holds(actorId)` answers for the message's sender, which the socket
 * layer names; nothing in the message says who is asking.
 * @returns {{letter: object, to?: string}|null}
 */
export function allowed(msg, state, { holds, inParty }) {
  const letter = lettersIn(state).find((l) => l.id === msg?.id);
  if (!letter) return null;
  const mine = holds(letter.holder);
  if (msg.type === LETTER_MSG.READ) return mine || letter.shown ? { letter } : null;
  if (!mine) return null;
  if (msg.type === LETTER_MSG.SHOW) return { letter };
  if (msg.type === LETTER_MSG.PASS) return isId(msg.to) && inParty(msg.to) ? { letter, to: msg.to } : null;
  return null;
}

/** A read request rebuilt from known fields, or null. */
export function readRequest(msg) {
  if (!isId(msg?.id) || !isId(msg?.requestId) || !isPublicJwk(msg?.publicKey)) return null;
  const { kty, crv, x, y } = msg.publicKey;
  return { id: msg.id, requestId: msg.requestId, publicKey: { kty, crv, x, y } };
}

/**
 * What changed between two states, for the notes people see.
 * @returns {{given: object[], passed: object[], shown: object[], gone: string[]}}
 */
export function changes(before, after) {
  const was = new Map(lettersIn(before).map((l) => [l.id, l]));
  const now = lettersIn(after);
  const ids = new Set(now.map((l) => l.id));
  return {
    given: now.filter((l) => !was.has(l.id)),
    passed: now.filter((l) => was.has(l.id) && was.get(l.id).holder !== l.holder),
    shown: now.filter((l) => l.shown && was.has(l.id) && !was.get(l.id).shown),
    gone: [...was.keys()].filter((id) => !ids.has(id)),
  };
}
