#!/usr/bin/env node
/**
 * Pins what the war table look relies on that no other test sees: the rope's
 * pin, the winded thread and the printed marks come from the real Stamina
 * figures (a pure module, covering 0, below 0, past the maximum, no maximum
 * and temporary Stamina), the template draws them, and the idle loops stop
 * under Calm.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MARK_GAP, MAX_TICKS, MOVE_MS, lookContext, ropeMarks, ropeShare, ropeView, tickPct,
} from '../scripts/_hero-look-wartable.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const css = read('styles/hero-look-wartable.css');
const stats = read('templates/hero-looks/wartable/stats.hbs');

test('the pin stands at the share of the rope that is Stamina', () => {
  assert.equal(ropeShare(0, 33), 0);
  assert.equal(ropeShare(33, 33), 1);
  assert.equal(ropeShare(21, 33), 0.6364);
  assert.equal(ropeView({ value: 21, max: 33 }).pct, 63.64);
});

test('a dying hero, a hero past the maximum and an unreadable one all keep the pin on the rope', () => {
  assert.equal(ropeShare(-4, 33), 0);
  assert.equal(ropeShare(-40, 33), 0);
  assert.equal(ropeShare(99, 33), 1);
  for (const max of [0, -5, null, undefined, 'x']) assert.equal(ropeShare(10, max), 0, String(max));
  assert.equal(ropeShare(null, 33), 0);
  assert.equal(ropeShare('21', 33), 0);
});

test('the red thread is tied at the winded share, or left off', () => {
  assert.equal(ropeView({ value: 21, max: 33, winded: 16 }).windedPct, 48.48);
  assert.equal(ropeView({ value: 21, max: 33, winded: 99 }).windedPct, 100);
  for (const winded of [0, -1, null, undefined]) assert.equal(ropeView({ value: 21, max: 33, winded }).windedPct, null);
  assert.equal(ropeView({ value: 21, max: 0, winded: 16 }).windedPct, null);
});

test('the strip prints 0, the quarters and the maximum, leaving off any that would crowd another or the winded label', () => {
  assert.deepEqual(ropeMarks(33, 16).map((m) => m.value), [0, 8, 24, 33]);
  assert.deepEqual(ropeMarks(33, 16).map((m) => m.edge), ['start', null, null, 'end']);
  assert.deepEqual(ropeMarks(33, 8).map((m) => m.value), [0, 24, 33]);
  assert.deepEqual(ropeMarks(1, 1).map((m) => m.value), [0, 1]);
  assert.deepEqual(ropeMarks(0, 5), []);
  assert.deepEqual(ropeMarks(null, 5), []);
  for (const m of [4, 33, 90, 250]) {
    const shares = ropeMarks(m, Math.floor(m / 2)).map((k) => k.pct / 100);
    for (let i = 1; i < shares.length; i += 1) assert.ok(shares[i] - shares[i - 1] >= MARK_GAP - 0.001, `${m}`);
  }
});

test('the strip has a tick for each point, in round steps once there would be more than the limit', () => {
  assert.equal(tickPct(33), 3.03);
  assert.equal(tickPct(MAX_TICKS), 2.5);
  assert.equal(tickPct(90), 5.556);
  assert.equal(tickPct(1), 100);
  for (const max of [0, -3, null, undefined, 'x']) assert.equal(tickPct(max), null, String(max));
  for (const max of [41, 99, 1000, 123456]) assert.ok(100 / tickPct(max) <= MAX_TICKS + 0.01, String(max));
});

test('the figures come from the hero\'s Stamina, and temporary Stamina does not move the pin', () => {
  const stamina = { value: 21, max: 33, winded: 16, temporary: 0 };
  const plain = lookContext({ stamina }).rope;
  assert.equal(plain.pct, 63.64);
  assert.equal(lookContext({ stamina: { ...stamina, temporary: 9 } }).rope.pct, 63.64);
  assert.equal(lookContext({ stamina: { ...stamina, value: -3 } }).rope.pct, 0);
  assert.deepEqual(lookContext({}).rope.marks, []);
  assert.equal(lookContext(undefined).rope.share, 0);
});

test('the move timings are ones the sheet accepts', () => {
  for (const [move, ms] of Object.entries(MOVE_MS)) {
    assert.ok(['open', 'hit', 'heal', 'level', 'editin', 'fold'].includes(move) && ms > 0 && ms <= 4000, move);
  }
});

test('the template draws the pin, the thread and the marks from the rope', () => {
  assert.match(stats, /style="--at: \{\{chronicle\.rope\.pct\}\}%; --atn: \{\{chronicle\.rope\.share\}\};/);
  assert.match(stats, /\{\{#if chronicle\.rope\.windedPct\}\} --winded: \{\{chronicle\.rope\.windedPct\}\}%;\{\{\/if\}\}/);
  assert.match(stats, /\{\{#each chronicle\.rope\.marks as \|m\|\}\}/);
  assert.match(stats, /\{\{#if chronicle\.rope\.windedPct\}\}<i class="cs-war-knot"><\/i>\{\{\/if\}\}/);
});

test('the pin and the shadow share the rope\'s own variables', () => {
  assert.match(css, /left: calc\(var\(--pad\) \+ \(100% - var\(--pad\) - var\(--end\)\) \* var\(--atn, 0\)\);/);
  assert.match(css, /\.cs-war-slack \{ position: absolute; left: var\(--at, 0%\);/);
});

test('the idle loops sit behind Calm, Off and reduced motion, and pause while the window rests', () => {
  const tail = css.slice(css.indexOf('Gentle ambient motion'));
  assert.match(tail, /@media \(prefers-reduced-motion: no-preference\)/);
  for (const m of tail.matchAll(/animation: cs-wartable-[a-z-]+ [^;]*infinite/g)) {
    const line = tail.slice(tail.lastIndexOf('\n', m.index) + 1, m.index);
    assert.match(line, /html:not\(\[data-cs-motion="calm"\], \[data-cs-motion="off"\]\)/, m[0]);
  }
  assert.match(tail, /\.cs-motion-rest :is\([^)]*\) \{ animation-play-state: paused; \}/);
  assert.match(css, /html\[data-cs-motion="calm"\] [^{]*\.cs-war-lamp[^{]*\{ animation: none; \}/);
});

test('narrow windows lay the rail across the top', () => {
  const narrow = css.slice(css.indexOf('@container cs-hero (max-width: 860px)'));
  assert.match(narrow, /\.cs-war-rail \{[^}]*position: relative;/);
  assert.match(narrow, /grid-template-columns: minmax\(0, 1fr\);/);
});
