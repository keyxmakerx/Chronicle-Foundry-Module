/**
 * A hero field Chronicle keeps as a list and Foundry as a set of keys
 * (Draw Steel's skills at `system.skills.value`, languages at
 * `system.biography.languages`): a mapped field with `foundry_format: "set"`.
 * PURE: the actor and the system's CONFIG lookup are passed in.
 *
 * Chronicle's names become the keys of the field's `foundry_choices` list
 * (by key, label or camel case, as creature fields convert); a name with no
 * key there is kept as written, so a homemade skill survives the round trip.
 *
 * Draw Steel adds the skills and languages an item's advancement grants to
 * the prepared set on top of the stored one, so the prepared value is the
 * stored value plus the granted ones. The write leaves the granted ones out:
 * stored again, they would stay on the hero after the item that grants them
 * is gone. A granted value Chronicle dropped stays, since only its item can
 * take it away.
 *
 * The push sends the prepared set, so Chronicle holds the granted keys too.
 * Once the granting item goes, the key is no longer granted and would read
 * as the player's own pick on the next pull. So each push notes the granted
 * keys it sent (actor flag `setGranted`, per field), a pull never stores a
 * noted key the hero doesn't already store, and a note goes once a pull shows
 * Chronicle no longer names it. `tools/test-set-fields.mjs`.
 */

import { readPath } from './_actor-apply-plan.mjs';
import { resolveChoice } from './_creature-fields.mjs';

const norm = (s) => String(s ?? '').trim().toLowerCase();

/** The writable mapped fields this module converts as sets. */
export function setFieldDefs(fields) {
  return (Array.isArray(fields) ? fields : []).filter(
    (f) => f && f.key && f.foundry_path && f.foundry_format === 'set' && f.foundry_writable !== false && !f.gm_only,
  );
}

/**
 * Chronicle's value as a list of names: a JSON list as text (strings, or
 * objects with a `name`), a plain list, or comma-separated text. Null when
 * there is no value at all, or text that starts a JSON list and doesn't parse,
 * so a broken value never empties the hero's set.
 * @param {*} raw
 * @returns {string[]|null}
 */
export function parseNames(raw) {
  if (raw == null) return null;
  let list = raw;
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return null;
    if (text.startsWith('[')) {
      try { list = JSON.parse(text); } catch { return null; }
      if (!Array.isArray(list)) return null;
    } else {
      list = text.split(',');
    }
  }
  if (!Array.isArray(list)) return null;
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const name = typeof item === 'string' ? item.trim()
      : (item && typeof item === 'object' && typeof item.name === 'string' ? item.name.trim() : '');
    if (!name || seen.has(norm(name))) continue;
    seen.add(norm(name));
    out.push(name);
  }
  return out;
}

/** A Set, array or nothing as an array of strings. */
function members(value) {
  if (value instanceof Set) return Array.from(value, String);
  if (Array.isArray(value)) return value.map(String);
  return [];
}

/** Actor flag: per set field, the granted keys a push sent to Chronicle. */
export const SET_GRANTED_FLAG = 'setGranted';

/** Chronicle's names for a field as the system's keys, or null when they can't be read or converted. */
function wantedKeys(field, data, choicesFor) {
  const names = parseNames(data[field.key]);
  if (!names) return null;
  let choices = null;
  if (field.foundry_choices) {
    choices = typeof choicesFor === 'function' ? choicesFor(field.foundry_choices) : null;
    // Without the system's list the names can't become its keys; writing
    // them unconverted would put words the sheet can't read on the hero.
    if (!choices || typeof choices !== 'object') return null;
  }
  const wanted = [];
  for (const name of names) {
    const key = (choices && resolveChoice(name, choices)) || name;
    if (!wanted.includes(key)) wanted.push(key);
  }
  return wanted;
}

/** The prepared and stored keys of a field, and the granted ones (prepared minus stored). */
function setState(actor, path) {
  const prepared = members(readPath(actor, path));
  const stored = actor?._source ? members(readPath(actor._source, path)) : prepared;
  return { stored, granted: prepared.filter((k) => !stored.includes(k)) };
}

