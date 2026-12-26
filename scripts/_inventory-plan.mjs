/**
 * What to change on one actor so its Chronicle-linked items match the
 * character's "Has Item" relations. Planning from the whole list, rather
 * than applying single events, makes every reconcile safe to repeat: an item
 * already right is not written, and running it twice changes nothing.
 *
 * Nothing here deletes a Foundry item: sync never deletes without asking. An
 * item whose relation is not on this character (removed in Chronicle, or a
 * copy dragged from another actor) is only unlinked, and stays in Foundry.
 *
 * Pure — see tools/test-inventory-plan.mjs.
 */

import { FLAG_SCOPE } from './constants.mjs';

export const HAS_ITEM = 'Has Item';

const norm = (s) => String(s ?? '').trim().toLowerCase();

/**
 * Body of `POST /entities/:id/relations` for an item added in Foundry. The
 * write binding is snake_case; metadata is a raw object, not a JSON string.
 * @param {{targetEntityId: string, quantity?: number, equipped?: boolean, name?: string}} p
 */
export function hasItemBody({ targetEntityId, quantity, equipped, name }) {
  return {
    target_entity_id: targetEntityId,
    relation_type: HAS_ITEM,
    reverse_relation_type: 'In Inventory Of',
    metadata: {
      quantity: quantity ?? 1,
      equipped: equipped ?? false,
      foundry_item_name: name,
    },
  };
}

