/**
 * A pick cleared in Chronicle (an empty ancestry, culture, career, kit or
 * complication) leaves its item on the actor, since sync never deletes
 * without asking. A later push would read that item and send its name, and
 * the cleared pick would come back in Chronicle. So the clear is noted on the
 * actor with the items it found, and the field stays out of pushes while
 * those very items are still there; adding, removing, swapping or renaming
 * one in Foundry is a new pick and releases it. PURE: no Foundry globals.
 */
import { identityFieldTypes } from './_identity-item-plan.mjs';

const isPick = (v) => typeof v === 'string' && v.trim() !== '';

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

/**
 * What a pull changes in the note. A field counts as cleared only when
 * Chronicle sent it empty (`""` or null) after sync had applied a pick for
 * it, so a hero whose field Chronicle never filled (one linked before the
 * system mapped it) still sends its item. An absent key says nothing.
 * @param {object} args
 * @param {Array<object>} args.fieldDefs - the identity field defs
 * @param {object} args.fieldsData - Chronicle `fields_data`
 * @param {Record<string, string>|null} args.applied - the picks last applied (`identityApplied`)
 * @param {Array<{id: string, name: string, type: string}>} args.items - the actor's items
 * @param {Record<string, Array<{id: string, name: string}>>|null} args.cleared - the note so far
 * @param {Set<string>} [args.busyTypes] - item types with a Foundry change still waiting to push;
 *   their fields are left alone, since the incoming value predates that change.
 * @returns {{set: Record<string, Array<{id: string, name: string}>>, remove: string[]}}
 */
export function planIdentityClears({ fieldDefs, fieldsData, applied, items, cleared, busyTypes }) {
  const data = fieldsData && typeof fieldsData === 'object' ? fieldsData : {};
  const last = applied && typeof applied === 'object' ? applied : {};
  const noted = cleared && typeof cleared === 'object' ? cleared : {};
  const set = {};
  const remove = [];
  for (const { fieldKey, itemType } of identityFieldTypes(fieldDefs)) {
    if (!(fieldKey in data) || busyTypes?.has(itemType)) continue;
    const raw = data[fieldKey];
    const empty = raw === null || (typeof raw === 'string' && raw.trim() === '');
    const held = itemsOfType(items, itemType);
    if (empty && isPick(last[fieldKey]) && held.length) {
      if (!sameItems(noted[fieldKey], held)) set[fieldKey] = held;
    } else if (fieldKey in noted) {
      remove.push(fieldKey);
    }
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
    const noted = cleared[fieldKey];
    if (Array.isArray(noted) && noted.length && sameItems(noted, itemsOfType(items, itemType))) out.add(fieldKey);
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
