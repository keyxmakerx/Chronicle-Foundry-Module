/**
 * Chronicle Sync - the turn ribbon (Draw Steel)
 *
 * While a fight runs on the scene a person is looking at, a ribbon over the
 * top of the map shows the round as faces in turn order: the turns taken,
 * who is acting now, who is next and the rest, as the rules would run them.
 * A face opens its details and what this person may do with it; the arrow
 * opens quick actions for the turn being taken. Each person switches it on
 * or off for themselves (client setting `turnRibbon`, on by default, also in
 * the widgets drawer) and can drag, lock or fold it like the other widgets.
 * Under each face sit its effects as circles (see _fight-effects.mjs): a
 * circle opens the bar of that face's effects, and the + beside them opens
 * the picker. Everything it changes goes through the Combat tab's asks, so
 * the same checks apply; it writes no document of its own.
 *
 * The one screen (screen-shell.mjs) borrows it: the same faces, panels and
 * actions are drawn inside it (hostTurnOrder), and the ribbon floats only while
 * that screen stands at the side behind another tab, so the turn order is never
 * out of sight. The setting counts only when that screen could not run.
 */

import { escapeHtml as esc } from './_escape-html.mjs';
import { icon } from './_screen-icons.mjs';
import { getSetting, setSetting } from './settings.mjs';
import { currentMotion } from './motion.mjs';
import { screenLive } from './screen-switch.mjs';
import { clampPlace } from './_calendar-view-model.mjs';
import { putAwayWidget } from './widget-drawer.mjs';
import { armRail, railFocus, railHtml, restoreRailFocus } from './widget-rail.mjs';
import { ribbonOrder } from './_fight-turns.mjs';
import { staminaBar } from './_fight-view.mjs';
import {
  actingUnit, ask, buildView, circlesFor, fightOf, fightTabOn, interjectAbility, minionsFor, ownsUnit, pickableStatuses,
  sourceActor, turnEntries, unitsOf,
} from './fight-tab.mjs';
import { minionCount } from './_summons.mjs';
import { circleHtml, circleLabel, fxBarHtml, mayAddOn, ringLeft } from './_fight-effects.mjs';
import { explaining, onExplainChange, toggleExplain } from './fight-explain.mjs';
import { FLOURISHES, flourishFor, setFlourish } from './fight-flourish.mjs';
import { isPractice } from './_fight-practice.mjs';
import { FLAG_SCOPE } from './constants.mjs';

const t = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.Fight.Ribbon.${key}`, data)
  : game.i18n.localize(`CHRONICLE.Fight.Ribbon.${key}`));
const fxT = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.Fight.Effects.${key}`, data)
  : game.i18n.localize(`CHRONICLE.Fight.Effects.${key}`));

/** @type {HTMLElement|null} */
let wid = null;
/** The face whose panel is open, and whether the quick bar is open. */
let openFace = null;
let barOpen = false;
/**
 * The face whose effects bar is open: `sel` is the effect row opened in it
 * (combatant id and effect id), `adding` the picker's choices so far.
 * @type {{key: string, id: string, sel: string|null, adding: {member: string|null, status: string|null, end: string}|null}|null}
 */
let openFx = null;
const FX_SHOWN = 2;
let drag = null;
/**
 * Where the one screen wants the turn order drawn, or null.
 * @type {{strip: HTMLElement, drop: HTMLElement, draw?: (model: object) => string, onDraw?: (state: {open: string, key: string}) => void}|null}
 */
let host = null;

function savedPlace() {
  const p = getSetting('turnRibbonPlace');
  return p && typeof p === 'object' ? p : {};
}

function savePlace(patch) {
  setSetting('turnRibbonPlace', { ...savedPlace(), ...patch }).catch((err) => {
    console.debug('Chronicle: saving the turn ribbon spot failed', err?.message);
  });
}

/** The fight this person is looking at: the one on their scene, started. */
function shownCombat() {
  const sceneId = canvas?.scene?.id;
  // Players are shown no practice fight.
  const onScene = game.combats?.filter((c) => c.started && (!c.scene || c.scene.id === sceneId)
    && (game.user?.isGM || !isPractice(c, FLAG_SCOPE))) ?? [];
  return onScene.find((c) => c.active) ?? onScene[0] ?? null;
}

