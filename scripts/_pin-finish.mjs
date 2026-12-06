/**
 * Pin finishes (tiny pieces, enamel, medallion, stamp, metal tack) for the
 * map viewer. The drawing is Chronicle's own map_pin_looks.js, copied
 * unchanged into vendor/chronicle/, so a pin looks the same in both places.
 * The copy is a classic script that sets `window.ChronicleMapPinLooks`;
 * importing it runs it. If it never loads, every pin is drawn flat.
 */

import { pinMetrics, pinShapeSvg } from './_map-look.mjs';

let loading = null;

/** Load the finishes once; resolves to the drawer, or null without it. */
export function loadPinLooks() {
  if (!loading) {
    loading = import(new URL('../vendor/chronicle/map_pin_looks.js', import.meta.url).href)
      .then(() => {
        const looks = globalThis.ChronicleMapPinLooks || null;
        // The shared gradients the finishes paint with, added to the page once.
        if (looks && typeof document !== 'undefined') looks.ensureDefs(document);
        return looks;
      })
      .catch(() => null);
  }
  return loading;
}

/**
 * How one marker is drawn: its shape markup and the metrics the template
 * places it with. `color` must already be a validated hex colour.
 * @param {object|null} looks the drawer from loadPinLooks
 * @param {{ pinFinish: string, pinStyle: string, pinSize: string }} look
 * @param {string} faIcon the marker's icon class
 * @param {string} color
 * @param {boolean} hidden only GMs see it
 * @returns {{ svg: string, pin: object }}
 */
export function finishedPin(looks, look, faIcon, color, hidden) {
  const pin = pinMetrics(look.pinStyle, look.pinSize);
  const lk = looks && look.pinFinish !== 'flat' ? looks.look(look.pinFinish, faIcon, color) : null;
  if (!lk) return { svg: pinShapeSvg(look.pinStyle, color, hidden), pin };
  const k = pin.w / 30;
  pin.ax = lk.ax * k;
  pin.ay = lk.ay * k;
  pin.noIcon = !lk.ico;
  if (lk.ico) {
    pin.icoX = lk.ico.cx * k;
    pin.icoY = lk.ico.cy * k;
    pin.icoSize = lk.ico.fs * k;
    pin.icoColor = lk.ico.color;
  }
  pin.dim = hidden;
  return { svg: lk.svg, pin };
}
