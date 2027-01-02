/**
 * Numbers the game system works out from a hero's class unless someone types
 * one in, such as a 5e hero's maximum HP: the stored value is null and the
 * sheet shows the sum. Writing Chronicle's number there would override the sum
 * for good, so it would stop growing with the hero's level. While a hero has
 * a class, Foundry leads these; without one there is no sum, so Chronicle's
 * number is written and noted, and taken out again when a class arrives.
 *
 * Some systems never store such a number at all (Draw Steel's maximum Stamina,
 * winded and maximum Recoveries): without a class they read 0, or a kit's share
 * alone. That is the lack of a class, not a value, so a push leaves it out.
 *
 * Pure; `tools/test-class-derived.mjs`.
 */

import { readPath } from './_actor-apply-plan.mjs';
import { touchedScalarKeys, ITEMS_CHANGED, ITEMS_DELETED } from './_actor-field-diff.mjs';

/** Actor flag: path -> the number sync stored there while the hero had no class. */
export const STAND_IN_FLAG = 'classStandIns';

const itemsOf = (actor) => actor?.items?.contents ?? Array.from(actor?.items ?? []);
const hasClass = (actor) => itemsOf(actor).some((it) => it?.type === 'class');
const isNumber = (f) => f?.type === 'number' && !!f.foundry_path;
const typesOf = (f) => [f?.foundry_item_type].flat().filter((t) => typeof t === 'string' && t);
const isBlank = (v) => v === null || v === undefined || v === '' || v === '[]' || (Array.isArray(v) && !v.length);
/** Whether the sheet stores a value at this path. A field the system marks as not persisted may still show one. */
const isStored = (path, actor) => readPath(actor._source, path) != null
  && actor.system?.schema?.getField?.(path.replace(/^system\./, ''))?.persisted !== false;
/** A Chronicle-written number the system works out and never stores; null is one someone could type in. */
const isNeverStored = (f, actor) => isNumber(f) && f.foundry_writable !== false && !isStored(f.foundry_path, actor)
  && (readPath(actor._source, f.foundry_path) !== null || actor.system?.schema?.getField?.(f.foundry_path.replace(/^system\./, ''))?.persisted === false);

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
 * class), leaving out any Chronicle already has. A number the system never
 * stores goes only with the class: Foundry reports no change to it, and a
 * class added to an unfinished hero is when it first means something.
 * @param {object} actor
 * @param {Array<object>} defs
 * @param {{classChanged?: boolean, known?: Record<string, *>}} opts
 * @returns {Record<string, number>}
 */
export function classDerivedToSend(actor, defs, { classChanged = false, known = {} } = {}) {
  const derived = classDerivedFields(actor, defs);
  if (classChanged && actor?._source && hasClass(actor)) derived.push(...(defs || []).filter((f) => isNeverStored(f, actor)));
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

/**
 * A push from a hero with no class, less what only its unfinished sheet says:
 * numbers worked out from the class, and blanks nobody made. Sending those
 * would replace what the page holds. A number the sheet stores goes even at 0
 * (no Stamina left), and so does a blank the user made in this change.
 * @param {object|null} fields - what the push would send, by key
 * @param {object} actor
 * @param {Array<object>} defs - the adapter's `fieldDefs`
 * @param {{change?: object|null, removed?: Set<string>}} [opts] - the change
 *   being sent (none for a full send), and the item types removed from this
 *   actor since its last push
 * @returns {object|null}
 */
export function withoutClasslessBlanks(fields, actor, defs, { change = null, removed = new Set() } = {}) {
  if (!fields || !actor?._source || hasClass(actor)) return fields;
  const touched = new Set(change ? touchedScalarKeys(change, defs || []) : []);
  const goneNow = new Set([...Object.keys(change?.[ITEMS_DELETED] ?? {}),
    ...Object.entries(change?.[ITEMS_CHANGED] ?? {}).filter(([, how]) => how === 'deleted').map(([type]) => type)]);
  const gone = new Set([...removed, ...goneNow]);
  // A class that leans on a kit would otherwise send the kit's share as the whole.
  const classIsItem = (defs || []).some((f) => typesOf(f).includes('class'));
  const out = { ...fields };
  for (const f of defs || []) {
    if (!(f.key in out)) continue;
    const value = out[f.key];
    const stored = f.foundry_path && isStored(f.foundry_path, actor);
    const storedZero = stored && Number(readPath(actor._source, f.foundry_path)) === 0;
    if (classIsItem && isNeverStored(f, actor)) delete out[f.key];
    else if (isNumber(f) && !touched.has(f.key) && Number(value) === 0 && !(storedZero && f.foundry_writable !== false)) delete out[f.key];
    else if (isBlank(value) && !touched.has(f.key)) {
      // An item can have granted the skills and languages that go with it.
      const cleared = f.foundry_collection ? typesOf(f).some((t) => gone.has(t)) : f.foundry_format === 'set' && goneNow.size > 0;
      // Live state such as conditions is read, not stored: none means none.
      const live = f.foundry_path && !stored && value === '[]';
      if (!cleared && !live) delete out[f.key];
    }
  }
  return out;
}
