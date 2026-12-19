/**
 * Chronicle Sync - a summoner's turn on the map, and pointing at a minion
 *
 * While a summoner acts, it and its standing minions wear one thin mint ring
 * at the base (`--cs-minion`), so they read as one turn. Pointing at a minion
 * opens its summoner's strip in the Combat tab and gives that token a
 * stronger ring. The ring lives in a container at the bottom of the interface
 * layer, so the condition looks' sprites (added later to the same layer, with
 * their own ground part) draw over it; it sits just outside the token's
 * circle and never touches the token's picture, its filters, Foundry's border,
 * hover or target marks.
 *
 * Every client draws its own rings from the Combat; only tokens this person
 * can see get one, and nothing is written to a document.
 */

import { FLAG_SCOPE } from './constants.mjs';
import { isPractice } from './_fight-practice.mjs';
import { PEEK_CLOSE_MS, PEEK_OPEN_MS, actingMarks, minionPointedAt, ringLook } from './_minion-marks.mjs';
import { currentMotion } from './motion.mjs';
import { actingUnit, fightTabOn, peekStrip, unitsOf } from './fight-tab.mjs';

/** Tokens' rings: token id -> { g, since, strong, was }. */
const rings = new Map();
let layer = null;
let pointed = null;
let openTimer = null;
let closeTimer = null;
let ticking = false;
let lastTurn = '';

/** The mint of `--cs-minion` in the dark theme, which the tool windows and ribbon share; the map is dark either way. */
const MINT = 0x7fe3c9;
const now = () => globalThis.performance?.now?.() ?? Date.now();

function safely(fn) {
  try { fn(); } catch (err) { console.warn('Chronicle Sync | minion mark not shown', err); }
}

export function registerMinionMarks() {
  if (!fightTabOn()) return;
  const refresh = foundry.utils.debounce(() => safely(sync), 40);
  for (const hook of ['createCombat', 'updateCombat', 'deleteCombat', 'combatStart', 'createCombatant', 'updateCombatant',
    'deleteCombatant', 'updateCombatantGroup', 'createToken', 'updateToken', 'deleteToken']) {
    Hooks.on(hook, refresh);
  }
  Hooks.on('canvasReady', () => safely(() => { teardown(); build(); sync(); }));
  Hooks.on('canvasTearDown', () => safely(teardown));
  // Foundry places the token again as it moves; the ring follows.
  Hooks.on('refreshToken', (token) => safely(() => { if (rings.has(token.id)) place(token.id); }));
  Hooks.on('hoverToken', (token, hovered) => safely(() => onHover(token, hovered)));
}

function build() {
  const S = globalThis.PIXI;
  const parent = canvas.interface;
  if (!S?.Container || !parent) return;
  layer = new S.Container();
  layer.eventMode = 'none';
  // First child: anything added to the interface layer later, such as the condition looks, draws over it.
  parent.addChildAt(layer, 0);
}

function teardown() {
  clearTimeout(openTimer); clearTimeout(closeTimer);
  openTimer = closeTimer = null;
  pointed = null;
  stop();
  lastTurn = '';
  for (const id of [...rings.keys()]) drop(id);
  layer?.destroy({ children: true });
  layer = null;
}

function drop(id) {
  const r = rings.get(id);
  if (r?.g && !r.g.destroyed) r.g.destroy();
  rings.delete(id);
}

/** The fight on this scene whose turn is shown, or null (a practice fight is the Director's alone). */
function liveCombat() {
  const combat = game.combat;
  if (!combat?.started || !canvas?.ready || combat.scene?.id !== canvas.scene?.id) return null;
  if (!game.user?.isGM && isPractice(combat, FLAG_SCOPE)) return null;
  return combat;
}

