/**
 * Chronicle Sync - the Director pins the day's funnel to a spot on the map.
 *
 * The Director group's "Place the storm" tool arms one click on the board:
 * a left click pins the funnel there for everyone (a scene flag, read by
 * edge-weather.mjs), a right click lets it wander the edges again, and Esc,
 * a click anywhere off the board or a second press of the tool cancels. Only
 * a GM can write the flag.
 */

import { FLAG_SCOPE } from './constants.mjs';
import { readSpot, STORM_FLAG } from './_storm-spot.mjs';

const t = (key) => game.i18n.localize(`CHRONICLE.StormSpot.${key}`);

let armed = null;

/** Put the board back the way it was and drop the listeners. */
function disarm() {
  if (!armed) return;
  window.removeEventListener('pointerdown', armed.down, true);
  window.removeEventListener('keydown', armed.key, true);
  // The menu a right click opens comes after its press (on release, on some
  // systems), so it is still swallowed for a moment after the click is used.
  const menu = armed.menu;
  setTimeout(() => window.removeEventListener('contextmenu', menu, true), 800);
  if (armed.view) armed.view.style.cursor = armed.cursor;
  armed = null;
}

/** Where a click lands on the scene, in scene pixels. */
function scenePoint(e) {
  const c = globalThis.canvas;
  const client = { x: e.clientX, y: e.clientY };
  if (typeof c?.canvasCoordinatesFromClient === 'function') return c.canvasCoordinatesFromClient(client);
  return c?.stage?.toLocal?.(client) ?? null;
}

async function pin(scene, p) {
  try {
    if (!readSpot(p, globalThis.canvas?.dimensions ?? {})) { ui.notifications.warn(t('OffMap')); return; }
    await scene.setFlag(FLAG_SCOPE, STORM_FLAG, { x: Math.round(p.x), y: Math.round(p.y) });
    ui.notifications.info(t('Pinned'));
  } catch (err) {
    console.warn('Chronicle Sync | storm spot', err);
    ui.notifications.error(t('Failed'));
  }
}

async function unpin(scene) {
  try {
    await scene.unsetFlag(FLAG_SCOPE, STORM_FLAG);
    ui.notifications.info(t('Drifting'));
  } catch (err) {
    console.warn('Chronicle Sync | storm spot', err);
    ui.notifications.error(t('Failed'));
  }
}

/** Arm the next click on the board. A second press of the tool cancels. */
export function placeStorm() {
  try {
    if (!game.user?.isGM) return;
    if (armed) { disarm(); ui.notifications.info(t('Cancelled')); return; }
    const c = globalThis.canvas;
    const scene = c?.scene;
    const view = c?.app?.view ?? null;
    if (!c?.ready || !scene || !view) { ui.notifications.warn(t('NoScene')); return; }
    const onBoard = (e) => e.target === view;
    const typing = () => {
      const el = document.activeElement;
      return !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
    };
    armed = {
      view,
      cursor: view.style.cursor,
      // Taken before Foundry's own board handlers, so the click selects and moves nothing.
      down: (e) => {
        if (!onBoard(e)) {
          // Another tool or window: the armed click is dropped, so it can never
          // pin the funnel where the Director meant to do something else. A
          // press of this tool's own button cancels through placeStorm.
          if (!e.target?.closest?.('[data-tool="storm"]')) { disarm(); ui.notifications.info(t('Cancelled')); }
          return;
        }
        e.preventDefault();
        e.stopImmediatePropagation();
        const p = e.button === 0 ? scenePoint(e) : null;
        disarm();
        if (e.button === 2) unpin(scene);
        else if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) pin(scene, p);
      },
      menu: (e) => { if (onBoard(e)) { e.preventDefault(); e.stopImmediatePropagation(); } },
      key: (e) => { if (e.key === 'Escape' && !typing()) { e.stopImmediatePropagation(); disarm(); ui.notifications.info(t('Cancelled')); } },
    };
    window.addEventListener('pointerdown', armed.down, true);
    window.addEventListener('contextmenu', armed.menu, true);
    window.addEventListener('keydown', armed.key, true);
    view.style.cursor = 'crosshair';
    ui.notifications.info(t('Arm'));
  } catch (err) {
    console.warn('Chronicle Sync | storm spot', err);
    disarm();
    ui.notifications.error(t('Failed'));
  }
}

/** Forget an armed click when the scene changes under it. */
export function registerStormSpot() {
  Hooks.on('canvasTearDown', disarm);
}
