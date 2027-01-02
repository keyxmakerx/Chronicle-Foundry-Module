/**
 * Chronicle Sync - the GM's menu of what a character may say
 *
 * Opens from the speech mark on a token's HUD and from the Cast list. One press
 * says a line. Its last row quiets every character at once, or lets them speak
 * by themselves again. GM only: nobody else is given the lines it lists.
 */

import { MODULE_ID } from './constants.mjs';
import { CHATTER_SETTING, heldLines, sayLine } from './npc-sayings.mjs';
import { isUsed } from './_npc-sayings.mjs';

const t = (key, data) => (data ? game.i18n.format(`CHRONICLE.Sayings.${key}`, data) : game.i18n.localize(`CHRONICLE.Sayings.${key}`));

let open = null;

/** Add the speech mark to a token's HUD. */
export function registerSayMenu() {
  if (!game.user.isGM) return;
  Hooks.on('renderTokenHUD', onRenderHud);
  Hooks.on('canvasPan', () => close());
  Hooks.on('canvasTearDown', () => close());
}

function onRenderHud(hud, html) {
  const root = html instanceof HTMLElement ? html : html?.[0];
  const col = root?.querySelector('.col.right');
  const td = hud?.object?.document;
  if (!col || !td || !heldLines(td)) return;
  col.querySelectorAll('.chronicle-say-hud').forEach((el) => el.remove());
  const tag = col.querySelector('.control-icon')?.tagName === 'BUTTON' ? 'button' : 'div';
  const el = document.createElement(tag);
  if (tag === 'button') el.type = 'button';
  el.className = 'control-icon chronicle-say-hud';
  el.dataset.tooltip = t('HudButton');
  el.setAttribute('aria-label', t('HudButton'));
  el.innerHTML = '<i class="fa-solid fa-message" aria-hidden="true"></i>';
  el.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); openSayMenu(el, td); });
  col.appendChild(el);
}

function close(back = false) {
  if (!open) return;
  const { el, anchor, onKey, onAway } = open;
  open = null;
  document.removeEventListener('keydown', onKey, true);
  document.removeEventListener('pointerdown', onAway, true);
  el.remove();
  if (back && anchor.isConnected) anchor.focus?.();
}

/**
 * Open the menu beside a button. Pressing the same button again closes it.
 * @param {HTMLElement} anchor
 * @param {TokenDocument} td
 */
export function openSayMenu(anchor, td) {
  const same = open?.anchor === anchor;
  close();
  const page = heldLines(td);
  if (same || !page) return;
  const el = document.createElement('div');
  el.className = 'chronicle-say-menu';
  el.setAttribute('role', 'menu');
  el.setAttribute('aria-label', t('MenuTitle', { name: td.name }));
  const title = document.createElement('p');
  title.textContent = t('MenuTitle', { name: td.name });
  const list = document.createElement('div');
  list.className = 'chronicle-say-list';
  el.append(title, list);
  for (const s of page.sayings) {
    list.append(row(s.line, () => sayLine(td, s.id), isUsed(s) ? t('Used') : s.moment === 'any' ? '' : t(`Moment.${s.moment}`), isUsed(s)));
  }
  const quiet = game.settings.get(MODULE_ID, CHATTER_SETTING) === false;
  const last = row(t(quiet ? 'Unquiet' : 'Quiet'), () => game.settings.set(MODULE_ID, CHATTER_SETTING, quiet), '');
  last.classList.add('is-switch');
  el.append(last);
  document.body.append(el);
  place(el, anchor);

  const onKey = (ev) => {
    const rows = [...el.querySelectorAll('button')];
    if (ev.key === 'Escape') close(true);
    else if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      const i = rows.indexOf(document.activeElement) + (ev.key === 'ArrowDown' ? 1 : -1);
      rows[(i + rows.length) % rows.length].focus();
    } else return;
    ev.preventDefault();
    ev.stopPropagation();
  };
  const onAway = (ev) => { if (!el.contains(ev.target) && !anchor.contains(ev.target)) close(); };
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('pointerdown', onAway, true);
  open = { el, anchor, onKey, onAway };
  el.querySelector('button')?.focus({ preventScroll: true });
}

function row(words, act, note, used = false) {
  const b = document.createElement('button');
  b.type = 'button';
  b.setAttribute('role', 'menuitem');
  if (used) b.classList.add('is-used');
  const line = document.createElement('span');
  line.textContent = words;
  b.append(line);
  if (note) {
    const small = document.createElement('small');
    small.textContent = note;
    b.append(small);
  }
  b.addEventListener('click', () => {
    close(true);
    Promise.resolve(act()).catch((err) => console.warn('Chronicle: a line could not be said', err));
  });
  return b;
}

/** Beside the button, on the side with room, and never off the screen. */
function place(el, anchor) {
  const a = anchor.getBoundingClientRect();
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const left = a.right + 8 + w > window.innerWidth ? a.left - 8 - w : a.right + 8;
  el.style.left = `${Math.max(8, left)}px`;
  el.style.top = `${Math.max(8, Math.min(a.top, window.innerHeight - h - 8))}px`;
}
