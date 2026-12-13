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
 * Everything it changes goes through the Combat tab's asks, so the same
 * checks apply; it writes no document of its own.
 */

import { escapeHtml as esc } from './_escape-html.mjs';
import { getSetting, setSetting } from './settings.mjs';
import { currentMotion } from './motion.mjs';
import { clampPlace } from './_calendar-view-model.mjs';
import { putAwayWidget } from './widget-drawer.mjs';
import { armRail, railFocus, railHtml, restoreRailFocus } from './widget-rail.mjs';
import { ribbonOrder } from './_fight-turns.mjs';
import { staminaBar } from './_fight-view.mjs';
import {
  actingUnit, adjust, ask, buildView, fightOf, fightTabOn, interjectAbility, ownsUnit, turnEntries, unitsOf,
} from './fight-tab.mjs';
import { explaining, onExplainChange, toggleExplain } from './fight-explain.mjs';
import { FLOURISHES, flourishFor, setFlourish } from './fight-flourish.mjs';

const t = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.Fight.Ribbon.${key}`, data)
  : game.i18n.localize(`CHRONICLE.Fight.Ribbon.${key}`));

/** @type {HTMLElement|null} */
let wid = null;
/** The face whose panel is open, and whether the quick bar is open. */
let openFace = null;
let barOpen = false;
let drag = null;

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
  const onScene = game.combats?.filter((c) => c.started && (!c.scene || c.scene.id === sceneId)) ?? [];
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

function faceHtml(face) {
  const pill = face.when === 'now' ? `<span class="cs-trpill now">${esc(t('Now'))}</span>`
    : face.when === 'next' ? `<span class="cs-trpill">${esc(t('Next'))}</span>` : '';
  const badges = [face.hand ? '✋' : '', face.armed ? '↪' : ''].filter(Boolean).join('');
  const label = [face.name, face.when === 'now' ? t('Now') : face.when === 'next' ? t('Next') : face.when === 'done' ? t('Done') : ''].filter(Boolean).join(', ');
  return `<button type="button" class="cs-trface side-${face.side} is-${face.when}${openFace === face.key ? ' is-open' : ''}" data-tr="face" data-id="${esc(face.id)}" data-key="${esc(face.key)}" role="listitem" aria-label="${esc(label)}">`
    + `${pill}${faceImg(face.img)}<span class="cs-trname">${esc(face.name)}</span>`
    + (face.hp ? staminaBar(face.hp.value, face.hp.max) : '<span class="cs-fbar is-blank"></span>')
    + (badges ? `<span class="cs-trbadge" aria-hidden="true">${badges}</span>` : '')
    + `</button>`;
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
  const conds = hero?.conditions ? `<div class="cs-fconds">${esc(hero.conditions)}</div>` : '';
  const why = ability ? `<div class="cs-fmuted">${esc(t('AbilityLets', { ability: ability.name }))}</div>` : '';
  return `<div class="cs-trpanel" role="dialog" aria-label="${esc(face.name)}">${head}${sheet}${conds}${why}`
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

function ribbonHtml(combat, place) {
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
    };
  });
  const pick = v.acting ? t('Turn', { name: v.acting.name })
    : v.roundOver ? t('RoundOver')
      : game.i18n.localize(`CHRONICLE.Fight.${v.pick === 'heroes' ? 'HeroesPick' : (v.gm ? 'YourPick' : 'DirectorsPick')}`);
  if (place.mini) {
    return `<button type="button" class="cs-trmini" data-tr="grow" title="${esc(t('Show'))}"><b>${esc(t('Round', { n: v.round }))}</b> · ${esc(pick)}</button>${rail(place)}`;
  }
  const res = [v.tokens != null ? `<span data-explain="tokens">${esc(t('Tokens', { n: v.tokens }))}</span>` : '',
    v.gm && v.malice != null ? `<span data-explain="malice">${esc(t('Malice', { n: v.malice }))}</span>` : ''].filter(Boolean).join('');
  const open = openFace ? faces.find((f) => f.key === openFace) : null;
  const grip = place.locked ? '' : `<span class="cs-trgrip" title="${esc(t('Drag'))}" aria-hidden="true">&#8942;&#8942;</span>`;
  return `<div class="cs-trib">${grip}<div class="cs-trhead"><b>${esc(t('Round', { n: v.round }))}</b><span>${esc(pick)}</span></div>`
    + `<button type="button" class="cs-trnav" data-tr="scroll" data-d="-1" aria-label="${esc(t('Back'))}"><i class="fa-solid fa-arrow-left" aria-hidden="true"></i></button>`
    + `<div class="cs-trtrack" role="list">${faces.map(faceHtml).join('')}</div>`
    + `<button type="button" class="cs-trnav" data-tr="scroll" data-d="1" aria-label="${esc(t('Forward'))}"><i class="fa-solid fa-arrow-right" aria-hidden="true"></i></button>`
    + `<div class="cs-trres">${res}</div>`
    + `<button type="button" class="cs-trq${explaining() ? ' is-on' : ''}" data-tr="explain" aria-pressed="${explaining() ? 'true' : 'false'}" title="${esc(t('Explain'))}" aria-label="${esc(t('Explain'))}">?</button>`
    + `<button type="button" class="cs-trq" data-tr="bar" aria-expanded="${barOpen ? 'true' : 'false'}" title="${esc(t(barOpen ? 'LessActions' : 'MoreActions'))}" aria-label="${esc(t(barOpen ? 'LessActions' : 'MoreActions'))}"><i class="fa-solid fa-arrow-${barOpen ? 'up' : 'down'}" aria-hidden="true"></i></button>`
    + `${rail(place)}</div>`
    + (open ? panelHtml(combat, v, open) : '')
    + (barOpen ? barHtml(combat, v) : '');
}

