#!/usr/bin/env node
/**
 * A pick cleared in Chronicle whose item stays on the actor: the clear is
 * noted, and the field stays out of pushes until the item changes in
 * Foundry, so the cleared pick never comes back. No Foundry needed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { planIdentityClears, heldClearedKeys, withoutClearedPicks } from '../scripts/_identity-clears.mjs';

const single = (key, type, extra = {}) => ({ key, type: 'string', foundry_collection: 'items', foundry_item_type: [type], foundry_item_single: true, ...extra });
const DEFS = [
  single('class', 'class'),
  single('ancestry', 'ancestry'),
  single('career', 'career'),
  single('kit', 'kit', { foundry_item_join: true }),
  { key: 'hp', type: 'number', foundry_path: 'system.hp' },
];
const soldier = { id: 'c1', name: 'Soldier', type: 'career' };

test('an empty pick for a field whose item Chronicle had named and the actor still holds is noted', () => {
  const plan = planIdentityClears({
    fieldDefs: DEFS, fieldsData: { career: '' }, applied: { career: 'Soldier' }, items: [soldier], cleared: null,
  });
  assert.deepEqual(plan, { set: { career: [{ id: 'c1', name: 'Soldier' }] }, remove: [] });
});

test('null counts as cleared; an absent key says nothing', () => {
  const base = { fieldDefs: DEFS, applied: { career: 'Soldier' }, items: [soldier], cleared: null };
  assert.deepEqual(planIdentityClears({ ...base, fieldsData: { career: null } }).set, { career: [{ id: 'c1', name: 'Soldier' }] });
  assert.deepEqual(planIdentityClears({ ...base, fieldsData: {} }), { set: {}, remove: [] });
});

test('a pick Chronicle never named is not a clear (a field mapped later, a hero never pulled)', () => {
  for (const applied of [null, {}, { career: '' }]) {
    assert.deepEqual(planIdentityClears({ fieldDefs: DEFS, fieldsData: { career: '' }, applied, items: [soldier], cleared: null }), { set: {}, remove: [] });
  }
});

test('an empty pick with no item left drops the note; so does a pick Chronicle names again', () => {
  const cleared = { career: [{ id: 'c1', name: 'Soldier' }] };
  assert.deepEqual(planIdentityClears({ fieldDefs: DEFS, fieldsData: { career: '' }, applied: { career: 'Soldier' }, items: [], cleared }), { set: {}, remove: ['career'] });
  assert.deepEqual(planIdentityClears({ fieldDefs: DEFS, fieldsData: { career: 'Soldier' }, applied: { career: 'Soldier' }, items: [soldier], cleared }), { set: {}, remove: ['career'] });
});

test('an unchanged note is not rewritten', () => {
  const cleared = { career: [{ id: 'c1', name: 'Soldier' }] };
  assert.deepEqual(planIdentityClears({ fieldDefs: DEFS, fieldsData: { career: '' }, applied: { career: 'Soldier' }, items: [soldier], cleared }), { set: {}, remove: [] });
});

test('a field whose item type has a Foundry change waiting to push is left alone: the empty pick predates it', () => {
  const plan = planIdentityClears({
    fieldDefs: DEFS, fieldsData: { career: '' }, applied: { career: 'Soldier' }, items: [soldier], cleared: null, busyTypes: new Set(['career']),
  });
  assert.deepEqual(plan, { set: {}, remove: [] });
});

test('class stays Foundry-led and is never noted', () => {
  const plan = planIdentityClears({
    fieldDefs: DEFS, fieldsData: { class: '' }, applied: { class: 'Censor' }, items: [{ id: 'k', name: 'Censor', type: 'class' }], cleared: null,
  });
  assert.deepEqual(plan, { set: {}, remove: [] });
});

test('a joined field notes every item of its type', () => {
  const kits = [{ id: 'k1', name: 'Mountain', type: 'kit' }, { id: 'k2', name: 'Panther', type: 'kit' }];
  const plan = planIdentityClears({ fieldDefs: DEFS, fieldsData: { kit: ' ' }, applied: { kit: 'Mountain, Panther' }, items: kits, cleared: null });
  assert.deepEqual(plan.set, { kit: [{ id: 'k1', name: 'Mountain' }, { id: 'k2', name: 'Panther' }] });
});

test('the noted item, unchanged, holds its field; edited elsewhere it still holds', () => {
  const cleared = { career: [{ id: 'c1', name: 'Soldier' }] };
  assert.deepEqual([...heldClearedKeys({ fieldDefs: DEFS, items: [{ ...soldier, system: { notes: 'x' } }], cleared })], ['career']);
});

test('a swap, a rename, a second item or a removal releases the field', () => {
  const cleared = { career: [{ id: 'c1', name: 'Soldier' }] };
  const held = (items) => [...heldClearedKeys({ fieldDefs: DEFS, items, cleared })];
  assert.deepEqual(held([{ id: 'c2', name: 'Artisan', type: 'career' }]), [], 'swapped');
  assert.deepEqual(held([{ id: 'c1', name: 'Veteran', type: 'career' }]), [], 'renamed');
  assert.deepEqual(held([soldier, { id: 'c2', name: 'Artisan', type: 'career' }]), [], 'another added');
  assert.deepEqual(held([]), [], 'removed');
});

test('a push leaves out only the held field, and passes nothing else through changed', () => {
  const cleared = { career: [{ id: 'c1', name: 'Soldier' }] };
  const fields = { career: 'Soldier', ancestry: 'Dwarf', hp: 7 };
  assert.deepEqual(withoutClearedPicks({ fields, fieldDefs: DEFS, items: [soldier], cleared }), { ancestry: 'Dwarf', hp: 7 });
  assert.equal(withoutClearedPicks({ fields: null, fieldDefs: DEFS, items: [soldier], cleared }), null);
  assert.equal(withoutClearedPicks({ fields, fieldDefs: DEFS, items: [soldier], cleared: null }), fields);
});
