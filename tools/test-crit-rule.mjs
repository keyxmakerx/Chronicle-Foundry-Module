#!/usr/bin/env node
/**
 * Draw Steel's critical hit (scripts/_crit-rule.mjs): only a main action's
 * natural 19 or 20 crits, a strained talent's ability can crit lower, and
 * the relay tags a main-action ability roll for Chronicle.
 *
 * Run: node --test tools/test-crit-rule.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  critNote, critTagsFor, critVerdict, dieVerdicts, loweredThresholdIn, naturalOf,
} from '../scripts/_crit-rule.mjs';
import { postBodies } from '../scripts/_roll-relay.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

const SPIKE = '<p>Strained: The ability roll scores a critical hit on a natural 17 or higher.</p>';
const v = (natural, o = {}) => critVerdict({ rollType: 'ability', criticalThreshold: 19, actionType: 'main', natural, ...o });

test('a main action crits on a natural 19 or 20 and not on 18', () => {
  assert.deepEqual(v(19), { critical: true, threshold: 19 });
  assert.equal(v(20).critical, true);
  assert.equal(v(18).critical, false);
});

test('maneuvers, tests and other actions never crit, even on a natural 20', () => {
  assert.equal(v(20, { actionType: 'maneuver' }).critical, false);
  assert.equal(v(20, { actionType: 'triggered' }).critical, false);
  assert.equal(v(20, { rollType: 'test' }).critical, false);
  assert.equal(v(20, { rollType: 'project' }).critical, false);
  assert.equal(v(20, { actionType: undefined }).critical, false, 'an ability that can\'t be read');
  assert.equal(v(20, { actionType: 'action' }).critical, true, 'the old name for a main action');
});

test('a strained talent\'s Resonant Mind Spike crits on 17; unstrained does not', () => {
  assert.deepEqual(v(17, { abilityText: SPIKE, strained: true }), { critical: true, threshold: 17 });
  assert.equal(v(16, { abilityText: SPIKE, strained: true }).critical, false);
  assert.equal(v(17, { abilityText: SPIKE, strained: false }).critical, false);
  assert.equal(v(17, { abilityText: '', strained: true }).critical, false);
  assert.equal(loweredThresholdIn(SPIKE), 17);
  assert.equal(loweredThresholdIn('no such clause'), null);
});

test('the threshold follows the roll\'s own number and never drops below 2', () => {
  assert.equal(v(18, { criticalThreshold: 18 }).critical, true);
  assert.equal(critVerdict({ rollType: 'ability', actionType: 'main', natural: 19 }).threshold, 19, 'no number on the roll means 19');
  assert.equal(v(5, { abilityText: 'critical hit on a natural 0 or higher', strained: true }).threshold, 2);
});

test('nothing readable is not a critical', () => {
  assert.equal(critVerdict().critical, false);
  assert.equal(v(null).critical, false);
});

test('the natural total reads a Roll or its JSON, active dice only', () => {
  const die = { faces: 10, results: [{ result: 9, active: true }, { result: 10, active: true }, { result: 3, active: false, discarded: true }] };
  assert.equal(naturalOf({ dice: [die] }), 19);
  assert.equal(naturalOf({ terms: [{ class: 'NumericTerm', number: 2 }, die] }), 19);
  assert.equal(naturalOf({}), null);
});

test('3D dice: the two d10 of a critical roll are succ, every other die is not', () => {
  const rolls = [
    { terms: [{ faces: 10, results: [{ result: 9, active: true }, { result: 10, active: true }] }, { faces: 6, results: [{ result: 4, active: true }] }] },
    { terms: [{ faces: 10, results: [{ result: 1, active: true }, { result: 2, active: true }] }] },
  ];
  assert.deepEqual(dieVerdicts(rolls, (r) => r === rolls[0]), ['succ', 'succ', '', '', '']);
  assert.deepEqual(dieVerdicts(rolls, () => { throw new Error('x'); }), ['', '', '', '', '']);
  assert.deepEqual(dieVerdicts(null, () => true), []);
});

const roll = (type, ability) => ({
  formula: '2d10 + 2', total: 21, options: { type, ability },
  dice: [{ faces: 10, results: [{ result: 9, active: true }, { result: 10, active: true }] }],
});
const msg = (r) => ({ id: 'm1', author: { id: 'u1' }, speaker: { alias: 'Kara' }, flavor: 'Strike', whisper: [], blind: false, rolls: [r] });
const ctx = (types) => ({ isGM: () => false, foundryUserId: 'u1', abilityTypeOf: (u) => types[u] });

test('the relay tags only a main-action ability roll', () => {
  const types = { 'Item.a': 'main', 'Item.b': 'maneuver' };
  assert.deepEqual(postBodies(msg(roll('ability', 'Item.a')), ctx(types))[0].critTags, ['main-action']);
  assert.equal('critTags' in postBodies(msg(roll('ability', 'Item.b')), ctx(types))[0], false);
  assert.equal('critTags' in postBodies(msg(roll('test', 'Item.a')), ctx(types))[0], false);
  assert.equal('critTags' in postBodies(msg(roll('ability', 'Item.a')), { isGM: () => false, foundryUserId: 'u1' })[0], false, 'no ability lookup, no tag');
  assert.equal(critTagsFor(roll('ability', 'Item.a'), () => { throw new Error('x'); }), undefined);
});

test('the note says who acts, and leads with the lowered number', () => {
  const t = (k, d) => ({ 'CHRONICLE.Crit.Note': `Critical hit. ${d?.name} takes another main action now.`, 'CHRONICLE.Crit.Lowered': `Critical hit on ${d?.n}.` }[k]);
  assert.equal(critNote({ threshold: 19 }, 'Kara', t), 'Critical hit. Kara takes another main action now.');
  assert.equal(critNote({ threshold: 17 }, 'Kara', t), 'Critical hit on 17. Critical hit. Kara takes another main action now.');
});

test('the wiring: dice, hit feel, relay and the chat note all ask the same rule', () => {
  assert.match(read('scripts/chronicle-dice.mjs'), /messageDieVerdicts/);
  assert.match(read('scripts/hit-feel.mjs'), /isCriticalRoll/);
  assert.match(read('scripts/roll-relay.mjs'), /abilityTypeOf: abilityActionType/);
  assert.match(read('scripts/module.mjs'), /registerCritNote\(\)/);
  const lang = JSON.parse(read('lang/en.json')).CHRONICLE.Crit;
  assert.ok(lang.Note.includes('{name}') && lang.Lowered.includes('{n}'));
  assert.doesNotMatch(read('scripts/crit-rule.mjs'), /isCritical\b(?!Roll)/);
});
