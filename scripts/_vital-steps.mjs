/**
 * Pure rules for the hero sheet's quick minus and plus (scripts/vital-steps.mjs),
 * the same as Chronicle's hero sheet: a run of presses on one number shows at
 * once and saves as one change after a short pause, so Chronicle's sheet
 * history gets one line ("Recoveries 6 → 3") with an Undo, not one per press.
 */

/** The numbers that get a minus and a plus, by the input name Draw Steel reads. */
export const STEP_FIELDS = Object.freeze([
  'system.stamina.value',
  'system.recoveries.value',
  'system.hero.primary.value',
  'system.hero.surges',
]);

/** How long after the last press a run saves (ms), as on Chronicle's sheet. */
export const STEP_PAUSE_MS = 450;

/** How long the "6 → 3, Undo" line stays (ms). */
export const STEP_NOTE_MS = 8000;

/** A number read from the prepared data, or null. */
function n(v) {
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
}

/**
 * How far a number may step. Stamina stops at its maximum and at minus half
 * of it (dead, as the Winded and Dying rules give); Recoveries at 0 and their
 * maximum; Surges at 0. Some classes take their heroic resource below 0, so it
 * has no floor.
 * @param {object} system  the hero's prepared `system`
 * @param {string} path    one of STEP_FIELDS
 * @returns {{min: number|null, max: number|null}}
 */
export function stepLimits(system, path) {
  if (path === 'system.stamina.value') {
    const max = n(system?.stamina?.max);
    if (!(max > 0)) return { min: null, max: null };
    return { min: -Math.floor(max / 2), max };
  }
  if (path === 'system.recoveries.value') {
    const max = n(system?.recoveries?.max);
    return { min: 0, max: max > 0 ? max : null };
  }
  if (path === 'system.hero.surges') return { min: 0, max: null };
  return { min: null, max: null };
}

/** `v` held inside `lim`. */
export function clampStep(v, lim) {
  let out = v;
  if (lim?.min != null && out < lim.min) out = lim.min;
  if (lim?.max != null && out > lim.max) out = lim.max;
  return out;
}

/** The number a field holds now in the prepared data, 0 when unset. */
export function currentOf(system, path) {
  const parts = path.split('.').slice(1);
  let v = system;
  for (const p of parts) v = v?.[p];
  return n(v) ?? 0;
}

/**
 * One press. A press on another number than the running one starts a new run;
 * the caller saves the old run first (`flush` says which).
 * @param {{path: string, from: number, to: number}|null} run
 * @param {string} path
 * @param {number} by       -1 or 1
 * @param {number} current  the number the field holds now
 * @param {{min: number|null, max: number|null}} lim
 * @returns {{run: {path: string, from: number, to: number}, flush: object|null}}
 */
export function pressStep(run, path, by, current, lim) {
  const flush = run && run.path !== path ? run : null;
  const base = run && !flush ? run : { path, from: current, to: current };
  return { run: { ...base, to: clampStep(base.to + by, lim) }, flush };
}

/** The update a finished run makes, or null when it ended where it began. */
export function runUpdate(run) {
  if (!run || run.to === run.from) return null;
  return { [run.path]: run.to };
}