function rail(place) {
  return railHtml({
    label: t('Label'), locked: !!place.locked, lock: 'cs-tr-lock',
    shrink: place.mini ? '' : 'cs-tr-shrink', shrinkLabel: t('Shrink'), away: 'cs-tr-away',
  });
}

// ---- Drawing ---------------------------------------------------------------------

/** Draw (or remove) the ribbon from the fight as it stands. */
export function renderTurnRibbon() {
  const combat = fightTabOn() && getSetting('turnRibbon') ? shownCombat() : null;
  if (!combat) {
    wid?.remove(); wid = null; openFace = null; barOpen = false;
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
  // Keep whoever is acting (or next) in view in the carousel.
  const track = wid.querySelector('.cs-trtrack');
  const now = track?.querySelector('.is-now') ?? track?.querySelector('.is-next');
  if (track && now) track.scrollLeft = Math.max(0, now.offsetLeft - 70);
  else if (track && scroll != null) track.scrollLeft = scroll;
  if (fresh && currentMotion() !== 'off') {
    wid.classList.add('cs-peek');
    wid.addEventListener('animationend', () => wid?.classList.remove('cs-peek'), { once: true });
  }
}

// ---- Acting on it ------------------------------------------------------------------

async function onClick(ev) {
  if (ev.target.closest('.cs-tr-lock')) { savePlace({ locked: !savedPlace().locked }); return; }
  if (ev.target.closest('.cs-tr-shrink')) { savePlace({ mini: true }); return; }
  if (ev.target.closest('.cs-tr-away')) { putAwayWidget('turns'); return; }
  const b = ev.target.closest('[data-tr]');
  if (!b || b.disabled || b.tagName === 'SELECT') return;
  const combat = shownCombat();
  if (!combat) return;
  try {
    switch (b.dataset.tr) {
      case 'grow': savePlace({ mini: false }); return;
      case 'face': openFace = openFace === b.dataset.key ? null : b.dataset.key; break;
      case 'bar': barOpen = !barOpen; break;
      case 'explain': toggleExplain(); break;
      case 'scroll': {
        const track = wid?.querySelector('.cs-trtrack');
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
async function spendForSurges(actor) {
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
  if (game.system?.id !== 'draw-steel') return;
  const redraw = foundry.utils.debounce(renderTurnRibbon, 60);
  for (const hook of ['createCombat', 'updateCombat', 'deleteCombat', 'combatStart', 'createCombatant', 'updateCombatant',
    'deleteCombatant', 'updateCombatantGroup', 'canvasReady', 'updateActor']) {
    Hooks.on(hook, redraw);
  }
  Hooks.on('updateSetting', (s) => { if (['draw-steel.malice', 'draw-steel.heroTokens'].includes(s?.key)) redraw(); });
  Hooks.on('chronicleTurnRibbonChanged', redraw);
  // A click outside an open face closes it.
  document.addEventListener('pointerdown', (ev) => {
    if (!openFace || !wid || ev.target.closest?.('.cs-trpanel, .cs-trface')) return;
    openFace = null;
    redraw();
  });
  window.addEventListener('resize', foundry.utils.debounce(applyPlace, 100));
  onExplainChange(() => redraw());
  renderTurnRibbon();
}
