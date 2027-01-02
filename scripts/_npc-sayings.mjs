/**
 * Which line a character says in passing, and when they may speak at all.
 * Pure rules for npc-sayings.mjs.
 */

/** Nobody speaks by themselves sooner than this after the last voice. */
export const VOICE_GAP_MS = 15 * 1000;
/** The same character waits longer, so a room is not one person's monologue. */
export const SPEAKER_GAP_MS = 40 * 1000;

/**
 * One page's lines as Chronicle sent them, or null for anything else.
 * @param {*} raw
 * @returns {{entityId: string, byHand: boolean, sayings: Array<{id: string, line: string, moment: string, once: boolean, said: number}>}|null}
 */
export function readPage(raw) {
  if (typeof raw?.entityId !== 'string' || !Array.isArray(raw.sayings)) return null;
  return {
    entityId: raw.entityId,
    byHand: raw.byHand === true,
    sayings: raw.sayings
      .filter((s) => typeof s?.id === 'string' && typeof s.line === 'string' && s.line)
      .map((s) => ({ id: s.id, line: s.line, moment: String(s.moment ?? 'any'), once: s.once === true, said: Number(s.said) || 0 })),
  };
}

/** A line that was said and is said only once. */
export const isUsed = (s) => s.once && s.said > 0;

/**
 * Pick a line for a moment. A fight allows only the lines written for one, and
 * those are never said outside it. Someone coming near prefers the lines
 * written for that, then any other.
 *
 * `round` holds the ids said since every line was last used. A line in it waits
 * until the rest have had their turn, and the newest never comes twice running
 * while there is another.
 *
 * @param {Array<object>} sayings
 * @param {{moment?: string, fight?: boolean, round?: string[], rand?: () => number}} [when]
 * @returns {{saying: object, round: string[]}|null}
 */
export function pickLine(sayings, { moment = 'any', fight = false, round = [], rand = Math.random } = {}) {
  const fits = (sayings ?? []).filter((s) => !isUsed(s)
    && (fight ? s.moment === 'fight' : s.moment === 'any' || (moment === 'near' && s.moment === 'near')));
  if (!fits.length) return null;
  const last = round.at(-1);
  let left = fits.filter((s) => !round.includes(s.id));
  let kept = round;
  if (!left.length) {
    const ids = new Set(fits.map((s) => s.id));
    kept = round.filter((id) => !ids.has(id));
    left = fits.length > 1 ? fits.filter((s) => s.id !== last) : fits;
  }
  const near = moment === 'near' && !fight ? left.filter((s) => s.moment === 'near') : [];
  const from = near.length ? near : left;
  const saying = from[Math.min(from.length - 1, Math.floor(rand() * from.length))];
  return { saying, round: [...kept, saying.id] };
}

/**
 * Whether a character may speak by themselves now. A Director's press doesn't
 * ask this.
 *
 * @param {{now: number, lastVoiceAt?: number, lastSpokeAt?: number, byHand: boolean, hidden: boolean,
 *   playerOwned: boolean, paused: boolean, talkOn: boolean}} s
 * @returns {boolean}
 */
export function maySpeakAlone({ now, lastVoiceAt = -Infinity, lastSpokeAt = -Infinity, byHand, hidden, playerOwned, paused, talkOn }) {
  if (byHand || hidden || playerOwned || paused || talkOn) return false;
  return now - lastVoiceAt >= VOICE_GAP_MS && now - lastSpokeAt >= SPEAKER_GAP_MS;
}

/**
 * Who is sent the words: only people looking at that scene. Everyone else is
 * told that a token spoke, without a word of what it said.
 *
 * @param {Array<{id: string, active: boolean, viewedScene: string|null}>} users
 * @param {string} sceneId
 * @param {string} selfId
 * @returns {{words: string[], rest: string[]}}
 */
export function listeners(users, sceneId, selfId) {
  const others = (users ?? []).filter((u) => u.active && u.id !== selfId);
  return {
    words: others.filter((u) => u.viewedScene === sceneId).map((u) => u.id),
    rest: others.filter((u) => u.viewedScene !== sceneId).map((u) => u.id),
  };
}
