#!/usr/bin/env node
/**
 * Inventory reconcile plan: an item already matching its relation is not
 * touched, a Foundry-made item whose push has not recorded its relation is
 * linked rather than copied, and an item whose relation is not on this
 * character is unlinked, never deleted.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { planInventory, itemDataFor, relationMeta, HAS_ITEM, EQUIPPED_FLAG, seenByPlayers, dmOnlyHeld } from '../scripts/_inventory-plan.mjs';

const rel = (id, target, meta, over = {}) => ({ id, relationType: HAS_ITEM, sourceEntityId: 'hero', targetEntityId: target, targetEntityName: target, metadata: meta, ...over });
const item = (id, relationId, entityId, quantity = 1, equipped = false) => ({ id, relationId, entityId, quantity, equipped });
const empty = { create: [], update: [], adopt: [], unlink: [] };

test('plan', async (t) => {
  const cases = [
    { name: 'nothing to do when items match', rels: [rel(1, 'sword', { quantity: 2, equipped: true })], items: [item('a', 1, 'sword', 2, true)], want: empty },
    { name: 'a string metadata matches too', rels: [rel(1, 'sword', '{"quantity":2}')], items: [item('a', 1, 'sword', 2)], want: empty },
    { name: 'relation ids compare as strings', rels: [rel(1, 'sword', {})], items: [item('a', '1', 'sword')], want: empty },
    { name: 'a new relation creates an item', rels: [rel(1, 'sword', { quantity: 1 })], items: [], want: { ...empty, create: [rel(1, 'sword', { quantity: 1 })] } },
    { name: 'a quantity change updates only that field', rels: [rel(1, 'sword', { quantity: 3, equipped: false })], items: [item('a', 1, 'sword', 1)], want: { ...empty, update: [{ id: 'a', change: { 'system.quantity': 3 } }] } },
    { name: 'an absent field is left alone', rels: [rel(1, 'sword', {})], items: [item('a', 1, 'sword', 7, true)], want: empty },
    { name: 'a gone relation unlinks its item', rels: [], items: [item('a', 1, 'sword')], want: { ...empty, unlink: ['a'] } },
    { name: 'a copy carrying another character\'s relation is unlinked', rels: [rel(1, 'sword', {})], items: [item('a', 1, 'sword'), item('b', 5, 'rope')], want: { ...empty, unlink: ['b'] } },
    { name: 'a replaced relation adopts the stale item and fixes its quantity', rels: [rel(2, 'sword', { quantity: 3 })], items: [item('a', 1, 'sword', 1)], want: { ...empty, adopt: [{ id: 'a', relationId: 2 }], update: [{ id: 'a', change: { 'system.quantity': 3 } }] } },
    { name: 'a Foundry item without a relation yet is adopted, not copied', rels: [rel(9, 'rope', { quantity: 1 })], items: [item('f', null, 'rope')], want: { ...empty, adopt: [{ id: 'f', relationId: 9 }] } },
    { name: 'one unlinked item is adopted once', rels: [rel(8, 'rope', {}), rel(9, 'rope', {})], items: [item('f', null, 'rope')], want: { ...empty, adopt: [{ id: 'f', relationId: 8 }], create: [rel(9, 'rope', {})] } },
    { name: 'custom items (no Chronicle entity) are never touched', rels: [], items: [item('c', null, null)], want: empty },
    { name: 'other relation types are ignored', rels: [rel(1, 'ally', {}, { relationType: 'allied with' })], items: [], want: empty },
  ];
  for (const c of cases) {
    await t.test(c.name, () => assert.deepEqual(planInventory(c.rels, c.items), c.want));
  }
});

test('itemDataFor links the item to its relation and Chronicle item', () => {
  assert.deepEqual(itemDataFor(rel(4, 'sword', '{"quantity":2,"equipped":true}')), {
    name: 'sword', type: 'equipment',
    flags: { 'chronicle-sync': { relationId: 4, entityId: 'sword' } },
    system: { quantity: 2, equipped: true },
  });
  assert.equal(itemDataFor({ id: 5, targetEntityId: 'x' }).name, 'Unknown Item');
});

test('a treasure keeps equipped in a flag, so the plan writes the flag', () => {
  // A Draw Steel treasure has no system.equipped; Chronicle's value lives in a flag.
  const treasure = { ...item('a', 1, 'ring', 1, undefined), equippedPath: EQUIPPED_FLAG };
  assert.deepEqual(planInventory([rel(1, 'ring', { quantity: 1, equipped: true })], [treasure]),
    { ...empty, update: [{ id: 'a', change: { 'flags.chronicle-sync.equipped': true } }] });
  assert.deepEqual(planInventory([rel(1, 'ring', { quantity: 1, equipped: true })], [{ ...treasure, equipped: true }]), empty);
});

test('itemDataFor makes a treasure with the page\'s data when the preset names one', () => {
  const data = itemDataFor(rel(4, 'Rope of Climbing', { quantity: 2, equipped: true }), {
    type: 'treasure', system: { category: 'trinket', keywords: ['magic'], quantity: 9 }, flags: { treasureSig: 'x' },
  });
  assert.deepEqual(data, {
    name: 'Rope of Climbing', type: 'treasure',
    flags: { 'chronicle-sync': { relationId: 4, entityId: 'Rope of Climbing', treasureSig: 'x', equipped: true } },
    // The relation's quantity wins; a treasure has no equipped field.
    system: { category: 'trinket', keywords: ['magic'], quantity: 2 },
  });
  assert.equal(itemDataFor(rel(4, 'sword', {}), null).type, 'equipment', 'no preset type keeps plain items');
});

test('relationMeta tolerates bad metadata', () => {
  assert.deepEqual(relationMeta({ metadata: 'not json' }), {});
  assert.deepEqual(relationMeta({ metadata: 'null' }), {});
  assert.deepEqual(relationMeta({}), {});
});

test('a Director-only link adds nothing to an actor a player can see', () => {
  const rels = [rel(1, 'locket', {}, { dmOnly: true }), rel(2, 'rope', {})];
  assert.deepEqual(planInventory(rels, []).create.map((r) => r.id), [2]);
  assert.deepEqual(planInventory(rels, [], { playerEyes: true }).create.map((r) => r.id), [2]);
  // An item already linked to it is unlinked, never deleted, and named for the GM.
  const held = [item('a', 1, 'locket')];
  assert.deepEqual(planInventory(rels, held).unlink, ['a']);
  assert.deepEqual(dmOnlyHeld(rels, held), ['a']);
  assert.deepEqual(dmOnlyHeld(rels, [item('b', 2, 'rope'), item('c', null, 'locket')]), []);
});

test('an actor no player sees keeps its Director-only items', () => {
  const rels = [rel(1, 'locket', {}, { dmOnly: true })];
  assert.deepEqual(planInventory(rels, [], { playerEyes: false }).create.map((r) => r.id), [1]);
});

test('seenByPlayers: Limited or more for the default or a non-GM user', () => {
  const isGM = (id) => id === 'gm';
  assert.equal(seenByPlayers({ default: 0, gm: 3 }, isGM), false);
  assert.equal(seenByPlayers({ default: 1 }, isGM), true);
  assert.equal(seenByPlayers({ default: 0, p1: 3 }, isGM), true);
  assert.equal(seenByPlayers({ default: 0, p1: 0 }, isGM), false);
  assert.equal(seenByPlayers(null, isGM), false);
});

test('an item sync added from the hero\'s own list is taken for the Has Item line of the same name, not doubled', () => {
  const rels = [{ ...rel(1, 'sword', {}), targetEntityName: 'Longsword' }];
  const listed = { ...item('a', null, null), name: ' longsword', listed: true };
  const plan = planInventory(rels, [listed]);
  assert.deepEqual(plan.create, []);
  assert.deepEqual(plan.adopt, [{ id: 'a', relationId: 1, entityId: 'sword' }]);
  // The GM's own item of that name is never taken, nor a listed one that is no belonging (a spell).
  assert.equal(planInventory(rels, [{ ...listed, listed: false }]).create.length, 1);
  assert.equal(planInventory(rels, [{ ...listed, quantity: undefined }]).create.length, 1);
  // Two lines need two items.
  const two = planInventory([...rels, { ...rel(2, 'sword', {}), targetEntityName: 'Longsword' }], [listed]);
  assert.equal(two.adopt.length, 1);
  assert.equal(two.create.length, 1);
});
