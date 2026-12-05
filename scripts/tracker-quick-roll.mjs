/**
 * Chronicle Sync - quick roll
 *
 * The box the ribbon's die and the "/" shortcut open: type to narrow
 * Chronicle's rolling tables by name, arrows to move, Enter rolls for
 * everyone, Shift+Enter for the GMs only, Escape closes. The roll and its
 * chat message are the Tables tab's (rollTable). GM only.
 */

import { escapeHtml as esc } from './_escape-html.mjs';
import { tableRows } from './_roll-table-view.mjs';
import { boardErrorFrom } from './_trackers-relay.mjs';
import { currentMotion } from './motion.mjs';
import { highlightParts, quickRollKey, quickRollRows } from './_tracker-ribbon.mjs';
import { rollTable, warnRollFailed } from './dm-tables.mjs';

const t = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.TrackerRibbon.${key}`, data)
  : game.i18n.localize(`CHRONICLE.TrackerRibbon.${key}`));

/** @type {HTMLElement|null} */
let box = null;
let state = null;

export function quickRollOpen() {
  return !!box;
}

export function closeQuickRoll() {
  if (!box) return;
  document.removeEventListener('pointerdown', onOutside, true);
  box.remove();
  const done = state?.onClosed;
  box = null;
  state = null;
  done?.();
}

function onOutside(ev) {
  if (box?.contains(ev.target) || state?.anchor()?.contains(ev.target)) return;
  closeQuickRoll();
}

function rowsNow() {
  return quickRollRows(state.rows, state.query);
}

function nameHtml(name) {
  return highlightParts(name, state.query).map((p) => (p.hit ? `<b>${esc(p.text)}</b>` : esc(p.text))).join('');
}

function drawList() {
  const list = box?.querySelector('[data-qr-list]');
  if (!list) return;
  if (state.error) {
    list.innerHTML = `<p class="cs-qr-note" role="alert">${esc(t(state.error === 'missing' ? 'TablesMissing' : 'TablesFailed'))}</p>`;
    return;
  }
  if (state.rows === null) {
    list.innerHTML = `<p class="cs-qr-note" role="status">${esc(t('Loading'))}</p>`;
    return;
  }
  const rows = rowsNow();
  state.index = Math.min(state.index, Math.max(rows.length - 1, 0));
  if (!rows.length) {
    list.innerHTML = `<p class="cs-qr-note">${esc(t(state.query.trim() ? 'NoMatch' : 'None'))}</p>`;
    return;
  }
  list.innerHTML = rows.map((r, i) => `<div class="cs-qr-row${i === state.index ? ' is-sel' : ''}" role="option" id="cs-qr-opt-${i}" aria-selected="${i === state.index}" data-qr-id="${esc(r.id)}">`
    + `<i class="fa-solid fa-table-list" aria-hidden="true"></i><span class="cs-qr-name">${nameHtml(r.name)}</span>`
    + `${r.dmOnly ? `<span class="cs-qr-dm"><i class="fa-solid fa-eye-slash" aria-hidden="true"></i> ${esc(t('DirectorOnly'))}</span>` : ''}`
    + `<span class="cs-qr-k">${esc(t('Lines', { n: r.lines }))}</span></div>`).join('');
  box.querySelector('[data-qr-input]')?.setAttribute('aria-activedescendant', `cs-qr-opt-${state.index}`);
}

async function roll(row, forMe) {
  if (state.rolling) return;
  const api = state.getApi();
  if (!api || !row) return;
  state.rolling = true;
  try {
    await rollTable(api, row.id, { forMe, dmOnly: row.dmOnly });
    closeQuickRoll();
  } catch (err) {
    warnRollFailed(err);
    if (state) state.rolling = false;
  }
}

function onKey(ev) {
  const act = quickRollKey(ev, { count: rowsNow().length, index: state.index });
  if (!act) return;
  ev.preventDefault();
  ev.stopPropagation();
  if (act.type === 'close') closeQuickRoll();
  else if (act.type === 'move') { state.index = act.index; drawList(); box.querySelector('.is-sel')?.scrollIntoView({ block: 'nearest' }); }
  else roll(rowsNow()[state.index], act.forMe);
}

async function loadRows() {
  try {
    const api = state.getApi();
    if (!api) throw Object.assign(new Error('off'), { status: 403 });
    const body = await api.get('/roll-tables');
    if (!state) return;
    state.rows = tableRows(body);
  } catch (err) {
    if (!state) return;
    state.error = boardErrorFrom(err).code;
  }
  drawList();
}

/**
 * Open the box, or leave it be when it is open.
 * @param {{getApi: Function, anchor: () => HTMLElement|null, onClosed?: Function}} opts
 */
export function openQuickRoll({ getApi, anchor, onClosed }) {
  if (box) return;
  state = { getApi, anchor, onClosed, rows: null, error: '', query: '', index: 0, rolling: false };
  box = document.createElement('div');
  box.id = 'chronicle-quick-roll';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', t('QuickRoll'));
  box.innerHTML = `<div class="cs-qr-in"><i class="fa-solid fa-dice-d20" aria-hidden="true"></i>
      <input type="text" data-qr-input role="combobox" aria-expanded="true" aria-controls="cs-qr-list" aria-autocomplete="list" autocomplete="off" spellcheck="false"
        placeholder="${esc(t('Find'))}" aria-label="${esc(t('Find'))}"></div>
    <div class="cs-qr-list" id="cs-qr-list" role="listbox" data-qr-list></div>
    <div class="cs-qr-foot"><span><kbd>Enter</kbd> ${esc(t('RollEveryone'))}</span><span><kbd>Shift</kbd>+<kbd>Enter</kbd> ${esc(t('RollMe'))}</span><span><kbd>Esc</kbd> ${esc(t('Close'))}</span></div>`;
  document.body.appendChild(box);
  const rect = anchor()?.getBoundingClientRect();
  const w = box.offsetWidth || 520;
  const left = rect ? rect.left + rect.width / 2 - w / 2 : (window.innerWidth - w) / 2;
  box.style.left = `${Math.max(8, Math.min(left, window.innerWidth - w - 8))}px`;
  // Above the ribbon when it sits low on the screen, below it otherwise.
  const h = box.offsetHeight || 260;
  const below = rect && rect.bottom + 8 + h <= window.innerHeight;
  box.style.top = `${rect ? (below ? rect.bottom + 8 : Math.max(8, rect.top - h - 8)) : 120}px`;
  if (currentMotion() !== 'off') {
    box.classList.add('cs-grow');
    const el = box;
    el.addEventListener('animationend', () => el.classList.remove('cs-grow'), { once: true });
  }
  const input = box.querySelector('[data-qr-input]');
  input.addEventListener('input', () => { state.query = input.value; state.index = 0; drawList(); });
  box.addEventListener('keydown', onKey);
  box.addEventListener('click', (ev) => {
    const row = ev.target.closest('[data-qr-id]');
    if (!row) return;
    const rows = rowsNow();
    roll(rows.find((r) => r.id === row.dataset.qrId), ev.shiftKey);
  });
  document.addEventListener('pointerdown', onOutside, true);
  drawList();
  input.focus();
  loadRows();
}