function applyPlace() {
  if (!wid) return;
  const p = savedPlace();
  const box = wid.getBoundingClientRect();
  const view = { width: window.innerWidth, height: window.innerHeight };
  // Centred over the map, just under the top of the screen, until moved.
  const spot = Number.isFinite(p.x) && Number.isFinite(p.y) ? p : { x: (view.width - box.width) / 2, y: 52 };
  const at = clampPlace(spot, box, view);
  wid.style.left = `${at.x}px`;
  wid.style.top = `${at.y}px`;
}

// ---- Markup ---------------------------------------------------------------------

/** A face's picture, or a plain mark where the picture is not shown. */
function faceImg(src) {
  return src ? `<img src="${esc(src)}" alt="">` : '<span class="cs-trnoface" aria-hidden="true"><i class="fa-solid fa-question"></i></span>';
}

/** One face in turn order with its effects; pressing either opens what hangs under it. */
export function faceHtml(face) {
  const pill = face.when === 'now' ? `<span class="cs-trpill now">${esc(t('Now'))}</span>`
    : face.when === 'next' ? `<span class="cs-trpill">${esc(t('Next'))}</span>` : '';
  const badges = [face.hand ? (host ? `<span class="scr-hnd">${icon('hand')}</span>` : '✋') : '', face.armed ? '↪' : ''].filter(Boolean).join('');
  const label = [face.name, face.when === 'now' ? t('Now') : face.when === 'next' ? t('Next') : face.when === 'done' ? t('Done') : '',
    face.minions ? t('Minions', { n: face.minions }) : ''].filter(Boolean).join(', ');
  return `<div class="cs-trcol${openFx?.key === face.key ? ' is-fx' : ''}" role="listitem">`
    + `<button type="button" class="cs-trface side-${face.side} is-${face.when}${openFace === face.key ? ' is-open' : ''}" data-tr="face" data-id="${esc(face.id)}" data-key="${esc(face.key)}" aria-label="${esc(label)}">`
    + `${pill}${faceImg(face.img)}<span class="cs-trname">${esc(face.name)}</span>`
    + (face.hp ? staminaBar(face.hp.value, face.hp.max) : '<span class="cs-fbar is-blank"></span>')
    + (badges ? `<span class="cs-trbadge" aria-hidden="true">${badges}</span>` : '')
    + (face.minions ? `<i class="cs-trmn" title="${esc(t('Minions', { n: face.minions }))}" aria-hidden="true">${esc(face.minions)}</i>` : '')
    + `</button>${fxStripHtml(face)}</div>`;
}

/** A face's circles: the first few, a "+N" for the rest, and the + for whoever may add. */
function fxStripHtml(face) {
  const all = face.fx ?? [];
  const room = face.canAdd ? FX_SHOWN : FX_SHOWN + 1;
  const shown = all.length > room ? all.slice(0, room - 1) : all;
  const more = all.length - shown.length;
  const open = (extra) => `data-tr="fxopen" data-key="${esc(face.key)}" data-id="${esc(face.id)}"${extra}`;
  const dots = shown.map((f) => `<button type="button" class="cs-fxbtn" ${open(` data-fx="${esc(f.key)}"`)} aria-label="${esc(f.label)}">`
    + `${circleHtml(f.circle, f.left, { label: f.label })}</button>`).join('');
  const rest = more ? `<button type="button" class="cs-fxmore" ${open('')} aria-label="${esc(fxT('More', { n: more }))}">+${more}</button>` : '';
  const plus = face.canAdd ? `<button type="button" class="cs-fxadd" data-tr="fxadd" data-key="${esc(face.key)}" data-id="${esc(face.id)}" title="${esc(fxT('PutOnName', { name: face.name }))}" aria-label="${esc(fxT('PutOnName', { name: face.name }))}"><i class="fa-solid fa-plus" aria-hidden="true"></i></button>` : '';
  return `<span class="cs-trfx">${dots}${rest}${plus}</span>`;
}

/** Each effect on a unit's creatures this person may see, with whether they may change it. */
function unitEffects(combat, unit, order) {
  const user = game.user;
  const out = [];
  if (!unit || (unit.hidden && !user.isGM)) return out;
  for (const m of unit.members) {
    if (m.defeated || (m.hidden && !user.isGM) || !m.actor) continue;
    const owns = !!m.actor.testUserPermission?.(user, 'OWNER');
    for (const c of circlesFor(m.actor, combat)) {
      const effect = m.actor.effects?.get?.(c.id);
      const may = user.isGM || owns || !!sourceActor(effect)?.testUserPermission?.(user, 'OWNER');
      const left = ringLeft(c.end, order, unit.id);
      const who = unit.members.length > 1 ? m.name : '';
      out.push({ key: `${m.id}:${c.id}`, member: m, circle: c, may, left, label: circleLabel(c, fxT, who) });
    }
  }
  return out;
}

