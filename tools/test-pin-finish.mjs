#!/usr/bin/env node
/**
 * Pin finishes in the map viewer: the look carries Chronicle's finish (tiny
 * pieces by default), Chronicle's own map_pin_looks.js draws every finish but
 * flat, and without that copy every pin is drawn flat. The copy must be
 * Chronicle's file unchanged.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const { resolveMapLook, sanitizeLook, PIN_FINISHES } = await import('../scripts/_map-look.mjs');
const { finishedPin } = await import('../scripts/_pin-finish.mjs');
const looks = createRequire(import.meta.url)('../vendor/chronicle/map_pin_looks.js');
const VENDOR = new URL('../vendor/chronicle/', import.meta.url).pathname;

test('the look carries the finish: tiny pieces unless the map chose another', () => {
  assert.equal(resolveMapLook(null).pinFinish, 'piece');
  assert.equal(resolveMapLook({ pins: { finish: 'metal' } }).pinFinish, 'metal');
  assert.equal(resolveMapLook({ pins: { finish: '<b>' } }).pinFinish, 'piece');
  assert.equal(sanitizeLook({ pinFinish: 'flat' }).pinFinish, 'flat');
  assert.equal(sanitizeLook({ pinFinish: 'javascript:' }).pinFinish, 'piece');
  assert.deepEqual([...PIN_FINISHES], [...looks.FINISHES, 'flat']);
});

const base = { pinStyle: 'drop', pinSize: 'm' };

test('a city in tiny pieces is a castle with no icon on it, standing on its plinth', () => {
  const { svg, pin } = finishedPin(looks, { ...base, pinFinish: 'piece' }, 'fa-chess-rook', '#334155', false);
  assert.match(svg, /data-finish="piece"/);
  assert.equal(pin.noIcon, true);
  assert.ok(pin.ay < 37, 'the point on the map is the plinth, not the box bottom');
});

test('other finishes keep the icon and say where it sits', () => {
  const { pin } = finishedPin(looks, { ...base, pinFinish: 'medal', pinSize: 'l' }, 'fa-anchor', '#334155', true);
  assert.equal(pin.noIcon, false);
  assert.equal(pin.icoColor, '#fff3c4');
  assert.equal(pin.dim, true);
  assert.ok(pin.icoX > 15, 'scaled with a large pin');
});

test('flat, or no copy of the drawer, draws today\'s flat pin', () => {
  for (const [drawer, finish] of [[looks, 'flat'], [null, 'piece']]) {
    const { svg, pin } = finishedPin(drawer, { ...base, pinFinish: finish }, 'fa-anchor', '#334155', false);
    assert.doesNotMatch(svg, /data-finish/);
    assert.equal(pin.noIcon, undefined);
  }
});

const chronicleDir = process.env.CHRONICLE_DIR;
// Only an unset CHRONICLE_DIR skips: a moved source must fail, not go unchecked.
test('vendored pin finishes match Chronicle (needs CHRONICLE_DIR)', { skip: !chronicleDir && 'CHRONICLE_DIR not set' }, () => {
  const theirs = join(resolve(chronicleDir), 'internal', 'plugins', 'maps', 'static', 'js', 'map_pin_looks.js');
  assert.ok(existsSync(theirs), 'Chronicle has no internal/plugins/maps/static/js/map_pin_looks.js; it moved or was renamed, so update tools/refresh-vendor.mjs');
  assert.equal(readFileSync(join(VENDOR, 'map_pin_looks.js'), 'utf8'), readFileSync(theirs, 'utf8'),
    'vendor/chronicle/map_pin_looks.js differs from Chronicle\'s; copy it again with tools/refresh-vendor.mjs');
});
