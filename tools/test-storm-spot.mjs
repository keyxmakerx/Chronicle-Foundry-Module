#!/usr/bin/env node
/** Pins the Director's pinned funnel: the stored spot, where it lands on screen, and how it is drawn (scripts/_storm-spot.mjs). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readSpot, splitStorm, spotOnScreen, STORM_FLAG } from '../scripts/_storm-spot.mjs';
import { drawStorm } from '../scripts/_edge-weather-draw.mjs';

test('a stored spot is read only when it is two numbers inside the scene', () => {
  assert.equal(STORM_FLAG, 'stormSpot');
  assert.deepEqual(readSpot({ x: 400, y: 300 }, { width: 1000, height: 800 }), { x: 400, y: 300 });
  assert.deepEqual(readSpot({ x: '400', y: '300' }), { x: 400, y: 300 }, 'numbers as text still read');
  for (const bad of [null, undefined, 5, 'x', {}, { x: 1 }, { x: NaN, y: 2 }, { x: Infinity, y: 2 }]) assert.equal(readSpot(bad), null, JSON.stringify(bad));
  assert.equal(readSpot({ x: 1200, y: 300 }, { width: 1000, height: 800 }), null, 'off the scene draws it back at the edges');
  assert.equal(readSpot({ x: 10, y: -1 }, { width: 1000, height: 800 }), null);
});

test('the spot follows the map as it pans and zooms, and grows with the zoom', () => {
  const spot = { x: 500, y: 400 };
  const a = spotOnScreen(spot, { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 }, 100, 0.5);
  assert.deepEqual([a.x, a.y], [500, 400]);
  const b = spotOnScreen(spot, { a: 0.5, b: 0, c: 0, d: 0.5, tx: 100, ty: -50 }, 100, 0.5);
  assert.deepEqual([b.x, b.y], [350, 150]);
  assert.ok(Math.abs(b.r - a.r / 2) < 1e-9, 'half the zoom, half the size');
  assert.ok(spotOnScreen(spot, { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 }, 100, 1).r > a.r, 'a wider funnel is bigger');
  assert.equal(spotOnScreen(null, { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 }, 100), null);
  assert.equal(spotOnScreen(spot, null, 100), null);
});

test('a pinned funnel leaves the edge frame; everything else stays there', () => {
  const funnel = { kind: 'funnel' };
  const rift = { kind: 'rift' };
  assert.deepEqual(splitStorm([funnel, rift], true), { edge: [rift], storm: funnel });
  assert.deepEqual(splitStorm([funnel, rift], false), { edge: [funnel, rift], storm: null }, 'unpinned, it wanders the edges');
  assert.deepEqual(splitStorm([rift], true), { edge: [rift], storm: null }, 'no funnel today: nothing to pin');
  assert.deepEqual(splitStorm(null, true), { edge: [], storm: null });
});

test('the pinned funnel is drawn on its spot, tornado and waterspout alike, and cleared when gone', () => {
  globalThis.OffscreenCanvas ??= class { constructor() {} getContext() { return { createRadialGradient: () => ({ addColorStop() {} }), fillRect() {} }; } };
  for (const water of [false, true]) {
    const at = [];
    let cleared = 0;
    const g = {
      canvas: { width: 800, height: 600 }, setTransform() {}, clearRect() { cleared++; }, beginPath() {}, stroke() {}, fill() {},
      fillRect(x, y) { at.push([x, y]); }, moveTo() {}, lineTo() {}, arc() {}, drawImage() {}, ellipse() {},
      save() {}, restore() {}, translate() {}, rotate() {}, scale() {},
      createRadialGradient: () => ({ addColorStop() {} }), createLinearGradient: () => ({ addColorStop() {} }),
      set strokeStyle(_v) {}, set fillStyle(_v) {}, set lineWidth(_v) {}, set globalAlpha(_v) {}, set globalCompositeOperation(_v) {},
    };
    const shape = { kind: 'funnel', rgb: water ? [93, 127, 140] : [59, 58, 64], debris: [30, 30, 30], k: 1, w: 0.8, seed: 7, water };
    drawStorm(g, shape, { x: 300, y: 250, r: 120 }, 5, 800, 600, 1, null);
    assert.ok(at.length > 10, 'pieces were drawn');
    for (const [x, y] of at) assert.ok(Math.hypot(x - 300, y - 250) < 120 * 2.2, `a piece near the spot (${x}, ${y})`);
    drawStorm(g, null, null, 5, 800, 600, 1, null);
    assert.equal(cleared, 2, 'each call clears the last frame first');
  }
});
