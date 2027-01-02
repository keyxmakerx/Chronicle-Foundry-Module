/**
 * Where a Director has pinned the day's funnel on a scene (pure helpers).
 *
 * A funnel normally wanders the edge of each person's view. Pinned, it stands
 * on one spot of the map for everyone, moving with the map as it pans and
 * zooms, until the Director moves it or lets it drift again. The spot is a
 * scene flag in scene pixels; it carries no GM-only content, because players
 * are meant to see the storm.
 */

/** Scene flag (FLAG_SCOPE) holding `{x, y}` in scene pixels. */
export const STORM_FLAG = 'stormSpot';

/**
 * A stored spot, checked: finite numbers inside the scene (with its padding),
 * or null. A bad or stale flag draws the funnel back at the edges.
 * @param {*} flag
 * @param {{width?: number, height?: number}} [dims] - the scene's full size, padding included
 */
export function readSpot(flag, dims = {}) {
  if (!flag || typeof flag !== 'object') return null;
  const x = Number(flag.x);
  const y = Number(flag.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const w = Number(dims.width);
  const h = Number(dims.height);
  if (Number.isFinite(w) && w > 0 && (x < 0 || x > w)) return null;
  if (Number.isFinite(h) && h > 0 && (y < 0 || y > h)) return null;
  return { x, y };
}

/**
 * The spot in screen pixels, and how big the funnel is there: a few grid
 * squares across, scaled with the zoom, so it sits on the map like a token.
 * @param {{x: number, y: number}} spot
 * @param {{a: number, b: number, c: number, d: number, tx: number, ty: number}} m - the board's world transform
 * @param {number} grid - grid size in scene pixels
 * @param {number} w - the funnel's width (0-1)
 */
export function spotOnScreen(spot, m, grid, w = 0.5) {
  if (!spot || !m) return null;
  const zoom = Math.hypot(m.a, m.b) || 1;
  const cell = Number.isFinite(grid) && grid > 0 ? grid : 100;
  return {
    x: m.a * spot.x + m.c * spot.y + m.tx,
    y: m.b * spot.x + m.d * spot.y + m.ty,
    r: cell * (0.9 + 0.9 * w) * zoom,
  };
}

/**
 * Split a plan's shapes when a spot is pinned: the funnel comes out of the
 * edge frame (whose middle is masked clear) to be drawn on its spot.
 * @param {object[]} shapes
 * @param {boolean} pinned
 * @returns {{edge: object[], storm: object|null}}
 */
export function splitStorm(shapes, pinned) {
  const list = Array.isArray(shapes) ? shapes : [];
  const storm = pinned ? list.find((s) => s?.kind === 'funnel') ?? null : null;
  return { edge: storm ? list.filter((s) => s !== storm) : list, storm };
}
