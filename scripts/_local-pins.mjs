/**
 * The pins a map page's viewer keeps. Shared pins live in the page's flags,
 * which every player can read. A pin its author keeps to themselves
 * (`shared: false`) is saved in Chronicle as a Director-only marker when the
 * page is linked to a Chronicle map; only until that is saved (or on a page
 * with no linked map) does it wait in a client-scope setting keyed by page,
 * so it never reaches another user's client. Pure:
 * `tools/test-local-pins.mjs`.
 */

import { PIN_ICONS } from './_pin-icons.mjs';

const isPin = (p) => !!p && typeof p === 'object' && !Array.isArray(p);

/**
 * @param {*} pins
 * @returns {{open: object[], gmOnly: object[]}} gmOnly: pins marked unshared
 */
export function splitPins(pins) {
  const list = Array.isArray(pins) ? pins.filter(isPin) : [];
  return { open: list.filter((p) => p.shared !== false), gmOnly: list.filter((p) => p.shared === false) };
}

/** The flag pins and the kept-apart ones as one list, each id once. */
export function mergePins(open, gmOnly) {
  const seen = new Set();
  const out = [];
  for (const p of [...(Array.isArray(open) ? open : []), ...(Array.isArray(gmOnly) ? gmOnly : [])]) {
    if (!isPin(p) || seen.has(p.id)) continue;
    seen.add(p.id);
    out.push(p);
  }
  return out;
}

/** One page's kept-apart pins from the stored object. */
export function pinsOfPage(store, pageId) {
  const v = store && typeof store === 'object' ? store[pageId] : null;
  return Array.isArray(v) ? v.filter(isPin) : [];
}

/** The stored object with one page's pins replaced; an empty list drops the key. */
export function withPagePins(store, pageId, pins) {
  const next = { ...(store && typeof store === 'object' ? store : {}) };
  if (pins.length) next[pageId] = pins;
  else delete next[pageId];
  return next;
}

/**
 * What a socket message says about a pin change: which pin, never what is in
 * it. Receivers redraw from the page.
 * @param {string} action
 * @param {{id?: string}} pin
 */
export function socketPinNote(action, pin) {
  return { action, pinId: pin?.id ?? null };
}

/** The key a pin's Chronicle marker carries, so a pin is never created twice. */
export const pinMarkerKey = (pin) => `foundry-pin:${pin?.id}`;

const clampPct = (v) => Math.max(0, Math.min(100, Math.round((Number(v) || 0) * 10) / 10));

/**
 * The Chronicle marker an unshared pin is saved as. Always `dm_only`: that is
 * the whole point. A text pin has no Chronicle kind, so it is a note; the
 * pin's journal link has no Chronicle equivalent and is not sent.
 * @param {object} pin
 */
export function pinToDmOnlyMarker(pin) {
  const category = Object.hasOwn(PIN_ICONS, pin?.type) ? pin.type : 'note';
  const style = PIN_ICONS[category];
  return {
    name: String(pin?.label ?? '').trim().slice(0, 200) || 'Pin',
    description: typeof pin?.description === 'string' ? pin.description : '',
    x: clampPct(pin?.x),
    y: clampPct(pin?.y),
    pin_category: category,
    color: style.color,
    icon: style.faIcon,
    visibility: 'dm_only',
    foundry_id: pinMarkerKey(pin),
  };
}
