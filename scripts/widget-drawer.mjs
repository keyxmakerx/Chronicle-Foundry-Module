/**
 * Chronicle Sync - the widgets drawer
 *
 * One place for Chronicle's on-table widgets (the calendar, the tracker
 * ribbon, the jot tab). A Widgets button in the Chronicle tools opens a
 * drawer beside the scene controls; each person drags a widget onto the
 * table, anywhere, and puts it away with its × (shown on each placed widget
 * while the drawer is open) or the drawer's Put away. Each person keeps their
 * own table.
 *
 * The GM can also save their table as a default for this scene, or for any
 * fight. When a scene opens or a fight starts or ends, a player's client
 * offers that default for each widget they have not arranged themselves.
 * The rules are in _widget-drawer.mjs; nothing here holds Chronicle data.
 */

import { MODULE_ID } from './constants.mjs';
import { getSetting, setSetting } from './settings.mjs';
import { currentMotion } from './motion.mjs';
import { escapeHtml } from './_escape-html.mjs';
import { clampBox, parsePlacement, withPlacement } from './_jot-placement.mjs';
import { JOT_TAB_HOOK, notebookAvailable } from './player-notebook.mjs';
import {
  WIDGETS, cleanLayout, hasSpot, layoutFrom, pickDefault, placePatch, planDefaults, toFraction, widgetInView,
} from './_widget-drawer.mjs';

const FLAG = 'widgetLayout';
/** The message for each save button; fixed keys, never the button's own text. */
const SAVED = { scene: 'Saved.scene', fight: 'Saved.fight', clear: 'Saved.clear', 'clear-fight': 'Saved.clear-fight' };
/** A widget more than this many pixels from where a default put it was moved by its player. */
const MOVED_PX = 16;
/** Pixels a press must travel before it is a drag, not a click. */
const DRAG_PX = 4;

