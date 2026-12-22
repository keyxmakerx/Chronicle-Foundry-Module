#!/usr/bin/env node
/**
 * Montages on the Foundry table: the book's outcome table and limits, how a
 * montage ends, whose turn it is, that a roll counts once and only for the
 * test it was asked for, and the road the party walks.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  bookLimits, chronicleRoll, cleanText, endingOf, isMontage, isMontageMessage, justWorks, landRoll, newMontage, outcomeOf,
  propose, resultFor, roadPoints, sendBack, setTest, skipTurn, turnIds, victoriesFor,
} from '../scripts/_montage.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const HEROES = ['orrin', 'peistos', 'jade', 'tyne'].map((id) => ({ actorId: id, name: id, img: '' }));
const TEST = { id: 't1', name: 'Cross the dunes', needed: 0, limit: 0, version: 1, results: [] };
const start = (over = {}) => newMontage({ level: 'moderate', start: 'say', look: 'bar', rounds: 2, heroes: HEROES, ...over }, TEST);

test('a test the Director typed as a "Montage" is one', () => {
  for (const kind of ['montage', 'Montage', ' MONTAGE ']) assert.ok(isMontage({ kind }), kind);
  for (const kind of ['Chase', 'montage test', '', null]) assert.ok(!isMontage({ kind }), String(kind));
  assert.ok(!isMontage(null));
});

test('the outcome table follows the book', () => {
  const rows = [
    ['easy', 1, 'successConsequence', true], ['easy', 2, 'success', true], ['easy', 3, 'successReward', true],
    ['medium', 1, 'failure', false], ['medium', 2, 'successConsequence', true], ['medium', 3, 'success', true],
    ['hard', 1, 'failureConsequence', false], ['hard', 2, 'failure', false], ['hard', 3, 'success', true],
  ];
  for (const [difficulty, product, outcome, ok] of rows) {
    assert.deepEqual(outcomeOf({ difficulty, product }), { outcome, ok }, `${difficulty} tier ${product}`);
  }
  assert.deepEqual(outcomeOf({ difficulty: 'hard', product: 1, critical: true }), { outcome: 'successReward', ok: true });
  assert.equal(outcomeOf({ difficulty: 'tricky', product: 2 }), null);
  assert.equal(outcomeOf({ difficulty: 'easy', product: 4 }), null);
});

test('limits shrink and grow with the party, never below 2', () => {
  assert.deepEqual(bookLimits('moderate', 5), { needed: 6, limit: 4 });
  assert.deepEqual(bookLimits('moderate', 4), { needed: 5, limit: 3 });
  assert.deepEqual(bookLimits('easy', 3), { needed: 3, limit: 3 });
  assert.deepEqual(bookLimits('hard', 2), { needed: 4, limit: 2 });
  assert.deepEqual(bookLimits('hard', 7), { needed: 9, limit: 5 });
  assert.equal(victoriesFor('hard', 'total'), 2);
  assert.equal(victoriesFor('easy', 'partial'), 0);
  assert.equal(victoriesFor('moderate', 'partial'), 1);
  assert.equal(victoriesFor('hard', 'failure'), 0);
});

test('endings: success limit, failure limit, time', () => {
  assert.equal(endingOf({ succ: 5, fail: 2, needed: 5, limit: 3 }), 'total');
  assert.equal(endingOf({ succ: 4, fail: 3, needed: 5, limit: 3 }), 'failure');
  assert.equal(endingOf({ succ: 4, fail: 2, needed: 6, limit: 3 }, true), 'partial');
  assert.equal(endingOf({ succ: 3, fail: 2, needed: 6, limit: 3 }, true), 'failure');
  assert.equal(endingOf({ succ: 3, fail: 2, needed: 6, limit: 3 }), null);
});

test('a test without totals takes the book limits; one with totals keeps them', () => {
  const s = start();
  assert.equal(s.needed, 5);
  assert.equal(s.limit, 3);
  const own = newMontage({ heroes: HEROES, look: 'bar' }, { ...TEST, needed: 7, limit: 2, successes: 1 });
  assert.equal(own.needed, 7);
  assert.equal(own.succ, 1);
  assert.equal(newMontage({ heroes: HEROES, look: 'road' }, TEST).look, 'bar', 'no road given falls back to the bar');
});

test('"say": one hero at a time, the Director sets how hard, the roll counts once', () => {
  let s = start();
  assert.deepEqual(turnIds(s), ['orrin']);
  assert.equal(propose(s, 'peistos', { idea: 'x', chr: 'might' }), null, 'not their turn');
  assert.equal(propose(s, 'orrin', { idea: 'x', chr: 'luck' }), null, 'no such characteristic');
  s = propose(s, 'orrin', { idea: 'Lead the party\u0000 over the dunes', chr: 'reason' });
  assert.equal(s.pend.orrin.idea, 'Lead the party over the dunes');
  assert.equal(s.pend.orrin.stage, 'propose');
  s = setTest(s, 'orrin', { diff: 'medium' });
  const key = s.pend.orrin.key;
  assert.equal(landRoll(s, 'orrin', { key: 'old', product: 3, total: 18 }), null, 'a stale key does not count');
  const r = landRoll(s, 'orrin', { key, product: 2, total: 13 });
  assert.equal(r.outcome.outcome, 'successConsequence');
  s = r.state;
  assert.equal(s.succ, 1);
  assert.equal(s.acted.orrin, 'ok');
  assert.equal(landRoll(s, 'orrin', { key, product: 3, total: 18 }), null, 'the same roll cannot count twice');
  assert.deepEqual(turnIds(s), ['peistos']);
});

test('"ask": only the Director starts a turn; "all": everyone still to act', () => {
  let s = start({ start: 'ask' });
  assert.deepEqual(turnIds(s), []);
  assert.equal(propose(s, 'orrin', { idea: 'x', chr: 'might' }), null);
  s = setTest(s, 'tyne', { chr: 'intuition', diff: 'easy', idea: 'Read the wind' });
  assert.deepEqual(turnIds(s), ['tyne']);
  let a = start({ start: 'all' });
  a = propose(a, 'jade', { idea: 'Scout', chr: 'agility' });
  a = propose(a, 'tyne', { idea: 'Wind', chr: 'intuition' });
  assert.deepEqual(turnIds(a), ['orrin', 'peistos', 'jade', 'tyne']);
  a = sendBack(a, 'jade');
  assert.equal(a.pend.jade, undefined);
});

test('rounds roll over, time runs out, limits end it', () => {
  let s = start({ start: 'all' });
  const play = (st, id, product) => {
    st = setTest(st, id, { chr: 'might', diff: 'medium' });
    return landRoll(st, id, { key: st.pend[id].key, product, total: 10 }).state;
  };
  s = play(s, 'orrin', 3);
  s = play(s, 'peistos', 1);
  s = skipTurn(s, 'jade', 'help');
  s = justWorks(propose(s, 'tyne', { idea: 'Sandshoes', chr: 'reason' }), 'tyne');
  assert.equal(s.round, 2);
  assert.deepEqual(s.acted, {});
  assert.equal(s.succ, 2);
  s = play(s, 'orrin', 1);
  s = play(s, 'peistos', 1);
  assert.equal(s.ended.kind, 'failure', '3 failures hit the limit');
  assert.equal(s.ended.victories, 0);
  assert.deepEqual(s.pend, {});
  assert.equal(setTest(s, 'jade', { chr: 'might', diff: 'easy' }), null, 'nothing more after the end');

  let t = start({ start: 'all', rounds: 1 });
  t = play(t, 'orrin', 3); t = play(t, 'peistos', 3); t = play(t, 'jade', 3);
  t = skipTurn(t, 'tyne', 'none');
  assert.equal(t.ended.kind, 'partial', 'time ran out 3 to 0');
});

test('the Chronicle result for an ending', () => {
  const results = [{ id: 'win', label: 'Total success', on: 'successes' }, { id: 'part', label: 'Partial success' }, { id: 'lose', label: 'Total failure', on: 'failures' }];
  assert.equal(resultFor(results, 'total'), 'win');
  assert.equal(resultFor(results, 'partial'), 'part');
  assert.equal(resultFor(results, 'failure'), 'lose');
  assert.equal(resultFor([{ id: 'a', label: 'We made it' }], 'partial'), null);
});

test('the road: start, one point per success, a bow', () => {
  const pts = roadPoints({ from: { x: 0, y: 0 }, to: { x: 1000, y: 0 } }, 5);
  assert.equal(pts.length, 6);
  assert.deepEqual(pts[0], { x: 0, y: 0 });
  assert.ok(Math.abs(pts[5].x - 1000) < 1e-9 && Math.abs(pts[5].y) < 1e-9);
  assert.ok(Math.abs(pts[2].y) > 10, 'bows away from the straight line');
  assert.deepEqual(roadPoints(null, 5), []);
});

test('text and messages are cleaned', () => {
  assert.equal(cleanText(`a\n\tb${'x'.repeat(300)}`).length, 160);
  assert.equal(cleanText(42), '');
  assert.equal(isMontageMessage({ type: 'montage:propose', sceneId: 's', actorId: 'a' }), true);
  assert.equal(isMontageMessage({ type: 'decks:ask', sceneId: 's', actorId: 'a' }), false);
  assert.equal(isMontageMessage({ type: 'montage:propose' }), false);
  const r = chronicleRoll('Orrin', { idea: 'Lead', total: 140 }, { diff: 'Medium', chr: 'Reason', outcome: 'Success' });
  assert.deepEqual(r, { hero: 'Orrin', what: 'Medium Reason · Lead', total: 99, result: 'Success' });
});

test('wiring: the module registers montages and the GM tool', () => {
  assert.match(read('scripts/module.mjs'), /registerMontage\(/);
  assert.match(read('scripts/_scene-controls.mjs'), /montage/);
  const lang = JSON.parse(read('lang/en.json'));
  assert.ok(lang.CHRONICLE.Montage?.Form?.Title, 'strings live under CHRONICLE.Montage');
});

test('wiring: rolls go through the system so the montage tag reaches the message', () => {
  const src = read('scripts/montage.mjs');
  // The actor's own rollCharacteristic passes only two arguments on, dropping the tag.
  assert.match(src, /actor\.system\.rollCharacteristic\(p\.chr,/);
  assert.doesNotMatch(src, /\bactor\.rollCharacteristic\(/);
  assert.match(src, /out\?\.truncated/);
  // Chronicle and chat hear about a turn only after the scene saved it.
  assert.doesNotMatch(src, /if \(next\) afterTurn\(/);
  assert.match(src, /M\.turnIds\(s\)\.includes\(data\.actorId\)/);
  assert.match(src, /if \(!Number\.isInteger\(version\)\) throw/);
  // Parts redraw only when they change, so motion plays once and focus stays put.
  assert.match(src, /if \(el\.dataset\.html === html\) return;/);
  assert.doesNotMatch(src, /root\.innerHTML =/);
  assert.match(read('styles/montage.css'), /html\[data-cs-motion="off"\]/);
  assert.match(src, /if \(!Number\.isInteger\(version\)\) throw/);
});
