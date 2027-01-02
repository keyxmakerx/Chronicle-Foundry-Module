/**
 * Chronicle Sync - where the weather window and its badge sit.
 *
 * Pure helpers for weather-window.mjs. While the calendar shows as the globe
 * or the hourglass, the weather lives on it as a small badge on its rim,
 * because the timepiece already shows the day's weather moving inside it.
 * The badge takes the side of the rim away from the timepiece's own fan of
 * lock, shrink and × buttons, so neither ever covers the other.
 * tools/test-weather-window.mjs pins these.
 */

import { fanSpot } from './_widget-rail.mjs';

/** The badge's size on screen, in CSS pixels. */
export const BADGE_PX = 28;
/** A timepiece narrower than this, in CSS pixels, is the shrunk globe. */
export const SMALL_FIT = 72;

/**
 * The badge's top-left corner, in viewport pixels, for a timepiece whose
 * drawn shape is `fit`.
 * @param {{left:number, top:number, right:number, bottom:number, width:number, height:number}} fit
 * @param {{width:number, height:number}} view
 * @param {number} buttons how many buttons the timepiece's fan holds
 * @returns {{x:number, y:number}}
 */
export function badgeSpot(fit, view, buttons = 3) {
  const spot = fanSpot(fit, view, Math.max(1, buttons));
  const mx = spot.points.reduce((s, p) => s + p.dx, 0);
  const my = spot.points.reduce((s, p) => s + p.dy, 0);
  // Mirrored left to right: the fan points into the open table on one side,
  // the badge sits low (or high) on the other, where nothing fans out.
  let dx = -mx;
  let dy = my;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) { dx = 1; dy = 1; } else { dx /= len; dy /= len; }
  const d = Math.SQRT1_2;
  // Snapped to a diagonal, so it always sits on the rim's shoulder, never on the date below.
  dx = dx >= 0 ? d : -d;
  dy = dy >= 0 ? d : -d;
  const rx = fit.width / 2;
  const ry = fit.height / 2;
  // A shrunk globe is barely bigger than the badge, so the badge sits just outside it instead of over it.
  const k = Math.min(fit.width, fit.height) < SMALL_FIT ? 1.2 : 0.82;
  const cx = fit.left + rx + dx * rx * k;
  const cy = fit.top + ry + dy * ry * k;
  return clampSpot({ x: cx - BADGE_PX / 2, y: cy - BADGE_PX / 2 }, { width: BADGE_PX, height: BADGE_PX }, view);
}

/**
 * A spot kept wholly on screen, so a window moved on a wide screen is still
 * reachable after the browser gets smaller.
 * @param {{x:number, y:number}} at
 * @param {{width:number, height:number}} box
 * @param {{width:number, height:number}} view
 */
export function clampSpot(at, box, view) {
  const x = Math.min(Math.max(Number(at?.x) || 0, 0), Math.max(view.width - box.width, 0));
  const y = Math.min(Math.max(Number(at?.y) || 0, 0), Math.max(view.height - box.height, 0));
  return { x: Math.round(x), y: Math.round(y) };
}

/**
 * The person's saved spot and fold, checked: a broken record is no spot.
 * @param {any} raw
 * @returns {{x:number|null, y:number|null, mini:boolean, locked:boolean}}
 */
export function windowPlace(raw) {
  const p = raw && typeof raw === 'object' ? raw : {};
  const ok = Number.isFinite(p.x) && Number.isFinite(p.y);
  return { x: ok ? p.x : null, y: ok ? p.y : null, mini: p.mini === true, locked: p.locked === true };
}

/** Room the name needs when it speaks up beside the window, in CSS pixels. */
export const SAY_ROOM = 230;

/**
 * Whether the name that speaks up should sit on the window's right. It sits
 * on the left, away from the fan (which points into the open table), unless
 * there is no room there for it on screen.
 * @param {{left:number}} box
 */
export function saysRight(box) {
  return box.left < SAY_ROOM;
}
