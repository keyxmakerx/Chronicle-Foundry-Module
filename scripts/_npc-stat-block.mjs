/**
 * Giving an NPC a monster's stat block: the Director drops a monster on an
 * NPC's sheet and the NPC fights with that monster's numbers and abilities,
 * while staying who it is. Its name, pictures, notes, negotiation and
 * Chronicle link are never touched. Pure: `tools/test-npc-stat-block.mjs`.
 */

/** Actor flag naming the monster a stat block came from: `{uuid, name}`. */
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
 * along with anything else an earlier drop brought; its other items stay. A
 * monster's item keeps its id, which its own text may link to, unless an
 * item that stays already has it.
 * @param {{sourceItems: object[], targetItems: Array<{id: string, type?: string, fromStatBlock?: boolean}>,
 *   scope: string, newId: () => string}} p
 * @returns {{removeIds: string[], add: object[]}}
 */
export function statBlockItems({ sourceItems, targetItems, scope, newId }) {
  const have = Array.isArray(targetItems) ? targetItems : [];
  const goes = (i) => !!i?.fromStatBlock || STAT_BLOCK_ITEM_TYPES.includes(i?.type);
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
