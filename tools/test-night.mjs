#!/usr/bin/env node
/** Pins when the night's picture shows (scripts/_night.mjs), and that it stays on the computer that took it. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as N from '../scripts/_night.mjs';

const night = (over = {}) => N.endNight({ id: 'n1', n: '13', when: '3 Harvest, before dawn', title: ' The ridge ', line: '', opens: true, ...over });

test('a night needs a place, and its number carries on', () => {
  assert.equal(night({ title: ' ' }), null);
  assert.equal(night().title, 'The ridge');
  assert.equal(night({ n: 'x' }).n, 0);
  assert.equal(N.nextNumber(null), 1);
  const begun = N.beginNight(night());
  assert.equal(N.nextNumber(begun), 14);
  assert.ok(!begun.title && !begun.open);
  assert.equal(N.beginNight(night({ opens: false })).opens, false, 'the choice is remembered');
});

test('ending shows the end, a later load the start, and a closed one nothing', () => {
  const s = night();
  assert.equal(N.screenFor(s, { live: true, closedId: '' }), 'end');
  assert.equal(N.screenFor(s, { live: false, closedId: '' }), 'start');
  assert.equal(N.screenFor(s, { live: false, closedId: 'n1' }), null);
  assert.equal(N.screenFor(night({ opens: false }), { live: false, closedId: '' }), null);
  assert.equal(N.screenFor(night({ opens: false }), { live: true, closedId: '' }), 'end');
  assert.equal(N.screenFor(N.beginNight(s), { live: true, closedId: '' }), null);
  assert.equal(N.screenFor(null, { live: false, closedId: '' }), null);
});

test('a picture keeps the screen\'s shape', () => {
  assert.deepEqual(N.pictureSize(3200, 1800), { width: 1600, height: 900 });
  assert.deepEqual(N.pictureSize(800, 600), { width: 800, height: 600 });
  assert.equal(N.pictureSize(0, 600), null);
});

test('the picture never leaves this browser', () => {
  const src = readFileSync(new URL('../scripts/night.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /socket|FilePicker|upload|fetch\(|toDataURL|setFlag|\.api\b/);
  assert.match(src, /const place = \(\) => `\$\{game\.world\?\.id \?\? ''\}:\$\{game\.user\.id\}`/);
});

test('a night ended in Chronicle too is known by name until the next begins', () => {
  const s = night({ night: 's1:2026-10-10' });
  assert.equal(s.night, 's1:2026-10-10');
  assert.ok(!('night' in N.beginNight(s)));
  assert.ok(!('night' in night()), 'one ended only here has no name');
});

test('only keeping on playing tells Chronicle, never the next session\'s Begin', () => {
  const src = readFileSync(new URL('../scripts/night.mjs', import.meta.url), 'utf8');
  assert.match(src, /const resumed = liveId === was\?\.id \? was\?\.night : ''/);
  assert.match(src, /if \(ok && resumed\) Hooks\.callAll\(NIGHT_RESUMED, resumed\)/);
});
