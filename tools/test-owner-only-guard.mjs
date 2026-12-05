#!/usr/bin/env node
/**
 * An owner-only character field (Draw Steel's backstory) is copied onto a
 * hero only while nobody but its owner and the GMs can observe the hero
 * (scripts/_owner-only-guard.mjs, scripts/adapters/generic-adapter.mjs).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { othersCanObserve, ownerOnlyFieldKeys, withoutKeys, playerOwnerIds } from '../scripts/_owner-only-guard.mjs';
import { createGenericAdapter } from '../scripts/adapters/generic-adapter.mjs';

const LEVELS = { NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3 };
const users = {
  gm: { isGM: true }, owner: { isGM: false }, other: { isGM: false },
};
const ctx = (ownerIds = ['owner']) => ({ users: { get: (id) => users[id] }, ownerIds: new Set(ownerIds), levels: LEVELS });

test('nobody else sees the hero: the owner and the GM only', () => {
  assert.equal(othersCanObserve({ default: 0, gm: 3, owner: 3 }, ctx()), false);
  assert.equal(othersCanObserve({ default: 0, owner: 3 }, ctx()), false);
  assert.equal(othersCanObserve({}, ctx()), false);
});

test('a default level of Limited or better lets everyone see it', () => {
  assert.equal(othersCanObserve({ default: 1 }, ctx()), true);
  assert.equal(othersCanObserve({ default: 2, owner: 3 }, ctx()), true);
});

test('another player with Limited, Observer or Owner counts, the owner and GMs do not', () => {
  for (const level of [1, 2, 3]) assert.equal(othersCanObserve({ default: 0, other: level }, ctx()), true, String(level));
  assert.equal(othersCanObserve({ default: 0, other: 0 }, ctx()), false);
  assert.equal(othersCanObserve({ default: 0, gm: 2 }, ctx()), false);
});

test('an owner that is not known makes every non-GM user another one; an unknown user counts', () => {
  assert.equal(othersCanObserve({ default: 0, owner: 3 }, ctx([])), true);
  assert.equal(othersCanObserve({ default: 0, ghost: 2 }, ctx()), true);
});

test('with no ownership to read, the hero counts as seen', () => {
  assert.equal(othersCanObserve(null, ctx()), true);
  assert.equal(othersCanObserve(undefined, ctx()), true);
});

test('the keys of mapped owner-only fields, and removing keys', () => {
  const keys = ownerOnlyFieldKeys([
    { key: 'backstory', owner_only: true, foundry_path: 'system.biography.value' },
    { key: 'wealth', foundry_path: 'system.hero.wealth' },
    { key: 'notes', owner_only: true },
  ]);
  assert.deepEqual([...keys], ['backstory']);
  assert.deepEqual(withoutKeys({ a: 1, b: 2 }, new Set(['a'])), { b: 2 });
  assert.equal(withoutKeys(null, new Set(['a'])), null);
});

const api = (fields) => ({ get: async () => ({ fields, preset_slug: 'x-hero', foundry_actor_type: 'hero' }) });
const FIELDS = [
  { key: 'backstory', owner_only: true, foundry_path: 'system.biography.value', type: 'text' },
  { key: 'wealth', foundry_path: 'system.hero.wealth', type: 'number' },
];
const entity = { name: 'Tyne', fields_data: { backstory: 'I did a murder.', wealth: '3' } };

test('the adapter writes an owner-only field by default and leaves it out on request', async () => {
  const adapter = await createGenericAdapter(api(FIELDS), 'x');
  assert.deepEqual([...adapter.ownerOnlyKeys], ['backstory']);
  assert.equal(adapter.fromChronicleFields(entity)['system.biography.value'], 'I did a murder.');
  const held = adapter.fromChronicleFields(entity, { skipOwnerOnly: true });
  assert.ok(!('system.biography.value' in held));
  assert.equal(held['system.hero.wealth'], 3);
});

// ── ActorSync: what a hero other players can see gets and sends ──────────
import { notes } from './_journal-test-env.mjs';
const { ActorSync } = await import('../scripts/actor-sync.mjs');

async function sync({ ownership, owner = 'owner' }) {
  const adapter = await createGenericAdapter(api(FIELDS), 'x');
  const s = Object.create(ActorSync.prototype);
  s._adapter = adapter;
  s._warnedOwnerOnly = new Set();
  s._layerEffects = () => [];
  s._syncManager = { getFoundryUserId: (id) => (id === 'cu-owner' ? owner : null) };
  globalThis.game.users = { get: (id) => users[id] };
  const actor = { id: 'a1', name: 'Tyne', ownership, getFlag: (_s, k) => (k === 'chronicleOwnerUserId' ? 'cu-owner' : undefined) };
  return { s, actor };
}

test('a hero only its owner can see keeps its owner-only fields in both directions', async () => {
  const { s, actor } = await sync({ ownership: { default: 0, owner: 3, gm: 3 } });
  assert.equal(s._ownerOnlyWithheld(actor).size, 0);
  assert.deepEqual(s._withoutLayered(actor, { backstory: 'x', wealth: 1 }), { backstory: 'x', wealth: 1 });
});

test('a hero another player can observe is not sent its owner-only text, and not given Chronicle\'s', async () => {
  const { s, actor } = await sync({ ownership: { default: 0, owner: 3, other: 2 } });
  assert.deepEqual([...s._ownerOnlyWithheld(actor)], ['backstory']);
  assert.deepEqual(s._withoutLayered(actor, { backstory: '', wealth: 1 }), { wealth: 1 });
});

test('the GM is told once per hero, and only when there is text to hold back', async () => {
  const { s, actor } = await sync({ ownership: { default: 1 } });
  const withheld = s._ownerOnlyWithheld(actor);
  const before = notes.warn.length;
  s._tellOwnerOnlyWithheld(actor, { fields_data: { backstory: '' } }, withheld);
  assert.equal(notes.warn.length, before);
  s._tellOwnerOnlyWithheld(actor, { fields_data: { backstory: 'I did a murder.' } }, withheld);
  s._tellOwnerOnlyWithheld(actor, { fields_data: { backstory: 'I did a murder.' } }, withheld);
  assert.equal(notes.warn.length, before + 1);
  assert.ok(!notes.warn.at(-1).includes('murder'));
});

test('player owners: listed owners, and everyone when the default is Owner', () => {
  const all = [{ id: 'gm', isGM: true }, { id: 'ana', isGM: false }, { id: 'bo', isGM: false }];
  assert.deepEqual([...playerOwnerIds({ default: 0, gm: 3, ana: 3, bo: 2 }, all, 3)], ['ana']);
  assert.deepEqual([...playerOwnerIds({ default: 3 }, all, 3)], ['ana', 'bo'], '"All Players: Owner" lists nobody by id');
  assert.deepEqual([...playerOwnerIds({ default: 3, bo: 1 }, all, 3)], ['ana'], 'a user listed lower than the default is not an owner');
  assert.deepEqual([...playerOwnerIds(null, all, 3)], []);
});
