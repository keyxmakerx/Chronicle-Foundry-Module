/**
 * Chronicle Sync - the tracker ribbon
 *
 * An optional slim bar of the trackers a person may see, which each person
 * turns on for themselves (the Widgets drawer or the unbound shortcut;
 * client setting `trackerRibbon`). Like the calendar strip it can be dragged
 * anywhere, keeps its spot per person, and shrinks to a small pill. A GM reads
 * the board from Chronicle; a player gets theirs through the GM's client. The GM's ribbon
 * also holds an asks chip (opens Table tools' Waiting tab) and a die that
 * opens quick roll (tracker-quick-roll.mjs). Nothing here is written to a
 * Foundry document, and a failure only hides the ribbon. The one screen shows
 * the trackers itself, so the ribbon is out only when that could not run.
 */

import { escapeHtml as esc } from './_escape-html.mjs';
import { getSetting, setSetting } from './settings.mjs';
import { currentMotion } from './motion.mjs';
import { clampPlace } from './_calendar-view-model.mjs';
import { ringSvg } from './_tracker-view.mjs';
import { chipLimit, defaultSpot, selectChips } from './_tracker-ribbon.mjs';
import { TRACKERS_CHANGED_HOOK } from './trackers-relay.mjs';
import { loadBoard } from './trackers-store.mjs';
import { RIBBON_HOOK, getPins } from './tracker-ribbon-pins.mjs';
import { waitingCount } from './hero-requests.mjs';
import { ASKS_HOOK } from './homebrew-asks.mjs';
import { openSatchel } from './satchel.mjs';
import { openScreenTab } from './chronicle-screen.mjs';
import { openQuickRoll, closeQuickRoll, quickRollOpen } from './tracker-quick-roll.mjs';
import { openTableTools } from './table-tools.mjs';
import { screenLive } from './screen-switch.mjs';
import { putAwayWidget } from './widget-drawer.mjs';
import { armRail, railFocus, railHtml, restoreRailFocus } from './widget-rail.mjs';

const REFETCH_DELAY_MS = 300;

const t = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.TrackerRibbon.${key}`, data)
  : game.i18n.localize(`CHRONICLE.TrackerRibbon.${key}`));

/** @type {() => import('./api-client.mjs').ChronicleAPI|null} */
let getApi = () => null;
/** @type {HTMLElement|null} */
let wid = null;
/** @type {{ok: true, groups: object[]}|{ok: false, code: string}|null} */
let board = null;
let seq = 0;
let timer = null;
let drag = null;

const viewer = () => (game.user.isGM ? 'gm' : 'player');

function savedPlace() {
  const p = getSetting('trackerRibbonPlace');
  return p && typeof p === 'object' ? p : {};
}

function savePlace(patch) {
  setSetting('trackerRibbonPlace', { ...savedPlace(), ...patch }).catch((err) => {
    console.debug('Chronicle: saving the ribbon spot failed', err?.message);
  });
}

function applyPlace() {
  if (!wid) return;
  const p = savedPlace();
  const box = wid.getBoundingClientRect();
  const view = { width: window.innerWidth, height: window.innerHeight };
  const hotbarTop = document.getElementById('hotbar')?.getBoundingClientRect().top;
  const at = clampPlace(Number.isFinite(p.x) && Number.isFinite(p.y) ? p : defaultSpot(box, view, hotbarTop), box, view);
  wid.style.left = `${at.x}px`;
  wid.style.top = `${at.y}px`;
}

/** What to draw: chips, or a single muted note, or nothing. */
function content() {
  const gm = game.user.isGM;
  if (!board) return null;
  if (!board.ok) {
    if (gm) return { chips: [], more: 0 };
    return board.code === 'no_gm' ? { note: t('NoGM') } : null;
  }
  const { chips, more } = selectChips(board.groups, { pins: getPins(), limit: chipLimit(window.innerWidth) });
  // A player with nothing to see gets no ribbon; the GM keeps the die and asks.
  return chips.length || gm ? { chips, more } : null;
}

function chipHtml(c) {
  const lead = c.ring
    ? ringSvg(c.ring)
    : `<i class="fa-solid ${c.shape === 'steps' ? 'fa-list-ol' : 'fa-hashtag'} cs-rib-ico" aria-hidden="true"></i>`;
  const label = [c.name, c.short, c.title.slice(c.name.length).replace(/^ — /, '')].filter(Boolean).join(', ');
  return `<button type="button" class="cs-rib-chip${c.dm ? ' is-dm' : ''}" data-rib="open" title="${esc(c.title)}" aria-label="${esc(label)}">`
    + `${lead}<span class="cs-rib-name">${esc(c.name)}</span><span class="cs-rib-val">${esc(c.short)}</span></button>`;
}

function rail(place) {
  return railHtml({
    label: t('Label'), locked: !!place.locked, lock: 'cs-rib-lock',
    shrink: place.mini ? '' : 'cs-rib-shrink', shrinkLabel: t('Shrink'), away: 'cs-rib-away',
  });
}

function html(c, place) {
  const gm = game.user.isGM;
  const asks = gm ? waitingCount() : 0;
  if (place.mini) {
    const n = c.chips?.length ? (c.chips.length + (c.more || 0)) : 0;
    return `<button type="button" class="cs-rib-pill" data-rib="grow" title="${esc(t('Show'))}" aria-label="${esc(t('Show'))}">`
      + `<i class="fa-solid fa-bars-progress" aria-hidden="true"></i>${n ? `<span class="cs-rib-badge">${n}</span>` : ''}`
      + `${asks ? `<span class="cs-rib-dot" aria-hidden="true"></span>` : ''}</button>${rail(place)}`;
  }
  const grip = place.locked ? '' : `<span class="cs-rib-grip" title="${esc(t('Drag'))}" aria-hidden="true">&#8942;&#8942;</span>`;
  const body = c.note
    ? `<span class="cs-rib-note">${esc(c.note)}</span>`
    : c.chips.map(chipHtml).join('')
      + (c.more ? `<button type="button" class="cs-rib-chip is-more" data-rib="open" title="${esc(t('More', { n: c.more }))}" aria-label="${esc(t('More', { n: c.more }))}">+${c.more}</button>` : '');
  const extras = gm
    ? `<span class="cs-rib-sep" aria-hidden="true"></span>`
      + (asks ? `<button type="button" class="cs-rib-chip is-ask" data-rib="asks" title="${esc(t('Asks', { n: asks }))}" aria-label="${esc(t('Asks', { n: asks }))}"><i class="fa-solid fa-circle-question" aria-hidden="true"></i><span class="cs-rib-badge">${asks}</span></button>` : '')
      + `<button type="button" class="cs-rib-chip is-ico" data-rib="roll" title="${esc(t('Roll'))}" aria-label="${esc(t('Roll'))}"><i class="fa-solid fa-dice-d20" aria-hidden="true"></i></button>`
    : '';
  return `${grip}${body}${extras}${rail(place)}`;
}

