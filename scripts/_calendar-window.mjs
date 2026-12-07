/**
 * Chronicle Sync - the first size and the remembered place of the windows
 * that show a whole Chronicle page (the calendar and the screen). Pure, so
 * tools/test-calendar-window.mjs can pin it off-DOM.
 */

/**
 * A first-time window fills most of the screen, so the month grid has room:
 * Chronicle's calendar page is laid out for a browser tab, not a dialog.
 */
export function calendarWindowSize(viewW, viewH) {
  const fit = (view, want, least) => Math.round(Math.max(least, Math.min(want, (Number(view) || 0) - 80)));
  return { width: fit(viewW, 1180, 760), height: fit(viewH, 880, 640) };
}

/**
 * The window's last size and place as the player left it, keeping only sane
 * numbers: a setting edited by hand or saved mid-collapse must not open a
 * window off screen or too small to use.
 * @param {any} p - the saved {left, top, width, height}
 * @returns {{left?: number, top?: number, width?: number, height?: number}}
 */
export function windowPlace(p) {
  if (!p || typeof p !== 'object') return {};
  const out = {};
  for (const k of ['left', 'top', 'width', 'height']) {
    if (Number.isFinite(p[k]) && p[k] >= 0) out[k] = Math.round(p[k]);
  }
  if (out.width < 320) delete out.width;
  if (out.height < 280) delete out.height;
  return out;
}
