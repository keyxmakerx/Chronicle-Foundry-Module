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
 * take it away. `tools/test-set-fields.mjs`.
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

/**
 * The set writes a Chronicle character needs: dot path → array of keys, only
 * where the stored set differs.
 * @param {object} p
 * @param {Array<object>} p.fields - mapped field defs (non-set ones are ignored)
 * @param {object} p.fieldsData - Chronicle `fields_data`
 * @param {object|null} p.actor - the actor, or null for one not made yet
 * @param {(path: string) => object|null} p.choicesFor - CONFIG lookup
 * @param {Set<string>} [p.hidden] - keys this page hides from players
 * @returns {Object<string, string[]>}
 */
export function planSetFields({ fields, fieldsData, actor, choicesFor, hidden }) {
  const data = fieldsData && typeof fieldsData === 'object' ? fieldsData : {};
  const changes = {};
  for (const field of setFieldDefs(fields)) {
    if (hidden?.has(field.key)) continue;
    const names = parseNames(data[field.key]);
    if (!names) continue;
    let choices = null;
    if (field.foundry_choices) {
      choices = typeof choicesFor === 'function' ? choicesFor(field.foundry_choices) : null;
      // Without the system's list the names can't become its keys; writing
      // them unconverted would put words the sheet can't read on the hero.
      if (!choices || typeof choices !== 'object') continue;
    }
    const wanted = [];
    for (const name of names) {
      const key = (choices && resolveChoice(name, choices)) || name;
      if (!wanted.includes(key)) wanted.push(key);
    }
    const prepared = members(readPath(actor, field.foundry_path));
    const stored = actor?._source ? members(readPath(actor._source, field.foundry_path)) : prepared;
    const granted = new Set(prepared.filter((k) => !stored.includes(k)));
    const next = wanted.filter((k) => !granted.has(k));
    const same = next.length === stored.length && next.every((k) => stored.includes(k));
    if (!same) changes[field.foundry_path] = next;
  }
  return changes;
}
