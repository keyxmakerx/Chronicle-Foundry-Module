/**
 * The instrument look's own figures for its templates
 * (templates/hero-looks/instrument/), beyond the chronicle.* ones every look
 * gets: the Stamina gauge's needle angle, its printed scale, the red band
 * from 0 to the winded value, and whether the warning lamp is lit.
 * Pure: every figure comes from Draw Steel's prepared data.
 */
import { staminaView } from './_hero-looks.mjs';

/** How long this look's moves run (ms), where they differ from the shared timings. */
export const MOVE_MS = Object.freeze({ open: 2400, hit: 1300, heal: 1400, level: 2400 });

/** The needle rests at the first mark of a dial that spans this many degrees, centred on straight up. */
export const SWEEP = 270;
export const START = -135;

/** Most tick marks the scale prints; a bigger maximum counts in bigger steps. */
export const MAX_TICKS = 36;

const STEPS = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const r1 = (v) => Math.round(v * 10) / 10;

/**
 * The needle's angle in degrees: -135 at 0 Stamina to +135 at the maximum.
 * Below 0 (dying) or without a maximum it rests at the start of the dial,
 * and a value above the maximum stops at the end.
 * @param {unknown} value
 * @param {unknown} max
 * @returns {number}
 */
export function needleAngle(value, max) {
  const v = num(value);
  const m = num(max);
  if (v === null || m === null || m <= 0) return START;
  return r1(START + (SWEEP * Math.max(0, Math.min(m, v))) / m);
}

/** A point on the dial's face (a 200 by 200 box) at an angle and radius. */
function point(angle, radius) {
  const t = (angle * Math.PI) / 180;
  return [100 + radius * Math.sin(t), 100 - radius * Math.cos(t)];
}

/**
 * The step the scale counts in: one Stamina point while the maximum is small
 * enough for a tick each, else the smallest round step that fits.
 * @param {number} max
 * @returns {number}
 */
export function tickStep(max) {
  return STEPS.find((s) => max / s <= MAX_TICKS) ?? STEPS.at(-1);
}

/**
 * The gauge face: ticks (every fourth one long), the numbers printed under
 * them, and the arc for the winded band. Empty without a maximum.
 * @param {unknown} max
 * @param {unknown} winded
 * @returns {{ticks: {major: boolean, x1: number, y1: number, x2: number, y2: number}[], labels: {value: number, x: number, y: number}[], zone: string|null}}
 */
export function gaugeScale(max, winded) {
  const m = num(max);
  if (m === null || m <= 0) return { ticks: [], labels: [], zone: null };
  const step = tickStep(m);
  const at = (v) => START + (SWEEP * Math.max(0, Math.min(m, v))) / m;
  const ticks = [];
  for (let v = 0; v <= m; v += step) ticks.push(v);
  if (ticks.at(-1) !== m) ticks.push(m);
  const drawn = ticks.map((v) => {
    const major = v % (4 * step) === 0 || v === m;
    const [x1, y1] = point(at(v), major ? 50 : 54);
    const [x2, y2] = point(at(v), 60);
    return { major, x1: r1(x1), y1: r1(y1), x2: r1(x2), y2: r1(y2) };
  });
  // Numbers every eighth step, and the maximum unless one sits right beside it.
  const every = 8 * step;
  const printed = [];
  for (let v = 0; v < m; v += every) if (m - v >= every / 2 || v === 0) printed.push(v);
  printed.push(m);
  const labels = printed.map((v) => {
    const [x, y] = point(at(v), 40);
    return { value: v, x: r1(x), y: r1(y + 3.5) };
  });
  const w = num(winded);
  let zone = null;
  if (w !== null && w > 0) {
    const [ax, ay] = point(at(0), 63);
    const [bx, by] = point(at(Math.min(w, m)), 63);
    const large = (SWEEP * Math.min(w, m)) / m > 180 ? 1 : 0;
    zone = `M${r1(ax)} ${r1(ay)} A63 63 0 ${large} 1 ${r1(bx)} ${r1(by)}`;
  }
  return { ticks: drawn, labels, zone };
}

/**
 * The warning lamp is lit while the hero is winded or worse; with no Stamina
 * to read it stays dark.
 * @param {string} band  staminaView's band
 * @returns {boolean}
 */
export function lampLit(band) {
  return band === 'winded' || band === 'dying' || band === 'dead';
}

/**
 * Figures only this look draws, added to its templates' chronicle.* context.
 * @param {object} system  the hero's prepared system data
 * @returns {{gauge: object}}
 */
export function lookContext(system) {
  const stamina = system?.stamina ?? {};
  const view = staminaView(stamina);
  return {
    gauge: {
      angle: needleAngle(stamina.value, stamina.max),
      lamp: lampLit(view.band),
      ...gaugeScale(stamina.max, stamina.winded),
    },
  };
}
