/**
 * Chronicle Sync - what the respite, the held letters and the night's picture
 * share on screen: the party's heroes, today's date as players may see it,
 * the serial write of a world setting, and the full-screen part itself.
 */

import { MODULE_ID } from './constants.mjs';
import { getSetting, setSetting } from './settings.mjs';
import { isAnsweringGM } from './_stash-relay.mjs';
import { isUsableSnapshot, monthName } from './_calendar-view-model.mjs';
import { answersFor, dayPart, readState } from './_moments.mjs';
import { currentMotion } from './motion.mjs';

export const CHANNEL = `module.${MODULE_ID}`;

export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const isActiveGM = () => isAnsweringGM(game.user, game.users?.activeGM);

const HERO_TYPES = new Set(['hero', 'character', 'pc']);
const ownerOf = (actor) => (user) => actor?.testUserPermission?.(user, 'OWNER') === true;

/** The heroes players own, by name. */
export function partyActors() {
  return (game.actors?.contents ?? [])
    .filter((a) => HERO_TYPES.has(a.type) && game.users.some((u) => !u.isGM && ownerOf(a)(u)))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Whether this user answers for a hero (its player, not everyone who owns it). */
export function plays(user, actorId) {
  const actor = game.actors?.get(actorId);
  return !!actor && answersFor(user, actorId, game.users.contents, ownerOf(actor));
}

/** Whether one of a hero's players is at the table now. */
export const isHere = (actorId) => game.users.some((u) => u.active && plays(u, actorId));

/** Today on the calendar players may see; '' when there is none to show them. */
export function dateLine() {
  let snap = null;
  try { snap = getSetting('calendarSnapshot'); } catch { /* not registered yet */ }
  if (!isUsableSnapshot(snap) || !snap.date) return '';
  const day = `${snap.date.day} ${monthName(snap.calendar, snap.date.month)}`;
  const part = dayPart(snap.date.hour, snap.calendar.hours_per_day);
  return part ? game.i18n.format('CHRONICLE.Moments.DayAnd', { day, part: game.i18n.localize(`CHRONICLE.Moments.Part.${part}`) }) : day;
}

/**
 * One world setting holding a state as JSON. The active GM's client alone
 * writes it, one change at a time, so two asks landing together both count.
 */
export function sharedState(key) {
  let queue = Promise.resolve();
  const read = () => {
    try { return readState(getSetting(key)); } catch { return null; }
  };
  return {
    read,
    /** `fn(state)` answers the next state, or undefined to leave it. Resolves true when it was saved. */
    change(fn) {
      const run = queue.then(async () => {
        if (!isActiveGM()) return false;
        const next = await fn(read());
        if (next === undefined || next === null) return false;
        await setSetting(key, JSON.stringify(next));
        return true;
      });
      queue = run.catch(() => {});
      return run;
    },
  };
}

/** Redraws a part only when its markup changed, keeping the keyboard's place. */
export function patch(root, slot, html) {
  let el = root.querySelector(`:scope > [data-slot="${slot}"]`);
  if (!el) {
    el = document.createElement('div');
    el.dataset.slot = slot;
    el.className = `cs-mo-${slot}`;
    root.appendChild(el);
  }
  if (el.dataset.html === html) return el;
  const had = el.contains(document.activeElement) ? document.activeElement : null;
  const sel = had?.dataset?.do
    ? ['do', 'id', 'n'].filter((k) => had.dataset[k] !== undefined).map((k) => `[data-${k}="${CSS.escape(had.dataset[k])}"]`).join('')
    : had?.matches('[data-words]') ? '[data-words]' : null;
  const caret = sel === '[data-words]' ? [had.selectionStart, had.selectionEnd] : null;
  el.innerHTML = html;
  el.dataset.html = html;
  const again = sel ? el.querySelector(sel) : null;
  again?.focus();
  if (caret) again?.setSelectionRange(...caret);
  return el;
}

/** Takes a full-screen part away: a short fade, or at once with motion off. */
export function leave(root) {
  if (!root?.isConnected || root.classList.contains('cs-mo-out')) return;
  if (currentMotion() === 'off') { root.remove(); return; }
  root.classList.add('cs-mo-out');
  setTimeout(() => root.remove(), 420);
}

/** A form in Foundry's own dialog; null when it is closed without an answer. */
export async function ask({ title, icon, content, ok, read }) {
  const DialogV2 = foundry.applications?.api?.DialogV2;
  if (!DialogV2) return null;
  return DialogV2.prompt({
    window: { title, icon },
    position: { width: 460 },
    content: `<div class="cs-mo-form">${content}</div>`,
    ok: { label: ok, callback: (_ev, button) => read(button.form) },
    rejectClose: false,
  }).catch(() => null);
}

/** Escape closes the open part before Foundry's own menu sees the key. */
export function onEscape(isOpen, close) {
  window.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape' || !isOpen()) return;
    // A dialog on top answers its own Escape.
    if (document.activeElement?.closest?.('dialog, .application')) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    close();
  }, true);
}
