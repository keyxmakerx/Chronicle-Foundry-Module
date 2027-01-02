#!/usr/bin/env node
/** Pins the respite's rules (scripts/_respite.mjs). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as R from '../scripts/_respite.mjs';

const heroes = [{ id: 'a', name: 'Tyne' }, { id: 'b', name: 'Orrin' }];
const start = (over = {}) => R.newRespite({ look: 'camp', activities: true, offers: 'Keep watch\n\nTalk to the elder', when: '3 Harvest', ...over }, heroes, (id) => (id === 'a' ? { id: 'actorA', img: 'a.webp' } : null));

test('a respite holds the party, and offers only with activities on', () => {
  const s = start();
  assert.deepEqual(s.offers, ['Keep watch', 'Talk to the elder']);
  assert.deepEqual(s.heroes[1], { id: 'b', name: 'Orrin', actorId: '', img: '' }, 'a hero with no actor here still has a seat');
  assert.deepEqual(start({ activities: false }).offers, []);
  assert.equal(start({ look: 'moon' }).look, 'camp');
  assert.ok(R.usable(s));
  assert.ok(!R.usable({ v: 1 }) && !R.usable(null), 'an ended respite draws nothing');
});

test('a choice stands only for a hero who is there, while the fire burns', () => {
  const s = start();
  assert.deepEqual(R.pick(s, 'a', { kind: 'own', words: '  walk the ridge ' }).picks.a, { kind: 'own', words: 'walk the ridge' });
  assert.deepEqual(R.pick(s, 'a', { kind: 'offer', offer: 1, words: 'something else' }).picks.a, { kind: 'offer', words: 'Talk to the elder' });
  assert.deepEqual(R.pick(s, 'b', { kind: 'rest', words: 'x' }).picks.b, { kind: 'rest', words: '' });
  for (const bad of [{ kind: 'offer', offer: 9 }, { kind: 'offer', offer: '0' }, { kind: 'own', words: ' ' }, { kind: 'gm' }, {}]) assert.equal(R.pick(s, 'a', bad), null);
  assert.equal(R.pick(s, 'zz', { kind: 'rest' }), null);
  assert.equal(R.pick(start({ activities: false }), 'a', { kind: 'rest' }), null);
  assert.equal(R.pick({ ...s, phase: 'dawn' }, 'a', { kind: 'rest' }), null);
  assert.equal(R.pick(s, 'a', { kind: 'own', words: 'x'.repeat(999) }).picks.a.words.length <= R.MAX_WORDS, true);
});

test('dawn keeps the Director\'s words and comes once', () => {
  const d = R.dawn(R.pick(start(), 'a', { kind: 'rest' }), { when: '4 Harvest', line: 'Smoke in the east', done: { a: 'Slept', zz: 'no' }, rest: { full: [], bank: null } });
  assert.equal(d.phase, 'dawn');
  assert.deepEqual(d.done, { a: 'Slept', b: '' });
  assert.equal(R.dawn(d, {}), null);
});

test('a respite called off is not taken, and an unclear answer keeps its mark', () => {
  const s = R.taking(start(), true);
  assert.equal(s.taking, true);
  assert.equal(R.pick(s, 'a', { kind: 'rest' }).taking, true);
  assert.equal(R.dawn(s, {}).taking, false);
  assert.equal(R.taking({ v: 1 }, true), null);
  assert.deepEqual([400, 404, 409, 500, 502, 504, undefined, 0].map(R.surelyNotTaken), [true, true, true, false, false, false, false, false]);
  assert.equal(R.newRespite({}, Array.from({ length: 20 }, (_, i) => ({ id: `h${i}`, name: 'H' })), () => null).heroes.length, 20, 'nobody is left out');
});

test('what the rest gave names no hero\'s own numbers', () => {
  const same = R.restGave([{ changes: ['Stamina 12→34', 'Recoveries full', '3 Victories → XP 17'] }, { changes: ['Stamina 5→40', '3 Victories → XP 9'] }]);
  assert.deepEqual(same, { full: ['Stamina', 'Recoveries'], bank: { n: 3, from: 'Victories', into: 'XP' } });
  assert.doesNotMatch(JSON.stringify(same), /12|34|40|17/);
  assert.equal(R.restGave([{ changes: ['3 Victories → XP 17'] }, { changes: ['1 Victories → XP 9'] }]).bank.n, 0);
  assert.equal(R.restGave([{ changes: ['3 Victories → XP 17'] }, { changes: [] }]).bank.n, 0);
  assert.deepEqual(R.restGave(undefined), { full: [], bank: null });
});

test('only a hero\'s own open projects are offered', () => {
  const view = { projects: [
    { characterId: 'a', status: 'active', name: 'Healing draught', points: 21, goal: 30 },
    { characterId: 'b', status: 'active', name: 'Orrin\'s' }, { characterId: 'a', status: 'done', name: 'Old' }] };
  assert.deepEqual(R.openProjects(view, 'a'), [{ name: 'Healing draught', points: 21, goal: 30 }]);
  assert.deepEqual(R.openProjects(null, 'a'), []);
});

test('the asker is the socket\'s sender, only the active GM answers, and a respite is never resent', () => {
  const src = readFileSync(new URL('../scripts/respite.mjs', import.meta.url), 'utf8');
  assert.match(src, /function onSocket\(data, senderId\) \{\s*if \(data\?\.type !== R\.RESPITE_PICK \|\| !isActiveGM\(\)\) return;\s*const user = game\.users\.get\(senderId\)/);
  assert.doesNotMatch(src, /data\.(user|sender)/i);
  assert.doesNotMatch(src, /queueForRetry/);
  assert.match(src, /'Errors\.Unsure'/);
});
