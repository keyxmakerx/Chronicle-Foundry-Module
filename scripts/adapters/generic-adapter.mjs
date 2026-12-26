/**
 * Data-driven adapter that reads field definitions from Chronicle's
 * `/systems/:id/character-fields` API, so any game system can sync character
 * fields without a hand-written adapter (via `foundry_path` annotations).
 *
 * A field def is either SCALAR (`foundry_path`: dot-path on actor.system,
 * `foundry_writable`, `type` for casting) or COLLECTION (`foundry_collection`:
 * actor collection name, `foundry_item_type` filter, `foundry_item_fields`
 * projection, `type` "json"/"string" for a serialized string vs raw array).
 * Collection fields are read-only in the Foundry update path; the single-item
 * identity ones (ancestry, culture, career, kit) are applied separately as item
 * swaps (`identityFields`, `_identity-item-plan.mjs`), and the list ones marked
 * `foundry_writable: true` (perks, bought traits) as added items
 * (`listItemFields`, `_list-items.mjs`). A scalar with `foundry_format: "set"`
 * (skills, languages) is written as a set of keys (`setFields`,
 * `_set-fields.mjs`), never as Chronicle's text.
 *
 * Every extracted value passes through `normalizeFoundryValue` so live Foundry
 * structures `JSON.stringify` can't serialize (Sets, Collections of
 * pseudo-documents) become plain arrays/objects instead of `{}`.
 */

import { touchedScalarKeys, ITEMS_CHANGED } from '../_actor-field-diff.mjs';
import { identityFieldDefs } from '../_identity-item-plan.mjs';
import { clearableGmFields, pageGmOnlyKeys } from '../_gm-field-clear.mjs';
import { ownerOnlyFieldKeys } from '../_owner-only-guard.mjs';
import { setFieldDefs } from '../_set-fields.mjs';
import { listItemFieldDefs, namesForField } from '../_list-items.mjs';
import { cleanPrefer } from '../_item-declared.mjs';

/**
 * Create a generic adapter instance by fetching field definitions from the API.
 *
 * @param {import('../api-client.mjs').ChronicleAPI} api - Chronicle API client.
 * @param {string} chronicleSystemId - The Chronicle system ID (e.g. "dnd5e").
 * @returns {Promise<{systemId: string, characterTypeSlug: string, toChronicleFields: function, fromChronicleFields: function}|null>}
 */
