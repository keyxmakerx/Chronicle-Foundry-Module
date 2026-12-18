#!/usr/bin/env node
/**
 * A practice fight's sheet changes are not pushed to Chronicle: only actors
 * in a started practice fight are held back.
 *
 * Run: `node --test tools/test-fight-practice.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { inPracticeFight } from '../scripts/_fight-practice.mjs';

const actor = (id) => ({ id });
const combat = (practice, started, actors) => ({
  started,
  getFlag: (scope, key) => (scope === 'chronicle-sync' && key === 'fight' ? { practice } : undefined),
  combatants: actors.map((a) => ({ actor: a, actorId: a.id })),
});

test('a hero in a started practice fight is held back', () => {
  const tyne = actor('t');
  assert.equal(inPracticeFight(tyne, [combat(true, true, [tyne])], 'chronicle-sync'), true);
});

test('a real fight, an unstarted practice, or someone not in it is not', () => {
  const tyne = actor('t');
  const orrin = actor('o');
  assert.equal(inPracticeFight(tyne, [combat(false, true, [tyne])], 'chronicle-sync'), false);
  assert.equal(inPracticeFight(tyne, [combat(true, false, [tyne])], 'chronicle-sync'), false);
  assert.equal(inPracticeFight(orrin, [combat(true, true, [tyne])], 'chronicle-sync'), false);
  assert.equal(inPracticeFight(null, [combat(true, true, [tyne])], 'chronicle-sync'), false);
  assert.equal(inPracticeFight(tyne, [], 'chronicle-sync'), false);
});

test('a practice fight is known by its flag, and its chat by its mark', async () => {
  const { isPractice, practiceMessage } = await import('../scripts/_fight-practice.mjs');
  assert.equal(isPractice(combat(true, false, []), 'chronicle-sync'), true);
  assert.equal(isPractice(combat(false, true, []), 'chronicle-sync'), false);
  // What players are shown counts a practice set up but not begun.
  const tyne = actor('t');
  assert.equal(inPracticeFight(tyne, [combat(true, false, [tyne])], 'chronicle-sync', { setUp: true }), true);
  assert.equal(practiceMessage({ flags: { 'chronicle-sync': { practice: true } } }, 'chronicle-sync'), true);
  assert.equal(practiceMessage({ flags: {} }, 'chronicle-sync'), false);
});