function panelHtml(combat, v, face) {
  const units = unitsOf(combat);
  const unit = units.find((u) => u.id === face.id);
  if (!unit) return '';
  const hero = v.heroes.find((h) => h.id === face.id);
  const foe = v.foes.find((g) => g.id === face.id);
  const card = hero ?? foe;
  const acts = [];
  if (card?.canGo) acts.push(`<button type="button" class="cs-fbtn go" data-tr="ask" data-op="start" data-id="${esc(face.id)}">${esc(t('Start'))}</button>`);
  if (card?.canOverride) acts.push(`<button type="button" class="cs-fbtn" data-tr="ask" data-op="start" data-out="1" data-id="${esc(face.id)}">${esc(t('StartNow'))}</button>`);
  if (v.goNext.some((g) => g.id === face.id)) acts.push(`<button type="button" class="cs-fbtn go" data-tr="ask" data-op="gonext" data-id="${esc(face.id)}">${esc(t('GoNow'))}</button>`);
  if (hero?.mine && hero.state === 'ready' && !v.gm) acts.push(`<button type="button" class="cs-fbtn" data-tr="ask" data-op="hand" data-id="${esc(face.id)}">${esc(t(hero.hand ? 'LowerHand' : 'RaiseHand'))}</button>`);
  const fight = fightOf(combat);
  const ability = hero?.mine && hero.state !== 'done' ? interjectAbility(unit.lead?.actor) : null;
  if (ability) {
    if (fight.armed?.id === face.id) {
      const after = v.heroes.find((h) => h.id === fight.armed.after);
      acts.push(`<button type="button" class="cs-fquiet" data-tr="ask" data-op="disarm" data-id="${esc(face.id)}">${esc(t('CancelAfter', { name: after?.name ?? '' }))}</button>`);
    } else {
      const others = v.heroes.filter((h) => h.id !== face.id && h.state !== 'done');
      if (others.length) {
        acts.push(`<label class="cs-trafter"><span>${esc(t('GoAfter'))}</span><select data-tr="arm" data-id="${esc(face.id)}" aria-label="${esc(t('GoAfter'))}">`
          + `<option value="">${esc(t('Choose'))}</option>${others.map((h) => `<option value="${esc(h.id)}">${esc(h.name)}</option>`).join('')}</select></label>`);
      }
    }
  }
  // A player picks the look of their own hero's turn starting.
  if (hero?.mine && unit.lead?.actor?.type === 'hero') {
    const cur = flourishFor(unit.lead.actor);
    acts.push(`<label class="cs-trafter"><span>${esc(t('TurnLook'))}</span><select data-tr="flourish" data-id="${esc(face.id)}" aria-label="${esc(t('TurnLook'))}">`
      + FLOURISHES.map((k) => `<option value="${k}"${k === cur ? ' selected' : ''}>${esc(t(`Look.${k}`))}</option>`).join('') + `</select></label>`);
  }
  const head = `<div class="cs-trp1">${faceImg(face.img)}<b>${esc(face.name)}</b>`
    + (face.hp ? `<span class="cs-fhp"><b>${esc(face.hp.value)}</b>/${esc(face.hp.max)}</span>` : '') + `</div>`;
  const sheet = hero?.sheet ? `<div class="cs-fsheet">`
    + `<span class="r main" data-explain="resource"><b>${esc(hero.sheet.res)}</b> ${esc(hero.sheet.resLabel)}</span>`
    + `<span class="r" data-explain="surges"><b>${esc(hero.sheet.surges)}</b> ${esc(game.i18n.localize(`CHRONICLE.Fight.${hero.sheet.surges === 1 ? 'Surge' : 'Surges'}`))}</span>`
    + `<span class="r" data-explain="recoveries"><b>${esc(hero.sheet.rec)}/${esc(hero.sheet.recMax)}</b> ${esc(game.i18n.localize('CHRONICLE.Fight.Recoveries'))}</span>`
    + `<span class="r" data-explain="victories"><b>${esc(hero.sheet.vic)}</b> ${esc(game.i18n.localize('CHRONICLE.Fight.Victories'))}</span></div>` : '';
  const why = ability ? `<div class="cs-fmuted">${esc(t('AbilityLets', { ability: ability.name }))}</div>` : '';
  return `<div class="cs-trpanel" role="dialog" aria-label="${esc(face.name)}">${head}${sheet}${why}`
    + (acts.length ? `<div class="cs-facts">${acts.join('')}</div>` : '') + `</div>`;
}