const t = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.Widgets.${key}`, data)
  : game.i18n.localize(`CHRONICLE.Widgets.${key}`));

/** The element each widget draws, or null while it is not on screen. */
const ELEMENTS = {
  calendar: () => document.getElementById('chronicle-calendar-bar') ?? document.getElementById('chronicle-sky-clock'),
  ribbon: () => document.getElementById('chronicle-tracker-ribbon'),
  jot: () => document.getElementById('chronicle-jot-tab'),
};

const ICONS = { calendar: 'calendar-days', ribbon: 'list-check', jot: 'pen' };

/** @type {HTMLElement|null} */
let drawer = null;
let badgeFrame = 0;
let followFrame = 0;
/** The tile or drawer being dragged with the pointer, or null. */
let drag = null;

const viewport = () => ({ width: window.innerWidth, height: window.innerHeight });

function isOn(key) {
  const w = WIDGETS.find((x) => x.key === key);
  const v = getSetting(w.setting);
  return key === 'jot' ? v !== false : !!v;
}

/** Whether this person has any use for a widget (the jot tab needs the notebook, the calendar a synced calendar). */
function offered(key) {
  if (key === 'jot') return notebookAvailable();
  if (key === 'calendar') return !!getSetting('syncEnabled') && !!getSetting('syncCalendar');
  return true;
}

function drawerState() {
  const s = getSetting('widgetDrawerState');
  const o = s && typeof s === 'object' ? s : {};
  return {
    own: { ...(o.own ?? {}) },
    applied: { ...(o.applied ?? {}) },
    before: o.before && typeof o.before === 'object' ? { ...o.before } : null,
    pos: o.pos && Number.isFinite(o.pos.left) && Number.isFinite(o.pos.top) ? { left: o.pos.left, top: o.pos.top } : null,
  };
}

async function saveState(next) {
  await setSetting('widgetDrawerState', next).catch((err) => console.debug('Chronicle: saving the drawer state failed', err?.message));
}

/** Turn a widget on or off and, when on with a spot, put it there. */
async function setWidget(key, on, f) {
  const w = WIDGETS.find((x) => x.key === key);
  await setSetting(w.setting, on);
  if (!on || !f) return;
  const patch = placePatch(key, f, viewport());
  if (!patch) return;
  if (key === 'jot') {
    await setSetting(w.place, withPlacement(getSetting(w.place), patch.part, patch.pos));
    Hooks.callAll(JOT_TAB_HOOK);
  } else {
    const was = getSetting(w.place);
    await setSetting(w.place, { ...(was && typeof was === 'object' ? was : {}), ...patch });
  }
}

/** The person used the drawer on this widget: defaults leave it alone from now on. */
async function markOwn(key) {
  const s = drawerState();
  s.own[key] = true;
  await saveState(s);
}

async function place(key, f) {
  try {
    await setWidget(key, true, f);
    await markOwn(key);
  } catch (err) {
    console.debug('Chronicle: placing a widget failed', err?.message);
  }
  redraw();
}

async function putAway(key) {
  try {
    await setWidget(key, false);
    await markOwn(key);
  } catch (err) {
    console.debug('Chronicle: putting a widget away failed', err?.message);
  }
  redraw();
}

/**
 * A widget's own × (on the widget itself, drawer closed): put it away for
 * this person, the same as the drawer's ×, so a scene default leaves it away.
 * @param {string} key
 */
export async function putAwayWidget(key) {
  await putAway(key);
}

// ---- Default layouts ----

/** The default that applies now, and whether it is the fight layout. `ended` is a combat being deleted. */
function currentDefault(ended) {
  const scene = canvas?.scene ?? game.scenes?.viewed;
  const combat = game.combat;
  const inCombat = !!combat?.started && combat !== ended && combat.id !== ended?.id
    && (!combat.scene || combat.scene?.id === scene?.id);
  const fight = inCombat ? cleanLayout(getSetting('widgetFightLayout')) : null;
  return {
    layout: pickDefault({ scene: scene?.getFlag?.(MODULE_ID, FLAG), fight: getSetting('widgetFightLayout'), inCombat }),
    fight: !!fight,
  };
}

/** A widget's settings as they are, kept so the end of a fight can put them back. */
function snapshot(key) {
  const w = WIDGETS.find((x) => x.key === key);
  return { on: getSetting(w.setting), place: getSetting(w.place) };
}

async function restore(key, snap) {
  const w = WIDGETS.find((x) => x.key === key);
  await setSetting(w.setting, snap.on);
  await setSetting(w.place, snap.place);
  if (key === 'jot') Hooks.callAll(JOT_TAB_HOOK);
}

function savedSpot(key) {
  const w = WIDGETS.find((x) => x.key === key);
  const raw = getSetting(w.place);
  return hasSpot(key, key === 'jot' ? parsePlacement(raw) : raw);
}

/**
 * Offer the default that applies now, for each widget this player has not
 * made their own. When a fight ends, widgets the fight layout moved go back
 * to how they were, unless the scene's layout places them or the player
 * moved them during the fight.
 */
async function applyDefaults(ended = null) {
  if (game.user.isGM) return;
  const { layout, fight } = currentDefault(ended);
  const s = drawerState();
  const moved = {};
  for (const [key, spot] of Object.entries(s.applied)) {
    const r = ELEMENTS[key]?.()?.getBoundingClientRect();
    if (r && spot && Number.isFinite(spot.x) && (Math.abs(r.left - spot.x) > MOVED_PX || Math.abs(r.top - spot.y) > MOVED_PX)) moved[key] = true;
  }
  // A spot the player saved before any default reached them is theirs.
  for (const w of WIDGETS) {
    if (!(w.key in s.applied) && !s.own[w.key] && savedSpot(w.key)) s.own[w.key] = true;
  }
  const touched = [];
  if (!fight && s.before) {
    for (const [key, snap] of Object.entries(s.before)) {
      if (layout?.widgets[key] || s.own[key] || moved[key] || !snap) continue;
      try {
        await restore(key, snap);
        touched.push(key);
      } catch (err) {
        console.debug('Chronicle: restoring a widget after the fight failed', err?.message);
      }
    }
    s.before = null;
  }
  const steps = planDefaults(layout, { own: s.own, moved }).filter((step) => offered(step.key));
  if (fight && !s.before && steps.length) {
    s.before = {};
    for (const step of steps) s.before[step.key] = snapshot(step.key);
  }
  for (const step of steps) {
    try {
      await setWidget(step.key, step.on, step.fx === null ? null : step);
      touched.push(step.key);
    } catch (err) {
      console.debug('Chronicle: a default widget spot failed', err?.message);
    }
  }
  await saveState(s);
  if (!touched.length) return;
  // Read where each widget landed after it drew, so a later drag by the player counts as theirs.
  requestAnimationFrame(() => requestAnimationFrame(async () => {
    const next = drawerState();
    for (const key of touched) {
      const r = ELEMENTS[key]?.()?.getBoundingClientRect();
      next.applied[key] = r ? { x: Math.round(r.left), y: Math.round(r.top) } : null;
    }
    await saveState(next);
  }));
}

function tableNow() {
  const now = {};
  for (const w of WIDGETS) {
    if (!offered(w.key)) continue;
    const el = ELEMENTS[w.key]();
    now[w.key] = { on: isOn(w.key), rect: el ? el.getBoundingClientRect() : null };
  }
  return layoutFrom(now, viewport());
}

async function saveDefault(where) {
  try {
    if (where === 'fight') await setSetting('widgetFightLayout', tableNow());
    else if (where === 'clear') await canvas?.scene?.unsetFlag(MODULE_ID, FLAG);
    else if (where === 'clear-fight') await setSetting('widgetFightLayout', {});
    else await canvas?.scene?.setFlag(MODULE_ID, FLAG, tableNow());
    ui.notifications.info(t(SAVED[where] ?? SAVED.scene));
  } catch (err) {
    console.warn('Chronicle: saving a widget layout failed', err);
    ui.notifications.warn(t('SaveFailed'));
  }
  redraw();
}

// ---- The drawer ----

function tileHtml(w) {
  const on = isOn(w.key);
  return `<div class="cs-wd-tile${on ? ' is-on' : ''}" data-wd-key="${w.key}">`
    + `<span class="cs-wd-pv" aria-hidden="true"><i class="fa-solid fa-${ICONS[w.key]}"></i></span>`
    + `<span class="cs-wd-txt"><b>${escapeHtml(t(`Name.${w.key}`))}</b><small>${escapeHtml(t(`Sub.${w.key}`))}</small></span>`
    + `<button type="button" class="cs-quiet" data-wd-toggle="${w.key}">${escapeHtml(t(on ? 'PutAway' : 'PutOn'))}</button></div>`;
}

function gmHtml() {
  if (!game.user.isGM) return '';
  const scene = canvas?.scene;
  const has = !!cleanLayout(scene?.getFlag?.(MODULE_ID, FLAG));
  const fight = !!cleanLayout(getSetting('widgetFightLayout'));
  return `<h4>${escapeHtml(t('DefaultsTitle'))}</h4><p class="cs-wd-hint">${escapeHtml(t('DefaultsHint'))}</p>`
    + `<div class="cs-wd-gm">`
    + (scene ? `<button type="button" class="cs-wd-btn" data-wd-save="scene">${escapeHtml(t('SaveScene'))}</button>` : '')
    + (scene && has ? `<button type="button" class="cs-quiet" data-wd-save="clear">${escapeHtml(t('ClearScene'))}</button>` : '')
    + `<button type="button" class="cs-wd-btn" data-wd-save="fight">${escapeHtml(t('SaveFight'))}</button>`
    + (fight ? `<button type="button" class="cs-quiet" data-wd-save="clear-fight">${escapeHtml(t('ClearFight'))}</button>` : '')
    + `</div>`;
}

function redraw() {
  // Replacing the tiles mid-drag would drop the pointer capture the drag holds.
  if (!drawer || drag) return;
  drawer.innerHTML = `<header title="${escapeHtml(t('DragDrawer'))}"><h4>${escapeHtml(t('Title'))}</h4>`
    + `<button type="button" class="cs-wd-close" data-wd-close aria-label="${escapeHtml(t('Close'))}" title="${escapeHtml(t('Close'))}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></header>`
    + `<p class="cs-wd-hint">${escapeHtml(t('Hint'))}</p>`
    + WIDGETS.filter((w) => offered(w.key)).map(tileHtml).join('')
    + gmHtml()
    + `<p class="cs-wd-foot">${escapeHtml(t('Foot'))}</p>`;
  scheduleBadges();
}

