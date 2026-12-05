/**
 * Hero lists Chronicle keeps as names and Foundry as embedded items (Draw
 * Steel's perks, and the ancestry traits a hero bought): a collection field
 * of one item type that is not single and is marked `foundry_writable: true`.
 * PURE: no Foundry globals. `tools/test-list-items.mjs`.
 *
 * Chronicle → Foundry, a name Chronicle added since the last apply that the
 * actor lacks is added as an item; a name Chronicle dropped since then takes
 * away only the item sync added for it (flag `listField`). An item the GM put
 * on the sheet is never removed, and a name the GM removed in Foundry is not
 * added again until Chronicle names it anew. The names last applied are kept
 * on the actor (`listApplied`), as identity picks are. A push that sends a
 * list records it too, since that is what Chronicle then holds. A hero linked
 * before lists were written has no record; a perk removed from it in Foundry
 * seeds one from the names it had just before (`listSeeded`), so the first
 * pull does not add it back.
 *
 * A field with `foundry_format: "names"` is sent to Chronicle as a list of
 * item names. Its `foundry_item_fields` other than `name` say what an item
 * must hold to count: an ancestry trait with `system.points` was bought, and
 * one without is a signature trait. An item sync added for the field counts
 * whatever it holds.
 */

import { FLAG_SCOPE } from './constants.mjs';
import { parseNames } from './_set-fields.mjs';
import { hasClearSecrets } from './_gm-secrets.mjs';
import { _sanitizeIncomingHTML } from './_html-sanitizer.mjs';
import { entryTextHTML } from './_entry-text.mjs';
import { listAbilitySystem } from './_list-ability.mjs';

/** Item flag naming the list field sync added an item for. */
export const LIST_FIELD_FLAG = 'listField';
/** Actor flag: per list field, the names last applied from Chronicle. */
export const LIST_APPLIED_FLAG = 'listApplied';
/** Actor flag: list fields whose `listApplied` record was seeded from Foundry, not applied from Chronicle. */
export const LIST_SEEDED_FLAG = 'listSeeded';
/** A field holding what a hero bought from the entry its step names ("ancestry" → "ancestry_choices_json"). */
export const CHOICES_SUFFIX = '_choices_json';

const DSID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const norm = (s) => String(s ?? '').trim().toLowerCase();

/** The one item type a field maps, or null. */
function singleType(def) {
  const t = def?.foundry_item_type;
  if (typeof t === 'string' && t) return t;
  if (Array.isArray(t) && t.length === 1 && typeof t[0] === 'string' && t[0]) return t[0];
  return null;
}

/**
 * The list fields sync writes as items. Class and subclass drive the
 * system's own advancement, so they are never added by name.
 * @param {Array<object>} fields
 * @returns {Array<object>}
 */
export function listItemFieldDefs(fields) {
  return (Array.isArray(fields) ? fields : []).filter((f) => {
    if (!f?.key || f.gm_only || f.foundry_collection !== 'items' || f.foundry_item_single) return false;
    if (f.foundry_writable !== true) return false;
    const type = singleType(f);
    return !!type && type !== 'class' && type !== 'subclass';
  });
}

/** The item paths a "names" field requires an item to hold. */
function requiredPaths(field) {
  const proj = field?.foundry_item_fields && typeof field.foundry_item_fields === 'object' ? field.foundry_item_fields : {};
  return Object.entries(proj).filter(([k]) => k !== 'name').map(([, path]) => path).filter((p) => typeof p === 'string' && p);
}

function readPath(obj, path) {
  let cur = obj;
  for (const key of String(path).split('.')) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[key];
  }
  return cur;
}

/**
 * Whether an item counts as one of a field's names: of the field's type, and
 * for a "names" field, holding every required path or added by sync for it.
 */
export function countsForField(item, field) {
  if (!item || !field) return false;
  const types = Array.isArray(field.foundry_item_type) ? field.foundry_item_type : [field.foundry_item_type];
  if (!types.includes(item.type)) return false;
  if (field.foundry_format !== 'names') return true;
  if (item.flags?.[FLAG_SCOPE]?.[LIST_FIELD_FLAG] === field.key) return true;
  return requiredPaths(field).every((p) => readPath(item, p) != null);
}

/**
 * The names a "names" field sends: each counting item's, once, in order.
 * @param {Array<object>} items
 * @param {object} field
 * @returns {string[]}
 */
export function namesForField(items, field) {
  const out = [];
  const seen = new Set();
  for (const it of Array.isArray(items) ? items : []) {
    if (!countsForField(it, field)) continue;
    const name = String(it.name ?? '').trim();
    if (!name || seen.has(norm(name))) continue;
    seen.add(norm(name));
    out.push(name);
  }
  return out;
}

/**
 * @param {object} args
 * @param {Array<object>} args.items - the actor's embedded items
 * @param {Array<object>} args.fields - mapped field defs
 * @param {object} args.fieldsData - Chronicle `fields_data`
 * @param {Record<string, string[]>|null} [args.applied] - names last applied, per field
 * @param {Set<string>} [args.hidden] - keys this page hides from players
 * @param {Set<string>} [args.busyTypes] - item types with a Foundry change still to push
 * @returns {{steps: Array<{fieldKey: string, itemType: string, add: string[], removeIds: string[]}>, record: Record<string, string[]>}}
 *   `record` holds the names to keep as applied for each field planned
 */