/**
 * The set writes a Chronicle character needs: dot path → array of keys, only
 * where the stored set differs.
 * @param {object} p
 * @param {Array<object>} p.fields - mapped field defs (non-set ones are ignored)
 * @param {object} p.fieldsData - Chronicle `fields_data`
 * @param {object|null} p.actor - the actor, or null for one not made yet
 * @param {(path: string) => object|null} p.choicesFor - CONFIG lookup
 * @param {Set<string>} [p.hidden] - keys this page hides from players
 * @param {Record<string, string[]>|null} [p.sentGranted] - the `setGranted` record
 * @returns {Object<string, string[]>}
 */
export function planSetFields({ fields, fieldsData, actor, choicesFor, hidden, sentGranted }) {
  const data = fieldsData && typeof fieldsData === 'object' ? fieldsData : {};
  const changes = {};
  for (const field of setFieldDefs(fields)) {
    if (hidden?.has(field.key)) continue;
    const wanted = wantedKeys(field, data, choicesFor);
    if (!wanted) continue;
    const { stored, granted } = setState(actor, field.foundry_path);
    // A key once sent as granted is the item's, not the player's: it is kept
    // out unless the hero already stores it.
    const noted = Array.isArray(sentGranted?.[field.key]) ? sentGranted[field.key] : [];
    const blocked = new Set([...granted, ...noted.filter((k) => !stored.includes(k))]);
    const next = wanted.filter((k) => !blocked.has(k));
    const same = next.length === stored.length && next.every((k) => stored.includes(k));
    if (!same) changes[field.foundry_path] = next;
  }
  return changes;
}

/**
 * The `setGranted` record after a push: the keys granted now are added for
 * each set field the push carries. Added before the send, so a failed send
 * leaves a record that is too big (harmless), never too small.
 * @param {object} p
 * @param {Array<object>} p.fields - set field defs
 * @param {object|null} p.sent - the fields the push carries
 * @param {object} p.actor
 * @param {Record<string, string[]>|null} p.record
 * @returns {Record<string, string[]>|null} the new record, or null when unchanged
 */
export function noteSentGranted({ fields, sent, actor, record }) {
  if (!sent || typeof sent !== 'object') return null;
  const next = { ...(record ?? {}) };
  let changed = false;
  for (const field of setFieldDefs(fields)) {
    if (!(field.key in sent)) continue;
    const have = Array.isArray(next[field.key]) ? next[field.key] : [];
    const add = setState(actor, field.foundry_path).granted.filter((k) => !have.includes(k));
    if (!add.length) continue;
    next[field.key] = [...have, ...add];
    changed = true;
  }
  return changed ? next : null;
}

/**
 * The `setGranted` record after a pull: a noted key Chronicle no longer
 * names is dropped, so naming it again later is a real pick. A field whose
 * value can't be read, or is hidden on this page, keeps its note.
 * @param {object} p
 * @param {Array<object>} p.fields - set field defs
 * @param {object} p.fieldsData - Chronicle `fields_data`
 * @param {Record<string, string[]>|null} p.record
 * @param {(path: string) => object|null} p.choicesFor
 * @param {Set<string>} [p.hidden]
 * @returns {Record<string, string[]>|null} the new record, or null when unchanged
 */
export function pruneSentGranted({ fields, fieldsData, record, choicesFor, hidden }) {
  if (!record || typeof record !== 'object') return null;
  const data = fieldsData && typeof fieldsData === 'object' ? fieldsData : {};
  const next = { ...record };
  let changed = false;
  for (const field of setFieldDefs(fields)) {
    const noted = next[field.key];
    if (!Array.isArray(noted) || hidden?.has(field.key)) continue;
    const wanted = wantedKeys(field, data, choicesFor);
    if (!wanted) continue;
    const kept = noted.filter((k) => wanted.includes(k));
    if (kept.length === noted.length) continue;
    if (kept.length) next[field.key] = kept; else delete next[field.key];
    changed = true;
  }
  return changed ? next : null;
}