/** While the drawer is open, each placed widget wears a × that puts it away. */
function drawBadges() {
  badgeFrame = 0;
  document.querySelectorAll('.cs-wd-x').forEach((b) => b.remove());
  if (!drawer) return;
  for (const w of WIDGETS) {
    if (!ELEMENTS[w.key]() || !isOn(w.key)) continue;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cs-wd-x';
    b.dataset.wdAway = w.key;
    b.title = t('PutAwayNamed', { name: t(`Name.${w.key}`) });
    b.setAttribute('aria-label', b.title);
    b.innerHTML = '<i class="fa-solid fa-xmark" aria-hidden="true"></i>';
    b.addEventListener('click', () => putAway(w.key));
    document.body.append(b);
  }
  // One loop only: a redraw adds the × marks again but never a second loop.
  if (followFrame) cancelAnimationFrame(followFrame);
  followBadges();
}

/**
 * Keep each × on its widget's corner, every frame while the drawer is open,
 * so it moves with a widget the player is dragging by its own handle. A
 * widget covered by a window hides its ×, which would otherwise sit on top.
 */
function followBadges() {
  followFrame = 0;
  if (!drawer) return;
  for (const b of document.querySelectorAll('.cs-wd-x')) {
    const el = ELEMENTS[b.dataset.wdAway]?.();
    if (!el) { b.hidden = true; continue; }
    const r = el.getBoundingClientRect();
    const under = document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!widgetInView(under, el, (n) => n.classList?.contains('cs-wd-x'))) { b.hidden = true; continue; }
    b.hidden = false;
    b.style.left = `${Math.round(r.right - 10)}px`;
    b.style.top = `${Math.round(Math.max(0, r.top - 10))}px`;
  }
  followFrame = requestAnimationFrame(followBadges);
}

