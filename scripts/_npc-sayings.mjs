/**
 * Which line a character says in passing, and when they may speak at all.
 * Pure rules for npc-sayings.mjs.
 */

/** Nobody speaks by themselves sooner than this after the last voice. */
export const VOICE_GAP_MS = 15 * 1000;
/** The same character waits longer, so a room is not one person's monologue. */
export const SPEAKER_GAP_MS = 40 * 1000;

/** How a character speaks, as Chronicle names it. */
export const WAYS = ['near', 'overheard', 'press'];
/** Squares of floor between two tokens that still count as walking past. */
export const CLOSE = 1.5;
/** At this many squares nobody catches a word. */
export const EARSHOT = 9;
/** A wall between them makes a voice sound this much further off. */
export const WALL = 2;

/**
 * One page's lines as Chronicle sent them, or null for anything else.
 * @param {*} raw
 * @returns {{entityId: string, way: string, sayings: Array<{id: string, line: string, moment: string, once: boolean, said: number}>}|null}
 */
export function readPage(raw) {
  if (typeof raw?.entityId !== 'string' || !Array.isArray(raw.sayings)) return null;
  return {
    entityId: raw.entityId,
    way: WAYS.includes(raw.way) ? raw.way : 'near',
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
 * @param {{now: number, lastVoiceAt?: number, lastSpokeAt?: number, way: string, hidden: boolean,
 *   playerOwned: boolean, paused: boolean, talkOn: boolean, quiet: boolean}} s
 * @returns {boolean}
 */
export function maySpeakAlone({ now, lastVoiceAt = -Infinity, lastSpokeAt = -Infinity, way, hidden, playerOwned, paused, talkOn, quiet }) {
  if (quiet || way === 'press' || hidden || playerOwned || paused || talkOn) return false;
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

// ---- Who is close enough ----------------------------------------------------

/**
 * Squares of floor between two tokens' edges: 0 side by side. Tokens on
 * different floors are never close.
 * @param {{x: number, y: number, width: number, height: number, level?: *}} a - a token document
 * @param {{x: number, y: number, width: number, height: number, level?: *}} b
 * @param {number} size - pixels a square
 */
export function gapOf(a, b, size) {
  if (a.level != null && b.level != null && a.level !== b.level) return Infinity;
  const mid = (t) => [t.x + (t.width * size) / 2, t.y + (t.height * size) / 2];
  const [ax, ay] = mid(a);
  const [bx, by] = mid(b);
  return Math.max(0, Math.hypot(ax - bx, ay - by) / size - (Math.max(a.width, a.height) + Math.max(b.width, b.height)) / 2);
}

/** How much of a voice reaches somebody: 1 is every word, 0 none. */
export function clarity(gap) {
  if (!(gap < EARSHOT)) return 0;
  return gap <= CLOSE ? 1 : 1 - (gap - CLOSE) / (EARSHOT - CLOSE);
}

/**
 * An order in which a line's words become clear. One order serves everyone who
 * hears the line, so walking closer adds words and never swaps them.
 */
export function wordOrder(line, rand = Math.random) {
  const order = line.split(/\s+/).map((_, i) => i);
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = Math.min(i, Math.floor(rand() * (i + 1)));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

/** How many words come through at a clarity: never none while any sound does. */
export const wordsHeard = (total, clear) => (clear <= 0 ? 0 : Math.max(1, Math.round(clear * total)));

/**
 * The words one player catches. A gap is a single \u2026 however much was missed, so
 * it doesn't say how long the missing part was.
 */
export function caught(line, order, count) {
  const keep = new Set(order.slice(0, count));
  const out = [];
  line.split(/\s+/).forEach((w, i) => {
    if (keep.has(i)) out.push(w);
    else if (out.at(-1) !== '\u2026') out.push('\u2026');
  });
  return count > 0 ? out.join(' ') : '';
}

/** Who talks to themselves next. Someone overheard is a talker, so they come up more. */
export function pickMurmur(candidates, rand = Math.random) {
  const hat = (candidates ?? []).flatMap((c) => (c.way === 'overheard' ? [c, c, c] : [c]));
  return hat[Math.min(hat.length - 1, Math.floor(rand() * hat.length))] ?? null;
}
