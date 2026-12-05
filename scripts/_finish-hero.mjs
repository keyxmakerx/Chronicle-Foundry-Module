/**
 * "Finish your hero": a hero built in Chronicle names its class there, but
 * Foundry builds a class through the system's own level-up steps, so sync
 * never puts the class item on the sheet itself. The GM's sync records the
 * pick on the actor (flag `classPick`) while the sheet has no class item;
 * the player who owns the actor gets one card offering to run those steps
 * with Chronicle's class chosen, and the sheet carries a line saying what
 * Chronicle picked. Pure; see tools/test-finish-hero.mjs.
 */

/** Actor flag: Chronicle's class pick, set while the sheet has no class item. */
export const CLASS_PICK_FLAG = 'classPick';

const isClassDef = (d) => d && d.key !== 'level'
  && Array.isArray(d.foundry_item_type) && d.foundry_item_type.includes('class')
  && d.foundry_item_single && !d.foundry_item_fields;

/**
 * The class Chronicle picked, with its level (1 when the page has none).
 * The class field is the one mapped to the system's class item (Draw
 * Steel), else the page's `class` field (D&D, where class is not mapped).
 * @param {Array<object>} fieldDefs - the adapter's field defs.
 * @param {object|null} fieldsData
 * @returns {{name: string, level: number}|null}
 */
export function classPick(fieldDefs, fieldsData) {
  const data = fieldsData && typeof fieldsData === 'object' ? fieldsData : {};
  const key = (fieldDefs || []).find(isClassDef)?.key ?? 'class';
  const raw = data[key];
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const n = Math.trunc(Number(data.level));
  return { name: raw.trim(), level: Number.isFinite(n) && n >= 1 ? n : 1 };
}

/**
 * The flag value the actor should carry: the pick while it has no class
 * item, else null (nothing to finish).
 * @param {Array<{type?: string}>} items - the actor's embedded items.
 * @param {{name: string, level: number}|null} pick
 * @returns {{name: string, level: number}|null}
 */
export function pickToFinish(items, pick) {
  if (!pick) return null;
  const hasClass = (items || []).some((it) => it?.type === 'class');
  return hasClass ? null : pick;
}

/** Whether two flag values differ (null and a missing flag are the same). */
export function pickChanged(current, next) {
  const a = current && typeof current === 'object' ? current : null;
  const b = next && typeof next === 'object' ? next : null;
  if (!a || !b) return a !== b;
  return a.name !== b.name || a.level !== b.level;
}

/**
 * Whether this client should offer the card for this actor: a player (not
 * the GM) who owns it, it still needs finishing, and the card was not
 * already shown this session.
 * @param {object} p
 * @param {boolean} p.isGM
 * @param {boolean} p.isOwner
 * @param {object|null} p.pick - the actor's flag.
 * @param {boolean} p.shown - already offered this session.
 * @returns {boolean}
 */
export function offersCard({ isGM, isOwner, pick, shown }) {
  return !isGM && !!isOwner && !!pick?.name && !shown;
}

/** Actor flag: subclass names Chronicle holds that the sheet has no item for. */
export const SUBCLASS_PICK_FLAG = 'subclassPick';

const isSubclassDef = (d) => d && Array.isArray(d.foundry_item_type)
  && d.foundry_item_type.includes('subclass') && d.foundry_item_single && !d.foundry_item_fields;

/**
 * The subclass names Chronicle picked (a conduit's two domains arrive as one
 * field joined with ", "). Empty when no field maps the subclass item.
 * @param {Array<object>} fieldDefs
 * @param {object|null} fieldsData
 * @returns {string[]}
 */
export function subclassPicks(fieldDefs, fieldsData) {
  const def = (fieldDefs || []).find(isSubclassDef);
  const raw = def && fieldsData && typeof fieldsData === 'object' ? fieldsData[def.key] : null;
  if (typeof raw !== 'string') return [];
  return raw.split(/\s*,\s*/).map((s) => s.trim()).filter(Boolean);
}

/**
 * The flag value: the picked names the sheet holds no subclass item of, once
 * it has its class (a subclass is added on top of one), else null.
 * @param {Array<{type?: string, name?: string}>} items
 * @param {string[]} names
 * @returns {string[]|null}
 */
export function subclassesToFinish(items, names) {
  const list = items || [];
  if (!names?.length || !list.some((it) => it?.type === 'class')) return null;
  const held = new Set(list.filter((it) => it?.type === 'subclass').map((it) => String(it.name ?? '').trim().toLowerCase()));
  const missing = names.filter((n) => !held.has(n.toLowerCase()));
  return missing.length ? missing : null;
}

