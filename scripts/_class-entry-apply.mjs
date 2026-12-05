/**
 * Writes a campaign's own class into the world as a class item, with the
 * features and abilities its level table names as items beside it
 * (`_class-entry-item.mjs` shapes them). An item the world or a compendium
 * already has under the same type and name is used as it is, never rewritten:
 * only items sync made here are updated, and nothing is deleted. Takes `game`
 * and the world's writers as parameters so tests can pass a fake world.
 * `tools/test-class-entry-item.mjs`.
 */
import { FLAG_SCOPE } from './constants.mjs';
import { findIdentityItem } from './_identity-item-apply.mjs';
import {
  classParts, classPerkNames, classAdvancements, classItemData, classItemStep, ENTRY_CLASS_PART_FLAG,
} from './_class-entry-item.mjs';

const norm = (s) => String(s ?? '').trim().toLowerCase();

/**
 * The ids of the steps an item holds now. The prepared item keeps them in a
 * collection, which has no keys of its own to list, so the stored data is
 * read first.
 */
function advancementIds(item) {
  const held = item?._source?.system?.advancements ?? item?.toObject?.().system?.advancements ?? item?.system?.advancements;
  if (held instanceof Map) return [...held.keys()];
  return held && typeof held === 'object' ? Object.keys(held) : [];
}

/**
 * @param {object} game
 * @param {object} entry - one `GET /system-entries` row for the class field
 * @param {object} ctx
 * @param {(data: object[]) => Promise<object[]>} ctx.create - makes world items, in order
 * @param {(item: object, changes: object) => Promise<unknown>} ctx.update - changes one world item
 * @param {unknown} [ctx.remove] - the value that takes a key out of an update (Foundry's deletion operator)
 * @param {object} [ctx.entryFields] - the class field's `foundry_entry_fields`
 * @param {(name: string) => string|null} [ctx.mentionId]
 * @param {object} [ctx.known] - the system's own ability keys
 * @param {object|null} [ctx.skills] - the system's skill list
 * @param {object|null} [ctx.languages] - the system's languages
 * @returns {Promise<{status: 'made'|'updated'|'kept', item: object|null, skipped: string[], held: string[]}>}
 */
export async function applyClassEntry(game, entry, { create, update, remove, entryFields, mentionId, known = {}, skills = null, languages = null }) {
  const found = await findIdentityItem(game, 'class', entry.name);
  const step = classItemStep(found, entry);
  if (!step) return { status: 'kept', item: found, skipped: [], held: [] };

  const world = Array.from(game?.items ?? []);
  const uuids = new Map();
  const held = [];
  const toMake = [];
  for (const part of classParts(entry, known)) {
    if (part.held) {
      held.push(part.name);
      continue;
    }
    const mine = world.find((it) => it.flags?.[FLAG_SCOPE]?.[ENTRY_CLASS_PART_FLAG] === part.key);
    if (mine) {
      await update(mine, { name: part.data.name, system: part.data.system });
      uuids.set(part.key, mine.uuid);
      continue;
    }
    const theirs = await findIdentityItem(game, part.type, part.name);
    if (theirs) uuids.set(part.key, theirs.uuid);
    else toMake.push(part);
  }
  if (toMake.length) {
    const made = await create(toMake.map((p) => p.data));
    toMake.forEach((p, i) => { if (made?.[i]?.uuid) uuids.set(p.key, made[i].uuid); });
  }
  const perks = new Map();
  for (const name of classPerkNames(entry)) {
    const perk = await findIdentityItem(game, 'perk', name);
    if (perk) perks.set(norm(name), perk.uuid);
  }
  const { advancements, skipped } = classAdvancements(entry, {
    partUuid: (key) => uuids.get(key) ?? null,
    perkUuid: (name) => perks.get(norm(name)) ?? null,
    skills, languages,
  });
  const data = classItemData(entry, { advancements, entryFields, mentionId });

  if (step === 'make') {
    const [item] = await create([data]);
    return { status: 'made', item: item ?? null, skipped, held };
  }
  // Steps the table no longer has are taken out; the rest keep their ids, and
  // with them the picks a hero made.
  const next = { ...advancements };
  for (const id of advancementIds(found)) {
    if (id in next) continue;
    if (remove !== undefined) next[id] = remove;
    else next[`-=${id}`] = null;
  }
  await update(found, {
    name: data.name,
    system: { ...data.system, advancements: next },
    flags: { [FLAG_SCOPE]: data.flags[FLAG_SCOPE] },
  });
  return { status: 'updated', item: found, skipped, held };
}
