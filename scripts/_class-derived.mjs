/**
 * Numbers the game system works out from a hero's class unless someone types
 * one in, such as a 5e hero's maximum HP: the stored value is null and the
 * sheet shows the sum. Writing Chronicle's number there would override the sum
 * for good, so it would stop growing with the hero's level. While a hero has
 * a class, Foundry leads these; without one there is no sum, so Chronicle's
 * number is written and noted, and taken out again when a class arrives.
 *
 * Pure; `tools/test-class-derived.mjs`.
 */

import { readPath } from './_actor-apply-plan.mjs';

/** Actor flag: path -> the number sync stored there while the hero had no class. */
export const STAND_IN_FLAG = 'classStandIns';

const itemsOf = (actor) => actor?.items?.contents ?? Array.from(actor?.items ?? []);
const hasClass = (actor) => itemsOf(actor).some((it) => it?.type === 'class');
const isNumber = (f) => f?.type === 'number' && !!f.foundry_path;

/**
 * The fields the sheet is working out now.
 * @param {object} actor
 * @param {Array<object>} defs - the adapter's `fieldDefs`.
 * @returns {Array<object>}
 */
export function classDerivedFields(actor, defs) {
  if (!actor?._source || !hasClass(actor)) return [];
  return (defs || []).filter((f) => isNumber(f) && f.foundry_writable !== false && readPath(actor._source, f.foundry_path) === null);
}

/** `update` without the paths the sheet works out. */
export function withoutClassDerived(update, actor, defs) {
  const out = { ...update };
  for (const f of classDerivedFields(actor, defs)) delete out[f.foundry_path];
  return out;
}

/**
 * What to tell Chronicle of these numbers beside an edit, and, when the class
 * itself changed, of the read-only ones that follow from it (level, armour
 * class), leaving out any Chronicle already has.
 * @param {object} actor
 * @param {Array<object>} defs
 * @param {{classChanged?: boolean, known?: Record<string, *>}} opts
 * @returns {Record<string, number>}
 */
export function classDerivedToSend(actor, defs, { classChanged = false, known = {} } = {}) {
  const derived = classDerivedFields(actor, defs);
  if (!derived.length) return {};
  const also = classChanged ? defs.filter((f) => isNumber(f) && f.foundry_writable === false) : [];
  const out = {};
  for (const f of [...derived, ...also]) {
    const value = readPath(actor, f.foundry_path);
    if (Number.isFinite(value) && value !== known?.[f.key]) out[f.key] = value;
  }
  return out;
}

/**
 * The paths in `update` that will hold a stand-in: stored as null now, on a
 * hero with no class.
 * @param {object} update - dot paths to values
 * @param {(path: string) => boolean} isUnset
 * @param {object|null} actor
 * @param {Array<object>} defs
 * @returns {Record<string, number>}
 */
export function standInsIn(update, isUnset, actor, defs) {
  if (hasClass(actor)) return {};
  const out = {};
  for (const f of (defs || []).filter(isNumber)) {
    if (f.foundry_path in (update || {}) && isUnset(f.foundry_path)) out[f.foundry_path] = update[f.foundry_path];
  }
  return out;
}

/**
 * The stand-ins to take out now that the hero has a class: only those still
 * holding the very number sync stored, so one the GM typed stays.
 * @param {object} actor
 * @param {Record<string, number>|null|undefined} standIns
 * @returns {Record<string, null>}
 */
export function standInsToRelease(actor, standIns) {
  if (!actor?._source || !hasClass(actor)) return {};
  return Object.fromEntries(Object.entries(standIns || {})
    .filter(([path, value]) => readPath(actor._source, path) === value).map(([path]) => [path, null]));
}
