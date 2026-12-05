/**
 * Chronicle Sync - which trackers a person keeps on their ribbon
 *
 * A client-side list of tracker ids; with none pinned the ribbon shows
 * every tracker the person may see. The Trackers tabs hold the pin buttons.
 */

import { getSetting, setSetting } from './settings.mjs';
import { cleanPins, togglePin } from './_tracker-ribbon.mjs';

/** Hook fired when the ribbon's setting or pins changed on this client. */
export const RIBBON_HOOK = 'chronicleTrackerRibbonChanged';

export function getPins() {
  return cleanPins(getSetting('trackerRibbonPins'));
}

/** Pin or unpin one tracker. */
export async function togglePinned(id) {
  try {
    await setSetting('trackerRibbonPins', togglePin(getPins(), id));
  } catch (err) {
    console.debug('Chronicle: saving the ribbon pins failed', err?.message);
  }
}

/**
 * Wire a Trackers tab's pin buttons: one delegated click, and the buttons'
 * pressed state follows the setting. Returns a function that unwires it.
 * @param {HTMLElement} root
 */
export function wirePinButtons(root) {
  const sync = () => {
    const pins = new Set(getPins());
    root.querySelectorAll('[data-trk-pin]').forEach((b) => b.setAttribute('aria-pressed', pins.has(b.dataset.trkPin) ? 'true' : 'false'));
  };
  const click = (ev) => {
    const btn = ev.target.closest?.('[data-trk-pin]');
    if (btn && root.contains(btn)) togglePinned(btn.dataset.trkPin);
  };
  root.addEventListener('click', click);
  const hook = Hooks.on(RIBBON_HOOK, sync);
  return () => { root.removeEventListener('click', click); Hooks.off(RIBBON_HOOK, hook); };
}