function scheduleBadges() {
  if (badgeFrame) return;
  // Widgets redraw a frame after their setting changes; add the × after them.
  badgeFrame = requestAnimationFrame(() => requestAnimationFrame(drawBadges));
}

function onDrawerClick(ev) {
  const toggle = ev.target.closest('[data-wd-toggle]');
  if (toggle) {
    const key = toggle.dataset.wdToggle;
    if (isOn(key)) putAway(key);
    else place(key, null);
    return;
  }
  const save = ev.target.closest('[data-wd-save]');
  if (save) { saveDefault(save.dataset.wdSave); return; }
  if (ev.target.closest('[data-wd-close]')) closeDrawer();
}

// ---- Dragging, with the pointer ----
// Pointer events, not HTML5 drag and drop: Foundry's own drag handling on the
// table swallowed the drawer's drops, and a pointer drag also works on touch.

function placeDrawer(pos) {
  if (!drawer || !pos) return;
  const r = drawer.getBoundingClientRect();
  const at = clampBox(pos, { width: r.width, height: r.height }, viewport());
  drawer.style.left = `${at.left}px`;
  drawer.style.top = `${at.top}px`;
}

function onPointerDown(ev) {
  if (ev.button !== 0 || ev.target.closest('button')) return;
  const tile = ev.target.closest('[data-wd-key]');
  const header = !tile && ev.target.closest('#chronicle-widget-drawer > header');
  if (!tile && !header) return;
  const r = drawer.getBoundingClientRect();
  drag = {
    id: ev.pointerId, x: ev.clientX, y: ev.clientY, moved: false,
    key: tile ? tile.dataset.wdKey : '', left: r.left, top: r.top, ghost: null, el: ev.target,
  };
  ev.target.setPointerCapture?.(ev.pointerId);
  ev.preventDefault();
}

function onPointerMove(ev) {
  if (!drag || ev.pointerId !== drag.id) return;
  const dx = ev.clientX - drag.x;
  const dy = ev.clientY - drag.y;
  if (!drag.moved && Math.hypot(dx, dy) < DRAG_PX) return;
  if (!drag.moved) {
    drag.moved = true;
    document.body.classList.add('cs-wd-dragging');
    if (drag.key) {
      const w = WIDGETS.find((x) => x.key === drag.key);
      drag.ghost = document.createElement('div');
      drag.ghost.className = 'cs-wd-ghost';
      drag.ghost.innerHTML = `<i class="fa-solid fa-${ICONS[w.key]}" aria-hidden="true"></i> ${escapeHtml(t(`Name.${w.key}`))}`;
      document.body.append(drag.ghost);
    }
  }
  if (drag.ghost) {
    drag.ghost.style.left = `${ev.clientX + 8}px`;
    drag.ghost.style.top = `${ev.clientY + 8}px`;
  } else {
    placeDrawer({ left: drag.left + dx, top: drag.top + dy });
  }
}

