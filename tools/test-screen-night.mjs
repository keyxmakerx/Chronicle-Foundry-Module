#!/usr/bin/env node
/** Pins the evening panel's sums (scripts/_screen-night.mjs). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { askedNext, askedNow, layAcross, openCount } from '../scripts/_screen-night.mjs';

const at = (min) => new Date(Date.UTC(2026, 9, 10, 19, min)).toISOString();
const ends = ['Won', 'Lost'];
const list = [
  { key: 'a', at: at(0), choices: ends, answer: 'Won' },
  { key: 'b', at: at(30), choices: ends },
  { key: 'c', at: at(50) },
  { key: 'd', at: at(90), choices: ends },
];

test('the first open moment is asked about, and the one chosen stays', () => {
  assert.equal(openCount(list), 2);
  assert.equal(askedNow(list, ''), 'b');
  assert.equal(askedNow(list, 'a'), 'a', 'an answered one can be looked at again');
  assert.equal(askedNow(list, 'gone'), 'b');
  assert.equal(askedNow(list.slice(2, 3), ''), '', 'nothing to ask');
  assert.equal(askedNow(null, ''), '');
  assert.equal(askedNext(list, 'b'), 'd');
  assert.equal(askedNext(list.slice(0, 2), 'b'), 'b', 'the last answer keeps its question');
});

test('moments lie by their time, never over each other or past the edge', () => {
  for (const width of [560, 590, 899, 900, 1120]) {
    for (const mins of [[0, 30, 50, 90], [0, 1, 2, 3], [0, 0, 0, 0], [0, 100, 101, 102], [5], [0, 200]]) {
      const got = layAcross(mins.map((m) => ({ at: at(m) })), width);
      assert.ok(got, `${width}: ${mins}`);
      got.places.forEach((p, i) => {
        assert.ok(p.x - got.size / 2 >= -1 && p.x + got.size / 2 <= width + 1, `${width}: ${mins} at ${p.x}`);
        if (i > 1) assert.ok(p.x - got.places[i - 2].x >= got.size, `${width}: ${mins} overlap at ${i}`);
      });
    }
  }
});

test('a narrow panel or a crowded night stands up', () => {
  assert.equal(layAcross(list, 380), null);
  assert.equal(layAcross(Array.from({ length: 20 }, (_, i) => ({ at: at(i) })), 620), null);
  assert.equal(layAcross([], 900), null);
});
