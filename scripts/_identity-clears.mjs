/**
 * A pick cleared in Chronicle (an empty ancestry, culture, career, kit or
 * complication) leaves its item on the actor, since sync never deletes
 * without asking. A later push would read that item and send its name, and
 * the cleared pick would come back in Chronicle. So the clear is noted on the
 * actor with the pick it cleared and the items it found, and the field stays
 * out of pushes while those very items are still there; adding, removing,
 * swapping or renaming one in Foundry is a new pick and releases it.
 *
 * A note is written once, on the change from picked to empty. A released
 * note keeps the cleared pick, so a later empty copy does not note it again
 * over a new item the GM chose, whose push may not have landed yet.
 * PURE: no Foundry globals.
 */
import { identityFieldTypes } from './_identity-item-plan.mjs';

const isPick = (v) => typeof v === 'string' && v.trim() !== '';
const norm = (s) => String(s ?? '').trim().toLowerCase();

/** The actor's items of one type, as the note keeps them. */
function itemsOfType(items, type) {
  return (Array.isArray(items) ? items : [])
    .filter((it) => it && it.type === type)
    .map((it) => ({ id: String(it.id ?? ''), name: String(it.name ?? '') }));
}

function sameItems(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  return a.every((x, i) => x?.id === b[i]?.id && x?.name === b[i]?.name);
}

/** A note as stored, or null for anything else. */
function readNote(v) {
  if (!v || typeof v !== 'object' || !isPick(v.pick) || !Array.isArray(v.items)) return null;
  return v;
}

/** Whether the items' names are exactly the names a pick lists (a joined pick lists several). */
function namesArePick(held, pick) {
  const want = String(pick).split(',').map(norm).filter(Boolean).sort();
  const have = held.map((it) => norm(it.name)).sort();
  return want.length === have.length && want.every((n, i) => n === have[i]);
}

/**
 * Keys whose absence from a copy cannot be read as a clear: fields Chronicle
 * withholds from a caller below the GM (GM-only and owner-only, on the
 * system or added to this page) and fields this page hides. The module's
 * stored key reads every value today; this keeps a narrower copy from ever
 * looking like a clear.
 * @param {Array<object>|null} fieldDefs
 * @param {object|null} entity
 * @returns {Set<string>}
 */
export function withheldKeys(fieldDefs, entity) {
  const out = new Set();
  const restricted = (d) => d && typeof d.key === 'string' && (d.gm_only || d.owner_only);
  for (const d of Array.isArray(fieldDefs) ? fieldDefs : []) if (restricted(d)) out.add(d.key);
  const overrides = entity?.field_overrides;
  for (const d of Array.isArray(overrides?.added) ? overrides.added : []) if (restricted(d)) out.add(d.key);
  for (const k of Array.isArray(overrides?.hidden) ? overrides.hidden : []) if (typeof k === 'string') out.add(k);
  return out;
}

/**
 * What a pull changes in the note. A field counts as cleared only when sync
 * had applied a pick for it (so a hero whose field Chronicle never filled
 * still sends its item) and Chronicle now has none: `""`, null, or the key
 * missing, which is how a clear arrives from Chronicle's own editors (a
 * patch with null deletes the key). A missing key counts only when the copy
 * carries a field map and the field is not one Chronicle could withhold.
 * @param {object} args
 * @param {Array<object>} args.fieldDefs - the identity field defs
 * @param {object} args.fieldsData - Chronicle `fields_data`
 * @param {Record<string, string>|null} args.applied - the picks last applied (`identityApplied`)
 * @param {Array<{id: string, name: string, type: string}>} args.items - the actor's items
 * @param {Record<string, {pick: string, items: Array<{id: string, name: string}>}>|null} args.cleared - the note so far
 * @param {Set<string>} [args.busyTypes] - item types with a Foundry change still waiting to push;
 *   the incoming value predates that change, so a field is held then only while its items
 *   still name the cleared pick (an edit to the item's own text), and otherwise noted released.
 * @param {Set<string>} [args.withheld] - see withheldKeys
 * @returns {{set: Record<string, {pick: string, items: Array<{id: string, name: string}>}>, remove: string[]}}
 */
