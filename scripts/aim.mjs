/**
 * Chronicle Sync - ability then target, and the ring marker (Draw Steel)
 *
 * With Chronicle's Combat tab on, using an ability that picks N creatures
 * within reach, with nobody targeted yet, first lights up who it can reach:
 * a soft ring on each token in reach, a dim disc on each one out of reach or
 * behind a wall, and a bar saying how many to pick. A click on a lit token
 * targets it; once enough are picked the ability goes on with the system's
 * own steps (its dialog, roll and chat card read the targets), and the
 * targets clear after. Esc or Cancel stops; Without a target uses it with
 * nobody targeted.
 *
 * In a fight, a player's hero who can't use an ability now is told why and
 * may ask the Director (`play-asks.mjs`); the use goes on if they allow it.
 * With no Director connected the player may use it anyway. A Director is told
 * the same reasons and never stopped.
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
import { FLAG_SCOPE } from './constants.mjs';
import { abilityFigures, quietUse } from './hero-abilities.mjs';
import { readPlay } from './ability-play.mjs';
import { askDirector, takeBack } from './play-asks.mjs';
import { barWords, spendWords, testLines } from './_play-words.mjs';

const t = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.Fight.Aim.${key}`, data)
  : game.i18n.localize(`CHRONICLE.Fight.Aim.${key}`));

const p = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.Fight.Play.${key}`, data)
  : game.i18n.localize(`CHRONICLE.Fight.Play.${key}`));

/**
 * The use under way. `plan` is null when it picks nobody; `stop` is the check
 * in the way, `want` the creature it was let go on or asked for, `ask` the
 * open question to the Director, `past` the check they allowed, and `keep`
 * says the targets were there before.
 * @type {{item: object, config: object, plan: object|null, caster: object|null, looks: Map<object, string>, play: object, stop: object|null, want: object|null, past: object|null, ask: string, allowed: string, keep: boolean, drag: boolean, near: object|null, bar: HTMLElement, tick: Function|null}|null}
 */
let aim = null;
/** Whether Chronicle runs the Combat tab on this screen. */
let running = false;
/** What the turn strip knows of the fight, for one ability. */
let fightOfItem = () => ({});
/** The hero whose abilities the strip shows. */
export let stripHero = () => null;
const rings = new WeakMap();
/** Called whenever a pick starts, changes or ends. */
const watchers = new Set();
/** Screens that show the pick themselves, so the floating bar stays away. */
const hosts = new Set();
/** Who an ability could reach, lit while its row is rested on. @type {Map<object, string>|null} */
let peek = null;

