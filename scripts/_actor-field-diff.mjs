/**
 * Which Chronicle fields an actor edit touched, so a push sends only those
 * (Chronicle's PUT /entities/:id/fields is a partial merge: anything absent
 * keeps its stored value, including fields only Chronicle edits).
 *
 * Pure — see tools/test-actor-push.mjs.
 */

import { removesKey } from './_flag-removal.mjs';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Deep-merge `b` into a copy of `a` (later change wins). */
export function mergeChanges(a, b) {
  if (!isObj(a) || !isObj(b)) return b === undefined ? a : b;
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = k in out ? mergeChanges(out[k], v) : v;
  return out;
}

/**
 * True when `change` (Foundry's nested diff) touches `path`: the path
 * itself, a value above it that was replaced wholesale, or anything below it.
 * @param {object} change
 * @param {string} path - Dot path, e.g. "system.attributes.hp.value".
 */
export function changeTouchesPath(change, path) {
  if (!path || !isObj(change)) return false;
  let cur = change;
  for (const key of path.split('.')) {
    // A non-object where the path continues means a parent was replaced
    // wholesale (e.g. hp: 5 over hp: {value}), which changes the path too.
    if (!isObj(cur)) return true;
    // A removal arrives as `-=key`, or as a ForcedDeletion on Foundry 14+.
    if (removesKey(cur, key)) return true;
    if (!(key in cur)) return false;
    cur = cur[key];
  }
  return true;
}

/**
 * The key an actor's pending change carries when one of its embedded items
 * that a single-item field reads (complication, ancestry, class...) was made,
 * edited or removed. Foundry fires no actor update for those, so without it
 * the field would wait for the next unrelated edit. Its value maps each item
 * type to 'changed' or 'deleted'; a later change in the burst wins.
 */
export const ITEMS_CHANGED = 'chronicleItems';

/**
 * Beside ITEMS_CHANGED: each item type that lost an item anywhere in the
 * burst, kept even when a later re-add sets ITEMS_CHANGED back to 'changed'.
 * A re-pick (delete then add) is the user's own choice, never a half-built sheet.
 */
export const ITEMS_DELETED = 'chronicleItemsDeleted';

/**
 * Keys of the scalar mapped fields whose Foundry path `change` touches.
 * @param {object} change
 * @param {Array<{key: string, foundry_path?: string}>} mappedFields
 * @returns {string[]}
 */
export function touchedScalarKeys(change, mappedFields) {
  return mappedFields
    .filter((f) => f.foundry_path && changeTouchesPath(change, f.foundry_path))
    .map((f) => f.key);
}
