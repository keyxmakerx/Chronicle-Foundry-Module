#!/usr/bin/env node
/**
 * Pins what the reliquary look relies on that no other test sees: the lit
 * candle count and the winded thread come from the real Stamina figures (a
 * pure module, covering 0, below 0, past the maximum, no maximum and
 * temporary Stamina), the template draws them, and the idle loops stop under
 * Calm.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CANDLES, MOVE_MS, candleRack, litCandles, lookContext, windedShare,
} from '../scripts/_hero-look-reliquary.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const css = read('styles/hero-look-reliquary.css');
const stats = read('templates/hero-looks/reliquary/stats.hbs');

test('the lit candles are the tenth-share of Stamina left, rounded', () => {
  assert.equal(litCandles(21, 33), 6);
  assert.equal(litCandles(33, 33), 10);
  assert.equal(litCandles(16, 33), 5);
  assert.equal(litCandles(99, 33), 10);
});

test('a hero still standing keeps one candle lit; at 0 or below, or with no maximum, none', () => {
  assert.equal(litCandles(1, 100), 1);
  for (const v of [0, -4, -99]) assert.equal(litCandles(v, 33), 0, String(v));
  for (const max of [0, -5, null, undefined, 'x']) assert.equal(litCandles(10, max), 0, String(max));
  assert.equal(litCandles(null, 33), 0);
  assert.equal(litCandles('21', 33), 0);
});

test('the winded thread hangs at the winded share of the rack', () => {
  assert.equal(windedShare(16, 33), 0.485);
  assert.equal(windedShare(99, 33), 1);
  for (const [w, m] of [[0, 33], [-1, 33], [16, 0], [null, 33], [16, null]]) assert.equal(windedShare(w, m), null);
});

test('the rack has ten candles, lit from the left, and ignores temporary Stamina', () => {
  const stamina = { value: 21, max: 33, winded: 16, temporary: 0 };
  const rack = candleRack(stamina);
  assert.equal(rack.total, CANDLES);
  assert.equal(rack.candles.length, CANDLES);
  assert.deepEqual(rack.candles.map((c) => c.lit), [true, true, true, true, true, true, false, false, false, false]);
  assert.equal(candleRack({ ...stamina, temporary: 12 }).lit, 6);
  assert.equal(lookContext({ stamina }).rack.lit, 6);
  assert.equal(lookContext(undefined).rack.lit, 0);
  assert.equal(lookContext({}).rack.windedShare, null);
});

test('the move timings are ones the sheet accepts', () => {
  for (const [move, ms] of Object.entries(MOVE_MS)) {
    assert.ok(['open', 'hit', 'heal', 'level', 'editin', 'fold'].includes(move) && ms > 0 && ms <= 4000, move);
  }
});

test('the template draws the candles and the thread from the rack', () => {
  assert.match(stats, /\{\{#each chronicle\.rack\.candles as \|c\|\}\}/);
  assert.match(stats, /--winded: \{\{chronicle\.rack\.windedShare\}\}/);
  assert.match(stats, /\{\{#if chronicle\.rack\.windedShare\}\}<span class="cs-rel-windmark"/);
});

test('the idle loops sit behind Calm, Off and reduced motion, and pause while the window rests', () => {
  const tail = css.slice(css.indexOf('Gentle ambient motion'));
  assert.match(tail, /@media \(prefers-reduced-motion: no-preference\)/);
  for (const m of tail.matchAll(/animation: cs-reliquary-[a-z-]+ [^;]*infinite/g)) {
    const line = tail.slice(tail.lastIndexOf('\n', m.index) + 1, m.index);
    assert.match(line, /html:not\(\[data-cs-motion="calm"\], \[data-cs-motion="off"\]\)/, m[0]);
  }
  assert.match(tail, /\.cs-motion-rest[^{]*\{ animation-play-state: paused; \}/);
  assert.match(css, /html\[data-cs-motion="calm"\] [^{]*\.cs-rel-rack > i::after[^{]*\{ animation: none; \}/);
});
