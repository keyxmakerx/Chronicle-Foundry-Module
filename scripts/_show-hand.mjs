/**
 * Pure rules for showing your hand: which squares may be marked, what a
 * message about them may hold, and when the marks are over. Tested by
 * tools/test-show-hand.mjs.
 */

/** The message, and what it can say. */
export const HAND_MSG = 'chronicle.hand';
export const HAND_OPS = Object.freeze(['show', 'land', 'off', 'ask']);
/** The most squares one creature can mark. */
export const MAX_MARKS = 100;

/** A message worth acting on, cleaned, or null. Squares are middles, in grid squares. */
export function readHand(data) {
  if (data?.type !== HAND_MSG || !HAND_OPS.includes(data.op)) return null;
  const id = (v) => (typeof v === 'string' && v.length < 64 ? v : '');
  const out = { op: data.op, sceneId: id(data.sceneId), tokenId: id(data.tokenId), squares: [] };
  if (!out.sceneId || (out.op !== 'ask' && !out.tokenId)) return null;
  if (out.op === 'show') {
    for (const q of Array.isArray(data.squares) ? data.squares.slice(0, MAX_MARKS) : []) if (Number.isFinite(q?.x) && Number.isFinite(q?.y)) out.squares.push({ x: q.x, y: q.y });
    if (!out.squares.length) return null;
  }
  return out;
}

/** The squares with one put in or taken out. */
export function toggleSquare(squares, q, on) {
  const rest = squares.filter((s) => s.x !== q.x || s.y !== q.y);
  return on && rest.length < MAX_MARKS ? [...rest, q] : rest;
}

/** Which way a creature strikes its marks from, in radians. */
export function facing(from, squares) {
  const n = squares.length || 1;
  return Math.atan2(squares.reduce((s, q) => s + q.y, 0) / n - from.y, squares.reduce((s, q) => s + q.x, 0) / n - from.x);
}

/**
 * Marks outlast the turns before their creature's own, so the heroes have
 * time to move, and go when that turn ends.
 * @param {boolean} acted  its turn had begun
 * @param {boolean} acting  it is acting now
 * @returns {{acted: boolean, over: boolean}}
 */
export function marksAfter(acted, acting) {
  return { acted: acted || acting, over: acted && !acting };
}