/**
 * The subclass flag as read off an actor: its names, or null. A player who
 * owns the actor can write its flags, so only plain names are taken; a comma
 * would read as two names once joined into the field.
 * @param {any} flag
 * @returns {string[]|null}
 */
export function readSubclassPickFlag(flag) {
  if (!Array.isArray(flag)) return null;
  const names = flag.filter((n) => typeof n === 'string' && n.trim() && !n.includes(',')).map((n) => n.trim());
  return names.length ? names : null;
}

const splitNames = (s) => s.split(/\s*,\s*/).map((n) => n.trim()).filter(Boolean);

/**
 * The flag's names that keepPendingSubclasses would add to a push, or null:
 * those the sheet lacks and the push does not already carry. Lets the caller
 * read Chronicle's page only when there is something to check.
 * @param {object} p - as keepPendingSubclasses, without `chronicle`
 * @returns {string[]|null}
 */
export function pendingSubclassesToKeep({ fields, fieldDefs, items, pending, deleted = false }) {
  const def = (fieldDefs || []).find(isSubclassDef);
  if (!fields || !def || deleted || typeof fields[def.key] !== 'string') return null;
  const missing = subclassesToFinish(items, readSubclassPickFlag(pending) ?? []);
  if (!missing) return null;
  const have = new Set(splitNames(fields[def.key]).map(norm));
  const add = missing.filter((n) => !have.has(norm(n)));
  return add.length ? add : null;
}

/**
 * A push's fields with the subclass value keeping the names Chronicle picked
 * that the sheet still lacks. The sheet gets a conduit's domains one drop at
 * a time, so between drops it holds fewer than Chronicle names, and sending
 * only what it holds would erase the other domain from Chronicle. A burst
 * that deleted a subclass item is the user's own removal and goes as it is.
 * Only a name Chronicle's page holds now is kept: the flag is writable by a
 * player who owns the actor, and the push goes under the GM's key.
 * @param {object} p
 * @param {object|null} p.fields - what the push sends
 * @param {Array<object>} p.fieldDefs
 * @param {Array<{type?: string, name?: string}>} p.items - the actor's items now
 * @param {any} p.pending - the `subclassPick` flag, as stored
 * @param {string[]|null} p.chronicle - the subclass names Chronicle's page holds now
 * @param {boolean} [p.deleted] - a subclass item was deleted in this burst
 * @returns {object|null}
 */
export function keepPendingSubclasses({ fields, fieldDefs, items, pending, chronicle, deleted = false }) {
  const add = pendingSubclassesToKeep({ fields, fieldDefs, items, pending, deleted });
  const holds = new Set((Array.isArray(chronicle) ? chronicle : []).map(norm));
  const keep = (add ?? []).filter((n) => holds.has(norm(n)));
  if (!keep.length) return fields;
  const key = fieldDefs.find(isSubclassDef).key;
  return { ...fields, [key]: [...splitNames(fields[key]), ...keep].join(', ') };
}

/** Whether two subclass flag values differ (null and a missing flag are the same). */
export function subclassPickChanged(current, next) {
  const a = Array.isArray(current) && current.length ? current : null;
  const b = Array.isArray(next) && next.length ? next : null;
  if (!a || !b) return a !== b;
  return a.length !== b.length || a.some((n, i) => n !== b[i]);
}

/** The highest level a class flag may name. */
const MAX_FLAG_LEVEL = 100;

const flagLevel = (v) => (Number.isInteger(v) && v >= 1 && v <= MAX_FLAG_LEVEL ? v : null);

/**
 * A class pick flag as read off an actor, or null. A player who owns the
 * actor can write its flags, and the GM's client shows these, so only a name
 * and a whole-number level are ever taken from one.
 * @param {any} flag
 * @returns {{name: string, level: number}|null}
 */
export function readClassPickFlag(flag) {
  if (!flag || typeof flag !== 'object' || typeof flag.name !== 'string' || !flag.name.trim()) return null;
  const level = flagLevel(flag.level);
  return level == null ? null : { name: flag.name, level };
}

/**
 * A class change flag as read off an actor, or null; the same rule as
 * readClassPickFlag, with the level it moves from (null when unknown).
 * @param {any} flag
 * @returns {{name: string, level: number, fromName: string, fromLevel: number|null}|null}
 */
export function readClassChangeFlag(flag) {
  const pick = readClassPickFlag(flag);
  if (!pick) return null;
  return { ...pick, fromName: typeof flag.fromName === 'string' ? flag.fromName : '', fromLevel: flagLevel(flag.fromLevel) };
}

/** Actor flag: Chronicle's class and level as of the last pull that recorded them. */
export const CLASS_SEEN_FLAG = 'classSeen';
/** Actor flag: a class or level Chronicle now names that the built class item does not match. */
export const CLASS_CHANGE_FLAG = 'classChange';

