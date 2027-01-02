#!/usr/bin/env node
/**
 * The player's own screen: what is left to do on a turn, which triggered
 * abilities are offered, how far off the next turn is, and the rules search.
 *
 * Run: `node --test tools/test-screen-player.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  abilityRow, afterUse, answersTo, findRules, toggleUsed, turnGroups, turnStamp, turnsAway, usedIn, winded,
} from '../scripts/_screen-player.mjs';

const ab = (id, type, more = {}) => ({ id, name: id, type: 'ability', system: { type, category: '', ...more } });

test('abilities fall into the three parts of a turn, signature first and free strikes last', () => {
  const g = turnGroups([
    ab('strike', 'main', { category: 'freeStrike' }), ab('five', 'main', { category: 'heroic', resource: 5 }),
    ab('three', 'main', { category: 'heroic', resource: 3 }), ab('sig', 'main', { category: 'signature' }),
    ab('quick', 'freeManeuver'), ab('grab', 'maneuver'), ab('run', 'move'), ab('parry', 'triggered'),
    { id: 'rope', name: 'rope', type: 'treasure', system: {} },
  ]);
  assert.deepEqual(g.main.map((r) => r.id), ['sig', 'three', 'five', 'strike']);
  assert.deepEqual(g.maneuver.map((r) => r.id), ['grab', 'quick']);
  assert.deepEqual(g.move.map((r) => r.id), ['run']);
  assert.equal(g.maneuver[1].free, true);
});

test('a cost beyond what the hero holds is marked, counting a resource that may go below zero', () => {
  const five = ab('five', 'main', { resource: 5 });
  assert.equal(abilityRow(five, { value: 4 }).short, true);
  assert.equal(abilityRow(five, { value: 5 }).short, false);
  assert.equal(abilityRow(five, { value: 2, min: -3 }).short, false);
  assert.equal(abilityRow(ab('free', 'main'), { value: 0 }).short, false);
  assert.equal(abilityRow(five, null).short, false);
});

test('what was used lasts one turn and no longer', () => {
  const now = turnStamp({ combatId: 'c', round: 2, unitId: 'u', left: 0 });
  const s = afterUse(null, now, 'main');
  assert.deepEqual(usedIn(s, now), ['main']);
  assert.deepEqual(usedIn(s, turnStamp({ combatId: 'c', round: 3, unitId: 'u', left: 0 })), []);
  assert.deepEqual(usedIn(s, ''), []);
  assert.deepEqual(afterUse(s, now, 'freeManeuver').used, ['main'], 'a free maneuver spends nothing');
  assert.deepEqual(afterUse(s, now, 'triggered').used, ['main'], 'nor does a triggered action');
});

test('a second maneuver or move spends the main action', () => {
  let s = afterUse(null, 't', 'move');
  s = afterUse(s, 't', 'move');
  assert.deepEqual(usedIn(s, 't'), ['main', 'move']);
  assert.deepEqual(usedIn(toggleUsed(s, 't', 'main'), 't'), ['move']);
  assert.deepEqual(usedIn(toggleUsed(s, 't', 'nonsense'), 't'), ['main', 'move']);
});

test('how many turns until mine', () => {
  const order = [{ id: 'a', when: 'done' }, { id: 'b', when: 'now' }, { id: 'c', when: 'next' }, { id: 'me', when: 'later' }];
  assert.equal(turnsAway(order, 'c'), 1);
  assert.equal(turnsAway(order, 'me'), 2);
  assert.equal(turnsAway(order, 'a'), null);
  const waiting = [{ id: 'a', when: 'done' }, { id: 'b', when: 'done' }, { id: 'me', when: 'next' }, { id: 'c', when: 'later' }];
  assert.equal(turnsAway(waiting, 'me'), 1, 'nobody acting: turns already taken are not counted');
  assert.equal(turnsAway(waiting, 'c'), 2);
  assert.equal(turnsAway([], 'me'), null);
});

test('a triggered ability is offered only when its own words fit who was hurt', () => {
  const trig = (id, trigger, target, type = 'triggered') => ab(id, type, { trigger, target: { type: target } });
  const items = [
    trig('ally', '<p>An ally within distance takes damage.</p>', 'ally'),
    trig('either', 'The target takes damage.', 'selfOrAlly'),
    trig('dealt', 'A creature deals damage to the target.', 'ally'),
    trig('own', 'You take damage.', 'self'),
    trig('damages', 'Another creature damages you.', 'self'),
    trig('targets', 'Another creature targets you with a strike.', 'self'),
    trig('deals', 'The target deals damage to another creature.', 'ally'),
    trig('foe', 'The target deals damage to an ally.', 'enemy'),
    trig('foehurt', 'An ally deals rolled damage to the target.', 'enemy'),
    trig('turn', 'Another hero ends their turn.', 'self', 'freeTriggered'),
    ab('main', 'main', { trigger: 'an ally takes damage' }),
  ];
  assert.deepEqual(answersTo(items, { self: false }).map((a) => a.id), ['ally', 'either', 'dealt', 'foe']);
  assert.deepEqual(answersTo(items, { self: true }).map((a) => a.id), ['either', 'own', 'damages', 'targets']);
  assert.equal(answersTo(items)[0].trigger, 'An ally within distance takes damage.');
});

test('the rules search puts names first, and shows the rules in play before anything is typed', () => {
  const g = [
    { slug: 'grabbed', name: 'Grabbed', summary: 'Held.', description: '' },
    { slug: 'prone', name: 'Prone', summary: 'Flat on the ground.', description: 'A grabbed creature may also be prone.' },
  ];
  assert.deepEqual(findRules(g, 'grab').map((e) => e.slug), ['grabbed', 'prone']);
  assert.deepEqual(findRules(g, '', ['prone', 'gone']).map((e) => e.slug), ['prone']);
  assert.deepEqual(findRules(null, 'x'), []);
});

test('winded is half Stamina or less, above zero', () => {
  assert.equal(winded({ value: 25, max: 51 }), true);
  assert.equal(winded({ value: 26, max: 51 }), false);
  assert.equal(winded({ value: 0, max: 51 }), false);
});
