/**
 * The pins a map page's viewer keeps. Shared pins live in the page's flags,
 * which every player can read; a pin its author keeps to themselves
 * (`shared: false`) lives in a client-scope setting instead, keyed by page,
 * so it never reaches another user's client. Pure:
 * `tools/test-local-pins.mjs`.
 */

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