export async function createGenericAdapter(api, chronicleSystemId) {
  let fieldDefs;
  try {
    const resp = await api.get(`/systems/${chronicleSystemId}/character-fields`);
    if (!resp || !resp.fields || resp.fields.length === 0) {
      console.warn(`Chronicle: Generic adapter — no character fields for system "${chronicleSystemId}"`);
      return null;
    }
    fieldDefs = resp;
  } catch (err) {
    console.error(`Chronicle: Generic adapter — failed to load field defs for "${chronicleSystemId}"`, err);
    return null;
  }

  // A field is pullable if it maps a scalar (foundry_path) OR a collection
  // (foundry_collection). Both are read on toChronicleFields. A GM-only field
  // is never mapped, even if a Chronicle sends a path for it: anything written
  // onto a hero reaches every player who can open its sheet.
  const mappedFields = fieldDefs.fields.filter((f) => !f.gm_only && (f.foundry_path || f.foundry_collection));
  if (mappedFields.length === 0) {
    console.warn(`Chronicle: Generic adapter — no fields with foundry_path/foundry_collection for "${chronicleSystemId}"`);
    return null;
  }

  // Only scalar (foundry_path) fields go through actor.update; collection
  // fields are excluded here (identity ones are swapped as items instead),
  // and so are set fields, whose text Foundry would store as one odd key.
  const writableFields = mappedFields.filter((f) => f.foundry_path && f.foundry_writable !== false && !f.foundry_format);
  const identity = identityFieldDefs(mappedFields);
  const setDefs = setFieldDefs(mappedFields);
  const writtenLists = new Set(listItemFieldDefs(mappedFields));

  console.debug(
    `Chronicle: Generic adapter loaded for "${chronicleSystemId}" — ` +
    `${mappedFields.length} fields mapped, ${writableFields.length} writable`
  );

  return {
    /** Chronicle system ID. */
    systemId: chronicleSystemId,

    /** Every mapped field def; transformation layers read the scalar ones as effect keys. */
    fieldDefs: mappedFields,

    /** GM-only fields with a path an earlier sync may have written them to (_gm-field-clear.mjs). */
    gmClearFields: clearableGmFields(fieldDefs.fields),

    /** Keys of the mapped fields only the GM and the hero's player may see (_owner-only-guard.mjs). */
    ownerOnlyKeys: ownerOnlyFieldKeys(mappedFields),

    /** Single-item collection fields Chronicle may change on the sheet (ancestry, culture, career, kit). */
    identityFields: identity,

    /** Scalar fields Chronicle writes as a set of the system's keys (skills, languages). */
    setFields: setDefs,

    /** List collection fields Chronicle writes as added items (perks, bought traits). */
    listItemFields: listItemFieldDefs(mappedFields),

    /** What the item wanted holds when several share its name (two editions), or null. */
    itemPrefer: cleanPrefer(fieldDefs.foundry_item_prefer),

    /** Item types a single-item or written list field reads; a change to one is pushed (see ITEMS_CHANGED). */
    itemFieldTypes: singleItemTypes(mappedFields),

    /** Character entity type slug from the manifest. */
    characterTypeSlug: fieldDefs.preset_slug || `${chronicleSystemId}-character`,

    /**
     * Foundry actor type string from the manifest (e.g., "character", "hero").
     * Different game systems use different actor types — D&D 5e uses "character",
     * Draw Steel uses "hero". Defaults to "character" if not specified.
     * @type {string}
     */
    actorType: fieldDefs.foundry_actor_type || 'character',

    /**
     * Extract Chronicle-compatible fields_data from a Foundry Actor.
     * Reads each mapped field from the actor using its foundry_path.
     *
     * @param {Actor} actor - Foundry Actor document.
     * @returns {object} Chronicle fields_data object.
     */
    toChronicleFields(actor) {
      return buildChronicleFields(actor, mappedFields);
    },

    /**
     * Like toChronicleFields, but only the scalar fields the update `change`
     * touched, plus the Foundry-led collection fields (items) when at
     * least one scalar or a mapped item changed, and the set fields when a
     * mapped item changed; a single-item field, and a list Chronicle
     * writes, only when an item of its type changed. Returns null when nothing
     * mapped changed, so the caller skips the push. Chronicle merges the
     * result into the stored fields, so Chronicle-only fields are never
     * overwritten.
     *
     * An identity item (complication, ancestry...) the user removed, with no
     * other of its type left, is sent as "" so Chronicle drops the pick too.
     * Only a removal does that: an item merely absent is still left out
     * (buildChronicleFields), and class stays Foundry-led.
     *
     * @param {Actor} actor
     * @param {object} change - Foundry's nested update diff.
     * @returns {object|null}
     */
    toChronicleFieldsChanged(actor, change) {
      const touched = new Set(touchedScalarKeys(change || {}, mappedFields));
      const items = change?.[ITEMS_CHANGED];
      const itemsTouched = !!items && typeof items === 'object' && Object.keys(items).length > 0;
      if (touched.size === 0 && !itemsTouched) return null;
      const out = buildChronicleFields(
        actor,
        mappedFields.filter((f) => {
          if (touched.has(f.key)) return true;
          // An item's advancement may grant skills or languages, so a set
          // field goes again with any item change: a swapped career's skill
          // then leaves Chronicle instead of lingering there (_set-fields.mjs).
          if (itemsTouched && setDefs.includes(f)) return true;
          if (!f.foundry_collection) return false;
          // A pick (a single-item field: ancestry, culture, class...) goes
          // only when an item of its own type changed in this burst, so an
          // unrelated edit leaves every pick as Chronicle has it.
          if (f.foundry_item_single) return itemTypesOf(f).some((t) => itemsTouched && t in items);
          // A list Chronicle writes goes on the same terms. Riding on every
          // edit, it would send Foundry's copy over a pick Chronicle made
          // since the last pull and erase it there.
          if (writtenLists.has(f)) return itemTypesOf(f).some((t) => itemsTouched && t in items);
          return true;
        }),
      );
      if (itemsTouched) {
        for (const def of identity) {
          const types = Array.isArray(def.foundry_item_type) ? def.foundry_item_type : [def.foundry_item_type];
          if (!(def.key in out) && types.some((t) => items[t] === 'deleted')) out[def.key] = '';
        }
      }
      return out;
    },

    /**
     * Convert Chronicle entity fields_data into a Foundry Actor update.
     * Only writes to fields marked as foundry_writable (or defaulting to true).
     * Returns dot-notation keys for actor.update().
     *
     * @param {object} entity - Chronicle entity with fields_data.
     * @param {{skipOwnerOnly?: boolean}} [opts] leave out the owner-only fields,
     *   for a hero other players can observe
     * @returns {object} Foundry Actor update data.
     */
    fromChronicleFields(entity, { skipOwnerOnly = false } = {}) {
      const f = entity.fields_data || {};
      const update = {};
      const hiddenHere = pageGmOnlyKeys(entity);

      for (const field of writableFields) {
        if (hiddenHere.has(field.key)) continue;
        if (skipOwnerOnly && field.owner_only) continue;
        const value = f[field.key];
        if (value == null) continue;

        // Cast to appropriate type.
        if (field.type === 'number') {
          const num = Number(value);
          if (Number.isNaN(num)) continue;
          update[field.foundry_path] = num;
        } else {
          update[field.foundry_path] = value;
        }
      }

      // Name is synced at document level.
      if (entity.name) update.name = entity.name;

      return update;
    },
  };
}

