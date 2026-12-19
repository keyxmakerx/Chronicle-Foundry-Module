/**
 * Where a cut scene folds to when it ends, and the note that says where to
 * watch it again, as pure decisions. The Satchel's scene-control button is
 * the place both point at; a screen without one (a hidden or collapsed
 * control bar) gets the plain fade and no note.
 *
 * tools/test-cutscene-hint.mjs pins these.
 */

/** How long the note stays, and the gap before it appears after a close. */
export const HINT_MS = 4000;
export const HINT_DELAY_MS = 450;
export const HINT_DELAY_FOLDED_MS = 900;

const GAP = 10;
const EDGE = 8;
const ARROW = 10;

/**
 * The middle of a box as a viewport point, or null for one with no size
 * (a hidden button), where a scene can neither fold nor point.
 * @param {{left: number, top: number, width: number, height: number}|null|undefined} r
 * @returns {{x: number, y: number}|null}
 */
export function centreOf(r) {
  if (!r || !(r.width > 0) || !(r.height > 0)) return null;
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

/**
 * What the note and ring do after a scene closes. Only a live showing on a
 * player's screen says anything: a preview is the Director's, and a replay
 * from the Satchel is opened from the place the note points to. The ring
 * is for a scene that ended by waiting, the one case where the player did
 * not choose to close it.
 * @param {{live: boolean, why: string, hasButton: boolean}} s
 * @returns {{show: boolean, ring: boolean}}
 */
export function hintPlan({ live, why, hasButton }) {
  if (!live || !hasButton) return { show: false, ring: false };
  return { show: true, ring: why === 'wait' };
}

/**
 * Where the note sits: to the right of the button, centred on it and kept
 * inside the window, with its arrow on the left edge pointing back at the
 * button's centre.
 * @param {{left: number, top: number, width: number, height: number}} button
 * @param {{width: number, height: number}} note
 * @param {{width: number, height: number}} viewport
 * @returns {{left: number, top: number, arrowTop: number}}
 */
export function hintPlace(button, note, viewport) {
  const cy = button.top + button.height / 2;
  const maxLeft = Math.max(EDGE, viewport.width - note.width - EDGE);
  const left = Math.min(button.left + button.width + GAP, maxLeft);
  const maxTop = Math.max(EDGE, viewport.height - note.height - EDGE);
  const top = Math.max(EDGE, Math.min(cy - note.height / 2, maxTop));
  const arrowTop = Math.max(ARROW, Math.min(cy - top - ARROW / 2, note.height - ARROW * 2));
  return { left: Math.round(left), top: Math.round(top), arrowTop: Math.round(arrowTop) };
}
