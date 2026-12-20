/**
 * The reliquary look's own figures for its templates
 * (templates/hero-looks/reliquary/), beyond the chronicle.* ones every look
 * gets: the rack of votive candles that stands for Stamina and the red
 * thread tied where the hero becomes winded.
 * Pure: every figure comes from Draw Steel's prepared data.
 */

/** How long this look's moves run (ms), where they differ from the shared timings. */
export const MOVE_MS = Object.freeze({ open: 1800, hit: 1500, heal: 1800, level: 2400 });

/** Candles on the rack. */
export const CANDLES = 10;

/**
 * Each candle's height as a share of full, so the rack reads as hand-set
 * and not as a ruler. Fixed, so a candle never changes height between draws.
 */
export const HEIGHTS = Object.freeze([1, 0.93, 0.97, 0.88, 1, 0.91, 0.95, 0.86, 0.98, 0.9]);

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * How many candles burn: Stamina over its maximum, in tenths, rounded. A
 * hero who is still standing keeps at least one lit, so a living hero's rack
 * is never read as the dead's; at 0 or below, or with no maximum, none.
 * Temporary Stamina is not part of it (it is shown beside the number).
 * @param {unknown} value
 * @param {unknown} max
 * @param {number} [count]
 * @returns {number}
 */
export function litCandles(value, max, count = CANDLES) {
  const v = num(value);
  const m = num(max);
  if (v === null || m === null || m <= 0 || v <= 0) return 0;
  return Math.max(1, Math.min(count, Math.round((count * v) / m)));
}

/**
 * Where the winded thread hangs, as a share of the rack's width from the
 * left, or null when the hero has no winded value or no maximum.
 * @param {unknown} winded
 * @param {unknown} max
 * @returns {number|null}
 */
export function windedShare(winded, max) {
  const w = num(winded);
  const m = num(max);
  if (w === null || m === null || m <= 0 || w <= 0) return null;
  return Math.round(Math.min(1, w / m) * 1000) / 1000;
}

/**
 * The rack: one entry per candle, lit from the left, plus the thread.
 * @param {{value?: unknown, max?: unknown, winded?: unknown}} stamina
 * @returns {{lit: number, total: number, windedShare: number|null, candles: {lit: boolean, h: number}[]}}
 */
export function candleRack(stamina = {}) {
  const lit = litCandles(stamina.value, stamina.max);
  return {
    lit,
    total: CANDLES,
    windedShare: windedShare(stamina.winded, stamina.max),
    candles: HEIGHTS.map((h, i) => ({ lit: i < lit, h })),
  };
}

/**
 * Figures only this look draws, added to its templates' chronicle.* context.
 * @param {object} system  the hero's prepared system data
 * @returns {{rack: object}}
 */
export function lookContext(system) {
  return { rack: candleRack(system?.stamina) };
}