/**
 * Read a nested value from an object using dot-notation path.
 * Supports both nested objects and Foundry's system data.
 * e.g., getNestedValue(actor, "system.abilities.str.value")
 *
 * @param {object} obj
 * @param {string} path
 * @returns {*}
 */
export function getNestedValue(obj, path) {
  if (!path) return undefined;
  const keys = path.split('.');
  let current = obj;
  for (const key of keys) {
    if (current == null || typeof current !== 'object') return undefined;
    current = current[key];
  }
  return current;
}

/**
 * Recursively normalize a live Foundry value into a JSON-safe plain value.
 * Foundry Sets and Collections (Map subclasses, incl. pseudo-document
 * CollectionFields) serialize to `{}` under `JSON.stringify` — this walks
 * them into arrays instead. DataModel/pseudo-document members expose data via
 * `toObject()`, not own-enumerable props, so a key-copy would miss it.
 * Defensive (never throws) and depth-guarded against cycles.
 *
 * @param {*} value
 * @param {number} [depth]
 * @returns {*} a JSON-safe value (primitive | array | plain object | null)
 */
export function normalizeFoundryValue(value, depth) {
  depth = depth || 0;
  if (value == null) return value;
  if (typeof value !== 'object') return value; // primitives pass through
  if (depth > 8) return null;                   // cycle / runaway guard

  // Native Set OR Foundry Set → array of normalized members.
  if (value instanceof Set) {
    return Array.from(value, (v) => normalizeFoundryValue(v, depth + 1));
  }
  // Native array → map members.
  if (Array.isArray(value)) {
    return value.map((v) => normalizeFoundryValue(v, depth + 1));
  }
  // Foundry Collection (a Map subclass) exposes its members as `.contents`.
  // This covers CollectionField values (pseudo-document tier ladders) and the
  // actor's items/effects collections when a path points straight at one.
  if (Array.isArray(value.contents)) {
    return value.contents.map((v) => normalizeFoundryValue(v, depth + 1));
  }
  // Plain Map (no `.contents`) → array of its values.
  if (value instanceof Map) {
    return Array.from(value.values(), (v) => normalizeFoundryValue(v, depth + 1));
  }
  // DataModel / pseudo-document → its source object (schema fields are getters,
  // not own-enumerable props, so a key-copy would miss them). `toObject(false)`
  // yields the stored source (Sets already serialized to arrays); re-normalize
  // it to catch any nested live structures.
  if (typeof value.toObject === 'function') {
    try {
      return normalizeFoundryValue(value.toObject(false), depth + 1);
    } catch (e) { /* fall through to a shallow copy */ }
  }
  // Plain-ish object → normalize own enumerable props (catches nested Sets).
  const out = {};
  for (const k of Object.keys(value)) {
    out[k] = normalizeFoundryValue(value[k], depth + 1);
  }
  return out;
}

/** The item types a collection field reads. */
function itemTypesOf(field) {
  const types = Array.isArray(field?.foundry_item_type) ? field.foundry_item_type : [field?.foundry_item_type];
  return types.filter((t) => typeof t === 'string' && t);
}

/**
 * The item types the single-item collection fields read, and the list fields
 * Chronicle writes as items: a change to one of those is pushed straight away,
 * so a perk the GM removes in Foundry leaves Chronicle before a pull could
 * bring it back.
 * @param {Array<object>} fields
 * @returns {Set<string>}
 */
export function singleItemTypes(fields) {
  const out = new Set();
  const written = new Set(listItemFieldDefs(fields));
  for (const f of fields ?? []) {
    if (!f?.foundry_collection || (!f.foundry_item_single && !written.has(f))) continue;
    const types = Array.isArray(f.foundry_item_type) ? f.foundry_item_type : [f.foundry_item_type];
    for (const t of types) if (typeof t === 'string' && t) out.add(t);
  }
  return out;
}

/**
 * Whether an item still carries the name Foundry gives a new, empty item of
 * its type ("Complication", "New Complication"). That is no choice yet, so a
 * single-item field treats it as absent rather than sending the type's name
 * to Chronicle as though it were the hero's pick.
 *
 * @param {object} item
 * @returns {boolean}
 */
export function isPlaceholderName(item) {
  const name = String(item?.name ?? '').trim().toLowerCase();
  const type = String(item?.type ?? '').replace(/[_-]+/g, ' ').trim().toLowerCase();
  return !!type && (name === type || name === `new ${type}`);
}