/** Whether this person's ribbon is out: the one screen shows the trackers itself. */
const wanted = () => !screenLive() && !!getSetting('trackerRibbon');

/** Draw (or remove) the ribbon from what is known now. */
export function renderRibbon() {
  const c = wanted() ? content() : null;
  // A GM with no Chronicle key has nothing to show or roll.
  if (!c || (game.user.isGM && !getApi())) {
    wid?.remove(); wid = null;
    closeQuickRoll();
    return;
  }
  const fresh = !wid;
  if (fresh) {
    wid = document.createElement('div');
    wid.id = 'chronicle-tracker-ribbon';
    wid.setAttribute('role', 'group');
    wid.setAttribute('aria-label', t('Label'));
    document.body.appendChild(wid);
    wid.addEventListener('click', onClick);
    wid.addEventListener('pointerdown', onDragStart);
  }
  const place = savedPlace();
  wid.classList.toggle('is-mini', !!place.mini);
  wid.classList.toggle('is-locked', !!place.locked);
  const focused = railFocus(wid);
  wid.innerHTML = html(c, place);
  applyPlace();
  armRail(wid);
  restoreRailFocus(wid, focused);
  if (fresh && currentMotion() !== 'off') {
    wid.classList.add('cs-peek');
    wid.addEventListener('animationend', () => wid?.classList.remove('cs-peek'), { once: true });
  }
}

async function refresh() {
  if (!wanted()) { board = null; return renderRibbon(); }
  const mine = ++seq;
  let got;
  try {
    got = await loadBoard(getApi, viewer());
  } catch (err) {
    console.debug('Chronicle: the ribbon could not read trackers', err?.message);
    got = { ok: false, code: 'unreachable' };
  }
  if (mine !== seq) return;
  board = got;
  renderRibbon();
}

function soon() {
  clearTimeout(timer);
  timer = setTimeout(refresh, REFETCH_DELAY_MS);
}

function onDragStart(ev) {
  const handle = ev.target.closest('.cs-rib-grip, .cs-rib-pill');
  // Locked means it stays put; the pill still grows on a click.
  if (!handle || ev.button !== 0 || savedPlace().locked) return;
  const box = wid.getBoundingClientRect();
  drag = { dx: ev.clientX - box.left, dy: ev.clientY - box.top, x0: ev.clientX, y0: ev.clientY, moved: false, id: ev.pointerId };
  // On the window, because a quick drag can leave the small pill before it counts as one.
  window.addEventListener('pointermove', onDragMove);
  window.addEventListener('pointerup', onDragEnd);
  window.addEventListener('pointercancel', onDragEnd);
}

