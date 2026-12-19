/**
 * Chronicle Sync - the controls every widget on the table wears
 *
 * Each widget's lock, shrink (where it has one) and × sit in one rail element
 * inside the widget's own element, so they move with it and can never be left
 * behind. They fan out on an arc into the open table (_widget-rail.mjs) when
 * the widget is pointed at or tabbed to; on touch a tap on the widget shows them
 * (the tap still does what it always did, such as opening the calendar).
 * Each widget keeps its own click handling: the buttons carry the class the
 * widget already listens for.
 */

import { escapeHtml } from './_escape-html.mjs';
import { fanSpot } from './_widget-rail.mjs';

/** How long after the fan starts out its buttons ignore a press. */
const RAIL_SETTLE_MS = 200;

const t = (key) => game.i18n.localize(`CHRONICLE.Rail.${key}`);

/**
 * The rail's markup. Each button gets the widget's own class name, which its
 * click handler already looks for.
 * @param {object} o
 * @param {string} o.label the widget's name, for the toolbar's label
 * @param {boolean} o.locked
 * @param {string} o.lock class for the lock button, e.g. 'ccal-lock'
 * @param {string} [o.shrink] class for shrink; left out when the widget has none
 * @param {string} o.away class for ×
 * @param {string} [o.shrinkLabel] what shrink does on this widget
 * @param {string} [o.look] class for the "change look" button; left out when the widget has one look
 * @param {string} [o.lookLabel] what that button says
 */
export function railHtml({ label, locked, lock, shrink, away, shrinkLabel, look, lookLabel }) {
  const btn = (cls, icon, text, extra = '') => `<button type="button" class="cs-rail-btn ${cls}"${extra}`
    + ` title="${escapeHtml(text)}" aria-label="${escapeHtml(text)}"><i class="fa-solid ${icon}" aria-hidden="true"></i></button>`;
  const name = game.i18n.format('CHRONICLE.Rail.Label', { name: label });
  return `<div class="cs-rail" role="toolbar" aria-label="${escapeHtml(name)}">`
    + btn(lock, locked ? 'fa-lock' : 'fa-lock-open', t(locked ? 'Unlock' : 'Lock'), ` aria-pressed="${locked ? 'true' : 'false'}"`)
    + (shrink ? btn(shrink, 'fa-minus', shrinkLabel || t('Shrink')) : '')
    + (look ? btn(look, 'fa-shapes', lookLabel || t('Look'), ' aria-haspopup="menu"') : '')
    + btn(away, 'fa-xmark', t('PutAway'))
    + '</div>';
}

/** Aim the fan into the open table, from where the widget is now. */
export function fitRail(host) {
  const rail = host?.isConnected ? host.querySelector(':scope > .cs-rail') : null;
  if (!rail) return;
  const btns = [...rail.querySelectorAll('.cs-rail-btn')];
  const box = host.getBoundingClientRect();
  // A widget whose drawn shape is smaller than its element (the hourglass in its
  // square canvas) marks that shape with data-rail-fit, and the fan hugs it.
  const shape = host.querySelector('[data-rail-fit]')?.getBoundingClientRect();
  const fit = shape?.width && shape?.height ? shape : box;
  const spot = fanSpot(fit, { width: window.innerWidth, height: window.innerHeight }, btns.length);
  const x = fit.left - box.left + spot.x;
  const y = fit.top - box.top + spot.y;
  // Anchored from the nearer edge, so a widget that grows (the strip widens on hover) keeps its fan on its end.
  const fromRight = x > box.width / 2;
  rail.style.left = fromRight ? 'auto' : `${Math.round(x)}px`;
  rail.style.right = fromRight ? `${Math.round(box.width - x)}px` : 'auto';
  rail.style.top = `${Math.round(y)}px`;
  btns.forEach((b, n) => {
    b.style.setProperty('--cs-fan-x', `${spot.points[n].dx}px`);
    b.style.setProperty('--cs-fan-y', `${spot.points[n].dy}px`);
    b.style.setProperty('--cs-fan-n', String(n));
  });
}

