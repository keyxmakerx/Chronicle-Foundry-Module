/**
 * Giving an NPC a monster's stat block: the Director drops a monster on an
 * NPC's sheet and the NPC fights with that monster's numbers and abilities,
 * while staying who it is. Its name, pictures, notes, negotiation and
 * Chronicle link are never touched. Pure: `tools/test-npc-stat-block.mjs`.
 */

import { fingerprint } from './_creature-abilities.mjs';

/** Actor flag naming the monster a stat block came from: `{uuid, name, ref?}`. */
export const STAT_BLOCK_FROM_FLAG = 'statBlockFrom';

/** Item flag on an ability or feature a dropped stat block brought. */
export const STAT_BLOCK_ITEM_FLAG = 'statBlockItem';

/** System data that says who the NPC is, not how it fights. */
const KEPT_SYSTEM = ['negotiation', 'source'];

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const hasAny = (v) => (Array.isArray(v) ? v.length > 0 : v instanceof Set ? v.size > 0 : false);

/** The item types a stat block is made of; a replaced stat block loses these. */
export const STAT_BLOCK_ITEM_TYPES = Object.freeze(['ability', 'feature']);

/**
 * Whether a drop on a sheet is this feature's to answer: the Director drops
 * a monster on an NPC. Decided without waiting, since only an immediate
 * answer stops the sheet's own handling, and only for a monster, so any
 * other drop still reaches the sheet and other modules.
 * @param {{isGM?: boolean, npcType?: string|null, targetType?: string, dataType?: string, sourceType?: string}} p
 * @returns {boolean}
 */
export function claimsDrop({ isGM, npcType, targetType, dataType, sourceType } = {}) {
  return !!isGM && !!npcType && targetType === npcType && dataType === 'Actor' && sourceType === npcType;
}

/**
 * What a claimed drop does.
 * - `self`: the NPC dropped on itself; nothing happens.
 * - `notMonster`: only the system's NPC type carries a stat block.
 * - `creaturePage`: a creature page's actor takes its numbers from Chronicle.
 * - `empty`: the dropped monster has no numbers to give.
 * - `ask`: the NPC already has numbers, abilities or features, which a new
 *   stat block replaces, so the Director confirms.
 * - `apply`: nothing to lose.
 * @param {{npcType: string, source: {type?: string, uuid?: string, hasStatBlock?: boolean}|null,
 *   target: {uuid?: string, creaturePage?: boolean, hasStatBlock?: boolean}}} p
 * @returns {'self'|'notMonster'|'creaturePage'|'empty'|'ask'|'apply'}
 */
export function dropVerdict({ npcType, source, target }) {
  if (!source || source.type !== npcType) return 'notMonster';
  if (source.uuid && source.uuid === target?.uuid) return 'self';
  if (target?.creaturePage) return 'creaturePage';
  if (!source.hasStatBlock) return 'empty';
  return target?.hasStatBlock ? 'ask' : 'apply';
}

/**
 * The NPC's system data once it fights as the monster: the monster's, whole,
 * so a field a later Draw Steel adds comes too, except what says who the NPC
 * is. The NPC keeps its own notes, and its own languages when it has any.
 * Stamina starts full.
 * @param {object} source - the monster's system data, plain.
 * @param {object} target - the NPC's system data, plain.
 * @returns {object}
 */
export function statBlockSystem(source, target) {
  const out = isObject(source) ? clone(source) : {};
  for (const key of KEPT_SYSTEM) {
    if (isObject(target) && key in target) out[key] = clone(target[key]);
    else delete out[key];
  }
  const bio = isObject(target?.biography) ? clone(target.biography) : {};
  const languages = source?.biography?.languages;
  if (!hasAny(bio.languages) && hasAny(languages)) bio.languages = clone([...languages]);
  out.biography = bio;
  if (isObject(out.stamina)) out.stamina = { ...out.stamina, value: out.stamina.max ?? null, temporary: 0 };
  return out;
}

/**
 * The items a stat block brings and the ones it replaces. An NPC fights with
 * one stat block, so every ability and feature it had goes, however it came,
 * along with anything else an earlier stat block brought; its other items
 * stay. With `onlyFlagged` (the page replacing what it gave) only what an
 * earlier stat block brought goes, so an ability the Director added stays. A
 * monster's item keeps its id, which its own text may link to, unless an
 * item that stays already has it.
 * @param {{sourceItems: object[], targetItems: Array<{id: string, type?: string, fromStatBlock?: boolean}>,
 *   scope: string, newId: () => string, onlyFlagged?: boolean}} p
 * @returns {{removeIds: string[], add: object[]}}
 */
