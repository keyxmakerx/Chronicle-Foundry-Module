/**
 * A Chronicle creature page's `immunities`, `weaknesses` and `movement` text
 * as the Draw Steel NPC's own values: `system.damage.immunities.<type>` and
 * `system.damage.weaknesses.<type>` (whole numbers, 0 for none; `all` covers
 * every type), `system.movement.types` (a set of the system's speed keys) and
 * `system.movement.hover` (a boolean). PURE: the system's key lists are passed
 * in.
 *
 * Chronicle owns the stat block, so a named value is written over the actor's.
 * A value no longer named is taken back only while it still holds what sync
 * wrote (the record), so a number the GM set by hand is never cleared. A
 * word the system has no key for is left out, never guessed.
 * `tools/test-creature-resist.mjs`.
 */

const DAMAGE_TYPES = ['acid', 'cold', 'corruption', 'fire', 'holy', 'lightning', 'poison', 'psychic', 'sonic'];
const SPEEDS = ['teleport', 'fly', 'walk', 'swim', 'burrow', 'climb'];

function pieces(text) {
  return String(text ?? '').split(/[,;]|\band\b/i).map((p) => p.trim()).filter(Boolean);
}

/**
 * "Corruption 3, poison 3" → `{corruption: 3, poison: 3}`; "5 fire" reads the
 * same as "fire 5". Words with no damage type key, and values that are not a
 * positive whole number, are returned in `skipped`.
 * @param {*} text
 * @param {string[]} [types] - the system's damage type keys; `all` is always allowed.
 * @returns {{values: Object<string, number>, skipped: string[]}}
 */
export function parseDamageList(text, types = DAMAGE_TYPES) {
  const allowed = new Set([...(types ?? DAMAGE_TYPES).map((t) => String(t).toLowerCase()), 'all']);
  const values = {};
  const skipped = [];
  for (const part of pieces(text)) {
    const m = /^([a-z]+)\s*(\d+)$/i.exec(part) ?? /^(\d+)\s*([a-z]+)$/i.exec(part);
    const word = m ? (/^\d/.test(m[1]) ? m[2] : m[1]).toLowerCase() : null;
    const n = m ? Number(/^\d/.test(m[1]) ? m[1] : m[2]) : 0;
    if (!word || !allowed.has(word) || !(n > 0)) {
      skipped.push(part);
      continue;
    }
    values[word] = Math.max(values[word] ?? 0, n);
  }
  return { values, skipped };
}

/**
 * "Climb, hover, teleport" → `{types: ['climb', 'teleport'], hover: true}`.
 * A figure after a word ("fly 8") is ignored: the speed is the page's own.
 * @param {*} text
 * @param {string[]} [speeds] - the system's speed keys.
 * @returns {{types: string[], hover: boolean, skipped: string[]}}
 */
export function parseMovement(text, speeds = SPEEDS) {
  const allowed = new Set((speeds ?? SPEEDS).map((s) => String(s).toLowerCase()));
  const types = [];
  const skipped = [];
  let hover = false;
  for (const part of pieces(text)) {
    const word = /^([a-z]+)/i.exec(part)?.[1]?.toLowerCase();
    if (word === 'hover') hover = true;
    else if (word && allowed.has(word)) {
      if (!types.includes(word)) types.push(word);
    } else skipped.push(part);
  }
  return { types, hover, skipped };
}

function readRecord(raw) {
  try {
    const r = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return r && typeof r === 'object' ? r : {};
  } catch {
    return {};
  }
}

function planDamage(desired, current, prev) {
  const changes = {};
  const record = {};
  for (const key of new Set([...Object.keys(desired), ...Object.keys(prev)])) {
    const now = Number(current?.[key] ?? 0) || 0;
    if (key in desired) {
      // A value the actor already held is the GM's or the compendium's, not
      // sync's, so it is not recorded and a later clear leaves it.
      if (now !== desired[key]) {
        changes[key] = desired[key];
        record[key] = desired[key];
      } else if (key in prev) record[key] = desired[key];
    } else if (now === prev[key]) {
      changes[key] = 0;
    }
  }
  return { changes, record };
}

/**
 * What to write on an NPC actor so its damage immunities, weaknesses and
 * movement follow the page, and the record of what sync wrote (a JSON string,
 * kept in an actor flag; a nested object would never lose a key on update).
 * @param {object} p
 * @param {{immunities?: *, weaknesses?: *, movement?: *}} p.page - the page's text; a missing one is empty.
 * @param {{immunities?: object, weaknesses?: object, types?: Iterable<string>, hover?: boolean}} p.current - the actor's `system.damage` and `system.movement` values.
 * @param {string|object|null} [p.record] - the record from the last apply.
 * @param {{damageTypes?: string[]|null, speeds?: string[]|null}} [p.known]
 * @param {Set<string>} [p.hidden] - page keys not to read (GM-only).
 * @returns {{changes: Object<string, *>, record: string}}
 */
export function planCreatureResist({ page = {}, current = {}, record = null, known = {}, hidden = new Set() }) {
  const prev = readRecord(record);
  const read = (key) => (hidden.has(key) ? '' : page[key]);
  const changes = {};
  const next = {};
  for (const [key, path] of [['immunities', 'immunities'], ['weaknesses', 'weaknesses']]) {
    const plan = planDamage(parseDamageList(read(key), known.damageTypes ?? undefined).values, current[key], prev[key] ?? {});
    for (const [type, n] of Object.entries(plan.changes)) changes[`system.damage.${path}.${type}`] = n;
    if (Object.keys(plan.record).length) next[key] = plan.record;
  }

  const move = parseMovement(read('movement'), known.speeds ?? undefined);
  const have = [...(current.types ?? [])];
  const prevTypes = Array.isArray(prev.types) ? prev.types : [];
  const kept = have.filter((t) => !prevTypes.includes(t) || move.types.includes(t));
  const types = [...kept, ...move.types.filter((t) => !kept.includes(t))];
  if (types.length !== have.length || types.some((t) => !have.includes(t))) changes['system.movement.types'] = types;
  const added = move.types.filter((t) => !have.includes(t) || prevTypes.includes(t));
  if (added.length) next.types = added;

  if (move.hover && !current.hover) changes['system.movement.hover'] = true;
  else if (!move.hover && prev.hover && current.hover) changes['system.movement.hover'] = false;
  if (move.hover && (!current.hover || prev.hover)) next.hover = true;

  return { changes, record: JSON.stringify(next) };
}
