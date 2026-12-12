#!/usr/bin/env node
/**
 * Token size from a Draw Steel creature's size (scripts/_token-size.mjs):
 * the look per size, and that a hand resize stays until the size changes.
 *
 * Run: `node --test tools/test-token-size.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  sizeKey, tokenLook, tokenSizePlan, placedSizeIds, SIZE_SCALE,
} from '../scripts/_token-size.mjs';

const tok = (width, height, scale = 1) => ({ width, height, scaleX: scale, scaleY: scale });

test('the size key', () => {
  assert.equal(sizeKey({ value: 1, letter: 'T' }), '1T');
  assert.equal(sizeKey({ value: 1, letter: 's' }), '1S');
  assert.equal(sizeKey({ value: 1, letter: 'M' }), '1M');
  assert.equal(sizeKey({ value: 1, letter: 'L' }), '1L');
  assert.equal(sizeKey({ value: 1 }), '1M', 'no letter reads as Medium');
  assert.equal(sizeKey({ value: 3, letter: '' }), '3');
  assert.equal(sizeKey({ value: 0 }), '');
  assert.equal(sizeKey(undefined), '');
});

test('the look per size: size 1 scales the picture, 2 and up fill squares', () => {
  assert.deepEqual(tokenLook('1T'), { width: 1, height: 1, scale: SIZE_SCALE.T });
  assert.deepEqual(tokenLook('1S'), { width: 1, height: 1, scale: SIZE_SCALE.S });
  assert.deepEqual(tokenLook('1M'), { width: 1, height: 1, scale: 1 });
  assert.deepEqual(tokenLook('2'), { width: 2, height: 2, scale: 1 });
  assert.ok(SIZE_SCALE.T < SIZE_SCALE.S && SIZE_SCALE.S < SIZE_SCALE.M);
});

test('a Tiny creature as Draw Steel left it is drawn small', () => {
  const plan = tokenSizePlan({ size: { value: 1, letter: 'T' }, token: tok(1, 1), applied: null });
  assert.deepEqual(plan.token, { width: 1, height: 1, scale: SIZE_SCALE.T });
  assert.equal(plan.flag.key, '1T');
  assert.deepEqual(plan.previous, { width: 1, height: 1, scale: 1 });
});

test('a Medium creature at its default is only recorded', () => {
  const plan = tokenSizePlan({ size: { value: 1, letter: 'M' }, token: tok(1, 1), applied: null });
  assert.equal(plan.token, null);
  assert.equal(plan.flag.key, '1M');
});

test('a token resized by hand stays, and is recorded as found', () => {
  const plan = tokenSizePlan({ size: { value: 1, letter: 'T' }, token: tok(1, 1, 1.4), applied: null });
  assert.equal(plan.token, null);
  assert.deepEqual(plan.flag, { key: '1T', width: 1, height: 1, scale: 1.4 });
  assert.equal(tokenSizePlan({ size: { value: 1, letter: 'T' }, token: tok(1, 1, 1.4), applied: plan.flag }), null, 'and left alone after');
});

test('a mirrored or stretched token counts as hand-set', () => {
  const plan = tokenSizePlan({ size: { value: 1, letter: 'T' }, token: { width: 1, height: 1, scaleX: -1, scaleY: 1 }, applied: null });
  assert.equal(plan.token, null);
});

test('nothing happens while the size is unchanged, even after a resize on the map', () => {
  const applied = { key: '1T', width: 1, height: 1, scale: SIZE_SCALE.T };
  assert.equal(tokenSizePlan({ size: { value: 1, letter: 'T' }, token: tok(2, 2, 1), applied }), null);
});

test('a size change wins over an earlier hand resize', () => {
  const applied = { key: '1T', width: 1, height: 1, scale: 1.4 };
  // Draw Steel has already set width and height to the new size number.
  const plan = tokenSizePlan({ size: { value: 2, letter: '' }, token: tok(2, 2, 1.4), applied });
  assert.deepEqual(plan.token, { width: 2, height: 2, scale: 1 });
  assert.deepEqual(plan.previous, { width: 1, height: 1, scale: 1.4 });
  assert.equal(plan.flag.key, '2');
});

test('placed tokens follow only while they still wear the previous look', () => {
  const tokens = [
    { id: 'a', ...tok(1, 1) },
    { id: 'b', ...tok(1, 1, 0.8) },
    { id: 'c', width: 1, height: 1 },
  ];
  assert.deepEqual(placedSizeIds({ tokens, previous: { width: 1, height: 1, scale: 1 } }), ['a', 'c']);
  assert.deepEqual(placedSizeIds({ tokens, previous: null }), []);
});

test('the hook module: Draw Steel only, the active GM writes, the write is marked applied', () => {
  const src = readFileSync(new URL('../scripts/token-size.mjs', import.meta.url), 'utf8');
  assert.match(src, /game\?\.system\?\.id !== 'draw-steel'/);
  assert.match(src, /activeGM/);
  assert.match(src, /syncOptions\(\{ \[APPLY_OPTION\]: true \}\)/);
  assert.match(src, /'system\.combat\.size'/);
  const mod = readFileSync(new URL('../scripts/module.mjs', import.meta.url), 'utf8');
  assert.match(mod, /registerTokenSizes\(\)/);
});

test('the hook module skips a token\'s own actor and runs one fit per actor at a time', () => {
  const src = readFileSync(new URL('../scripts/token-size.mjs', import.meta.url), 'utf8');
  assert.match(src, /if \(actor\?\.isToken\) return;/);
  assert.match(src, /queue\.get\(id\) \?\? Promise\.resolve\(\)\)\.then/);
});