export function planListItems({ items, fields, fieldsData, applied, hidden, busyTypes }) {
  const list = Array.isArray(items) ? items : [];
  const data = fieldsData && typeof fieldsData === 'object' ? fieldsData : {};
  const steps = [];
  const record = {};
  for (const field of listItemFieldDefs(fields)) {
    const itemType = singleType(field);
    if (hidden?.has(field.key) || busyTypes?.has(itemType)) continue;
    const raw = data[field.key];
    // A key the copy lacks says nothing, so nothing is added or removed: a
    // page saved without it (a form that keeps only its declared fields) must
    // not empty the hero here. The actor's own names are recorded as applied,
    // so the next push sends them and puts the key back. Only "" or [] empties it.
    if (raw === undefined) {
      record[field.key] = namesForField(list, field);
      continue;
    }
    // A value that doesn't read as a list changes nothing.
    const wanted = raw === null || (typeof raw === 'string' && !raw.trim()) ? [] : parseNames(raw);
    if (!wanted) continue;
    const last = Array.isArray(applied?.[field.key]) ? applied[field.key] : null;
    const lastSet = new Set((last ?? []).map(norm));
    const wantSet = new Set(wanted.map(norm));
    const counting = list.filter((it) => countsForField(it, field));
    const have = new Set(counting.map((it) => norm(it.name)));
    const add = wanted.filter((n) => !have.has(norm(n)) && (last === null || !lastSet.has(norm(n))));
    // Only what sync added goes, and only when Chronicle dropped it since the last apply.
    const removeIds = last === null ? [] : counting
      .filter((it) => lastSet.has(norm(it.name)) && !wantSet.has(norm(it.name)))
      .filter((it) => it.flags?.[FLAG_SCOPE]?.[LIST_FIELD_FLAG] === field.key)
      .map((it) => it.id);
    record[field.key] = wanted;
    if (add.length || removeIds.length) steps.push({ fieldKey: field.key, itemType, add, removeIds });
  }
  return { steps, record };
}

/** The Chronicle list entry (an object Foundry pushed earlier) for a name, if any. */
export function listEntry(raw, name) {
  let list = raw;
  if (typeof raw === 'string') {
    try { list = JSON.parse(raw); } catch { return null; }
  }
  if (!Array.isArray(list)) return null;
  return list.find((x) => x && typeof x === 'object' && norm(x.name) === norm(name)) ?? null;
}

/** Text as an item's description: cleaned, or null while it holds GM-only content. */
function descriptionHTML(text, mentionId) {
  if (typeof text !== 'string' || !text.trim()) return '';
  const html = _sanitizeIncomingHTML(entryTextHTML(text, { mentionId }));
  return hasClearSecrets(html) ? null : html;
}

/**
 * What a hero buys from a campaign entry (an ancestry's purchased traits):
 * the first list property, by key, whose every object has a name and a
 * numeric cost, as Chronicle reads it.
 * @param {object} entry - one `GET /system-entries` row
 * @returns {Array<{name: string, cost: number, description?: string}>}
 */
export function buyList(entry) {
  const props = entry?.properties && typeof entry.properties === 'object' ? entry.properties : {};
  for (const key of Object.keys(props).sort()) {
    const v = props[key];
    if (!Array.isArray(v) || !v.length) continue;
    if (v.every((o) => o && typeof o === 'object' && typeof o.name === 'string' && o.name.trim() && typeof o.cost === 'number' && o.cost >= 0)) return v;
  }
  return [];
}

/**
 * The item sync makes for a name no world item or compendium has: the name
 * and type, flagged as made here. The Chronicle list's own object (one
 * Foundry sent earlier) fills the fields the field maps; for a bought trait,
 * the campaign entry the hero bought it from gives its cost and text. Text
 * still holding GM-only content is left out.
 * @param {object} p
 * @param {object} p.field - the list field def
 * @param {string} p.name
 * @param {object|null} [p.listed] - the Chronicle list's object for the name
 * @param {object|null} [p.entry] - the campaign entry the step names
 * @param {(name: string) => string|null} [p.mentionId]
 * @param {object} [p.known] - the system's own ability keys, when they could be read
 * @returns {object}
 */