export function planIdentityClears({ fieldDefs, fieldsData, applied, items, cleared, busyTypes, withheld }) {
  const set = {};
  const remove = [];
  if (!fieldsData || typeof fieldsData !== 'object') return { set, remove };
  const last = applied && typeof applied === 'object' ? applied : {};
  const noted = cleared && typeof cleared === 'object' ? cleared : {};
  for (const { fieldKey, itemType } of identityFieldTypes(fieldDefs)) {
    const present = fieldKey in fieldsData;
    if (!present && withheld?.has(fieldKey)) continue;
    const raw = fieldsData[fieldKey];
    const empty = !present || raw === null || (typeof raw === 'string' && raw.trim() === '');
    const note = readNote(noted[fieldKey]);
    const busy = !!busyTypes?.has(itemType);
    if (!empty) {
      if (fieldKey in noted) remove.push(fieldKey);
      continue;
    }
    const pick = isPick(last[fieldKey]) ? last[fieldKey] : null;
    const held = itemsOfType(items, itemType);
    if (note && pick && norm(note.pick) === norm(pick)) {
      // This clear was noted already: release a hold the items moved off, never move it.
      if (!busy && note.items.length && !sameItems(note.items, held)) set[fieldKey] = { pick: note.pick, items: [] };
      continue;
    }
    if (!pick) {
      if (!busy && fieldKey in noted) remove.push(fieldKey);
      continue;
    }
    // A swap or removal waiting to push is a new pick: note the clear
    // released, so a later empty copy holds nothing if that push fails.
    if (busy && !(held.length && namesArePick(held, pick))) {
      set[fieldKey] = { pick, items: [] };
      continue;
    }
    set[fieldKey] = { pick, items: held };
  }
  return { set, remove };
}

/**
 * The fields a push leaves out: those whose noted items are exactly the
 * actor's items of that type, by id and name. An edit to the item's own
 * text keeps the hold.
 * @returns {Set<string>}
 */
export function heldClearedKeys({ fieldDefs, items, cleared }) {
  const out = new Set();
  if (!cleared || typeof cleared !== 'object') return out;
  for (const { fieldKey, itemType } of identityFieldTypes(fieldDefs)) {
    const note = readNote(cleared[fieldKey]);
    if (note && note.items.length && sameItems(note.items, itemsOfType(items, itemType))) out.add(fieldKey);
  }
  return out;
}

/**
 * The push's fields without the held ones (see heldClearedKeys).
 * @param {object} args
 * @param {object|null} args.fields - what the push would send
 * @returns {object|null} the same object when nothing is held
 */
export function withoutClearedPicks({ fields, fieldDefs, items, cleared }) {
  if (!fields) return fields;
  const held = heldClearedKeys({ fieldDefs, items, cleared });
  if (![...held].some((k) => k in fields)) return fields;
  const out = { ...fields };
  for (const key of held) delete out[key];
  return out;
}

/**
 * After a push lands, the notes whose field it sent, released: the pick it
 * sent is Chronicle's now. Each keeps its cleared pick, so a later empty copy
 * (the push sent `""`) does not note the clear again. A key Chronicle held
 * back from a player's push keeps its note.
 * @param {object} args
 * @param {object|null} args.cleared - the note so far
 * @param {object|null} args.fields - what the push sent
 * @param {string[]} [args.heldBack] - keys Chronicle did not take
 * @returns {Record<string, {pick: string, items: []}>} the notes to write
 */
export function releaseSentClears({ cleared, fields, heldBack = [] }) {
  const out = {};
  if (!cleared || typeof cleared !== 'object' || !fields) return out;
  for (const [key, v] of Object.entries(cleared)) {
    const note = readNote(v);
    if (note && note.items.length && key in fields && !heldBack.includes(key)) out[key] = { pick: note.pick, items: [] };
  }
  return out;
}