function barHtml(combat, v) {
  const acts = [];
  const acting = v.acting;
  const unit = acting ? unitsOf(combat).find((u) => u.id === acting.id) : null;
  const actor = unit?.lead?.actor;
  const mine = acting?.mine;
  const shownImg = unit && (!unit.hidden || game.user.isGM) ? (unit.lead?.img ?? '') : '';
  const who = acting ? `<span class="cs-trwho">${faceImg(shownImg)}<b>${esc(acting.name)}</b></span>`
    : `<span class="cs-trwho"><b>${esc(t(v.gm ? 'Director' : 'NoTurn'))}</b></span>`;
  const qa = (op, icon, label, on = true) => `<button type="button" class="cs-trqa" data-tr="${op}"${on ? '' : ' disabled'}><i class="fa-solid ${icon}" aria-hidden="true"></i><span>${esc(label)}</span></button>`;
  if (mine) {
    acts.push(qa('sheet', 'fa-burst', t('UseAbility')));
    if (actor?.type === 'hero') {
      acts.push(qa('recovery', 'fa-heart-circle-plus', t('SpendRecovery'), (actor.system?.recoveries?.value ?? 0) > 0));
      acts.push(qa('token', 'fa-bolt', t('SpendToken'), (v.tokens ?? 0) > 0));
    }
    acts.push(qa('end', 'fa-check', t('EndTurn')));
  } else if (!v.gm) {
    const own = v.heroes.find((h) => h.mine && h.state === 'ready');
    if (own) acts.push(`<button type="button" class="cs-trqa" data-tr="ask" data-op="hand" data-id="${esc(own.id)}"><i class="fa-solid fa-hand" aria-hidden="true"></i><span>${esc(t(own.hand ? 'LowerHand' : 'RaiseHand'))}</span></button>`);
  }
  if (v.gm) acts.push(qa('round', 'fa-forward', t('NextRound'), !!v.roundOver));
  return `<div class="cs-trbar">${who}<span class="cs-tracts">${acts.join('')}</span></div>`;
}

/** The round as this person may see it: the view, the faces in order, and the words over them. */
function turnModel(combat) {
  const v = buildView(combat);
  const units = unitsOf(combat);
  const user = game.user;
  const acting = actingUnit(combat, units);
  const fight = fightOf(combat);
  const order = ribbonOrder(turnEntries(units), fight, acting?.id ?? null);
  const counts = new Map();
  const veiled = (u) => !!u?.hidden && !user.isGM;
  const faces = order.map((o) => {
    const u = units.find((x) => x.id === o.id);
    const fx = unitEffects(combat, u, order);
    const n = (counts.get(o.id) ?? 0) + 1;
    counts.set(o.id, n);
    const owns = ownsUnit(user, u);
    const st = u?.lead?.actor?.system?.stamina;
    return {
      id: o.id, key: `${o.id}#${n}`, when: o.when, side: u?.side ?? 'foes',
      // A hidden unit the Director started is neither named nor shown to players.
      name: veiled(u) ? game.i18n.localize('CHRONICLE.Fight.Unseen')
        : u?.kind === 'group' ? (u.doc.name || u.lead?.name) : (u?.lead?.name ?? ''),
      img: veiled(u) ? '' : (u?.lead?.img || u?.lead?.actor?.img || ''),
      hp: owns && st ? { value: st.value ?? 0, max: st.max ?? 0 } : null,
      hand: fight.hands.includes(o.id), armed: fight.armed?.id === o.id,
      // A hidden summoner's minions are not counted to players, as it is not named.
      minions: veiled(u) ? 0 : minionCount(minionsFor(u)),
      fx, canAdd: !veiled(u) && mayAddOn({ gm: user.isGM, ownsTarget: owns, side: u?.side }),
    };
  });
  const pick = v.acting ? t('Turn', { name: v.acting.name })
    : v.roundOver ? t('RoundOver')
      : game.i18n.localize(`CHRONICLE.Fight.${v.pick === 'heroes' ? 'HeroesPick' : (v.gm ? 'YourPick' : 'DirectorsPick')}`);
  return { combat, v, units, faces, pick };
}

