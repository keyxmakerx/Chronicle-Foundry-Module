#!/usr/bin/env node
/**
 * The Sky Clock's day number is stone lit from the sky behind it
 * (scripts/_stone-figure.mjs). These pin what a person would notice: the edge
 * toward the light is the bright one, a ledge throws a shadow that cloud
 * softens, a crack is darker than the face, snow lies on what faces up, sooty
 * stone is darker, and nothing is painted outside the number.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RELIGHT_MS, carve, dullness, light, relightWait, stoneLight } from '../scripts/_stone-figure.mjs';

const W = 60; const H = 60;
const block = () => Float32Array.from({ length: W * H }, (_, i) => { const x = i % W; const y = Math.floor(i / W); return x >= 10 && x < 50 && y >= 10 && y < 50 ? 1 : 0; });
const rock = new Uint8ClampedArray(W * H * 4).fill(90);
const dry = { wet: 0, soot: 0, heat: 0, grey: 0, snow: 0, hail: 0, dust: null };
const sky = (more = {}, S = {}) => stoneLight({ x: 0, y: -0.6, k: 1, warm: true, twi: 0, amb: [90, 130, 190], S: { ...dry, ...S }, ...more });
/** A height map (0..255) of the block, from a height for each pixel. */
const heights = (f) => Uint8ClampedArray.from({ length: W * H * 4 }, (_, o) => f((o >> 2) % W, Math.floor((o >> 2) / W)));
/** A block whose edge slopes away over six pixels. */
const worn = (x, y) => 40 * Math.min(6, x - 9, 50 - x, y - 9, 50 - y);
const stone = carve(block(), rock, heights(worn), W, H, 6);
const paint = (L, S = stone) => light(S, L, new Uint8ClampedArray(W * H * 4));
const lum = (px, x0, x1, y0, y1) => { let s = 0; let n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const o = (y * W + x) * 4; s += px[o] + px[o + 1] + px[o + 2]; n += 3; } return s / n; };
const FACE = [25, 35, 25, 35];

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

test('a ledge throws its shadow away from the light, and cloud softens it', () => {
  // The upper half stands proud of the lower.
  const ledge = carve(block(), rock, heights((x, y) => (y < 30 ? 240 : 90)), W, H, 12);
  const flat = carve(block(), rock, heights(() => 90), W, H, 12);
  const under = [20, 40, 32, 35];
  const above = sky({ y: -1 }); const below = sky({ y: 1 });
  const loss = (L) => lum(paint(L, flat), ...under) - lum(paint(L, ledge), ...under);
  assert.ok(loss(above) > loss(below) + 15, `lit from above ${loss(above)}, from below ${loss(below)}`);
  assert.ok(loss(sky({ y: -1, soft: 1 })) < loss(above) - 5);
});

test('a crack is darker than the face it runs through', () => {
  const cracked = carve(block(), rock, heights((x, y) => (Math.abs(x - 30) < 2 ? 20 : worn(x, y))), W, H, 6);
  assert.ok(lum(paint(sky(), cracked), 29, 32, 22, 38) < lum(paint(sky()), 29, 32, 22, 38) - 15);
});

test('dull light lifts the face so the number reads, and clear days and snow are left alone', () => {
  assert.equal(dullness(true, 0.4, 0), 0);
  assert.equal(dullness(true, 1, 1), 0);
  assert.equal(dullness(true, 1, 0), 1);
  assert.equal(dullness(false, 0, 0), 1);
  const rain = { k: 0.3, soft: 1 };
  assert.ok(lum(paint(sky({ ...rain, dull: 1 }, { wet: 1 })), ...FACE) > lum(paint(sky(rain, { wet: 1 })), ...FACE) + 10);
});

test('the stones are lit at once the first time, then only a few times a second', () => {
  assert.equal(relightWait(null, 5), 0);
  assert.equal(relightWait(1000, 1100), RELIGHT_MS - 100);
  assert.equal(relightWait(1000, 1000 + RELIGHT_MS), 0);
  assert.ok(1000 / RELIGHT_MS <= 4);
});

/** A webp file's size in pixels, from its header. */
function webpSize(url) {
  const b = readFileSync(url); const kind = b.toString('latin1', 12, 16);
  if (kind === 'VP8X') return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
  assert.equal(kind, 'VP8 ');
  return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
}

test('the painted stones are shipped, line up with their height map and hold every digit', () => {
  const at = (f) => webpSize(new URL(`../assets/globe/${f}`, import.meta.url));
  const [w, h] = at('number.webp');
  assert.deepEqual(at('number_depth.webp'), [w, h]);
  const src = readFileSync(new URL('../scripts/sky-clock.mjs', import.meta.url), 'utf8');
  const D = JSON.parse(src.match(/HEWN = \{ D: (\[\[.*?\]\])/)[1]);
  assert.equal(D.length, 10);
  D.forEach(([x, dw], i) => { assert.ok(dw > 80 && x + dw <= w, `digit ${i}`); if (i) assert.ok(x >= D[i - 1][0] + D[i - 1][1], `digit ${i} overlaps`); });
  const [fx, fy, fw, fh] = JSON.parse(src.match(/foot: (\[[^\]]*\])/)[1]);
  assert.ok(fx + fw <= w && fy + fh <= h);
});