/** Bring the rings in line with the fight: who acts, and who is pointed at. */
function sync() {
  if (!layer || layer.destroyed) { if (canvas?.ready) build(); if (!layer) return; }
  const combat = liveCombat();
  let next = new Set();
  if (combat) {
    const units = unitsOf(combat);
    next = actingMarks(units, actingUnit(combat, units)?.id ?? null, canvas.scene.id, !!game.user?.isGM);
    // A pointed-at minion that is no longer one (downed, removed) lets go.
    if (pointed && !minionPointedAt(units, pointed.tokenId, !!game.user?.isGM)) pointed = null;
  } else pointed = null;
  // A new turn plays its swell once; a ring that stays does not play again.
  const turn = combat ? `${combat.id}:${combat.round}:${combat.turn}` : '';
  const newTurn = turn !== lastTurn;
  lastTurn = turn;
  const want = new Map();
  for (const id of next) want.set(id, false);
  if (pointed) want.set(pointed.tokenId, true);
  for (const id of [...rings.keys()]) if (!want.has(id)) drop(id);
  for (const [id, strong] of want) {
    if (!canvas.tokens?.get(id)) { drop(id); continue; }
    const r = rings.get(id);
    if (!r) rings.set(id, { g: null, since: now(), strong });
    // Letting go of a minion goes back to the resting ring, not a second swell.
    else if (r.strong !== strong) { r.since = strong ? now() : 0; r.strong = strong; }
    else if (newTurn && !strong) r.since = now();
  }
  for (const id of rings.keys()) place(id);
  kick();
}

function graphic(r) {
  if (r.g && !r.g.destroyed) return r.g;
  const S = globalThis.PIXI;
  if (!S?.Graphics || !layer) return null;
  r.g = new S.Graphics();
  r.g.eventMode = 'none';
  layer.addChild(r.g);
  return r.g;
}

/** Draw and put one ring where its token is now; a token this person can't see has none. */
function place(id) {
  const r = rings.get(id);
  const token = canvas.tokens?.get(id);
  if (!r || !token) return;
  const g = graphic(r);
  if (!g) return;
  const show = !!token.visible && !token.document?.isSecret && (!token.document?.hidden || game.user?.isGM);
  g.visible = show;
  if (!show) return;
  const look = ringLook(currentMotion(), now() - r.since, r.strong);
  r.done = look.done;
  const radius = Math.max(token.w, token.h) / 2 + 3 + look.grow;
  const m = token.mesh?.position;
  const c = m && Number.isFinite(m.x) ? m : (token.center ?? { x: token.x + token.w / 2, y: token.y + token.h / 2 });
  g.clear();
  g.position.set(c.x, c.y);
  // PIXI 8 has stroke(); PIXI 7 has lineStyle(): the same pair hit-feel.mjs tries.
  if (typeof g.circle === 'function') {
    g.circle(0, 0, radius + 2).stroke({ color: MINT, width: look.width + 3, alpha: look.alpha * 0.22 });
    g.circle(0, 0, radius).stroke({ color: MINT, width: look.width, alpha: look.alpha });
  } else {
    g.lineStyle(look.width + 3, MINT, look.alpha * 0.22).drawCircle(0, 0, radius + 2);
    g.lineStyle(look.width, MINT, look.alpha).drawCircle(0, 0, radius);
  }
}

/** The frame loop runs only while a ring is still swelling or coming up, then stops: the steady ring needs none. */
function tick() {
  let busy = false;
  for (const id of rings.keys()) {
    place(id);
    if (!rings.get(id)?.done) busy = true;
  }
  if (!busy) stop();
}
function kick() {
  if (ticking || !rings.size || !canvas?.app?.ticker) return;
  ticking = true;
  canvas.app.ticker.add(tick);
}
function stop() {
  if (!ticking) return;
  ticking = false;
  canvas.app?.ticker?.remove(tick);
}

// ---- Pointing at a minion ---------------------------------------------------------------

function onHover(token, hovered) {
  const combat = liveCombat();
  if (!combat || !token?.id) return;
  if (hovered) {
    clearTimeout(closeTimer);
    clearTimeout(openTimer);
    const hit = minionPointedAt(unitsOf(combat), token.id, !!game.user?.isGM);
    // Moving from one minion to another keeps the strip and moves the ring.
    if (!hit) return;
    openTimer = setTimeout(() => safely(() => point(combat, hit)), PEEK_OPEN_MS);
  } else {
    clearTimeout(openTimer);
    if (pointed?.tokenId !== token.id) return;
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => safely(() => {
      pointed = null;
      peekStrip(combat, null, null);
      sync();
    }), PEEK_CLOSE_MS);
  }
}

function point(combat, hit) {
  pointed = hit;
  peekStrip(combat, hit.unitId, hit.tokenId);
  sync();
}