/** Hero tokens for everyone, and Malice for the Director. */
function countsHtml(v) {
  return [v.tokens != null ? `<span data-explain="tokens">${esc(t('Tokens', { n: v.tokens }))}</span>` : '',
    v.gm && v.malice != null ? `<span data-explain="malice">${esc(t('Malice', { n: v.malice }))}</span>` : ''].filter(Boolean).join('');
}

const trackHtml = (faces) => `<button type="button" class="cs-trnav" data-tr="scroll" data-d="-1" aria-label="${esc(t('Back'))}"><i class="fa-solid fa-arrow-left" aria-hidden="true"></i></button>`
  + `<div class="cs-trtrack" role="list">${faces.map(faceHtml).join('')}</div>`
  + `<button type="button" class="cs-trnav" data-tr="scroll" data-d="1" aria-label="${esc(t('Forward'))}"><i class="fa-solid fa-arrow-right" aria-hidden="true"></i></button>`;

const toolsHtml = (shape = 'arrow') => `<button type="button" class="cs-trq${explaining() ? ' is-on' : ''}" data-tr="explain" aria-pressed="${explaining() ? 'true' : 'false'}" title="${esc(t('Explain'))}" aria-label="${esc(t('Explain'))}">?</button>`
  + `<button type="button" class="cs-trq" data-tr="bar" aria-expanded="${barOpen ? 'true' : 'false'}" title="${esc(t(barOpen ? 'LessActions' : 'MoreActions'))}" aria-label="${esc(t(barOpen ? 'LessActions' : 'MoreActions'))}"><i class="fa-solid fa-${shape}-${barOpen ? 'up' : 'down'}" aria-hidden="true"></i></button>`;

const headHtml = ({ v, pick }) => `<div class="cs-trhead"><b>${esc(t('Round', { n: v.round }))}</b><span>${esc(pick)}</span></div>`;

/** What hangs under the faces: a face's details, its effects, and the quick actions. */
function dropsHtml({ combat, v, units, faces }) {
  const open = openFace ? faces.find((f) => f.key === openFace) : null;
  return (open ? panelHtml(combat, v, open) : '') + (openFx ? fxBar(combat, units, faces) : '') + (barOpen ? barHtml(combat, v) : '');
}

/** The one thing this person would do next: end the turn, start the next one, or start the round. */
export function nextStepHtml({ v }) {
  const btn = (attrs, label) => `<button type="button" class="scr-go" ${attrs}>${esc(label)}</button>`;
  if (v.acting) return v.acting.canEnd ? btn('data-tr="end"', t('EndTurn')) : '';
  if (v.roundOver) return v.gm ? btn('data-tr="round"', t('NextRound')) : '';
  const next = [...v.heroes, ...v.foes].find((u) => u.id === v.next && u.canGo);
  return next ? btn(`data-tr="ask" data-op="start" data-id="${esc(next.id)}"`, game.i18n.format('CHRONICLE.Fight.StartName', { name: next.name })) : '';
}

/** The whole turn order as one row, for the one screen's bar and side. */
export function turnStripHtml(model) {
  return `${headHtml(model)}${trackHtml(model.faces)}<div class="cs-trres">${countsHtml(model.v).replace(/(\d+)(?=<)/g, '<b>$1</b>')}</div>${nextStepHtml(model)}${toolsHtml('chevron')}`;
}

/** Hero tokens and Malice in words, and the tools at the end of the row, for a layout that places them itself. */
export const turnExtras = ({ v }) => ({ counts: countsHtml(v), tools: toolsHtml('chevron') });

function ribbonHtml(combat, place) {
  const model = turnModel(combat);
  const { v, pick, faces } = model;
  if (place.mini) {
    return `<button type="button" class="cs-trmini" data-tr="grow" title="${esc(t('Show'))}"><b>${esc(t('Round', { n: v.round }))}</b> · ${esc(pick)}</button>${rail(place)}`;
  }
  const grip = place.locked ? '' : `<span class="cs-trgrip" title="${esc(t('Drag'))}" aria-hidden="true">&#8942;&#8942;</span>`;
  return `<div class="cs-trib">${grip}${headHtml(model)}${trackHtml(faces)}<div class="cs-trres">${countsHtml(v)}</div>${toolsHtml()}${rail(place)}</div>${dropsHtml(model)}`;
}

