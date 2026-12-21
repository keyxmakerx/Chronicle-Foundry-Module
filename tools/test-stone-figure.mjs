#!/usr/bin/env node
/**
 * The Sky Clock's day number is stone lit from the sky behind it
 * (scripts/_stone-figure.mjs). These pin what a person would notice: the edge
 * toward the light is the bright one, snow lies on what faces up, wet and
 * sooty stone is darker, and nothing is painted outside the number.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { carve, edgeDistance, light, stoneLight } from '../scripts/_stone-figure.mjs';

const W = 60; const H = 60;
const block = () => Float32Array.from({ length: W * H }, (_, i) => { const x = i % W; const y = Math.floor(i / W); return x >= 10 && x < 50 && y >= 10 && y < 50 ? 1 : 0; });
const rock = new Uint8ClampedArray(W * H * 4).fill(90);
const dry = { wet: 0, soot: 0, heat: 0, grey: 0, snow: 0, hail: 0, dust: null };
const sky = (more = {}, S = {}) => stoneLight({ x: 0, y: -0.6, k: 1, warm: true, twi: 0, amb: [90, 130, 190], S: { ...dry, ...S }, ...more });
const stone = carve(block(), rock, W, H, 6);
const paint = (L) => light(stone, L, new Uint8ClampedArray(W * H * 4));
const lum = (px, x0, x1, y0, y1) => { let s = 0; let n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const o = (y * W + x) * 4; s += px[o] + px[o + 1] + px[o + 2]; n += 3; } return s / n; };
const FACE = [25, 35, 25, 35];

test('distance from the edge grows inward and is nothing outside', () => {
  const d = edgeDistance(block(), W, H);
  assert.equal(d[0], 0);
  assert.equal(d[30 * W + 10], 1);
  assert.equal(d[30 * W + 14], 5);
});

test('the side toward the light is the bright one', () => {
  const left = paint(sky({ x: -1, y: 0 }));
  assert.ok(lum(left, 11, 13, 20, 40) > lum(left, 47, 49, 20, 40) + 20);
  const right = paint(sky({ x: 1, y: 0 }));
  assert.ok(lum(right, 47, 49, 20, 40) > lum(right, 11, 13, 20, 40) + 20);
});

test('snow lies on what faces up, not on the face or the underside', () => {
  const bare = paint(sky()); const snowy = paint(sky({}, { snow: 1 }));
  assert.ok(lum(snowy, 20, 40, 11, 13) > lum(bare, 20, 40, 11, 13) + 20);
  assert.ok(Math.abs(lum(snowy, ...FACE) - lum(bare, ...FACE)) < 2);
  assert.ok(Math.abs(lum(snowy, 20, 40, 47, 49) - lum(bare, 20, 40, 47, 49)) < 2);
});

test('soot darkens the stone, and the moon is dimmer than the sun but never leaves it black', () => {
  const day = lum(paint(sky()), ...FACE);
  assert.ok(lum(paint(sky({}, { soot: 1 })), ...FACE) < day - 20);
  const night = lum(paint(sky({ warm: false, k: 0.2, amb: [6, 8, 16] })), ...FACE);
  assert.ok(night < day - 20 && night > 25, `night ${night}, day ${day}`);
});

test('nothing is painted outside the number', () => {
  const px = paint(sky());
  assert.equal(px[3], 0);
  assert.equal(px[(30 * W + 30) * 4 + 3], 255);
});

test('the rock is shipped', () => assert.ok(existsSync(new URL('../assets/globe/stone.webp', import.meta.url))));