export function statBlockItems({ sourceItems, targetItems, scope, newId, onlyFlagged = false }) {
  const have = Array.isArray(targetItems) ? targetItems : [];
  const goes = (i) => !!i?.fromStatBlock || (!onlyFlagged && STAT_BLOCK_ITEM_TYPES.includes(i?.type));
  const removeIds = have.filter(goes).map((i) => i.id);
  const taken = new Set(have.filter((i) => !goes(i)).map((i) => i.id));
  const add = [];
  for (const raw of Array.isArray(sourceItems) ? sourceItems : []) {
    if (!isObject(raw)) continue;
    const data = clone(raw);
    if (!data._id || taken.has(data._id)) data._id = newId();
    taken.add(data._id);
    delete data.folder;
    data.flags = { ...(isObject(data.flags) ? data.flags : {}) };
    data.flags[scope] = { ...(isObject(data.flags[scope]) ? data.flags[scope] : {}), [STAT_BLOCK_ITEM_FLAG]: true };
    add.push(data);
  }
  return { removeIds, add };
}

/**
 * The token size a stat block brings, when the monster's prototype token
 * states one. Its picture, name and every other token setting stay the NPC's.
 * @param {object|undefined} sourceToken - the monster's prototype token, plain.
 * @returns {{width: number, height: number}|null}
 */
export function statBlockTokenSize(sourceToken) {
  const width = Number(sourceToken?.width);
  const height = Number(sourceToken?.height);
  return width > 0 && height > 0 ? { width, height } : null;
}

// ---- Following the NPC's Chronicle page ---------------------------------

/**
 * The page's system-state key naming the monster an NPC fights as. Its `gm`
 * half holds `{from: 'book', id, name, stats}` (a monster from the Draw Steel
 * book, with its numbers as the page shows them), `{from: 'page', id, name}`
 * (a creature page in the campaign) or `{from: 'foundry', name, pack}` (a
 * monster in Foundry: a world actor when `pack` is empty, else that
 * compendium's); `{}` when it fights as none. The Director's alone, so a
 * player never learns what an NPC really is.
 */
export const FIGHTS_AS_KEY = 'fights_as';

const FIGHTS_AS_FROM = Object.freeze(['book', 'page', 'foundry']);
const NAME_MAX = 200;

/** Where a stat block's ref says it came from; any other ref is a drop the page never knew of. */
const PAGE_REF = /^(own|book|page|foundry):/;

const text = (v) => (typeof v === 'string' ? v.trim() : '');

/**
 * The page's choice, checked, or null when it is absent or not one this
 * module can follow. Accepts an object or its JSON.
 * @param {unknown} raw
 * @returns {{from: 'book'|'page'|'foundry', name: string, id?: string, pack?: string, stats?: object}|null}
 */
export function readFightsAs(raw) {
  let v = raw;
  if (typeof v === 'string') {
    try { v = JSON.parse(v); } catch { return null; }
  }
  if (!isObject(v) || !FIGHTS_AS_FROM.includes(v.from)) return null;
  const name = text(v.name).slice(0, NAME_MAX);
  if (!name) return null;
  const id = text(v.id);
  if (v.from !== 'foundry' && !id) return null;
  const out = { from: v.from, name };
  if (id) out.id = id;
  if (v.from === 'foundry') out.pack = text(v.pack);
  if (v.from === 'book' && isObject(v.stats)) out.stats = clone(v.stats);
  return out;
}

/**
 * Whether the page has a stat block of its own, which wins over any monster
 * it fights as: a level and an organization, as the stat block panel on the
 * page decides.
 * @param {object|null|undefined} fields - the page's fields.
 */
export function hasOwnStatBlock(fields) {
  const level = fields?.level;
  const n = level === '' || level === null || level === undefined ? NaN : Number(level);
  return Number.isFinite(n) && text(String(fields?.organization ?? '')) !== '';
}

/**
 * What the NPC's page asks of its Foundry actor.
 * - `own`: build the stat block from the page's own numbers.
 * - `book`, `page`, `foundry`: borrow the named monster's (`fightsAs`).
 * - `clear`: the page names none; the stat block the page gave goes.
 * - `none`: nothing to do. A stat block made in Foundry without the page
 *   knowing stays, and a choice this module can't read changes nothing.
 * @param {{fields: object|null|undefined, choice: unknown, applied: {ref?: string}|null|undefined}} p
 *   `choice` is the `gm` half of the page's `fights_as` state.
 * @returns {{kind: 'own'|'book'|'page'|'foundry'|'clear'|'none', fightsAs?: object}}
 */
