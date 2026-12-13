/**
 * Applies the person's motion level to the page and plays the window
 * opening move on Chronicle's windows. The moves themselves are CSS
 * (styles/chronicle-sync.css, "MOTION"); this sets which ones play.
 */

import { MODULE_ID } from './constants.mjs';
import { effectiveMotion, growOrigin, motionLevel } from './_motion.mjs';

let lastPress = null;

/**
 * Windows that play their own opening move, so the shared grow stays off
 * them: by class, or a window that marks itself with cs-own-opening (a hero
 * sheet look with its own opening).
 */
const OWN_OPENING = ['chronicle-dm-screen'];

/**
 * The motion level now, for moves played from script (Web Animations,
 * canvas), which the stylesheet's levels can't reach.
 * @returns {'full'|'calm'|'off'}
 */
export function currentMotion() {
  return effectiveMotion(
    globalThis.document?.documentElement?.dataset.csMotion,
    !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
  );
}

/** Put the level where the CSS reads it. */
export function applyMotion(level) {
  const lv = motionLevel(level);
  const root = document.documentElement;
  root.dataset.csMotion = lv;
  // Chronicle's own scripts and stylesheets in vendor/ read html[data-motion],
  // which Chronicle sets only when motion is cut down.
  if (lv === 'full') delete root.dataset.motion;
  else root.dataset.motion = lv;
}

/** Wire the opening move; call once on init. */
export function registerMotion() {
  document.addEventListener('pointerdown', (e) => {
    lastPress = { x: e.clientX, y: e.clientY, at: Date.now() };
  }, { capture: true, passive: true });

  Hooks.on('renderApplicationV2', (app, element, _context, options) => {
    if (!options?.isFirstRender) return;
    const classes = app.options?.classes ?? [];
    if (!classes.some((c) => typeof c === 'string' && c.startsWith('chronicle-'))) return;
    if (classes.some((c) => OWN_OPENING.includes(c))) return;
    const el = element instanceof HTMLElement ? element : app.element;
    if (!el || el.classList.contains('cs-own-opening')) return;
    const origin = growOrigin(lastPress, el.getBoundingClientRect(), Date.now());
    if (origin) el.style.setProperty('--cs-origin', origin);
    el.classList.add('cs-grow');
    // Child animations bubble their own animationend; wait for the window's.
    const done = (e) => {
      if (e.target !== el) return;
      el.classList.remove('cs-grow');
      el.removeEventListener('animationend', done);
    };
    el.addEventListener('animationend', done);
  });

  applyMotion(game.settings.get(MODULE_ID, 'motion'));
}
