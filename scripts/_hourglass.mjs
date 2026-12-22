/**
 * The hourglass calendar look's arithmetic, kept apart from three.js so it
 * can be tested: the shape of the glass, how much sand sits where, which day
 * an hour belongs to, the steps the shown hour takes to reach a new one, and
 * today's moments. The glass holds one day; it turns over at midnight.
 * `tools/test-hourglass.mjs`.
 */

import { eventsOn, safeColor } from './_calendar-view-model.mjs';

/** Chronicle's copy of three.js (the one its dice use), vendored unchanged. */
export const THREE_FILE = 'three-dice.min.js';

/** Half the glass's height, the neck's radius and where the caps sit, in scene units. */
export const L = 1.34;
export const NECK = 0.045;
export const CAP_Y = 1.5;
/** How steep the pile below is, and how round its peak. */
export const SLOPE = 0.6;
const E = 0.09;

/** Radius of the glass at depth u: 0 at a cap, 1 at the neck. */
export function radius(u) {
  const body = Math.pow(Math.sin(Math.PI / 2 * (1 - u)), 1.3);
  const shoulder = 0.8 + 0.2 * Math.sin(Math.min(1, u / 0.3) * Math.PI / 2);
  return NECK + 0.66 * body * shoulder;
}

/** Radius of the glass at height y, for y between -L and L. */
export const rAt = (y) => radius(1 - Math.abs(y) / L);

function integrate(a, b, f, n = 120) {
  let v = 0;
  for (let i = 0; i < n; i++) v += f(a + (b - a) * (i + 0.5) / n) * (b - a) / n;
  return v;
}

/** One bulb's volume, and all the sand there is (a bulb a little over half full). */
export const BULB_VOLUME = integrate(0, L, (y) => Math.PI * rAt(y) ** 2, 300);
export const SAND = BULB_VOLUME * 0.58;

/** Bisection on an increasing function: the x in [lo, hi] where f(x) reaches v. */
export function solve(f, v, lo, hi) {
  for (let i = 0; i < 40; i++) {
    const m = (lo + hi) / 2;
    if (f(m) < v) lo = m; else hi = m;
  }
  return (lo + hi) / 2;
}

/** Volume of the upper bulb between the neck and height y. */
export const volNeckTo = (y) => integrate(0, y, (yy) => Math.PI * rAt(yy) ** 2);

/** Height of the upper bulb's surface that holds v above the neck. */
export const topSurface = (v) => solve(volNeckTo, v, 0, L);

/** Height of the pile's surface r from its middle, for a peak at hA. */
export const coneZ = (hA, r) => hA - SLOPE * (Math.sqrt(r * r + E * E) - E);

/** Radius of the pile at height y, for a peak at hA. */
export function coneR(hA, y) {
  const k = (hA - y) / SLOPE + E;
  return k <= E ? 0 : Math.sqrt(k * k - E * E);
}

/** Sand in a pile with its peak at hA, the glass's wall cutting it off. */
export function pileVolume(hA) {
  const top = Math.min(hA, -0.02);
  return integrate(-L, top, (y) => Math.PI * Math.min(rAt(y) * 0.985, coneR(hA, y)) ** 2);
}

/** Height of the pile's peak that holds v. */
export const pilePeak = (v) => solve(pileVolume, v, -L, 0);

/** Hours in the calendar's day, never below one. */
export function hoursPerDay(calendar) {
  const h = Number(calendar?.hours_per_day);
  return Number.isFinite(h) && h >= 1 ? h : 24;
}

/**
 * The date as hours since the calendar's start, so a day is always the
 * stretch from one multiple of the day's hours to the next. Leap days are
 * left out: only differences within a few days are ever used.
 */
