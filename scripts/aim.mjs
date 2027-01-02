/**
 * Chronicle Sync - ability then target, and the ring marker (Draw Steel)
 *
 * With Chronicle's Combat tab on, using an ability that picks N creatures
 * within reach, with nobody targeted yet, first lights up who it can reach:
 * a soft ring on each token in reach, a dim disc on each one out of reach,
 * and a bar saying how many to pick. A click on a lit token targets it; once
 * enough are picked the ability goes on with the system's own steps (its
 * dialog, roll and chat card read the targets), and the targets clear after.
 * Esc or Cancel stops; Without a target uses it with nobody targeted.
 *
 * An area this person places for an ability (the system's grid-aligned
 * template) also targets every creature with any square inside it, not only
 * those whose centre is.
 *
 * Targets show as a ring on the ground in the targeting person's colour,
 * not Foundry's arrows and pips. Every client draws its own rings; nothing
 * here writes a document.
 */

import { aimLook, aimPlan, squareCentres, squaresBetween } from './_aim.mjs';
import { escapeHtml as esc } from './_escape-html.mjs';
import { currentMotion } from './motion.mjs';
import { log } from './logger.mjs';

const t = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.Fight.Aim.${key}`, data)
  : game.i18n.localize(`CHRONICLE.Fight.Aim.${key}`));

/** @type {{item: object, config: object, plan: object, caster: object, looks: Map<object, string>, bar: HTMLElement, tick: Function|null}|null} */
let aim = null;
const rings = new WeakMap();
/** Called whenever a pick starts, changes or ends. */
const watchers = new Set();
/** Screens that show the pick themselves, so the floating bar stays away. */
const hosts = new Set();
/** Who an ability could reach, lit while its row is rested on. @type {Map<object, string>|null} */
let peek = null;

// ---- Measuring -------------------------------------------------------------------

/** Squares are counted on a square grid only; other grids keep the system's own flow. */
function squareGrid() {
  return !!canvas?.ready && canvas.grid?.type === CONST.GRID_TYPES.SQUARE;
}

function spaceOf(token) {
  const size = canvas.grid?.size || 100;
  const d = token.document;
  return { x: Math.round(d.x / size), y: Math.round(d.y / size), w: Math.max(1, Math.round(d.width)), h: Math.max(1, Math.round(d.height)) };
}

function looksFor(item, plan, caster) {
  const out = new Map();
  const D = CONST.TOKEN_DISPOSITIONS;
  const mine = caster.document.disposition;
  // The system's own rule for who an ability can target (sides, objects, self), where it has one.
  const valid = typeof item?.system?.validTarget === 'function' ? (tk) => item.system.validTarget(tk.document) : null;
  for (const token of canvas.tokens?.placeables ?? []) {
    if (!token.actor || !token.visible || token.document.hidden && !game.user.isGM) continue;
    const squares = squaresBetween(spaceOf(caster), spaceOf(token));
    if (valid) {
      if (valid(token)) out.set(token, squares <= plan.reach ? 'pick' : 'far');
      continue;
    }
    const disp = token.document.disposition;
    const look = aimLook(plan, {
      self: token === caster || token.actor === caster.actor,
      sameSide: disp === mine,
      neutral: disp === D.NEUTRAL || disp === D.SECRET,
      squares,
    });
    if (look) out.set(token, look);
  }
  return out;
}

// ---- Drawing -----------------------------------------------------------------------

function colourOf(user) {
  const c = Number(user?.color ?? 0xffe9a8);
  return Number.isFinite(c) ? c : 0xffe9a8;
}

function ringFor(token) {
  let g = rings.get(token);
  // A token redraw drops its children, so a ring no longer on it is made again.
  if (!g || g.destroyed || g.parent !== token) {
    g = new PIXI.Graphics();
    g.eventMode = 'none';
    token.addChildAt(g, 0);
    rings.set(token, g);
  }
  return g;
}

/** Draw a token's rings: who targets it, and, while picking, whether it can be picked. */
function drawRings(token) {
  if (!token || token.destroyed) return;
  // Chronicle's ring stands in for Foundry's arrows and pips.
  if (token.targetArrows) token.targetArrows.visible = false;
  if (token.targetPips) token.targetPips.visible = false;
  const users = [...(token.targeted ?? [])];
  const look = (aim?.looks ?? peek)?.get(token) ?? null;
  if (!users.length && !look) {
    const g = rings.get(token);
    if (g && !g.destroyed) g.clear();
    return;
  }
  const g = ringFor(token);
  g.clear();
  const cx = token.w / 2;
  const cy = token.h / 2;
  const base = Math.max(token.w, token.h) / 2 + 4;
  if (look === 'far') {
    g.beginFill(0x0a080e, 0.5).drawCircle(cx, cy, base).endFill();
  } else if (look === 'pick' && !users.length) {
    g.lineStyle(6, 0xffffff, 0.2).drawCircle(cx, cy, base);
    g.lineStyle(2, 0xffffff, 0.9).drawCircle(cx, cy, base);
  }
  users.forEach((user, i) => {
    const c = colourOf(user);
    const r = base + i * 7;
    g.lineStyle(9, c, 0.18).drawCircle(cx, cy, r);
    g.lineStyle(3, c, 0.95).drawCircle(cx, cy, r);
    // A dashed ring just outside, so the mark reads on any map.
    const outer = r + 7;
    g.lineStyle(2, c, 0.7);
    const n = 24;
    for (let k = 0; k < n; k += 2) {
      const a0 = (k / n) * Math.PI * 2;
      g.moveTo(cx + Math.cos(a0) * outer, cy + Math.sin(a0) * outer);
      g.arc(cx, cy, outer, a0, ((k + 1) / n) * Math.PI * 2);
    }
  });
}

// ---- Picking -------------------------------------------------------------------------

function barHtml() {
  const picked = game.user.targets.size;
  return `<div class="cs-aimtext"><b>${esc(aim.item.name)}</b><span>${esc(t('Pick', { n: aim.plan.count }))} · ${esc(t('Picked', { n: picked, count: aim.plan.count }))}</span></div>`
    + `<span class="cs-aimacts">`
    + (picked ? `<button type="button" class="cs-fbtn go" data-aim="go">${esc(t('UseIt'))}</button>` : '')
    + `<button type="button" class="cs-fquiet" data-aim="without">${esc(t('Without'))}</button>`
    + `<button type="button" class="cs-fquiet" data-aim="cancel">${esc(t('Cancel'))}</button></span>`;
}

function redrawAll() {
  for (const token of canvas.tokens?.placeables ?? []) drawRings(token);
  if (aim?.bar) {
    aim.bar.innerHTML = barHtml();
    aim.bar.hidden = hosts.size > 0;
  }
  tell();
}

function tell() {
  for (const fn of watchers) {
    try { fn(); } catch (err) { log.debug('Aim: a screen could not redraw', err); }
  }
}

function start(item, config, caster, plan) {
  stop();
  peek = null;
  // Begin from nobody targeted, so the count on the bar is the truth.
  game.user.updateTokenTargets?.([]);
  const bar = document.createElement('div');
  bar.id = 'chronicle-aim-bar';
  bar.setAttribute('role', 'status');
  document.body.appendChild(bar);
  aim = { item, config, plan, caster, looks: looksFor(item, plan, caster), bar, tick: null };
  bar.addEventListener('click', onBar);
  if (currentMotion() !== 'off') {
    // The lit rings breathe gently until a pick is made or it stops.
    let time = 0;
    aim.tick = (dt) => {
      time += dt / 60;
      const alpha = 0.7 + 0.3 * Math.sin(time * 3.4);
      for (const [token, look] of aim?.looks ?? []) {
        const g = rings.get(token);
        if (look === 'pick' && g && !g.destroyed && !token.targeted?.size) g.alpha = alpha;
      }
    };
    canvas.app.ticker.add(aim.tick);
  }
  document.addEventListener('pointerdown', onPointer, true);
  document.addEventListener('keydown', onKey, true);
  redrawAll();
}

function stop() {
  if (!aim) return;
  const was = aim;
  aim = null;
  if (was.tick) canvas.app?.ticker?.remove(was.tick);
  was.bar?.remove();
  document.removeEventListener('pointerdown', onPointer, true);
  document.removeEventListener('keydown', onKey, true);
  for (const token of was.looks.keys()) {
    const g = rings.get(token);
    if (g && !g.destroyed) g.alpha = 1;
    drawRings(token);
  }
  tell();
}

async function finish(withTargets) {
  if (!aim) return;
  const { item, config } = aim;
  stop();
  if (!withTargets) game.user.updateTokenTargets?.([]);
  try {
    await item.system.use({ ...config, csAimed: true });
  } catch (err) {
    log.warn('Aim: the ability could not go on', err);
  }
  // Targets clear after the roll, so the next ability starts fresh.
  if (withTargets) game.user.updateTokenTargets?.([]);
}

function onPointer(ev) {
  if (!aim || ev.button !== 0 || ev.target !== canvas.app?.view) return;
  const at = canvas.canvasCoordinatesFromClient?.({ x: ev.clientX, y: ev.clientY });
  if (!at) return;
  const token = [...aim.looks.keys()].reverse().find((tk) => tk.bounds?.contains?.(at.x, at.y));
  if (!token) return;
  ev.stopImmediatePropagation();
  ev.preventDefault();
  toggle(token);
}

/** Pick or unpick one token, going on once enough are picked. */
function toggle(token) {
  if (!aim || aim.looks.get(token) !== 'pick') return;
  const on = !game.user.targets.has(token);
  token.setTarget(on, { releaseOthers: false, groupSelection: true });
  if (game.user.targets.size >= aim.plan.count) { finish(true); return; }
  redrawAll();
}

function onKey(ev) {
  if (!aim || ev.key !== 'Escape') return;
  const el = document.activeElement;
  if (el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))) return;
  ev.stopImmediatePropagation();
  stop();
  game.user.updateTokenTargets?.([]);
}

function onBar(ev) {
  const b = ev.target.closest('[data-aim]');
  if (b) answerAim(b.dataset.aim);
}

// ---- For a screen that shows the pick itself ------------------------------------------

/** A token's name as this person may read it on the map. */
function readableName(token) {
  const d = token.document;
  const shown = [CONST.TOKEN_DISPLAY_MODES.HOVER, CONST.TOKEN_DISPLAY_MODES.ALWAYS].includes(d.displayName);
  const inFight = game.combats?.some((c) => c.started && c.combatants.some((x) => x.tokenId === d.id && !x.hidden));
  return game.user.isGM || token.isOwner || (!d.isSecret && (shown || inFight)) ? d.name : '';
}

/**
 * The pick under way, or null.
 * @returns {{item: object, count: number, picked: number, near: {id: string, name: string, img: string, on: boolean}[]}|null}
 */
export function aimNow() {
  if (!aim) return null;
  const near = [...aim.looks].filter(([token, look]) => look === 'pick' && !token.destroyed)
    .map(([token]) => ({ id: token.id, name: readableName(token), img: token.document.texture?.src ?? '', on: game.user.targets.has(token) }));
  return { item: aim.item, count: aim.plan.count, picked: game.user.targets.size, near };
}

/** Pick a token by id, as a click on it does. */
export function aimAt(tokenId) {
  const token = [...(aim?.looks.keys() ?? [])].find((tk) => tk.id === tokenId);
  if (token) toggle(token);
}

/** Go on, go on without a target, or stop. @param {'go'|'without'|'cancel'} how */
export function answerAim(how) {
  if (!aim) return;
  if (how === 'go') finish(true);
  else if (how === 'without') finish(false);
  else { stop(); game.user.updateTokenTargets?.([]); }
}

/** Be told of every change to the pick. Returns a function that stops it. */
export function watchAim(fn) {
  watchers.add(fn);
  return () => watchers.delete(fn);
}

/** Show the pick in a screen instead of the floating bar, until the returned function is called. */
export function hostAim() {
  const me = {};
  hosts.add(me);
  if (aim?.bar) aim.bar.hidden = true;
  return () => {
    hosts.delete(me);
    if (aim?.bar) aim.bar.hidden = hosts.size > 0;
  };
}

/**
 * Whether an ability reaches a creature on this scene: null when it cannot be
 * told (no square grid, an area, a token that is not here).
 * @param {object} item
 * @param {object} actor
 * @returns {boolean|null}
 */
export function reaches(item, actor) {
  const d = item?.system?.distance ?? {};
  const far = Math.max(Number(d.primary) || 0, d.type === 'meleeRanged' ? Number(d.secondary) || 0 : 0);
  const caster = squareGrid() && ['melee', 'ranged', 'meleeRanged'].includes(d.type) && far > 0 ? casterOf(item) : null;
  const there = caster ? (actor?.getActiveTokens?.().filter((tk) => tk.scene === canvas.scene) ?? []) : [];
  if (!there.length) return null;
  return there.some((tk) => squaresBetween(spaceOf(caster), spaceOf(tk)) <= far);
}

/**
 * Who uses an ability, and how each creature this person sees stands to it.
 * @param {object} item
 * @returns {{caster: object|null, looks: Map<object, string>|null}}  looks is null when it picks nobody or can't be measured
 */
export function aimRead(item) {
  const caster = canvas?.ready ? casterOf(item) : null;
  const plan = caster && squareGrid() ? aimPlan(item?.system, { anyUse: true }) : null;
  return { caster, looks: plan ? looksFor(item, plan, caster) : null };
}

/** Light up who an ability can reach without starting it; null puts the lights out. */
export function peekReach(item) {
  if (aim) return;
  const was = peek;
  const plan = item && squareGrid() ? aimPlan(item.system) : null;
  const caster = plan ? casterOf(item) : null;
  peek = caster ? looksFor(item, plan, caster) : null;
  for (const token of new Set([...(was?.keys() ?? []), ...(peek?.keys() ?? [])])) drawRings(token);
}

// ---- Areas ---------------------------------------------------------------------------

/** Target each creature with a square inside an ability's area, as the ability allows. */
function targetArea(region) {
  const source = region?.flags?.['draw-steel']?.abilitySource;
  if (!source || !squareGrid() || region.parent !== canvas.scene) return;
  const ability = fromUuidSync(source);
  const size = canvas.grid?.size || 100;
  const ids = [];
  for (const token of canvas.tokens?.placeables ?? []) {
    if (!token.actor || !token.visible) continue;
    if (typeof ability?.system?.validTarget === 'function' && !ability.system.validTarget(token.document)) continue;
    const elevation = token.document.elevation ?? 0;
    if (squareCentres(spaceOf(token), size).some((p) => region.testPoint({ ...p, elevation }))) ids.push(token.id);
  }
  // The area is the whole pick: earlier targets give way to it.
  if (ids.length) canvas.tokens.setTargets(ids, { mode: 'replace' });
}

// ---- Wiring ----------------------------------------------------------------------------

/** The token being played: the one controlled, else the actor's first on this scene. */
function casterOf(item) {
  const own = item.actor?.getActiveTokens?.().filter((tk) => tk.scene === canvas.scene) ?? [];
  return own.find((tk) => tk.controlled) ?? own[0] ?? null;
}

/**
 * The system's step before an ability's dialog: stop it once to pick
 * targets when nobody is targeted and the ability picks within reach.
 */
function onPreUse(item, config) {
  if (config?.csAimed || game.user.targets.size) return true;
  const plan = aimPlan(item?.system);
  if (!plan || !squareGrid()) return true;
  const caster = casterOf(item);
  if (!caster) return true;
  start(item, config ?? {}, caster, plan);
  return false;
}

/** Wire it. `on` says whether Chronicle runs the Combat tab. */
export function registerAim(on) {
  if (!on || game.system?.id !== 'draw-steel') return;
  Hooks.on('ds.preUseAbility', (item, config) => {
    try { return onPreUse(item, config); } catch (err) { log.warn('Aim: could not light up targets', err); return true; }
  });
  // A ring is decoration: a failure to draw one never stops the token.
  const safely = (fn) => { try { fn(); } catch (err) { log.debug('Aim: a target ring was not drawn', err); } };
  Hooks.on('refreshToken', (token) => safely(() => drawRings(token)));
  Hooks.on('targetToken', (_user, token) => safely(() => { drawRings(token); if (aim) redrawAll(); }));
  Hooks.on('canvasTearDown', () => { peek = null; stop(); });
  // After the system's own targeting of the area, so this only adds to it.
  Hooks.on('createRegion', (region, _options, userId) => {
    if (userId !== game.user.id) return;
    setTimeout(() => safely(() => targetArea(region)), 50);
  });
}
