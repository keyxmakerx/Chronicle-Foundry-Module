/**
 * What a system package declares about the items sync adds to a hero: which
 * of several same-named items to take (`foundry_item_prefer`, for a system
 * that ships two editions side by side) and the values an added item starts
 * with (a list field's `foundry_item_added`, so a spell picked in Chronicle
 * is ready to cast). Only plain values at `system.*` paths are taken. PURE:
 * no Foundry globals.
 */

const PATH = /^system(\.[A-Za-z][A-Za-z0-9_]*)+$/;
const UNSAFE = new Set(['constructor', 'prototype']);
const isPlain = (v) => typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v));
const isPath = (p) => PATH.test(p) && !p.split('.').some((part) => UNSAFE.has(part));

function read(obj, path) {
  let cur = obj;
  for (const part of path.split('.')) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[part];
  }
  return cur;
}

function write(obj, path, value) {
  const parts = path.split('.');
  let cur = obj;
  for (const part of parts.slice(0, -1)) {
    if (!cur[part] || typeof cur[part] !== 'object') cur[part] = {};
    cur = cur[part];
  }
  cur[parts.at(-1)] = value;
}

/**
 * The usable part of a `foundry_item_prefer` map, or null when there is none.
 * @param {any} raw - item path to the value wanted there
 * @returns {Record<string, string|number|boolean>|null}
 */
export function cleanPrefer(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const pairs = Object.entries(raw).filter(([path, v]) => isPath(path) && isPlain(v));
  return pairs.length ? Object.fromEntries(pairs) : null;
}

/**
 * Actor flag: the package's preference, kept while the hero has a class or
 * subclass to finish, since its player's client holds no package data. A
 * player can write the flag, so it is read back through `cleanPrefer`.
 */
export const ITEM_PREFER_FLAG = 'itemPrefer';

/** The flag value the actor should carry, or undefined when the one it has is right. */
export function preferFlagChange(current, prefer, pending) {
  const next = pending ? prefer ?? null : null;
  return JSON.stringify(current ?? null) === JSON.stringify(next) ? undefined : next;
}

/** Whether an item, or its compendium index row, holds every preferred value. */
export function isPreferred(item, prefer) {
  return Object.entries(prefer).every(([path, v]) => read(item, path) === v);
}

/**
 * Put a list field's declared starting values on the data of an item about to
 * be added. A `when` path must hold something other than 0, "" or false on
 * the item. What Chronicle's list itself says of the item comes first.
 * @param {object} data - item data, changed in place
 * @param {object} field - the list field def
 * @param {object|null} [listed] - the list's object for this item
 */
export function fillAdded(data, field, listed) {
  const added = field?.foundry_item_added;
  if (!added || typeof added !== 'object') return;
  const proj = field.foundry_item_fields && typeof field.foundry_item_fields === 'object' ? field.foundry_item_fields : {};
  for (const [path, d] of Object.entries(added)) {
    if (!isPath(path) || !isPlain(d?.value)) continue;
    const said = Object.entries(proj).filter(([, p]) => p === path).map(([key]) => listed?.[key]).find(isPlain);
    if (said !== undefined) write(data, path, said);
    else if (d.when === undefined || (typeof d.when === 'string' && read(data, d.when))) write(data, path, d.value);
  }
}