/** The open face's effects bar, and its picker while adding. */
function fxBar(combat, units, faces) {
  const face = faces.find((f) => f.key === openFx.key) ?? faces.find((f) => f.id === openFx.id);
  const unit = units.find((u) => u.id === openFx.id);
  if (!face || !unit) { openFx = null; return ''; }
  const rows = face.fx.map((f) => ({ creature: f.member.name, circle: f.circle, may: f.may, effectKey: f.key }));
  const members = unit.members.filter((m) => !m.defeated && (game.user.isGM || !m.hidden)).map((m) => ({ id: m.id, name: m.name }));
  const adding = openFx.adding && face.canAdd ? {
    ...openFx.adding, members, statuses: pickableStatuses(),
    member: members.length === 1 ? members[0].id : openFx.adding.member,
  } : null;
  const small = faces.map((f) => ({ id: f.id, when: f.when, img: f.img, name: f.name }));
  return fxBarHtml({ name: face.name, unitId: face.id, rows, faces: small, sel: openFx.sel, adding }, fxT);
}

function rail(place) {
  return railHtml({
    label: t('Label'), locked: !!place.locked, lock: 'cs-tr-lock',
    shrink: place.mini ? '' : 'cs-tr-shrink', shrinkLabel: t('Shrink'), away: 'cs-tr-away',
  });
}

// ---- Drawing ---------------------------------------------------------------------

/** The fight the one screen should show, or null: none, or Chronicle's Combat tab is off. */
export function screenFight() {
  return fightTabOn() ? shownCombat() : null;
}

/** The round for the one screen's chips and faces, or null without a fight. */
export function turnOrder() {
  const combat = screenFight();
  return combat ? turnModel(combat) : null;
}

/** Whether the one screen is out of sight, at the side behind another tab; the ribbon floats meanwhile. */
let screenAway = () => false;
export function whenScreenAway(fn) { screenAway = fn; }
/** The fight whose floating ribbon this person put away; the next fight floats again. */
let setAside = '';

/** Everything of a host's that is pressed: the faces, what hangs from them, and the next step where it stands apart. */
const hostParts = () => [host.strip, host.drop, host.step].filter(Boolean);

/** Draw the turn order inside the one screen; null takes it out again. */
export function hostTurnOrder(next) {
  if (host) {
    for (const el of hostParts()) { el.removeEventListener('click', onClick); el.removeEventListener('change', onChange); }
  }
  if (!next || next.strip !== host?.strip) closeDrops();
  host = next;
  if (!host) return;
  for (const el of hostParts()) { el.addEventListener('click', onClick); el.addEventListener('change', onChange); }
  renderTurnRibbon();
}

/** Close whatever hangs under the faces. */
export function closeDrops() {
  openFace = null; openFx = null; barOpen = false;
}

function drawHosted() {
  const combat = screenFight();
  if (!combat) { closeDrops(); host.strip.replaceChildren(); host.drop.replaceChildren(); host.onDraw?.({ open: '', key: '' }); return; }
  const model = turnModel(combat);
  const was = host.strip.querySelector('.cs-trtrack')?.scrollLeft ?? 0;
  host.strip.innerHTML = (host.draw ?? turnStripHtml)(model);
  host.drop.innerHTML = dropsHtml(model);
  keepInView(host.strip, was);
  host.onDraw?.({ open: openFace ? 'face' : openFx ? 'effects' : barOpen ? 'actions' : '', key: openFace ?? openFx?.key ?? '' });
}

/** Keep whoever is acting (or next) in view in the carousel. */
function keepInView(root, scroll) {
  const track = root.querySelector('.cs-trtrack');
  const nowFace = track?.querySelector('.is-now') ?? track?.querySelector('.is-next');
  const now = nowFace?.closest('.cs-trcol') ?? nowFace;
  if (track && now) {
    // The face before stays whole beside it, never half a face at the edge.
    const before = now.previousElementSibling ?? now;
    track.scrollLeft = Math.max(0, before.offsetLeft - (track.firstElementChild?.offsetLeft ?? 0));
  } else if (track && scroll != null) track.scrollLeft = scroll;
}