const norm = (s) => String(s ?? '').trim().toLowerCase();

const getPath = (obj, path) => String(path).split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);

/**
 * The level a class item carries: the path the level field maps, else
 * `system.levels` (dnd5e), else `system.level`. Null when none is a number.
 * @param {object|null} item
 * @param {Array<object>} fieldDefs
 * @returns {number|null}
 */
export function classItemLevel(item, fieldDefs) {
  if (!item) return null;
  const mapped = (fieldDefs || []).find((d) => d?.key === 'level')?.foundry_item_fields?.level;
  for (const path of [mapped, 'system.levels', 'system.level']) {
    if (!path) continue;
    const n = Number(getPath(item, path));
    if (Number.isFinite(n)) return Math.trunc(n);
  }
  return null;
}

/**
 * The class or level change to offer: Chronicle names a class or level the
 * built class item lacks, and Chronicle (not Foundry) moved. Class and level
 * are Foundry-led, so a difference Chronicle did not cause is left for the
 * next push to carry back. Sync never edits the class item; the system's own
 * level-up or class change does.
 * @param {object} p
 * @param {Array<object>} p.items - the actor's embedded items.
 * @param {Array<object>} p.fieldDefs
 * @param {{name: string, level: number}|null} p.pick - Chronicle's class and level.
 * @param {{name: string, level: number}|null} p.seen - what Chronicle held at the last recording.
 * @param {object|null} p.current - the actor's flag now.
 * @returns {{name: string, level: number, fromName: string, fromLevel: number|null}|null}
 */
export function classChangeToFinish({ items, fieldDefs, pick, seen, current }) {
  if (!pick) return null;
  const classes = (items || []).filter((it) => it?.type === 'class');
  // Several class items (multiclass) cannot be compared with one page level.
  if (classes.length !== 1) return null;
  const cls = classes[0];
  const fromLevel = classItemLevel(cls, fieldDefs);
  const fromName = String(cls.name ?? '');
  const matches = norm(pick.name) === norm(fromName) && (fromLevel == null || pick.level === fromLevel);
  if (matches) return null;
  const want = { name: pick.name, level: pick.level, fromName, fromLevel };
  const unchanged = !!seen && norm(seen.name) === norm(pick.name) && seen.level === pick.level;
  if (!unchanged) {
    // The sheet moving away from where it was last recorded (the open ask's
    // starting point, else what Chronicle held) is Foundry's own change.
    const base = current && typeof current === 'object' ? { name: current.fromName, level: current.fromLevel } : seen;
    const sheetMoved = !base || norm(base.name) !== norm(fromName) || (fromLevel != null && base.level !== fromLevel);
    return sheetMoved ? null : want;
  }
  // Same ask as before: keep it only while the sheet is still where it was.
  const asked = current && norm(current.name) === norm(pick.name) && current.level === pick.level
    && norm(current.fromName) === norm(fromName) && current.fromLevel === fromLevel;
  return asked ? want : null;
}

/** Whether two class-change flag values differ (null and a missing flag are the same). */
export function classChangeChanged(current, next) {
  const a = current && typeof current === 'object' ? current : null;
  const b = next && typeof next === 'object' ? next : null;
  if (!a || !b) return a !== b;
  return a.name !== b.name || a.level !== b.level || a.fromName !== b.fromName || a.fromLevel !== b.fromLevel;
}

/**
 * The push fields without class and level while a class or level Chronicle
 * asked for still waits on the sheet: the sheet's old values would otherwise
 * be sent back over what Chronicle's owner just set. Re-judged against the
 * sheet, so a note the sheet has already met (or moved past) never holds
 * back a later push.
 * @param {object} p
 * @param {object|null} p.fields - the fields about to be pushed.
 * @param {Array<object>} p.fieldDefs
 * @param {object|null} p.change - the actor's `classChange` flag.
 * @param {Array<object>} p.items - the actor's embedded items.
 * @returns {object|null}
 */
export function withoutPendingClassChange({ fields, fieldDefs, change: flag, items }) {
  const change = readClassChangeFlag(flag);
  if (!fields || !change) return fields;
  const classes = (items || []).filter((it) => it?.type === 'class');
  if (classes.length !== 1) return fields;
  const cls = classes[0];
  const level = classItemLevel(cls, fieldDefs);
  const waiting = norm(cls.name) !== norm(change.name) || (level != null && level !== change.level);
  // The sheet is still where it was when the note was made.
  const unmoved = norm(cls.name) === norm(change.fromName) && (level == null || level === change.fromLevel);
  if (!waiting || !unmoved) return fields;
  const classKey = (fieldDefs || []).find(isClassDef)?.key ?? 'class';
  const out = { ...fields };
  delete out[classKey];
  delete out.level;
  return out;
}
