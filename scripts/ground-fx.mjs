/**
 * Draws the ground an ability leaves (_ground-fx.mjs) over the Region Draw
 * Steel places for its area, for as long as that Region is on the scene.
 * Every client works it out from the Region itself, so nothing is written and
 * removing the area removes the ground. A Region only the Director sees draws
 * nothing for anyone else, and the ground lies inside the scene's own
 * picture, under the same fog.
 *
 * Its slow movement eases to a stop when nobody has touched the board for a
 * while and below Full motion, and then costs nothing.
 */

import { currentMotion } from './motion.mjs';
import { abilityText } from './_spell-fx-blow.mjs';
import { damageTypesIn, spellLevel } from './_spell-fx.mjs';
import { GROUND_IN, GROUND_OUT, OVERHEAD, drawGround, groundFor, squaresIn } from './_ground-fx.mjs';
import { Easel, Layer, loadPictures, movesPossible } from './move-fx.mjs';
import { MODULE_ID } from './constants.mjs';

const REST_AFTER_S = 8, REST_OVER_S = 2;
/** Thirty pictures a second is plenty for ground that only seethes. */
const FRAME_S = 1 / 31;

const grounds = new Map();
let ticking = false, last = 0, clock = 0, touched = 0;
const now = () => performance.now() / 1000;

function on() {
  let choice;
  try { choice = game.settings.get(MODULE_ID, 'spellEffects'); } catch { /* not registered yet */ }
  return spellLevel(choice, currentMotion()) !== 'off';
}

function safely(fn) {
  return (...args) => {
    try { const r = fn(...args); r?.catch?.((err) => console.warn('Chronicle Sync | ground not drawn', err)); } catch (err) { console.warn('Chronicle Sync | ground not drawn', err); }
  };
}

/** Whether this person may know the area is there. */
function mayShow(region) {
  if (game.user?.isGM) return true;
  const only = globalThis.CONST?.REGION_VISIBILITY;
  return !region.hidden && region.visibility !== (only?.GAMEMASTER ?? 1);
}

function kindOf(region) {
  const source = region.flags?.['draw-steel']?.abilitySource;
  const item = source ? globalThis.fromUuidSync?.(source, { strict: false }) : null;
  if (item?.type !== 'ability') return null;
  return groundFor({ name: item.name, text: abilityText(item.system?.toObject?.() ?? item.system), damageTypes: damageTypesIn(item.system) });
}

function squaresOf(region) {
  const elevation = Number(region.elevation?.bottom) || 0;
  const bounds = region.bounds ?? region.object?.bounds;
  return bounds ? squaresIn(bounds, canvas.grid?.size ?? 100, (p) => region.testPoint({ ...p, elevation })) : [];
}

async function add(region, fresh) {
  if (!canvas.ready || region.parent !== canvas.scene || grounds.has(region.id) || !movesPossible() || !on() || !mayShow(region)) return;
  const kind = kindOf(region);
  if (!kind) return;
  const entry = { region, kind, squares: squaresOf(region), at: 0, left: 0 };
  grounds.set(region.id, entry);
  await show(region.id, entry, OVERHEAD.includes(kind) ? 705 : 680, Number(region.elevation?.bottom) || 0, fresh);
}

/** Give an area its layer once the pictures are there; it may have gone meanwhile. */
async function show(id, entry, sortLayer, elevation, fresh) {
  let ready = false;
  // It is there for a while, so slow pictures are worth waiting for.
  for (let i = 0; i < 12 && !ready && grounds.get(id) === entry; i++) ready = await loadPictures();
  if (grounds.get(id) !== entry) return;
  if (!ready || !canvas.ready) { grounds.delete(id); return; }
  entry.easel = new Easel();
  entry.layer = entry.easel.layer = new Layer(sortLayer, elevation);
  entry.at = fresh && currentMotion() === 'full' ? now() : -GROUND_IN;
  entry.layer.root.visible = entry.seen?.() ?? true;
  wake();
}

