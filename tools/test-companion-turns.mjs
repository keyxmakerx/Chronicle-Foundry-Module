#!/usr/bin/env node
/**
 * A companion shares its hero's turn: the plan groups an ungrouped pet with
 * its hero and never moves what the GM grouped by hand.
 *
 * Run: `node --test tools/test-companion-turns.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { companionTurnPlan } from '../scripts/_companion-turns.mjs';

const pets = [{ petActorId: 'wolf', heroActorId: 'ana' }];

test('an ungrouped hero and pet get a new group, hero first', () => {
  const plan = companionTurnPlan({
    combatants: [{ id: 'c2', actorId: 'wolf', groupId: null }, { id: 'c1', actorId: 'ana', groupId: null }],
    pets,
  });
  assert.deepEqual(plan, [{ heroActorId: 'ana', groupId: null, combatantIds: ['c1', 'c2'] }]);
});

test("the pet joins the hero's ordinary group", () => {
  const plan = companionTurnPlan({
    combatants: [{ id: 'c1', actorId: 'ana', groupId: 'g1' }, { id: 'c2', actorId: 'wolf', groupId: null }],
    groups: [{ id: 'g1', type: 'base' }],
    pets,
  });
  assert.deepEqual(plan, [{ heroActorId: 'ana', groupId: 'g1', combatantIds: ['c2'] }]);
});

test('a pet the GM already grouped stays put', () => {
  const plan = companionTurnPlan({
    combatants: [{ id: 'c1', actorId: 'ana', groupId: null }, { id: 'c2', actorId: 'wolf', groupId: 'g9' }],
    groups: [{ id: 'g9', type: 'base' }],
    pets,
  });
  assert.deepEqual(plan, []);
});

test('a hero in a squad is left alone', () => {
  const plan = companionTurnPlan({
    combatants: [{ id: 'c1', actorId: 'ana', groupId: 's1' }, { id: 'c2', actorId: 'wolf', groupId: null }],
    groups: [{ id: 's1', type: 'squad' }],
    pets,
  });
  assert.deepEqual(plan, []);
});

test('no hero in the fight, no group', () => {
  assert.deepEqual(companionTurnPlan({ combatants: [{ id: 'c2', actorId: 'wolf', groupId: null }], pets }), []);
});

test('two pets of one hero share one new group', () => {
  const plan = companionTurnPlan({
    combatants: [
      { id: 'c1', actorId: 'ana', groupId: null },
      { id: 'c2', actorId: 'wolf', groupId: null },
      { id: 'c3', actorId: 'hawk', groupId: null },
    ],
    pets: [...pets, { petActorId: 'hawk', heroActorId: 'ana' }],
  });
  assert.deepEqual(plan, [{ heroActorId: 'ana', groupId: null, combatantIds: ['c1', 'c2', 'c3'] }]);
});

test('a pet that is its own hero, or a missing id, is ignored', () => {
  const combatants = [{ id: 'c1', actorId: 'ana', groupId: null }];
  assert.deepEqual(companionTurnPlan({ combatants, pets: [{ petActorId: 'ana', heroActorId: 'ana' }] }), []);
  assert.deepEqual(companionTurnPlan({ combatants, pets: [{ petActorId: null, heroActorId: 'ana' }] }), []);
});