/**
 * Make `host` a rail host, once per element: hover and focus show the fan
 * (CSS), a touch tap shows it until a tap elsewhere, and its aim is worked
 * out again each time it is about to show and after a drag.
 */
export function armRail(host) {
  if (!host || host.dataset.railArmed) { fitRail(host); return; }
  host.dataset.railArmed = '1';
  host.classList.add('cs-rail-host');
  let openedAt = 0;
  let dropClick = false;
  host.addEventListener('pointerenter', () => { openedAt = performance.now(); fitRail(host); });
  // The buttons fly out from over the widget, so a quick grab of the widget
  // can land on one in flight (the x would put the widget away). A press on a
  // button that has only just set out goes to the widget under it instead (so
  // the grab still drags), and the button's click is dropped. Done here rather
  // than with pointer-events in CSS, which would let the pointer slip off the
  // widget on its way to a button and fold the fan.
  let passing = false;
  let passedTo = null;
  host.addEventListener('pointerdown', (ev) => {
    if (passing) return;
    const btn = ev.target.closest('.cs-rail-btn');
    dropClick = !!btn && performance.now() - openedAt < RAIL_SETTLE_MS;
    passedTo = null;
    if (!dropClick) return;
    ev.preventDefault(); ev.stopImmediatePropagation();
    // All the buttons set out from the same spot, so look past the whole fan.
    const rail = btn.closest('.cs-rail');
    const was = [...rail.querySelectorAll('.cs-rail-btn')].map((b) => [b, b.style.pointerEvents]);
    for (const [b] of was) b.style.pointerEvents = 'none';
    const under = document.elementFromPoint(ev.clientX, ev.clientY);
    for (const [b, v] of was) b.style.pointerEvents = v;
    if (!under || !host.contains(under) || under.closest('.cs-rail')) return;
    passedTo = under;
    passing = true;
    try { under.dispatchEvent(new PointerEvent('pointerdown', ev)); } finally { passing = false; }
  }, true);
  // The click goes the same way, so the widget sees a whole press: a plain
  // click still opens it, and the end of a drag still swallows its click.
  host.addEventListener('click', (ev) => {
    if (passing || !dropClick) return;
    dropClick = false;
    ev.preventDefault(); ev.stopImmediatePropagation();
    const to = passedTo;
    passedTo = null;
    if (!to?.isConnected) return;
    passing = true;
    try { to.dispatchEvent(new MouseEvent('click', ev)); } finally { passing = false; }
  }, true);
  // Keyboard focus aims it, unless the pointer already has it open (it must not move under the pointer).
  host.addEventListener('focusin', () => { if (!host.matches(':hover')) fitRail(host); });
  // A drag ends with the pointer still on the widget, so aim again from where it landed.
  host.addEventListener('pointerup', () => requestAnimationFrame(() => fitRail(host)));
  host.addEventListener('transitionend', (ev) => { if (ev.target === host) fitRail(host); });
  host.addEventListener('pointerdown', (ev) => {
    if (ev.pointerType === 'mouse' || ev.target.closest('.cs-rail')) return;
    fitRail(host);
    if (!host.classList.contains('cs-rail-on')) openedAt = performance.now();
    host.classList.add('cs-rail-on');
    const off = (e) => {
      if (host.contains(e.target)) return;
      host.classList.remove('cs-rail-on');
      document.removeEventListener('pointerdown', off, true);
    };
    document.addEventListener('pointerdown', off, true);
  });
  host.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape' || !ev.target.closest('.cs-rail')) return;
    host.classList.remove('cs-rail-on');
    ev.target.blur();
  });
  fitRail(host);
}

/**
 * Which rail button has keyboard focus, so a widget that redraws (the lock
 * redraws it) can give focus back to the same button.
 * @returns {string} the button's widget class, or ''
 */
export function railFocus(host) {
  const el = document.activeElement;
  if (!host || !el?.classList?.contains('cs-rail-btn') || !host.contains(el)) return '';
  return [...el.classList].find((c) => c !== 'cs-rail-btn') || '';
}

export function restoreRailFocus(host, cls) {
  if (cls) host?.querySelector(`.cs-rail-btn.${CSS.escape(cls)}`)?.focus();
}