function endDrag(ev, dropped) {
  if (!drag || ev.pointerId !== drag.id) return;
  const d = drag;
  drag = null;
  d.el.releasePointerCapture?.(ev.pointerId);
  d.ghost?.remove();
  document.body.classList.remove('cs-wd-dragging');
  if (!d.moved || !dropped || !drawer) { redraw(); return; }
  if (d.key) {
    const r = drawer.getBoundingClientRect();
    const inside = ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom;
    if (inside) { redraw(); return; }
    place(d.key, toFraction({ x: ev.clientX, y: ev.clientY }, viewport()));
    return;
  }
  const r = drawer.getBoundingClientRect();
  const s = drawerState();
  s.pos = { left: Math.round(r.left), top: Math.round(r.top) };
  saveState(s);
}

const onPointerUp = (ev) => endDrag(ev, true);
const onPointerCancel = (ev) => endDrag(ev, false);

function onKey(ev) {
  if (ev.key !== 'Escape' || !drawer) return;
  if (ev.target.closest?.('input, textarea, select, [contenteditable="true"], [contenteditable=""]')) return;
  closeDrawer();
}

export function closeDrawer() {
  if (!drawer) return;
  drawer.remove();
  drawer = null;
  drag?.ghost?.remove();
  drag = null;
  if (followFrame) { cancelAnimationFrame(followFrame); followFrame = 0; }
  document.body.classList.remove('cs-wd-dragging');
  document.querySelectorAll('.cs-wd-x').forEach((b) => b.remove());
  document.removeEventListener('keydown', onKey);
}

/** Open or close the drawer (the Widgets button in the Chronicle tools). */
export function toggleDrawer() {
  if (drawer) { closeDrawer(); return; }
  drawer = document.createElement('aside');
  drawer.id = 'chronicle-widget-drawer';
  drawer.className = 'cs-wd';
  drawer.setAttribute('aria-label', t('Title'));
  drawer.addEventListener('click', onDrawerClick);
  drawer.addEventListener('pointerdown', onPointerDown);
  drawer.addEventListener('pointermove', onPointerMove);
  drawer.addEventListener('pointerup', onPointerUp);
  drawer.addEventListener('pointercancel', onPointerCancel);
  document.body.append(drawer);
  document.addEventListener('keydown', onKey);
  redraw();
  placeDrawer(drawerState().pos);
  if (currentMotion() !== 'off') {
    drawer.classList.add('cs-grow');
    drawer.addEventListener('animationend', () => drawer?.classList.remove('cs-grow'), { once: true });
  }
}

/** Wire the drawer's hooks. Called once at ready on every client. */
export function registerWidgetDrawer() {
  Hooks.on('canvasReady', () => { applyDefaults(); if (drawer) redraw(); });
  Hooks.on('combatStart', () => applyDefaults());
  Hooks.on('deleteCombat', (combat) => applyDefaults(combat));
  Hooks.on('updateCombat', (combat, change) => { if ('round' in (change ?? {}) && combat?.round === 1) applyDefaults(); });
  // A saved default for the scene in view reaches players who are looking at it.
  Hooks.on('updateScene', (scene, change) => {
    if (scene?.id === canvas?.scene?.id && change?.flags?.[MODULE_ID] && Object.hasOwn(change.flags[MODULE_ID], FLAG)) applyDefaults();
    if (drawer) redraw();
  });
  for (const hook of ['chronicleTrackerRibbonChanged', 'chronicleSyncCalendarSnapshot', JOT_TAB_HOOK]) {
    Hooks.on(hook, () => { if (drawer) { redraw(); } });
  }
  window.addEventListener('resize', () => { if (drawer) placeDrawer(drawerState().pos); });
}