/** Draw (or remove) the ribbon from the fight as it stands. */
export function renderTurnRibbon() {
  const away = screenLive() && screenAway();
  if (host && !away) { setAside = ''; wid?.remove(); wid = null; drawHosted(); return; }
  const wanted = screenLive() ? away : getSetting('turnRibbon');
  const combat = wanted ? screenFight() : null;
  if (!combat || (away && combat.id === setAside)) {
    wid?.remove(); wid = null; openFace = null; openFx = null; barOpen = false;
    return;
  }
  const fresh = !wid;
  if (fresh) {
    wid = document.createElement('div');
    wid.id = 'chronicle-turn-ribbon';
    wid.setAttribute('role', 'group');
    wid.setAttribute('aria-label', t('Label'));
    document.body.appendChild(wid);
    wid.addEventListener('click', onClick);
    wid.addEventListener('change', onChange);
    wid.addEventListener('pointerdown', onDragStart);
  }
  const place = savedPlace();
  wid.classList.toggle('is-mini', !!place.mini);
  wid.classList.toggle('is-locked', !!place.locked);
  const focused = railFocus(wid);
  const scroll = wid.querySelector('.cs-trtrack')?.scrollLeft ?? null;
  wid.innerHTML = ribbonHtml(combat, place);
  applyPlace();
  armRail(wid);
  restoreRailFocus(wid, focused);
  keepInView(wid, scroll);
  if (fresh && currentMotion() !== 'off') {
    wid.classList.add('cs-peek');
    wid.addEventListener('animationend', () => wid?.classList.remove('cs-peek'), { once: true });
  }
}

// ---- Acting on it ------------------------------------------------------------------

async function onClick(ev) {
  if (ev.target.closest('.cs-tr-lock')) { savePlace({ locked: !savedPlace().locked }); return; }
  if (ev.target.closest('.cs-tr-shrink')) { savePlace({ mini: true }); return; }
  if (ev.target.closest('.cs-tr-away')) {
    if (screenLive()) { setAside = screenFight()?.id ?? ''; renderTurnRibbon(); } else putAwayWidget('turns');
    return;
  }
  const b = ev.target.closest('[data-tr]');
  if (!b || b.disabled || b.tagName === 'SELECT') return;
  const combat = shownCombat();
  if (!combat) return;
  try {
    switch (b.dataset.tr) {
      case 'grow': savePlace({ mini: false }); return;
      case 'face': openFace = openFace === b.dataset.key ? null : b.dataset.key; openFx = null; if (host) barOpen = false; break;
      case 'fxopen': {
        const same = openFx?.key === b.dataset.key;
        openFx = { key: b.dataset.key, id: b.dataset.id, sel: b.dataset.fx ?? (same ? openFx.sel : null), adding: same ? openFx.adding : null };
        openFace = null;
        break;
      }
      case 'fxadd':
        openFx = { key: b.dataset.key, id: b.dataset.id, sel: null, adding: { member: null, status: null, end: 'save' } };
        openFace = null;
        break;
      case 'fxsel': if (openFx) openFx.sel = openFx.sel === b.dataset.fx ? null : b.dataset.fx; break;
      case 'fxclose': openFx = null; break;
      case 'fxmember': if (openFx?.adding) openFx.adding.member = b.dataset.id; break;
      case 'fxpick': if (openFx?.adding) openFx.adding.status = b.dataset.status; break;
      case 'fxpickend': if (openFx?.adding) openFx.adding.end = b.dataset.end; break;
      case 'fxput': {
        const a = openFx?.adding;
        if (!a?.status) break;
        const unit = unitsOf(combat).find((u) => u.id === openFx.id);
        const member = unit?.members.length === 1 ? unit.members[0].id : a.member;
        await ask(combat, 'fxon', { id: openFx.id, member, status: a.status, end: a.end });
        openFx = { ...openFx, adding: null };
        break;
      }
      case 'fxoff':
      case 'fxend': {
        const [member, effect] = String(b.dataset.fx ?? '').split(':');
        await ask(combat, b.dataset.tr, { member, effect, end: b.dataset.end });
        if (b.dataset.tr === 'fxoff' && openFx) openFx.sel = null;
        break;
      }
      case 'bar': barOpen = !barOpen; if (host) { openFace = null; openFx = null; } break;
      case 'explain': toggleExplain(); break;
      case 'scroll': {
        const track = (host?.strip ?? wid)?.querySelector('.cs-trtrack');
        track?.scrollBy({ left: Number(b.dataset.d) * 160, behavior: currentMotion() === 'off' ? 'auto' : 'smooth' });
        return;
      }
      case 'ask': openFace = null; await ask(combat, b.dataset.op, { id: b.dataset.id, out: b.dataset.out === '1' }); break;
      case 'end': await ask(combat, 'end'); break;
      case 'round': await ask(combat, 'round'); break;
      case 'sheet': actingActor(combat)?.sheet?.render({ force: true }); break;
      case 'recovery': await actingActor(combat)?.system?.spendRecovery?.(); break;
      case 'token': await spendForSurges(actingActor(combat)); break;
      default:
    }
  } catch (err) {
    console.warn('Chronicle: a turn ribbon action failed', err);
    ui.notifications?.error(game.i18n.localize('CHRONICLE.Fight.Failed'));
  }
  renderTurnRibbon();
}