/**
 * Extract a collection-mapped field (e.g. abilities/inventory from actor.items[]).
 * Reads field.foundry_collection off the actor, optionally filters by
 * foundry_item_type, projects each entry per foundry_item_fields (or a default
 * {id,name,type}), and returns a JSON string (type json/string) or a raw array.
 * When field.foundry_item_single is set, collapses to the FIRST matching item's
 * name (or first projected value) as a plain string — for "exactly one X item"
 * fields like a hero's class/ancestry/kit.
 * Defensive — a malformed actor/collection yields an empty result, never throws.
 *
 * @param {object} actor
 * @param {object} field - field def with foundry_collection
 * @returns {string|Array}
 */
export function extractCollectionField(actor, field) {
  const wantJson = field.type === 'json' || field.type === 'string';
  const empty = wantJson ? '[]' : [];
  try {
    const coll = actor?.[field.foundry_collection];
    if (!coll) return empty;
    let contents = coll.contents
      || (typeof coll[Symbol.iterator] === 'function' ? Array.from(coll) : []);

    if (field.foundry_item_type) {
      const types = Array.isArray(field.foundry_item_type)
        ? field.foundry_item_type
        : [field.foundry_item_type];
      contents = contents.filter((it) => it && types.includes(it.type));
    }

    // A list of names (the traits a hero bought), as Chronicle keeps it.
    if (field.foundry_format === 'names' && !field.foundry_item_single) {
      const names = namesForField(contents, field);
      return wantJson ? JSON.stringify(names) : names;
    }

    const proj = field.foundry_item_fields && typeof field.foundry_item_fields === 'object'
      ? field.foundry_item_fields
      : null;

    // Single-item collapse: "exactly one X item" fields (class/ancestry/kit)
    // want the item's NAME as a plain string, not a one-element JSON array.
    // Uses the first projected path when a projection is given, else item.name.
    // A joined field (foundry_item_join) holds several picks, such as a
    // tactician's two kits: every real item's name, joined as Chronicle stores them.
    if (field.foundry_item_single && field.foundry_item_join && !proj) {
      return contents.filter((it) => it && !isPlaceholderName(it) && it.name).map((it) => it.name).join(', ');
    }
    if (field.foundry_item_single) {
      const first = contents[0];
      if (!first) return '';
      if (proj) {
        const firstPath = Object.values(proj)[0];
        return normalizeFoundryValue(getNestedValue(first, firstPath)) ?? '';
      }
      return isPlaceholderName(first) ? '' : (first.name ?? '');
    }

    const items = contents.map((it) => {
      if (!proj) return { id: it.id ?? null, name: it.name ?? null, type: it.type ?? null };
      const out = {};
      for (const [outKey, path] of Object.entries(proj)) {
        out[outKey] = normalizeFoundryValue(getNestedValue(it, path)) ?? null;
      }
      return out;
    });

    return wantJson ? JSON.stringify(items) : items;
  } catch (err) {
    console.warn(`Chronicle: generic adapter — collection extract failed for "${field.key}"`, err);
    return empty;
  }
}

/**
 * Build a Chronicle fields_data object from a Foundry actor and the mapped field
 * defs. Scalar fields read their foundry_path; collection fields extract from the
 * named actor collection. PURE (no Foundry globals) → unit-testable.
 *
 * A single-item field whose item the actor lacks is left out, not sent as "":
 * a hero built in Chronicle arrives without its Foundry-led class item, and an
 * empty value would erase the class, subclass and level the player picked
 * there. Sync never clears a Chronicle value for something that is merely absent.
 *
 * @param {object} actor
 * @param {Array<object>} mappedFields
 * @returns {object}
 */
export function buildChronicleFields(actor, mappedFields) {
  const result = {};
  for (const field of mappedFields) {
    if (field.foundry_collection) {
      const value = extractCollectionField(actor, field);
      if (field.foundry_item_single && (value === '' || value == null)) continue;
      result[field.key] = value;
    } else {
      let value = normalizeFoundryValue(getNestedValue(actor, field.foundry_path));
      // A Set/array/object scalar (e.g. system.skills.value, actor.statuses)
      // declared on a string/json field is serialized to a JSON string so it
      // arrives as parseable JSON, mirroring how collection fields are stored.
      if (value != null && typeof value === 'object'
          && (field.type === 'string' || field.type === 'json')) {
        value = JSON.stringify(value);
      }
      // A yes/no figure on a number field goes as 1 or 0: Chronicle refuses
      // the whole fields write for a non-number in a number field, and a
      // campaign keeps the field type its category was made with even after
      // the package changes it (Draw Steel's hover is a boolean in Foundry).
      if (typeof value === 'boolean' && field.type === 'number') value = value ? 1 : 0;
      result[field.key] = value ?? null;
    }
  }
  return result;
}