function onDragMove(ev) {
  if (!drag || !wid) return;
  // A few pixels of wobble is still a click.
  if (!drag.moved && Math.abs(ev.clientX - drag.x0) + Math.abs(ev.clientY - drag.y0) < 4) return;
  // Captured only once it is a drag: capturing on press would send a plain
  // click to the ribbon instead of the pill, and the pill would never grow.
  if (!drag.moved) wid.setPointerCapture(drag.id);
  drag.moved = true;
  const at = clampPlace({ x: ev.clientX - drag.dx, y: ev.clientY - drag.dy }, wid.getBoundingClientRect(),
    { width: window.innerWidth, height: window.innerHeight });
  wid.style.left = `${at.x}px`;
  wid.style.top = `${at.y}px`;
}

function onDragEnd(ev) {
  window.removeEventListener('pointermove', onDragMove);
  window.removeEventListener('pointerup', onDragEnd);
  window.removeEventListener('pointercancel', onDragEnd);
  if (drag?.moved && wid) {
    savePlace({ x: wid.offsetLeft, y: wid.offsetTop });
    // The click that ends a drag must not also open or restore anything. A
    // cancelled pointer sends no click, and the swallow lapses on its own so
    // it can never eat a later, real click.
    if (ev?.type === 'pointerup') {
      const swallow = (e) => e.stopPropagation();
      wid.addEventListener('click', swallow, { once: true, capture: true });
      const w = wid;
      setTimeout(() => w.removeEventListener('click', swallow, { capture: true }), 0);
    }
  }
  drag = null;
}

function openTrackers() {
  if (game.user.isGM) openTableTools(getApi, 'trackers');
  else openSatchel('trackers');
}

function onClick(ev) {
  if (ev.target.closest('.cs-rib-lock')) { savePlace({ locked: !savedPlace().locked }); return; }
  if (ev.target.closest('.cs-rib-shrink')) { closeQuickRoll(); savePlace({ mini: true }); return; }
  if (ev.target.closest('.cs-rib-away')) { closeQuickRoll(); putAwayWidget('ribbon'); return; }
  const btn = ev.target.closest('[data-rib]');
  if (!btn) return;
  switch (btn.dataset.rib) {
    case 'open': openTrackers(); break;
    case 'asks': openTableTools(getApi, 'waiting'); break;
    case 'roll': toggleQuickRoll(); break;
    case 'grow': savePlace({ mini: false }); break;
  }
}

/** What the "/" shortcut needs to know. */
export function ribbonState() {
  return { shown: (!!wid && !wid.classList.contains('is-mini')) || !!screenEl(), gm: game.user.isGM, open: quickRollOpen() };
}

/** The one screen as it stands, which the quick die opens from while the ribbon is put away. */
const screenEl = () => (wid || !screenLive() ? null : document.querySelector('.scr-bar, .scr-pill, .scr-side, .scr-full'));

export function toggleQuickRoll() {
  if (!game.user.isGM || !(wid || screenEl())) return false;
  if (quickRollOpen()) { closeQuickRoll(); return true; }
  // The die lives on the full ribbon; from the pill, grow it first.
  if (wid && savedPlace().mini) savePlace({ mini: false });
  openQuickRoll({ getApi, anchor: () => wid ?? screenEl(), onClosed: () => wid?.querySelector('[data-rib="roll"]')?.focus() });
  return true;
}

/** The trackers, for the unbound shortcut: their panel on the one screen, or the ribbon switched on or off. */
export async function toggleTrackerRibbon() {
  if (screenLive()) { openScreenTab({ section: game.user.isGM ? 'trackers' : 'trk' }); return; }
  try {
    await setSetting('trackerRibbon', !getSetting('trackerRibbon'));
  } catch (err) {
    console.debug('Chronicle: toggling the ribbon failed', err?.message);
  }
}

/**
 * Mount the ribbon. Every user calls this at ready; it draws nothing until
 * the person turns it on.
 * @param {() => import('./api-client.mjs').ChronicleAPI|null} apiGetter
 */
export function registerTrackerRibbon(apiGetter) {
  getApi = apiGetter;
  // Place and pins are this client's own: redraw from the board we hold.
  // Only switching the ribbon on (or off) reads Chronicle.
  Hooks.on(RIBBON_HOOK, () => {
    if (wanted() && board) renderRibbon();
    else refresh();
  });
  Hooks.on(TRACKERS_CHANGED_HOOK, () => { if (wanted()) soon(); });
  // The GM's key is not ready at ready; the asks list loading is the first sign it is.
  Hooks.on(ASKS_HOOK, () => {
    if (!wanted()) return;
    if (!board?.ok) soon();
    else if (wid) renderRibbon();
  });
  // A GM coming or going changes what a player can read.
  Hooks.on('userConnected', (user) => { if (user?.isGM && wanted()) soon(); });
  window.addEventListener('resize', () => { if (wid) renderRibbon(); });
  refresh();
}