export function npcStatBlockPlan({ fields, choice, applied }) {
  if (hasOwnStatBlock(fields)) return { kind: 'own' };
  const fightsAs = readFightsAs(choice);
  if (fightsAs) return { kind: fightsAs.from, fightsAs };
  const empty = choice === null || choice === undefined || (isObject(choice) && Object.keys(choice).length === 0);
  if (!empty) return { kind: 'none' };
  return pageMade(applied) ? { kind: 'clear' } : { kind: 'none' };
}

/** Whether the stat block an actor carries was given by its Chronicle page. */
export function pageMade(applied) {
  return typeof applied?.ref === 'string' && PAGE_REF.test(applied.ref);
}

/**
 * The ref a page-given stat block is recorded under: the same page state
 * gives the same ref, so a pull that changes nothing writes nothing, and the
 * Director's own edits to the sheet stand until the page changes.
 * @param {{kind: string, fightsAs?: object, version?: string}} p - `version`
 *   is a fingerprint of the numbers that make the stat block (own, book,
 *   page), or of the Foundry monster a creature page plays (page).
 * @returns {string|null}
 */
export function statBlockRef({ kind, fightsAs, version = '' }) {
  if (kind === 'own') return `own:${version}`;
  if (kind === 'book' && fightsAs?.id) return `book:${fightsAs.id}:${version}`;
  if (kind === 'page' && fightsAs?.id) return `page:${fightsAs.id}@${version}`;
  if (kind === 'foundry' && fightsAs?.name) return `foundry:${fightsAs.pack ?? ''}:${fightsAs.name}`;
  return null;
}

/**
 * A fingerprint of the page fields that make a stat block: the creature
 * fields that reach Foundry, and the abilities, but not the ones Foundry
 * owns (current Stamina, conditions), so a fight's damage sent back to a
 * creature page is not a new stat block.
 * @param {object|null|undefined} fields
 * @param {{fields?: Array<{key: string, foundry_path?: string}>, foundry_pull_fields?: string[]}} defs
 * @returns {string}
 */
export function statFingerprint(fields, defs) {
  const pull = defs?.foundry_pull_fields || [];
  const keys = (defs?.fields || []).filter((d) => d.foundry_path).map((d) => d.key).filter((k) => !pull.includes(k));
  for (const k of ['abilities_json', 'villain_actions_json']) if (!keys.includes(k)) keys.push(k);
  return fingerprint(keys.map((k) => fields?.[k] ?? null));
}

/**
 * What a monster dropped on a linked NPC's sheet saves on the page: a
 * creature page's actor names the page, anything else the Foundry monster,
 * with its compendium's label when it came from one. Level, organization,
 * role and EV go along so the page can say what it is.
 * @param {{name: string, creaturePageId?: string|null, packLabel?: string|null,
 *   level?: unknown, organization?: unknown, role?: unknown, ev?: unknown}} p
 * @returns {object}
 */
export function fightsAsFromDrop({ name, creaturePageId, packLabel, level, organization, role, ev }) {
  const out = creaturePageId
    ? { from: 'page', id: String(creaturePageId), name: text(name).slice(0, NAME_MAX) }
    : { from: 'foundry', name: text(name).slice(0, NAME_MAX), pack: text(packLabel ?? '') };
  const n = (v) => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? undefined : Number(v));
  if (n(level) !== undefined) out.level = n(level);
  if (text(organization)) out.organization = text(organization);
  if (text(role)) out.role = text(role);
  if (n(ev) !== undefined) out.ev = n(ev);
  return out;
}

/**
 * The system data path updates a page's numbers give, kept to `system.*`
 * and laid over a blank NPC's system data, so a field the page leaves empty
 * reads as Draw Steel's default rather than an earlier stat block's value.
 * @param {object} blank - a new NPC's system data, plain.
 * @param {Object<string, *>} update - dot paths from the creature field mapping.
 * @returns {object}
 */
export function systemFromPaths(blank, update) {
  const out = isObject(blank) ? clone(blank) : {};
  for (const [path, value] of Object.entries(update || {})) {
    if (!path.startsWith('system.')) continue;
    const parts = path.slice('system.'.length).split('.');
    if (parts.some((p) => !p || p === '__proto__' || p === 'constructor' || p === 'prototype')) continue;
    let at = out;
    for (const p of parts.slice(0, -1)) {
      if (!isObject(at[p])) at[p] = {};
      at = at[p];
    }
    at[parts[parts.length - 1]] = clone(value instanceof Set ? [...value] : value);
  }
  return out;
}
