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
import { lookFromSettings, readLook } from '../scripts/_dice-look.mjs';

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
  // A Vampire crit never plays on another set.
  assert.deepEqual(lookFromSettings({ diceSet: 'oak', critSucc: 'bloodcrown', critFail: 'coffin' }), { set: 'oak', colour: '' });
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
