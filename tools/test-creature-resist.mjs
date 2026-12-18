#!/usr/bin/env node
/**
 * A creature page's immunities, weaknesses and movement text as the Draw Steel
 * NPC's damage and movement values; only what sync wrote is ever taken back.
 *
 * Run: `node --test tools/test-creature-resist.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDamageList, parseMovement, planCreatureResist } from '../scripts/_creature-resist.mjs';

test('damage text reads into type keys, either order, any case', () => {
  assert.deepEqual(parseDamageList('Corruption 3, poison 3').values, { corruption: 3, poison: 3 });
  assert.deepEqual(parseDamageList('5 Fire; holy 2 and cold 1').values, { fire: 5, holy: 2, cold: 1 });
  assert.deepEqual(parseDamageList('All 2').values, { all: 2 });
  assert.deepEqual(parseDamageList('fire 2, fire 5').values, { fire: 5 });
});

test('unknown words, missing or zero numbers are skipped, never thrown', () => {
  const out = parseDamageList('Radiant 3, fire, cold 0, psychic 4');
  assert.deepEqual(out.values, { psychic: 4 });
  assert.deepEqual(out.skipped, ['Radiant 3', 'fire', 'cold 0']);
  assert.deepEqual(parseDamageList(null).values, {});
  assert.deepEqual(parseDamageList({ a: 1 }).values, {});
  assert.deepEqual(parseDamageList('lightning 2', ['fire']).values, {});
});

test('movement text gives speed keys and hover', () => {
  assert.deepEqual(parseMovement('Climb, hover, teleport'), { types: ['climb', 'teleport'], hover: true, skipped: [] });
  assert.deepEqual(parseMovement('fly 8, Flying carpet, fly').types, ['fly']);
  assert.deepEqual(parseMovement('fly 8, glide').skipped, ['glide']);
  assert.deepEqual(parseMovement(undefined), { types: [], hover: false, skipped: [] });
});

const cur = (o = {}) => ({ immunities: {}, weaknesses: {}, types: ['walk'], hover: false, ...o });

test('named values are written only where they differ, and recorded', () => {
  const page = { immunities: 'Corruption 3, poison 3', weaknesses: 'Holy 5', movement: 'Climb, hover' };
  const first = planCreatureResist({ page, current: cur({ immunities: { poison: 3 } }) });
  assert.deepEqual(first.changes, {
    'system.damage.immunities.corruption': 3,
    'system.damage.weaknesses.holy': 5,
    'system.movement.types': ['walk', 'climb'],
    'system.movement.hover': true,
  });
  assert.deepEqual(JSON.parse(first.record), {
    immunities: { corruption: 3 }, weaknesses: { holy: 5 }, types: ['climb'], hover: true,
  }, 'poison 3 was already on the actor, so it is not sync\'s');
  const again = planCreatureResist({
    page, record: first.record,
    current: cur({ immunities: { corruption: 3, poison: 3 }, weaknesses: { holy: 5 }, types: ['walk', 'climb'], hover: true }),
  });
  assert.deepEqual(again.changes, {});
  assert.equal(again.record, first.record);
  const dropped = planCreatureResist({
    page: { immunities: '' }, record: first.record,
    current: cur({ immunities: { corruption: 3, poison: 3 } }),
  });
  assert.deepEqual(dropped.changes, { 'system.damage.immunities.corruption': 0 }, 'the poison the actor held before stays');
});

test('an emptied field clears what sync wrote, never the GM\'s own', () => {
  const record = JSON.stringify({ immunities: { fire: 3, cold: 2 }, types: ['fly'], hover: true });
  const out = planCreatureResist({
    page: { immunities: '', movement: '' }, record,
    current: cur({ immunities: { fire: 3, cold: 9, poison: 4 }, types: ['walk', 'burrow', 'fly'], hover: true }),
  });
  assert.deepEqual(out.changes, {
    'system.damage.immunities.fire': 0,
    'system.movement.types': ['walk', 'burrow'],
    'system.movement.hover': false,
  });
  assert.equal(out.record, '{}');
  // Hover the GM set themselves stays.
  assert.deepEqual(planCreatureResist({ page: {}, record: '{}', current: cur({ hover: true, types: ['walk', 'fly'] }) }).changes, {});
});

test('a type the GM already had is not taken back later', () => {
  const first = planCreatureResist({ page: { movement: 'fly' }, current: cur({ types: ['walk', 'fly'] }) });
  assert.deepEqual(first.changes, {});
  assert.equal(first.record, '{}');
});

test('hidden page fields and unreadable records are ignored safely', () => {
  const out = planCreatureResist({ page: { immunities: 'fire 3' }, current: cur(), hidden: new Set(['immunities']), record: 'not json' });
  assert.deepEqual(out.changes, {});
  assert.deepEqual(planCreatureResist({ current: {} }).changes, {});
});
