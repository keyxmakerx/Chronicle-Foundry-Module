#!/usr/bin/env node
/**
 * Pins what the instrument look relies on that no other test sees: the
 * gauge's needle angle, printed scale and winded band come from the real
 * Stamina figures (a pure module, covering 0, below 0, past the maximum and
 * no maximum), the template draws them, the needle's keyframes and fallback
 * share one angle variable, and the idle loops stop under Calm.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MOVE_MS, gaugeScale, lampLit, lookContext, needleAngle, tickStep,
} from '../scripts/_hero-look-instrument.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const css = read('styles/hero-look-instrument.css');
const stats = read('templates/hero-looks/instrument/stats.hbs');

test('the needle runs 270 degrees from the first mark at 0 to the last at the maximum', () => {
  assert.equal(needleAngle(0, 33), -135);
  assert.equal(needleAngle(33, 33), 135);
  assert.equal(needleAngle(33 / 2, 33), 0);
  assert.equal(needleAngle(21, 33), 36.8);
});

test('the needle rests at the start for a dying hero or an unreadable one, and stops at the end past the maximum', () => {
  assert.equal(needleAngle(-4, 33), -135);
  assert.equal(needleAngle(-40, 33), -135);
  assert.equal(needleAngle(99, 33), 135);
  assert.equal(needleAngle(10, 0), -135);
  assert.equal(needleAngle(10, null), -135);
  assert.equal(needleAngle(null, 33), -135);
  assert.equal(needleAngle('21', 33), -135);
});

test('the scale has a tick for each Stamina point, every fourth long, numbered every eighth and at the maximum', () => {
  const { ticks, labels, zone } = gaugeScale(33, 16);
  assert.equal(ticks.length, 34);
  assert.deepEqual(ticks.map((t, i) => (t.major ? i : null)).filter((i) => i !== null), [0, 4, 8, 12, 16, 20, 24, 28, 32, 33]);
  assert.deepEqual(labels.map((l) => l.value), [0, 8, 16, 24, 33]);
  assert.equal(zone, 'M55.5 144.5 A63 63 0 0 1 95.5 37.2');
});

test('a big maximum counts in round steps so the dial stays readable', () => {
  assert.equal(tickStep(33), 1);
  assert.equal(tickStep(36), 1);
  assert.equal(tickStep(37), 2);
  assert.equal(tickStep(90), 5);
  const { ticks, labels } = gaugeScale(90, 45);
  assert.equal(ticks.length, 19);
  assert.deepEqual(labels.map((l) => l.value), [0, 40, 90]);
  assert.ok(gaugeScale(100000, 5).ticks.length <= 101);
});

test('the red band runs from 0 to the winded value, going the long way round past two thirds of the dial', () => {
  assert.match(gaugeScale(30, 20).zone, /A63 63 0 0 1/);
  assert.match(gaugeScale(30, 21).zone, /A63 63 0 1 1/);
  assert.equal(gaugeScale(30, 0).zone, null);
  assert.equal(gaugeScale(30, null).zone, null);
  assert.match(gaugeScale(30, 99).zone, /A63 63 0 1 1/);
});

test('with no maximum the dial is blank', () => {
  for (const max of [0, -5, null, undefined, 'x']) assert.deepEqual(gaugeScale(max, 5), { ticks: [], labels: [], zone: null });
});

test('the lamp is lit while the hero is winded or worse and dark otherwise', () => {
  assert.deepEqual(['healthy', 'winded', 'dying', 'dead', 'unknown'].map(lampLit), [false, true, true, true, false]);
});

test('the figures come from the hero\'s Stamina, and temporary Stamina does not move the needle', () => {
  const stamina = { value: 21, max: 33, winded: 16, min: -16, temporary: 0 };
  const plain = lookContext({ stamina }).gauge;
  assert.equal(plain.angle, 36.8);
  assert.equal(plain.lamp, false);
  assert.equal(lookContext({ stamina: { ...stamina, temporary: 9 } }).gauge.angle, 36.8);
  const winded = lookContext({ stamina: { ...stamina, value: 16 } }).gauge;
  assert.equal(winded.lamp, true);
  const dying = lookContext({ stamina: { ...stamina, value: -3 } }).gauge;
  assert.deepEqual([dying.angle, dying.lamp], [-135, true]);
  assert.deepEqual(lookContext({}).gauge.ticks, []);
  assert.equal(lookContext(undefined).gauge.angle, -135);
});

test('the move timings are ones the sheet accepts', () => {
  for (const [move, ms] of Object.entries(MOVE_MS)) {
    assert.ok(['open', 'hit', 'heal', 'level', 'editin', 'fold'].includes(move) && ms > 0 && ms <= 4000, move);
  }
});

test('the template draws the needle from the angle, the scale from the figures and the lamp from the lamp flag', () => {
  assert.match(stats, /class="cs-ins-gauge" data-band="\{\{chronicle\.stamina\.band\}\}" style="\{\{#if chronicle\.gauge\}\}--a: \{\{chronicle\.gauge\.angle\}\}deg/);
  assert.match(stats, /\{\{#each chronicle\.gauge\.ticks as \|t\|\}\}/);
  assert.match(stats, /\{\{#each chronicle\.gauge\.labels as \|n\|\}\}/);
  assert.match(stats, /<path class="zone" d="\{\{chronicle\.gauge\.zone\}\}"/);
  assert.match(stats, /\{\{#if chronicle\.gauge\.lamp\}\}\s*<div class="cs-ins-lamp" data-on="true" role="img"/);
});

test('the needle\'s opening, hit and heal moves all land on the same angle variable', () => {
  assert.match(css, /transform: rotate\(var\(--a, -135deg\)\);/);
  for (const name of ['settle', 'knock', 'climb']) {
    const at = css.indexOf(`@keyframes cs-instrument-${name} {`);
    assert.ok(at > 0, name);
    const body = css.slice(at, css.indexOf('\n}\n', at));
    assert.match(body, /100% \{ transform: rotate\(var\(--a\)\); \}/, name);
  }
});

test('the idle loops sit behind Calm, Off and reduced motion, and pause while the window rests', () => {
  const tail = css.slice(css.indexOf('Gentle ambient motion'));
  assert.match(tail, /@media \(prefers-reduced-motion: no-preference\)/);
  for (const m of tail.matchAll(/animation: cs-instrument-[a-z-]+ [^;]*infinite/g)) {
    const line = tail.slice(tail.lastIndexOf('\n', m.index) + 1, m.index);
    assert.match(line, /html:not\(\[data-cs-motion="calm"\], \[data-cs-motion="off"\]\)/, m[0]);
  }
  assert.match(tail, /\.cs-motion-rest :is\([^)]*\) \{ animation-play-state: paused; \}/);
  assert.match(css, /html\[data-cs-motion="calm"\] [^{]*\.cs-ins-needle[^{]*\{ animation: none; \}/);
});

test('narrow windows lay the rail across the top', () => {
  const narrow = css.slice(css.indexOf('@container cs-hero (max-width: 860px)'));
  assert.match(narrow, /\.cs-ins-rail \{[^}]*position: relative;/);
  assert.match(narrow, /grid-template-columns: minmax\(0, 1fr\);/);
});
