#!/usr/bin/env node
/**
 * The campaign's dice look (scripts/_dice-look.mjs, kept current by
 * scripts/dice-look-sync.mjs): the stored pick reads defensively, and the
 * GM's client is the only writer.
 *
 * Run: node --test tools/test-dice-sync.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { lookFromSettings, memberLookFor, memberLooksFrom, readLook } from '../scripts/_dice-look.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(resolve(ROOT, p), 'utf8');

test('the stored pick reads defensively', () => {
  assert.deepEqual(readLook('{"set":"oak","colour":"walnut"}'), { set: 'oak', colour: 'walnut' });
  assert.deepEqual(readLook(''), { set: '', colour: '' });
  assert.deepEqual(readLook('not json'), { set: '', colour: '' });
  assert.deepEqual(readLook({ set: '../x', colour: 5 }), { set: '', colour: '' });
  assert.deepEqual(lookFromSettings({ diceSet: 'nebula', diceColour: '' }), { set: 'nebula', colour: '' });
  assert.deepEqual(lookFromSettings(null), { set: '', colour: '' });
});

test('the campaign\'s crits are kept when the settings name them', () => {
  assert.deepEqual(lookFromSettings({ diceSet: 'oak', diceColour: '', critSucc: 'seal', critFail: 'pit' }),
    { set: 'oak', colour: '', succ: 'seal', fail: 'pit' });
  assert.deepEqual(lookFromSettings({ diceSet: 'vampire', critSucc: 'bloodcrown' }), { set: 'vampire', colour: '', succ: 'bloodcrown' });
  // Empty crits, or an older Chronicle's two fields, leave them out.
  assert.deepEqual(lookFromSettings({ diceSet: 'oak', diceColour: '', critSucc: '', critFail: '' }), { set: 'oak', colour: '' });
});

test('members\' looks are read from a bare array or {data}', () => {
  const row = { userId: 'u-1', set: 'oak', colour: 'walnut', critSucc: 'seal', critFail: '' };
  const want = { 'u-1': { set: 'oak', colour: 'walnut', succ: 'seal' } };
  assert.deepEqual(memberLooksFrom([row, { set: 'oak' }, null]), want);
  assert.deepEqual(memberLooksFrom({ data: [row] }), want);
  assert.deepEqual(memberLooksFrom([]), {});
  assert.equal(memberLooksFrom({ error: 'x' }), null);
});

test('a linked player\'s roll takes their member\'s look; no pick means the campaign\'s', () => {
  const looks = JSON.stringify({ 'u-1': { set: 'oak' } });
  const links = JSON.stringify({ 'u-1': 'fp1', 'u-2': 'fp2' });
  assert.deepEqual(memberLookFor(looks, links, 'fp1'), { set: 'oak' });
  assert.equal(memberLookFor(looks, links, 'fp2'), null);
  assert.equal(memberLookFor(looks, links, 'nobody'), null);
  // Never listed (an older Chronicle): the learned looks still apply.
  assert.equal(memberLookFor('', links, 'fp1'), undefined);
});

test('wiring: the GM fetches members\' looks, and a 404 clears the stored list', () => {
  const gm = read('scripts/dice-look-sync.mjs');
  assert.match(gm, /'\/rolls\/dice'/);
  assert.match(gm, /_noMemberLooks = true;\s+next = '';/);
  assert.match(read('scripts/chronicle-dice.mjs'), /picked \?\? ownLook\(/);
});

test('wiring: the GM reads the pick while connected, every client reads the world setting', () => {
  const gm = read('scripts/dice-look-sync.mjs');
  assert.match(gm, /'\/rolls\/settings'/);
  assert.match(gm, /activeGM\?\.isSelf/);
  assert.match(gm, /isRouteMissing\(err\)/);
  assert.doesNotMatch(gm, /dice-so-nice/);
  const dice = read('scripts/chronicle-dice.mjs');
  assert.match(dice, /register\(MODULE_ID, LOOK_SETTING, \{\s+scope: 'world'/);
  assert.match(read('scripts/module.mjs'), /registerModule\(diceLookSync\)/);
});