/** A relation's metadata as an object, whether Chronicle sent it parsed or as a string. */
export function relationMeta(rel) {
  const m = rel?.metadata;
  if (!m) return {};
  if (typeof m === 'object') return m;
  try {
    const parsed = JSON.parse(m);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Whether any player can see an actor, and so its items: a default or a
 * per-user level of Limited or more for someone who is not a GM.
 * @param {Record<string, number>|null|undefined} ownership
 * @param {(userId: string) => boolean} isGM
 * @param {number} [limited] - Foundry's LIMITED level
 * @returns {boolean}
 */
export function seenByPlayers(ownership, isGM, limited = 1) {
  return Object.entries(ownership || {}).some(([id, level]) => level >= limited && (id === 'default' || !isGM(id)));
}

/** A Has Item relation the Director marked Director-only. */
function dmOnlyHasItem(r) {
  return r?.relationType === HAS_ITEM && r.dmOnly === true;
}

/**
 * The items still linked to a Director-only Has Item relation: made before
 * those links were kept off heroes players see, so the GM is told of them.
 * @param {object[]} relations
 * @param {Array<{id: string, relationId: *}>} items
 * @returns {string[]} item ids
 */
export function dmOnlyHeld(relations, items) {
  const ids = new Set((relations || []).filter(dmOnlyHasItem).map((r) => String(r.id)));
  return (items || []).filter((it) => it.relationId != null && ids.has(String(it.relationId))).map((it) => it.id);
}

/**
 * @param {object[]} relations  The character's relations (`GET /entities/:id/relations`).
 * @param {Array<{id: string, relationId: *, entityId: string|null, quantity?: number, equipped?: boolean, equippedPath?: string, name?: string, listed?: boolean}>} items
 *   The actor's items as they stand; `equippedPath` is where an item keeps
 *   equipped (EQUIPPED_FLAG for a treasure, else `system.equipped`). `listed`
 *   marks one sync added from the hero's own list, with its `name`.
 * @returns {{create: object[], update: Array<{id: string, change: object}>, adopt: Array<{id: string, relationId: *, entityId?: string}>, unlink: string[]}}
 *   `create`: relations with no item yet. `adopt`: an item with the same
 *   Chronicle item and no live relation (a Foundry push not recorded yet, or
 *   one just unlinked), or one sync added from the hero's list under the same
 *   name (`entityId` then names its page), linked instead of copied. `update`: quantity or
 *   equipped differ. `unlink`: items whose relation is not on this character;
 *   their relation flag is cleared, the item kept.
 * @param {{playerEyes?: boolean}} [opts] - `playerEyes` (the default): a
 *   player can see this actor, so a Director-only link counts as absent.
 */
export function planInventory(relations, items, { playerEyes = true } = {}) {
  const rels = (relations || []).filter((r) => r?.relationType === HAS_ITEM && r.id != null
    && !(playerEyes && dmOnlyHasItem(r)));
  const relIds = new Set(rels.map((r) => String(r.id)));
  const byRelation = new Map();
  const stale = [];
  for (const it of items || []) {
    if (it.relationId == null) continue;
    if (relIds.has(String(it.relationId))) byRelation.set(String(it.relationId), it);
    else stale.push(it);
  }
  // A stale item can be adopted by a live relation for the same Chronicle
  // item (Chronicle replaced the row), so it joins the unlinked pool.
  const unlinked = [...stale, ...(items || []).filter((it) => it.relationId == null)].filter((it) => it.entityId);

  // A picked weapon is one belonging, whether the hero's list or a Has Item
  // line names it. A listed spell or perk has no quantity and is none.
  const picked = (items || []).filter((it) => it.listed && it.relationId == null && !it.entityId && it.quantity !== undefined);

  const plan = { create: [], update: [], adopt: [], unlink: [] };
  for (const rel of rels) {
    const item = byRelation.get(String(rel.id));
    if (item) {
      const change = metaChange(relationMeta(rel), item);
      if (change) plan.update.push({ id: item.id, change });
      continue;
    }
    const i = unlinked.findIndex((it) => it.entityId === rel.targetEntityId);
    if (i >= 0) {
      plan.adopt.push({ id: unlinked[i].id, relationId: rel.id });
      const change = metaChange(relationMeta(rel), unlinked[i]);
      if (change) plan.update.push({ id: unlinked[i].id, change });
      unlinked.splice(i, 1);
      continue;
    }
    const p = picked.findIndex((it) => norm(it.name) === norm(rel.targetEntityName));
    if (p >= 0) {
      const [mine] = picked.splice(p, 1);
      plan.adopt.push({ id: mine.id, relationId: rel.id, entityId: rel.targetEntityId });
      const change = metaChange(relationMeta(rel), mine);
      if (change) plan.update.push({ id: mine.id, change });
      continue;
    }
    plan.create.push(rel);
  }
  const adopted = new Set(plan.adopt.map((a) => a.id));
  for (const it of stale) {
    if (!adopted.has(it.id)) plan.unlink.push(it.id);
  }
  return plan;
}

/**
 * Where an item keeps Chronicle's equipped state. A Draw Steel treasure has
 * no equipped field, so it is kept in a flag: the next quantity push then
 * sends Chronicle's own value back rather than false.
 */
export const EQUIPPED_FLAG = `flags.${FLAG_SCOPE}.equipped`;

/** The item fields to write so it matches the relation, or null when it already does. */
function metaChange(meta, item) {
  const change = {};
  if (meta.quantity !== undefined && meta.quantity !== item.quantity) change['system.quantity'] = meta.quantity;
  if (meta.equipped !== undefined && meta.equipped !== item.equipped) change[item.equippedPath || 'system.equipped'] = meta.equipped;
  return Object.keys(change).length ? change : null;
}

/**
 * New Foundry item data for a relation. With a `treasure` (the system's item
 * preset names its Foundry item type) the page's treasure data goes in, and
 * equipped is kept in a flag.
 * @param {object} rel
 * @param {{type?: string, system?: object, flags?: object}} [treasure]
 */
export function itemDataFor(rel, treasure = null) {
  const meta = relationMeta(rel);
  const link = { relationId: rel.id, entityId: rel.targetEntityId };
  if (treasure?.type) {
    return {
      name: rel.targetEntityName || 'Unknown Item',
      type: treasure.type,
      flags: { [FLAG_SCOPE]: { ...link, ...(treasure.flags || {}), equipped: meta.equipped ?? false } },
      system: { ...(treasure.system || {}), quantity: meta.quantity ?? 1 },
    };
  }
  return {
    name: rel.targetEntityName || 'Unknown Item',
    type: 'equipment',
    flags: { [FLAG_SCOPE]: link },
    system: { quantity: meta.quantity ?? 1, equipped: meta.equipped ?? false },
  };
}
