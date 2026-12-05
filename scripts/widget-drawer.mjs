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
import { parsePlacement, withPlacement } from './_jot-placement.mjs';
import { JOT_TAB_HOOK, notebookAvailable } from './player-notebook.mjs';
import {
  WIDGETS, cleanLayout, hasSpot, layoutFrom, pickDefault, placePatch, planDefaults, toFraction,
} from './_widget-drawer.mjs';

const FLAG = 'widgetLayout';
/** The message for each save button; fixed keys, never the button's own text. */
const SAVED = { scene: 'Saved.scene', fight: 'Saved.fight', clear: 'Saved.clear', 'clear-fight': 'Saved.clear-fight' };
/** A widget more than this many pixels from where a default put it was moved by its player. */
const MOVED_PX = 16;
/** The drag carries its own type, so a drop of anything else (an actor, an item) is never taken. */
const DRAG_TYPE = 'application/x-chronicle-widget';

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
  return `<div class="cs-wd-tile${on ? ' is-on' : ''}" draggable="true" data-wd-key="${w.key}">`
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
  // Replacing the tiles mid-drag would detach the dragged one, and its dragend would never fire.
  if (!drawer || document.body.classList.contains('cs-wd-dragging')) return;
  drawer.innerHTML = `<header><h4>${escapeHtml(t('Title'))}</h4>`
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
    const el = ELEMENTS[w.key]();
    if (!el || !isOn(w.key)) continue;
    const r = el.getBoundingClientRect();
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cs-wd-x';
    b.dataset.wdAway = w.key;
    b.title = t('PutAwayNamed', { name: t(`Name.${w.key}`) });
    b.setAttribute('aria-label', b.title);
    b.innerHTML = '<i class="fa-solid fa-xmark" aria-hidden="true"></i>';
    b.style.left = `${Math.round(r.right - 10)}px`;
    b.style.top = `${Math.round(Math.max(0, r.top - 10))}px`;
    b.addEventListener('click', () => putAway(w.key));
    document.body.append(b);
  }
}

function scheduleBadges() {
  if (badgeFrame) return;
  // Widgets redraw a frame after their setting changes; place the × after them.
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

function onDragStart(ev) {
  const tile = ev.target.closest('[data-wd-key]');
  if (!tile) return;
  ev.dataTransfer.effectAllowed = 'move';
  ev.dataTransfer.setData(DRAG_TYPE, tile.dataset.wdKey);
  document.body.classList.add('cs-wd-dragging');
}

function onDragEnd() {
  document.body.classList.remove('cs-wd-dragging');
  redraw();
}

const ours = (ev) => !!ev.dataTransfer && Array.from(ev.dataTransfer.types ?? []).includes(DRAG_TYPE);

// A widget can be dropped anywhere on the table that is not the drawer.
function onDragOver(ev) {
  if (!ours(ev) || drawer?.contains(ev.target)) return;
  ev.preventDefault();
  ev.dataTransfer.dropEffect = 'move';
}

function onDrop(ev) {
  if (!ours(ev) || drawer?.contains(ev.target)) return;
  const key = ev.dataTransfer.getData(DRAG_TYPE);
  if (!WIDGETS.some((w) => w.key === key)) return;
  ev.preventDefault();
  ev.stopPropagation();
  document.body.classList.remove('cs-wd-dragging');
  place(key, toFraction({ x: ev.clientX, y: ev.clientY }, viewport()));
}

function onKey(ev) {
  if (ev.key !== 'Escape' || !drawer) return;
  if (ev.target.closest?.('input, textarea, select, [contenteditable="true"], [contenteditable=""]')) return;
  closeDrawer();
}

export function closeDrawer() {
  if (!drawer) return;
  drawer.remove();
  drawer = null;
  document.body.classList.remove('cs-wd-dragging');
  document.querySelectorAll('.cs-wd-x').forEach((b) => b.remove());
  document.removeEventListener('dragover', onDragOver, true);
  document.removeEventListener('drop', onDrop, true);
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
  drawer.addEventListener('dragstart', onDragStart);
  drawer.addEventListener('dragend', onDragEnd);
  document.body.append(drawer);
  document.addEventListener('dragover', onDragOver, true);
  document.addEventListener('drop', onDrop, true);
  document.addEventListener('keydown', onKey);
  redraw();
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
  window.addEventListener('resize', () => { if (drawer) scheduleBadges(); });
}