export function absoluteHour(calendar, date) {
  const H = hoursPerDay(calendar);
  const months = Array.isArray(calendar?.months) ? calendar.months : [];
  const days = (m) => Math.max(0, Number(m?.days) || 0);
  const year = months.reduce((s, m) => s + days(m), 0) || 1;
  let day = (Number(date?.year) || 0) * year;
  const month = Number(date?.month) || 1;
  for (let i = 0; i < Math.min(month - 1, months.length); i++) day += days(months[i]);
  day += Math.max(0, (Number(date?.day) || 1) - 1);
  const mph = Number(calendar?.minutes_per_hour) || 60;
  const hour = Math.min(H, Math.max(0, Number(date?.hour) || 0));
  const minute = Math.min(mph, Math.max(0, Number(date?.minute) || 0));
  return day * H + hour + minute / mph;
}

/** The day an absolute hour falls in, as [its midnight, the next]. */
export function daySpan(x, H) {
  const start = Math.floor(x / H) * H;
  return [start, start + H];
}

/** How far through its day the shown hour is, 0 to 1. */
export function fraction(x, span) {
  return Math.max(0, Math.min(1, (x - span[0]) / (span[1] - span[0])));
}

/** How long one pour lasts, by how many hours it covers: quick for an hour, never a long wait. */
export function stepMs(hours) {
  return Math.max(800, Math.min(2600, 700 + 260 * Math.abs(hours)));
}

export const TURN_MS = 800;

/**
 * The steps that take the shown hour from `from` to `to`. Forward, the sand
 * pours to midnight, the glass turns, and the new day pours on; a jump of
 * more than a day still turns once and starts the last day at its midnight.
 * Back within the day the sand rises again. Back into an earlier day there is
 * nothing honest to show, so it snaps.
 * @returns {{steps: object[], snap: boolean}}
 */
export function planSteps(from, to, H) {
  const cur = daySpan(from, H);
  if (to === from) return { steps: [], snap: false };
  if (to < from) {
    if (to >= cur[0]) return { steps: [{ from, to, back: true }], snap: false };
    return { steps: [], snap: true };
  }
  if (to < cur[1]) return { steps: [{ from, to }], snap: false };
  const last = daySpan(to, H);
  const steps = [{ from, to: cur[1] }, { turn: true, next: last }];
  if (to > last[0]) steps.push({ from: last[0], to });
  return { steps, snap: false };
}

/** A colour for a moment that has none of its own, the same one each time for the same name. */
const FALLBACK = ['#7fd0ff', '#ff7a5c', '#c79bff', '#7be0a6', '#ffd166', '#ff8fc7'];
function fallbackColor(name, i) {
  let h = i;
  for (const ch of String(name || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return FALLBACK[h % FALLBACK.length];
}

/** At most this many stones: the glass is small. */
export const MAX_MOMENTS = 8;

/**
 * Today's timed events as stones: the hour they happened (absolute), the
 * time as the calendar writes it, their name and colour. All-day events have no moment in the sand, so they are
 * left to the month and Chronicle's window.
 */
export function momentsOf(view) {
  const cal = view?.calendar; const d = view?.date;
  if (!cal || !d) return [];
  const midnight = absoluteHour(cal, { ...d, hour: 0, minute: 0 });
  const mph = Number(cal.minutes_per_hour) || 60;
  const H = hoursPerDay(cal);
  return eventsOn(view.events, d.year, d.month, d.day)
    .filter((e) => !e.all_day && e.start_hour !== null && Number.isFinite(Number(e.start_hour)))
    .slice(0, MAX_MOMENTS)
    .map((e, i) => ({
      hour: midnight + Math.min(H, Math.max(0, Number(e.start_hour))) + Math.max(0, Number(e.start_minute) || 0) / mph,
      time: { hour: Number(e.start_hour), minute: Number(e.start_minute) || 0 },
      name: String(e.name || ''),
      color: safeColor(e.color) || safeColor(e.kind_color) || fallbackColor(e.name, i),
      ...(e.status === 'called_off' ? { off: true } : {}),
    }));
}

/** Where in the sand a moment's stone sits: around the pile, at a fixed spot per stone. */
export function stoneSpot(i) {
  const angle = [-0.5, 0.15, 0.6, -0.15][i % 4];
  const r = 0.2 + 0.08 * (i % 3);
  return { angle, r, x: Math.sin(angle) * r, z: Math.cos(angle) * r };
}
