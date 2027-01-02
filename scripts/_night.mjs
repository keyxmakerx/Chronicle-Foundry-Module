/**
 * The night's picture, as pure decisions: the Director ends the night, each
 * player's own client keeps a picture of the map as they last saw it, and the
 * next session opens from it. The shared state holds only the words the
 * Director wrote for everyone; the picture never leaves the computer that
 * took it. tools/test-night.mjs pins these rules.
 */

import { cleanText } from './_montage.mjs';

export const MAX_TITLE = 100;
export const MAX_LINE = 240;

/**
 * The Director's words at the end of a night, or null with no title. `night`
 * names the game night Chronicle has it under, when it was ended there too.
 */
export function endNight({ id, n, when, title, line, opens, night }) {
  const head = cleanText(title, MAX_TITLE);
  if (!head || typeof id !== 'string' || !id) return null;
  const number = Math.round(Number(n));
  return {
    v: 1, id, n: Number.isFinite(number) && number > 0 ? Math.min(number, 9999) : 0,
    when: cleanText(when, 80), title: head, line: cleanText(line, MAX_LINE), open: true, opens: opens !== false,
    ...(typeof night === 'string' && night ? { night: night.slice(0, 80) } : {}),
  };
}

/** The night begun: the words go; the number and the choice to open from the picture stay for next time's form. */
export const beginNight = (s) => ({ v: 1, id: '', n: s?.n ?? 0, open: false, opens: s?.opens !== false });

/** The number the next night's form starts at. */
export const nextNumber = (s) => (Number.isInteger(s?.n) && s.n > 0 ? s.n + 1 : 1);

/**
 * What this client should show for a state.
 * @param {object|null} s
 * @param {{live: boolean, closedId: string}} p - live: the state changed
 *   while this page was open, so the night is ending now; else the page loaded
 *   after it. closedId: the night this person already put away here.
 * @returns {'end'|'start'|null}
 */
export function screenFor(s, { live, closedId }) {
  if (!s?.open || !s.id || s.id === closedId) return null;
  if (live) return 'end';
  return s.opens === false ? null : 'start';
}

/** The size to keep a picture at: the screen's shape, no wider than `max`. */
export function pictureSize(width, height, max = 1600) {
  const w = Number(width);
  const h = Number(height);
  if (!(w > 0) || !(h > 0)) return null;
  const k = Math.min(1, max / w);
  return { width: Math.round(w * k), height: Math.round(h * k) };
}