function actingActor(combat) {
  const u = actingUnit(combat, unitsOf(combat));
  return u && ownsUnit(game.user, u) ? u.lead?.actor ?? null : null;
}

/**
 * A hero token for two surges, the way the hero sheet's own button does it:
 * the same question first, then the system's spend, and the surges only when
 * the spend was not refused.
 */
export async function spendForSurges(actor) {
  if (!actor || actor.type !== 'hero') return;
  const tokens = game.actors?.heroTokens;
  if (!tokens?.spendToken) return;
  const yes = await foundry.applications.api.DialogV2.confirm({
    window: { title: game.i18n.localize('DRAW_STEEL.Setting.HeroTokens.GainSurges.label') },
    content: `<p>${esc(game.i18n.format('DRAW_STEEL.Setting.HeroTokens.GainSurges.dialogContent', { value: tokens.value }))}</p>`,
    rejectClose: false,
  });
  if (!yes) return;
  const ok = await tokens.spendToken('gainSurges', { flavor: actor.name });
  if (ok !== false) await actor.update({ 'system.hero.surges': (actor.system.hero.surges ?? 0) + 2 });
}

async function onChange(ev) {
  const combat = shownCombat();
  const look = ev.target.closest('select[data-tr="flourish"]');
  if (look && combat) {
    const u = unitsOf(combat).find((x) => x.id === look.dataset.id);
    await setFlourish(u?.lead?.actor, look.value);
    return;
  }
  const sel = ev.target.closest('select[data-tr="arm"]');
  if (!sel || !combat || !sel.value) return;
  openFace = null;
  await ask(combat, 'arm', { id: sel.dataset.id, after: sel.value });
}

function onDragStart(ev) {
  const handle = ev.target.closest('.cs-trgrip');
  if (!handle || ev.button !== 0 || savedPlace().locked) return;
  const box = wid.getBoundingClientRect();
  drag = { dx: ev.clientX - box.left, dy: ev.clientY - box.top };
  wid.setPointerCapture(ev.pointerId);
  wid.addEventListener('pointermove', onDragMove);
  wid.addEventListener('pointerup', onDragEnd);
  wid.addEventListener('pointercancel', onDragEnd);
}

function onDragMove(ev) {
  if (!drag) return;
  const at = clampPlace({ x: ev.clientX - drag.dx, y: ev.clientY - drag.dy }, wid.getBoundingClientRect(),
    { width: window.innerWidth, height: window.innerHeight });
  wid.style.left = `${at.x}px`;
  wid.style.top = `${at.y}px`;
}

function onDragEnd() {
  wid?.removeEventListener('pointermove', onDragMove);
  wid?.removeEventListener('pointerup', onDragEnd);
  wid?.removeEventListener('pointercancel', onDragEnd);
  if (drag && wid) savePlace({ x: wid.offsetLeft, y: wid.offsetTop });
  drag = null;
}

/** Mount the ribbon's listeners. Every user calls this at ready. */
export function registerTurnRibbon() {
  if (!fightTabOn()) return;
  const redraw = foundry.utils.debounce(renderTurnRibbon, 60);
  for (const hook of ['createCombat', 'updateCombat', 'deleteCombat', 'combatStart', 'createCombatant', 'updateCombatant',
    'deleteCombatant', 'updateCombatantGroup', 'canvasReady', 'updateActor',
    'createActiveEffect', 'updateActiveEffect', 'deleteActiveEffect']) {
    Hooks.on(hook, redraw);
  }
  Hooks.on('updateSetting', (s) => { if (['draw-steel.malice', 'draw-steel.heroTokens'].includes(s?.key)) redraw(); });
  Hooks.on('chronicleTurnRibbonChanged', redraw);
  // A click outside an open face, or its effects bar, closes it.
  document.addEventListener('pointerdown', (ev) => {
    if ((!openFace && !openFx) || (!wid && !host) || ev.target.closest?.('.cs-trpanel, [data-tr="face"], .cs-trfxbar, .cs-trfx')) return;
    openFace = null;
    openFx = null;
    redraw();
  });
  window.addEventListener('resize', foundry.utils.debounce(applyPlace, 100));
  onExplainChange(() => redraw());
  renderTurnRibbon();
}