export function madeListItem({ field, name, listed, entry, mentionId, known }) {
  const data = {
    name: String(name).trim().slice(0, 200),
    type: singleType(field),
    flags: { [FLAG_SCOPE]: { chronicleMade: true, [LIST_FIELD_FLAG]: field.key } },
  };
  // A Draw Steel ability is built field by field (`_list-ability.mjs`), not copied as scalars.
  if (data.type === 'ability') {
    const system = listAbilitySystem(listed, { known, html: (text) => descriptionHTML(text, mentionId) });
    if (Object.keys(system).length) data.system = system;
    return data;
  }
  const system = {};
  const proj = field.foundry_item_fields && typeof field.foundry_item_fields === 'object' ? field.foundry_item_fields : {};
  for (const [outKey, path] of Object.entries(proj)) {
    if (outKey === 'name' || typeof path !== 'string' || !path.startsWith('system.')) continue;
    const v = listed?.[outKey];
    if (v == null || (typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean')) continue;
    // The system refuses a malformed id, which would fail the whole field.
    if (outKey === 'dsid' && !(typeof v === 'string' && DSID.test(v))) continue;
    if (outKey === 'echelon') {
      const n = echelonNumber(v);
      if (n !== null) setPath(system, path.slice('system.'.length), n);
      continue;
    }
    if (path.endsWith('description.value')) {
      const html = descriptionHTML(String(v), mentionId);
      if (html) setPath(system, path.slice('system.'.length), html);
      continue;
    }
    setPath(system, path.slice('system.'.length), v);
  }
  const bought = buyList(entry).find((o) => norm(o.name) === norm(name));
  if (bought) {
    const pointsPath = Object.entries(proj).find(([k]) => k === 'points')?.[1];
    if (typeof pointsPath === 'string' && pointsPath.startsWith('system.')) setPath(system, pointsPath.slice('system.'.length), bought.cost);
    const html = descriptionHTML(bought.description, mentionId);
    if (html && !readPath(system, 'description.value')) setPath(system, 'description.value', html);
  }
  if (Object.keys(system).length) data.system = system;
  return data;
}

/** An echelon as the system stores it: a whole number 1-4 from a number or text such as "2nd"; null otherwise. */
function echelonNumber(v) {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*[1-4](st|nd|rd|th)?\s*$/i.test(v) ? parseInt(v, 10) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= 4 ? n : null;
}

function setPath(obj, path, value) {
  const keys = path.split('.');
  let cur = obj;
  for (const k of keys.slice(0, -1)) {
    if (!cur[k] || typeof cur[k] !== 'object') cur[k] = {};
    cur = cur[k];
  }
  cur[keys.at(-1)] = value;
}

/**
 * The list fields a push leaves out: those Chronicle's list was never
 * applied to on this actor. A seeded record does not count, since the actor
 * may still lack names only Chronicle holds, and sending its list would
 * erase them there.
 * @param {object} p
 * @param {Array<object>} p.fields - mapped field defs
 * @param {Record<string, string[]>|null} p.applied - `listApplied`
 * @param {Record<string, boolean>|null} p.seeded - `listSeeded`
 * @returns {Set<string>}
 */
export function heldListKeys({ fields, applied, seeded }) {
  const out = new Set();
  for (const def of listItemFieldDefs(fields)) {
    if (!Array.isArray(applied?.[def.key]) || seeded?.[def.key]) out.add(def.key);
  }
  return out;
}

/**
 * The records after a push: each list field it carries is recorded as the
 * names sent, which is what Chronicle now holds, and stops being seeded.
 * @param {object} p
 * @param {Array<object>} p.fields
 * @param {object|null} p.sent - the fields the push carried
 * @param {Record<string, string[]>|null} p.applied
 * @param {Record<string, boolean>|null} p.seeded
 * @returns {{applied: Record<string, string[]>, seeded: Record<string, boolean>}|null} null when nothing changes
 */
export function sentListRecord({ fields, sent, applied, seeded }) {
  if (!sent || typeof sent !== 'object') return null;
  const nextApplied = { ...(applied ?? {}) };
  const nextSeeded = { ...(seeded ?? {}) };
  let changed = false;
  for (const def of listItemFieldDefs(fields)) {
    if (!(def.key in sent)) continue;
    const raw = sent[def.key];
    const names = raw == null || (typeof raw === 'string' && !raw.trim()) ? [] : parseNames(raw);
    if (!names) continue;
    nextApplied[def.key] = names;
    delete nextSeeded[def.key];
    changed = true;
  }
  return changed ? { applied: nextApplied, seeded: nextSeeded } : null;
}

/**
 * The records after an item is removed in Foundry: a list field the item
 * counts for, with no record yet, is seeded with the names the actor had
 * just before the removal. The first pull then treats the removed name as
 * already applied and does not add it back.
 * @param {object} p
 * @param {Array<object>} p.fields
 * @param {Array<object>} p.items - the actor's items after the removal
 * @param {object} p.removed - the removed item
 * @param {Record<string, string[]>|null} p.applied
 * @param {Record<string, boolean>|null} p.seeded
 * @returns {{applied: Record<string, string[]>, seeded: Record<string, boolean>}|null} null when nothing changes
 */
export function seedListApplied({ fields, items, removed, applied, seeded }) {
  if (!removed) return null;
  const before = [...(Array.isArray(items) ? items : []), removed];
  const nextApplied = { ...(applied ?? {}) };
  const nextSeeded = { ...(seeded ?? {}) };
  let changed = false;
  for (const def of listItemFieldDefs(fields)) {
    if (Array.isArray(nextApplied[def.key]) || !countsForField(removed, def)) continue;
    nextApplied[def.key] = namesForField(before, def);
    nextSeeded[def.key] = true;
    changed = true;
  }
  return changed ? { applied: nextApplied, seeded: nextSeeded } : null;
}