/**
 * Mark squares until `unmark`: what a Director shows is about to be struck.
 * It is something to act on rather than decoration, so it is drawn at every
 * Motion level and with spell effects off, only without moving.
 * @param {string} id
 * @param {{squares: {x: number, y: number}[], turn: number, elevation?: number, seen: () => boolean}} marks
 */
export function mark(id, { squares, turn, elevation = 0, seen }) {
  const was = grounds.get(id);
  if (was) { Object.assign(was, { squares, turn, seen, left: 0 }); wake(); return; }
  if (!canvas.ready || !movesPossible()) return;
  const entry = { kind: 'told', squares, turn, seen, at: 0, left: 0 };
  grounds.set(id, entry);
  safely(show)(id, entry, 685, elevation, true);
}

/** Take marks away. */
export function unmark(id) { remove({ id }); }

/** Marks are shown only while whoever they belong to is. */
function look() {
  for (const g of grounds.values()) if (g.seen && g.layer) g.layer.root.visible = g.seen();
}

function remove(region) {
  const entry = grounds.get(region.id);
  if (!entry) return;
  if (!entry.layer || currentMotion() === 'off') return drop(region.id);
  entry.left ||= now();
  wake();
}

function drop(id) {
  grounds.get(id)?.layer?.destroy();
  grounds.delete(id);
}

function clear() {
  stop();
  for (const id of [...grounds.keys()]) { try { drop(id); } catch { grounds.delete(id); } }
}

function wake() {
  touched = now();
  if (ticking || !grounds.size || !canvas.app?.ticker) return;
  ticking = true;
  last = 0;
  canvas.app.ticker.add(frame, undefined, -10);
}

function stop() {
  if (ticking) canvas.app?.ticker?.remove(frame);
  ticking = false;
}

function frame() {
  const t = now();
  if (t - last < FRAME_S) return;
  const full = currentMotion() === 'full', pace = full ? Math.max(0, Math.min(1, 1 - (t - touched - REST_AFTER_S) / REST_OVER_S)) : 0;
  clock += Math.min(0.05, last ? t - last : 0) * pace;
  last = t;
  let busy = pace > 0;
  for (const [id, g] of [...grounds]) {
    if (!g.layer) { busy = true; continue; }
    const gone = g.left ? Math.min(1, (t - g.left) / GROUND_OUT) : 0;
    if (gone >= 1) { drop(id); continue; }
    try {
      drawGround(g.easel, g.kind, g.squares, t - g.at, gone, clock, g.turn);
      g.layer.end();
    } catch (err) { console.warn('Chronicle Sync | ground not drawn', err); drop(id); continue; }
    if (g.left || t - g.at < GROUND_IN) busy = true;
  }
  // What is drawn stays drawn; only the loop stops.
  if (!busy || !grounds.size) stop();
}

/** Wire the hooks; call once on init, after the spell settings. */
export function registerGroundFx() {
  if (globalThis.game?.system?.id !== 'draw-steel') return;
  Hooks.on('createRegion', safely((region) => add(region, true)));
  Hooks.on('deleteRegion', safely(remove));
  Hooks.on('updateRegion', safely((region) => {
    const g = grounds.get(region.id);
    if (!g) return add(region, false);
    if (!mayShow(region)) return drop(region.id);
    g.squares = squaresOf(region);
    wake();
  }));
  for (const hook of ['sightRefresh', 'updateToken', 'refreshToken']) Hooks.on(hook, () => { if (grounds.size) safely(look)(); });
  Hooks.on('canvasReady', safely(() => { clear(); for (const region of canvas.scene?.regions ?? []) safely(add)(region, false); }));
  Hooks.on('canvasTearDown', safely(clear));
  for (const type of ['pointermove', 'keydown', 'wheel']) globalThis.addEventListener?.(type, () => { if (grounds.size) wake(); }, { passive: true });
}
