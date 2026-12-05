/**
 * The widgets drawer's decisions, kept pure: which widgets exist, how a drop
 * point becomes each widget's saved spot, and how the GM's default layouts
 * (one per scene, one for any fight) are offered to players without
 * overriding what a player arranged themselves. tools/test-widget-drawer.mjs
 * pins it.
 *
 * A layout keeps spots as fractions of the screen, so a GM's wide screen and
 * a player's laptop put a widget in the same part of the table.
 */

/** The widgets the drawer holds, in drawer order. `setting` turns one on. */
export const WIDGETS = Object.freeze([
  Object.freeze({ key: 'calendar', setting: 'calendarStrip', place: 'calendarBarPlace' }),
  Object.freeze({ key: 'ribbon', setting: 'trackerRibbon', place: 'trackerRibbonPlace' }),
  Object.freeze({ key: 'jot', setting: 'jotTab', place: 'jotPlacement' }),
]);

const KEYS = WIDGETS.map((w) => w.key);
const frac = (v) => (Number.isFinite(v) ? Math.min(1, Math.max(0, Math.round(v * 1000) / 1000)) : null);

/**
 * A layout as stored (scene flag or world setting), checked: unknown widgets
 * and broken spots are dropped. Null when nothing usable is left.
 * @param {any} raw
 * @returns {{widgets: Object<string, {on: boolean, fx: number|null, fy: number|null}>}|null}
 */
export function cleanLayout(raw) {
  const src = raw && typeof raw === 'object' && raw.widgets && typeof raw.widgets === 'object' ? raw.widgets : null;
  if (!src) return null;
  const widgets = {};
  for (const key of KEYS) {
    const w = src[key];
    if (!w || typeof w !== 'object' || typeof w.on !== 'boolean') continue;
    widgets[key] = { on: w.on, fx: frac(w.fx), fy: frac(w.fy) };
  }
  return Object.keys(widgets).length ? { widgets } : null;
}

/**
 * Which default applies now: the fight layout while a fight is running in
 * this scene and one is saved, else the scene's own.
 * @param {{scene?: any, fight?: any, inCombat?: boolean}} p
 */
export function pickDefault({ scene, fight, inCombat = false }) {
  if (inCombat) {
    const f = cleanLayout(fight);
    if (f) return f;
  }
  return cleanLayout(scene);
}

/**
 * A spot on screen as fractions, from a point in pixels.
 * @param {{x: number, y: number}} at
 * @param {{width: number, height: number}} viewport
 */
export function toFraction(at, viewport) {
  if (!viewport?.width || !viewport?.height) return { fx: null, fy: null };
  return { fx: frac(at.x / viewport.width), fy: frac(at.y / viewport.height) };
}

/** The Sky Clock corner nearest a point given as fractions. */
export function cornerFor(fx, fy) {
  return `${fy !== null && fy >= 0.5 ? 'b' : 't'}${fx !== null && fx < 0.5 ? 'l' : 'r'}`;
}

/**
 * The change to a widget's saved spot for a point given as fractions, or
 * null when there is no point (the widget keeps where it was). The calendar
 * keeps both: the strip's spot and the Sky Clock's corner.
 * @param {string} key
 * @param {{fx: number|null, fy: number|null}} f
 * @param {{width: number, height: number}} viewport
 */
export function placePatch(key, { fx, fy }, viewport) {
  if (fx === null || fy === null || !viewport?.width) return null;
  const x = Math.round(fx * viewport.width);
  const y = Math.round(fy * viewport.height);
  if (key === 'calendar') return { x, y, corner: cornerFor(fx, fy), mini: false };
  if (key === 'ribbon') return { x, y, mini: false };
  if (key === 'jot') return { part: 'tab', pos: { left: x, top: y } };
  return null;
}

/**
 * Whether a widget's saved placement already holds a spot the player chose
 * (the jot record as parsed by parsePlacement).
 * @param {string} key
 * @param {any} place
 */
export function hasSpot(key, place) {
  if (!place || typeof place !== 'object') return false;
  if (key === 'jot') return !!place.tab && Number.isFinite(place.tab.left);
  return Number.isFinite(place.x);
}

/**
 * What a player's client does with a default layout: one step per widget the
 * layout names that the player has not made their own. A widget is the
 * player's own once they used the drawer on it, or moved it since a default
 * last put it somewhere.
 * @param {ReturnType<typeof cleanLayout>} layout
 * @param {{own?: Object<string, boolean>, moved?: Object<string, boolean>}} state
 * @returns {{key: string, on: boolean, fx: number|null, fy: number|null}[]}
 */
export function planDefaults(layout, { own = {}, moved = {} } = {}) {
  if (!layout) return [];
  return KEYS.filter((k) => layout.widgets[k] && !own[k] && !moved[k])
    .map((k) => ({ key: k, ...layout.widgets[k] }));
}

/**
 * The layout the GM saves from their own table: each widget on or off, and
 * where it sits now as fractions (null when it is not on screen).
 * @param {Object<string, {on: boolean, rect?: {left: number, top: number}|null}>} now
 * @param {{width: number, height: number}} viewport
 */
export function layoutFrom(now, viewport) {
  const widgets = {};
  for (const key of KEYS) {
    const w = now?.[key];
    if (!w) continue;
    const f = w.rect ? toFraction({ x: w.rect.left, y: w.rect.top }, viewport) : { fx: null, fy: null };
    widgets[key] = { on: !!w.on, ...f };
  }
  return { widgets };
}

/**
 * Whether a widget can be seen, from the elements under its middle, topmost
 * first. The drawer's × marks sit above every window, so a widget hidden
 * behind one (a jot panel, a sheet) would leave its × floating on that
 * window; the marks themselves don't count as cover.
 * @param {Element[]} stack - document.elementsFromPoint at the widget's middle
 * @param {Element} widget
 * @param {(el: Element) => boolean} isMark - true for a drawer × mark
 */
export function widgetInView(stack, widget, isMark) {
  const top = (stack || []).find((el) => !isMark(el));
  return !!top && (top === widget || widget.contains(top));
}
