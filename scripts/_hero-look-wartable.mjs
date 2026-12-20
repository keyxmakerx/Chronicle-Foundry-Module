/**
 * The war table look's own figures for its templates
 * (templates/hero-looks/wartable/), beyond the chronicle.* ones every look
 * gets: where the brass pin stands on the Stamina rope, where the red thread
 * is tied for winded, and the numbers printed on the measuring strip.
 * Pure: every figure comes from Draw Steel's prepared data.
 */

/** How long this look's moves run (ms), where they differ from the shared timings. */
export const MOVE_MS = Object.freeze({ open: 1600, hit: 1200, heal: 1400, level: 2000 });

/** Marks closer than this share of the strip (of the whole) to another are left off, so numbers never touch. */
export const MARK_GAP = 0.1;

/** The most ticks the strip prints. */
export const MAX_TICKS = 40;

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const round = (v, places) => Math.round(v * 10 ** places) / 10 ** places;

/**
 * A value's place on the strip as a share of its length: 0 at 0 Stamina,
 * 1 at the maximum. Below 0 (dying), without a value or without a maximum it
 * is 0, and past the maximum it stops at 1.
 * @param {unknown} value
 * @param {unknown} max
 * @returns {number}
 */
export function ropeShare(value, max) {
  const v = num(value);
  const m = num(max);
  if (v === null || m === null || m <= 0) return 0;
  return round(Math.max(0, Math.min(1, v / m)), 4);
}

/**
 * The strip's printed marks: 0, a quarter and three quarters of the way (the
 * whole number below, as a ruler counts), and the maximum; a quarter mark
 * that would crowd another, or the winded label, is left off.
 * @param {unknown} max
 * @param {unknown} winded
 * @returns {{value: number, pct: number, edge: 'start'|'end'|null}[]}
 */
export function ropeMarks(max, winded) {
  const m = num(max);
  if (m === null || m <= 0) return [];
  const w = num(winded);
  const windedAt = w !== null && w > 0 ? Math.min(1, w / m) : null;
  const marks = [{ value: 0, share: 0, edge: 'start' }];
  for (const q of [Math.floor(m / 4), Math.floor((3 * m) / 4)]) {
    const share = q / m;
    const crowded = [0, 1, windedAt, ...marks.map((k) => k.share)].some((s) => s !== null && Math.abs(s - share) < MARK_GAP);
    if (!crowded && q > 0 && q < m) marks.push({ value: q, share, edge: null });
  }
  marks.push({ value: m, share: 1, edge: 'end' });
  return marks.sort((a, b) => a.share - b.share).map((k) => ({ value: k.value, pct: round(k.share * 100, 2), edge: k.edge }));
}

/**
 * The strip's tick spacing as a percentage of its length: one tick for each
 * Stamina point, in round steps (1, 2, 5, 10 ...) once that would pass 40
 * ticks. Null with no maximum.
 * @param {unknown} max
 * @returns {number|null}
 */
export function tickPct(max) {
  const m = num(max);
  if (m === null || m <= 0) return null;
  let step = 1;
  for (let scale = 1; m / step > MAX_TICKS; scale *= 10) {
    step = [1, 2, 5].map((k) => k * scale).find((k) => m / k <= MAX_TICKS) ?? 10 * scale;
  }
  return round((step / m) * 100, 3);
}

/**
 * The rope: the pin's share and percentage, the winded thread's, and the marks.
 * @param {{value?: unknown, max?: unknown, winded?: unknown}} stamina
 * @returns {{share: number, pct: number, windedPct: number|null, marks: object[], tickPct: number|null}}
 */
export function ropeView(stamina = {}) {
  const share = ropeShare(stamina.value, stamina.max);
  const w = num(stamina.winded);
  const m = num(stamina.max);
  return {
    share,
    pct: round(share * 100, 2),
    windedPct: w !== null && m !== null && m > 0 && w > 0 ? round(Math.min(1, w / m) * 100, 2) : null,
    marks: ropeMarks(stamina.max, stamina.winded),
    tickPct: tickPct(stamina.max),
  };
}

/**
 * Figures only this look draws, added to its templates' chronicle.* context.
 * @param {object} system  the hero's prepared system data
 * @returns {{rope: object}}
 */
export function lookContext(system) {
  return { rope: ropeView(system?.stamina) };
}