/** The chat flag that says an ability was used past something in the way. */
export const PLAY_FLAG = 'play';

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
  if (look === 'far' || look === 'blocked') {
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

/** One way on from here: what pressing it does, and its word. The first is the main one. */
function waysOn() {
  const cancel = ['cancel', t('Cancel')];
  if (aim.stop) return aim.ask ? [cancel] : [game.users.activeGM ? ['ask', p('AskDirector')] : ['anyway', p('Anyway')], cancel];
  if (!aim.plan) return [['go', t('UseIt')], cancel];
  return [...(game.user.targets.size ? [['go', t('UseIt')]] : []), ['without', t('Without')], cancel];
}

/** Whether a creature is in the burst round the one using it; true for an area still to be placed. */
function inBurst(tokenId) {
  const d = aim.item.system.distance ?? {};
  const token = canvas.tokens.get(tokenId);
  if (!token || !aim.caster || !squareGrid() || !['burst', 'aura'].includes(d.type)) return true;
  return squaresBetween(spaceOf(aim.caster), spaceOf(token)) <= (Number(d.primary) || 0);
}

/** What the strip or the bar says of it, as plain text. */
function sayNow() {
  const own = aim.item.actor?.type === 'hero';
  const type = aim.item.system.type;
  if (aim.stop) return { spends: '', no: barWords(aim.stop, p), tests: [], waiting: aim.ask ? p('Asked') : '' };
  const bar = aim.play.checks.find((c) => !c.ok && c.k !== 'target');
  return {
    spends: spendWords(aim.play, type, p, { own }),
    no: aim.allowed ? '' : barWords(bar, p),
    tests: testLines(aim.play.test && { ...aim.play.test, rows: aim.play.test.rows.filter((row) => inBurst(row.id)) }, (id) => readableName(canvas.tokens.get(id)), p),
    waiting: '',
  };
}

function barHtml() {
  const say = sayNow();
  const picked = game.user.targets.size;
  const pick = aim.plan && !aim.stop ? `${t('Pick', { n: aim.plan.count })}${aim.plan.count > 1 ? ` · ${t('Picked', { n: picked, count: aim.plan.count })}` : ''}` : '';
  const lines = [pick, say.spends, ...say.tests].filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join('');
  return `<div class="cs-aimtext"><b>${esc(aim.item.name)}${aim.want ? ` ${esc(p('At', { name: readableName(aim.want) || p('Someone') }))}` : ''}</b>${lines}${say.no ? `<span class="cs-play-no">${esc(say.no)}</span>` : ''}${say.waiting ? `<span>${esc(say.waiting)}</span>` : ''}</div>`
    + `<span class="cs-aimacts">${waysOn().map(([how, word], i) => `<button type="button" class="${i === 0 && how !== 'without' && how !== 'cancel' ? 'cs-fbtn go' : 'cs-fquiet'}" data-aim="${how}">${esc(word)}</button>`).join('')}</span>`;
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

/** An ability's play, read for the person at this screen. */
function playOf(item, config) {
  const { caster, looks } = aimRead(item);
  const figures = abilityFigures(item);
  if (figures.odds) {
    // What was picked on the sheet is rolled too, so it is counted here.
    figures.edges += Number(config.modifiers?.edges) || 0;
    figures.banes += Number(config.modifiers?.banes) || 0;
  }
  const play = readPlay(item, {
    gm: game.user.isGM, caster, looks, tokens: canvas?.tokens?.placeables ?? [],
    figures: figures.odds ? figures : null, fight: fightOfItem(item) ?? {},
  });
  // A wall in between shows as out of reach does.
  const rows = new Map((play.targets ?? []).map((row) => [row.id, row.look]));
  const seen = new Map([...(looks ?? [])].filter(([tk]) => rows.has(tk.id)).map(([tk]) => [tk, rows.get(tk.id)]));
  return { caster, play, looks: seen };
}

/** What holds a player's hero back in a fight; a Director is never held. */
function stopFor(item, play) {
  if (game.user.isGM || item.actor?.type !== 'hero' || !fightOfItem(item)?.inFight) return null;
  return play.checks.find((c) => !c.ok && c.k !== 'target') ?? null;
}

function start(item, config, { plan, keep = false, drag = false }) {
  stop();
  peek = null;
  const read = playOf(item, config);
  // Begin from nobody targeted, so the count on the bar is the truth.
  if (!keep) game.user.updateTokenTargets?.([]);
  const bar = document.createElement('div');
  bar.id = 'chronicle-aim-bar';
  bar.setAttribute('role', 'status');
  document.body.appendChild(bar);
  aim = {
    item, config, plan, caster: read.caster, looks: plan ? read.looks : new Map(), play: read.play,
    stop: stopFor(item, read.play), want: null, past: null, ask: '', allowed: '', keep, drag, near: null, bar, tick: null,
  };
  bar.addEventListener('click', onBar);
  if (plan && currentMotion() !== 'off') {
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
  if (was.ask) takeBack(was.ask);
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

/**
 * The note the chat line carries when something stood in the way, or null. A
 * monster's never does: what it lacks is Malice, which players aren't told.
 */
function noteOf({ item, play, past, allowed }) {
  if (item.actor?.type !== 'hero') return null;
  const bar = past ?? (game.user.isGM && fightOfItem(item)?.inFight ? play.checks.find((c) => !c.ok && c.k === 'cost') : null);
  return bar ? { why: bar.why, short: bar.data?.short ?? 0, label: bar.data?.label ?? '', by: allowed } : null;
}

async function finish(withTargets) {
  if (!aim) return;
  const { item, config, caster } = aim;
  const note = noteOf(aim);
  stop();
  if (!withTargets) game.user.updateTokenTargets?.([]);
  // Draw Steel counts flanking, height, a foe beside you and a taunt only for
  // the token that is controlled, so the one using it is taken up first.
  if (caster && !caster.controlled && caster.isOwner) caster.control({ releaseOthers: true });
  try {
    await quietUse(item, { ...config, csAimed: true }, note ? { data: { flags: { [FLAG_SCOPE]: { [PLAY_FLAG]: note } } } } : {});
  } catch (err) {
    log.warn('Aim: the ability could not go on', err);
  }
  // Targets clear after the roll, so the next ability starts fresh.
  if (withTargets) game.user.updateTokenTargets?.([]);
}

/** The creature at a place on the screen, when the map itself is under it. */
function tokenAt(x, y) {
  if (!aim || document.elementFromPoint(x, y) !== canvas.app?.view) return null;
  const at = canvas.canvasCoordinatesFromClient?.({ x, y });
  return at ? [...aim.looks.keys()].reverse().find((tk) => tk.bounds?.contains?.(at.x, at.y)) ?? null : null;
}

function onPointer(ev) {
  if (!aim || aim.drag || ev.button !== 0 || ev.target !== canvas.app?.view) return;
  const token = tokenAt(ev.clientX, ev.clientY);
  if (!token) return;
  ev.stopImmediatePropagation();
  ev.preventDefault();
  // A finger can't rest on a creature first, so its first press shows the play.
  if (ev.pointerType === 'touch' && aim.near !== token) { nearTo(token); return; }
  toggle(token);
}

/** Show one creature's line of the play, or nobody's. */
function nearTo(token) {
  if (!aim || aim.near === token) return;
  aim.near = token;
  tell();
}

/** Pick or unpick one token, going on once enough are picked. */
function toggle(token) {
  const look = aim?.looks.get(token);
  if (!look || aim.stop) return;
  // Past its reach or behind a wall: the Director's to settle.
  if (look !== 'pick' && !game.user.isGM) {
    Object.assign(aim, { want: token, stop: { k: 'target', ok: false, why: look === 'blocked' ? 'NoLine' : 'TooFar' } });
    redrawAll();
    return;
  }
  const on = !game.user.targets.has(token);
  token.setTarget(on, { releaseOthers: false, groupSelection: true });
  if (game.user.targets.size >= aim.plan.count) { finish(true); return; }
  redrawAll();
}

/** Put the question to the Director. */
function askNow() {
  if (!aim?.stop || aim.ask) return;
  const mine = aim;
  aim.ask = askDirector(aim.item, aim.stop, (yes) => {
    if (aim !== mine) return;
    aim.ask = '';
    if (yes) goOn('director');
    else {
      ui.notifications?.info(p('SaidNo'));
      answerAim('cancel');
    }
  });
  redrawAll();
}

/** What was in the way is settled: pick somebody, or use it. */
function goOn(allowed) {
  const { want } = aim;
  Object.assign(aim, { allowed, past: aim.stop, stop: null, want: null });
  if (want) {
    want.setTarget(true, { releaseOthers: false, groupSelection: true });
    if (game.user.targets.size >= aim.plan.count) finish(true);
    else redrawAll();
  } else if (aim.plan && !aim.keep) redrawAll();
  else finish(aim.keep);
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
 * The use under way, or null, with everything a screen says of it as plain text.
 * @returns {{item: object, count: number, picked: number, near: {id: string, name: string, img: string, on: boolean}[], say: {spends: string, no: string, tests: string[], waiting: string}, ways: string[][], stopped: boolean, drag: boolean, picks: boolean, at: string}|null}
 */
export function aimNow() {
  if (!aim) return null;
  const near = aim.stop ? [] : [...aim.looks].filter(([token, look]) => look === 'pick' && !token.destroyed)
    .map(([token]) => ({ id: token.id, name: readableName(token), img: token.document.texture?.src ?? '', on: game.user.targets.has(token) }));
  return {
    item: aim.item, count: aim.plan?.count ?? 0, picked: game.user.targets.size, near,
    say: sayNow(), ways: waysOn(), stopped: !!aim.stop, drag: aim.drag, picks: !!aim.plan, at: aim.want ? readableName(aim.want) || p('Someone') : '',
  };
}

/**
 * What the held card needs: the play, and the creature it is over or beside.
 * @returns {{item: object, play: object, caster: object|null, token: object|null, name: string, row: object|null, stop: string}|null}
 */
export function aimCard() {
  if (!aim) return null;
  const token = aim.near?.destroyed ? null : aim.near;
  return {
    item: aim.item, play: aim.play, caster: aim.caster, token, name: token ? readableName(token) : '',
    row: token ? aim.play.targets?.find((x) => x.id === token.id) ?? null : null,
    stop: aim.stop ? barWords(aim.stop, p) : '',
  };
}

/** Start using an ability from a screen. Returns false where Chronicle doesn't run the pick. */
export function beginPlay(item, { config = {}, drag = false } = {}) {
  if (!running || !canvas?.ready || item?.type !== 'ability') return false;
  start(item, config, { plan: squareGrid() && casterOf(item) ? aimPlan(item.system, { anyUse: true }) : null, drag });
  return true;
}

/** Say which creature is under the pointer. */
export function aimOver(x, y) {
  if (aim) nearTo(tokenAt(x, y));
}

/** The same by id, for a face in a list; null for nobody. */
export function aimBeside(tokenId) {
  if (aim) nearTo(tokenId ? [...aim.looks.keys()].find((tk) => tk.id === tokenId) ?? null : null);
}

/**
 * Let go of a dragged ability. On a creature it is used on them, or asked for
 * when something stops it. One that picks nobody is used anywhere on the map.
 * @returns {boolean}  false when nothing came of it and it went back
 */
export function dropPlay(x, y) {
  if (!aim?.drag) return false;
  const token = tokenAt(x, y);
  const onMap = document.elementFromPoint(x, y) === canvas.app?.view;
  aim.drag = false;
  aim.near = null;
  if (token || (onMap && !aim.plan)) {
    if (aim.stop) { aim.want = token; redrawAll(); }
    else if (token) toggle(token);
    else finish(false);
    return true;
  }
  answerAim('cancel');
  return false;
}

/** Pick a token by id, as a click on it does. */
export function aimAt(tokenId) {
  const token = [...(aim?.looks.keys() ?? [])].find((tk) => tk.id === tokenId);
  if (token) toggle(token);
}

/** Go on, go on without a target, ask, or stop. @param {'go'|'without'|'ask'|'anyway'|'cancel'} how */
export function answerAim(how) {
  if (!aim) return;
  if (how === 'ask') askNow();
  else if (how === 'anyway' && aim.stop && !game.users.activeGM) goOn('nobody');
  else if (how === 'go' && !aim.stop) finish(!!aim.plan || aim.keep);
  else if (how === 'without' && !aim.stop) finish(false);
  // Turning back from one creature past its reach leaves the pick open.
  else if (how === 'cancel' && aim.stop?.k === 'target') {
    if (aim.ask) takeBack(aim.ask);
    Object.assign(aim, { want: null, stop: null, ask: '' });
    redrawAll();
  } else if (how === 'cancel') { stop(); game.user.updateTokenTargets?.([]); }
}

/** Let the turn strip say what a fight allows one ability, and whose abilities it shows. */
export function readFightWith(fight, hero) {
  fightOfItem = fight;
  stripHero = hero;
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

/** What a use that can't be paid in full spends: what there is, never below the least it may hold. */
function spendWhatThereIs(item, dialog) {
  const core = item.actor?.system?.coreResource;
  const pay = dialog?.context?.resource;
  const cost = Number(item.system.resource) || 0;
  if (!core || !pay || !cost || !fightOfItem(item)?.inFight) return;
  const have = (Number(pay.current) || 0) - (Number(core.minimum) || 0);
  if (have < cost) pay.value = Math.max(0, have);
}

/**
 * The system's step before an ability's dialog: stop it once to pick
 * targets when nobody is targeted and the ability picks within reach, or
 * when something stands in the way of a player's hero. A Director also sees
 * the chances first when it is the targets who roll.
 */
function onPreUse(item, config, dialog) {
  if (config?.csAimed) { spendWhatThereIs(item, dialog); return true; }
  const keep = game.user.targets.size > 0;
  const plan = !keep && squareGrid() && casterOf(item) ? aimPlan(item?.system) : null;
  const stopped = game.user.isGM ? null : stopFor(item, playOf(item, config ?? {}).play);
  if (!plan && !stopped && (keep || !game.user.isGM || !item.system.power?.roll?.reactive)) return true;
  start(item, config ?? {}, { plan, keep });
  return false;
}

/** Wire it. `on` says whether Chronicle runs the Combat tab. */
export function registerAim(on) {
  if (!on || game.system?.id !== 'draw-steel') return;
  running = true;
  Hooks.on('ds.preUseAbility', (item, config, dialog) => {
    try { return onPreUse(item, config, dialog); } catch (err) { log.warn('Aim: could not light up targets', err); return true; }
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
