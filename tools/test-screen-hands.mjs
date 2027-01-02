#!/usr/bin/env node
/** One raised hand in Chronicle and Foundry: who is told, and that the two never go round in a circle. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanHands, handFromChronicle, handsForChronicle } from '../scripts/_screen-hands.mjs';

const mappings = { 'm-ana': 'f-ana', 'm-tam': 'f-tam' };
const here = (up = [], present = ['f-ana']) => ({ mappings, isHere: (id) => present.includes(id), isUp: (id) => up.includes(id) });

test('a hand raised in Chronicle goes up here, and the echo of our own does nothing', () => {
  assert.deepEqual(handFromChronicle({ userId: 'm-ana', up: true }, here()), { act: 'raise', member: 'm-ana', user: 'f-ana', go: false });
  assert.equal(handFromChronicle({ userId: 'm-ana', up: true }, here(['f-ana'])), null);
  assert.equal(handFromChronicle({ userId: 'm-ana', up: false }, here()), null);
});

test('Go ahead in Chronicle reaches the player here', () => {
  assert.deepEqual(handFromChronicle({ userId: 'm-ana', up: false, go: true }, here(['f-ana'])), { act: 'lower', member: 'm-ana', user: 'f-ana', go: true });
});

test('a player who is only in Chronicle, or matched to nobody, is still shown to the Director', () => {
  assert.equal(handFromChronicle({ userId: 'm-tam', up: true }, here()).act, 'show');
  assert.equal(handFromChronicle({ userId: 'm-new', up: true }, here()).act, 'show');
  assert.equal(handFromChronicle({ userId: 'm-tam', up: false }, here()).act, 'hide');
});

test('a message that makes no sense is left alone', () => {
  for (const bad of [null, {}, { userId: '<b>', up: true }, { userId: 'm-ana', up: 'yes' }]) assert.equal(handFromChronicle(bad, here()), null);
});

test('Chronicle hears what changed here, with Go ahead only when it was just said', () => {
  const opts = { mappings, isHere: () => true, wentAt: (id) => (id === 'f-tam' ? 99_000 : 0), at: 100_000 };
  assert.deepEqual(handsForChronicle(new Set(['f-tam']), new Set(['f-ana']), opts), [
    { member: 'm-ana', up: true, go: false }, { member: 'm-tam', up: false, go: true },
  ]);
  assert.deepEqual(handsForChronicle(new Set(['f-ana']), new Set(['f-ana']), opts), []);
});

test('leaving the world is not lowering a hand, and an unmatched user is never sent', () => {
  const opts = { mappings, isHere: () => false, wentAt: () => 0, at: 1 };
  assert.deepEqual(handsForChronicle(new Set(['f-ana']), new Set(['f-guest']), opts), []);
});

test('Chronicle\'s list keeps only what the Director is shown', () => {
  assert.deepEqual(cleanHands({ hands: [{ userId: 'm-ana', name: 'Ana', hero: 'Quill', heroId: 'e1', at: '2027-01-02T00:00:00Z', portrait: '/media/x' }, { userId: 7 }] }),
    [{ member: 'm-ana', name: 'Quill', heroId: 'e1', at: Date.parse('2027-01-02T00:00:00Z') }]);
  assert.deepEqual(cleanHands(null), []);
});
