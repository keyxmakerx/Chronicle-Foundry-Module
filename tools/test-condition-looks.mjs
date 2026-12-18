#!/usr/bin/env node
/**
 * Condition looks on tokens: which statuses get a look and in what order,
 * how a condition arrives, lasts and leaves at each motion level, that a
 * passed save breaks it off, that fear points away from its one source and
 * swings to a new one, that the lasting motion rests, and that every look
 * draws at every beat without throwing.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { LOOKS, LOOK_COLOURS, drawConditions, tokenDrain, tokenOffset } from '../scripts/_condition-looks-draw.mjs';
import { RESTRAINED_VARIANTS } from '../scripts/_restrained-looks.mjs';
import { LOOK_ORDER, awayFrom, conditionFrame, drainMatrix, endingOf, restrainedVariant, hasLeft, lookedStatuses, nextPace, statusChanges, swingFear } from '../scripts/_condition-looks.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** A 2D context that accepts every call and counts what was drawn. */
function fakeContext() {
  const calls = [];
  const gradient = { addColorStop() {} };
  const target = { calls };
  return new Proxy(target, {
    get(o, key) {
      if (key in o) return o[key];
      if (key === 'createLinearGradient' || key === 'createRadialGradient') return () => gradient;
      return (...args) => { calls.push(key); return undefined; };
    },
    set(o, key, value) { o[key] = value; return true; },
  });
}

test('the six looked conditions, in a fixed draw order, from a Set or a list', () => {
  assert.deepEqual(Object.keys(LOOKS).sort(), Object.keys(LOOK_COLOURS).sort());
  assert.deepEqual([...LOOK_ORDER].sort(), Object.keys(LOOKS).sort());
  assert.deepEqual(lookedStatuses(new Set(['dazed', 'prone', 'bleeding', 'dead'])), ['bleeding', 'dazed']);
  assert.deepEqual(lookedStatuses(['restrained', 'frightened']), ['frightened', 'restrained']);
  assert.deepEqual(lookedStatuses(['dazed', 'weakened']), ['weakened', 'dazed']);
  assert.deepEqual(lookedStatuses(undefined), []);
});

test('what arrived and what left', () => {
  assert.deepEqual(statusChanges(['bleeding', 'dazed'], ['dazed', 'slowed']), { started: ['slowed'], ended: ['bleeding'] });
  assert.deepEqual(statusChanges([], []), { started: [], ended: [] });
});

test('a passed save breaks a condition off; anything else lets it fade', () => {
  assert.equal(endingOf({ duration: { expired: true } }), 'save');
  assert.equal(endingOf({ disabled: true }), 'time');
  assert.equal(endingOf(undefined), 'time');
});

test('Full plays the arrival; a condition there when the map loaded does not replay it', () => {
  const st = { t0: 10, tOff: null, end: 'time' };
  const early = conditionFrame('dazed', st, 10.2, 3, 'full');
  assert.ok(early.a > 0 && early.a < 1);
  assert.equal(early.lt, 3, 'the lasting time comes from the caller');
  const loaded = conditionFrame('dazed', { t0: 10 - 99, tOff: null }, 10, 3, 'full');
  assert.equal(loaded.a, 1);
  const leaving = conditionFrame('dazed', { t0: 0, tOff: 10, end: 'save' }, 10.4, 3, 'full');
  assert.ok(leaving.l > 0 && leaving.l < 1);
  assert.equal(leaving.end, 'save');
});

test('Calm fades in and out and holds still; Off shows it at once and holds still', () => {
  const calm = conditionFrame('slowed', { t0: 10, tOff: null }, 10.15, 7, 'calm');
  assert.equal(calm.a, 1); assert.ok(calm.alpha > 0 && calm.alpha < 1); assert.equal(calm.still, true); assert.notEqual(calm.lt, 7);
  const off = conditionFrame('slowed', { t0: 10, tOff: null }, 10, 7, 'off');
  assert.equal(off.a, 1); assert.equal(off.alpha, 1); assert.equal(off.still, true);
  assert.equal(hasLeft('slowed', { tOff: 10 }, 10, 'off'), true, 'Off removes at once');
  assert.equal(hasLeft('slowed', { tOff: 10 }, 10.2, 'calm'), false);
  assert.equal(hasLeft('slowed', { tOff: 10 }, 10.31, 'calm'), true);
  assert.equal(hasLeft('slowed', { tOff: null }, 99, 'full'), false);
});

test('fear points away from its source, and swings to a new source instead of jumping', () => {
  assert.deepEqual(awayFrom({ x: 0, y: 0 }, { x: 10, y: 0 }), { ux: 1, uy: 0 });
  assert.deepEqual(awayFrom(null, { x: 10, y: 0 }), { ux: 0, uy: 1 }, 'no source on the scene: the shadow falls down');
  const mem = {};
  swingFear(mem, { ux: 1, uy: 0 }, 0, 'full');
  const mid = swingFear(mem, { ux: 0, uy: 1 }, 1, 'full');
  assert.ok(Math.abs(mid.ux - 1) < 1e-9, 'the swing starts where the shadow was');
  const half = swingFear(mem, { ux: 0, uy: 1 }, 1.3, 'full');
  assert.ok(half.ux > 0.1 && half.uy > 0.1, 'halfway round');
  const end = swingFear(mem, { ux: 0, uy: 1 }, 1.7, 'full');
  assert.ok(Math.abs(end.uy - 1) < 1e-9);
  const calm = {};
  swingFear(calm, { ux: 1, uy: 0 }, 0, 'calm');
  assert.ok(Math.abs(swingFear(calm, { ux: 0, uy: 1 }, 0.1, 'calm').uy - 1) < 1e-9, 'Calm turns at once');
});

test('the lasting motion eases to a stop over two seconds and comes back quickly', () => {
  let pace = 1;
  for (let i = 0; i < 19; i++) pace = nextPace(pace, true, 0.1);
  assert.ok(pace > 0 && pace < 0.1);
  pace = nextPace(pace, true, 0.2);
  assert.equal(pace, 0);
  assert.equal(nextPace(0, false, 0.6), 1);
});

test('frightened recoils away from its source on arrival, shivers, and holds still under Calm', () => {
  const p = { k: 'frightened', still: false, age: 0.3, l: 0, lt: 0, ux: 1, uy: 0 };
  assert.ok(tokenOffset(p).x > 5);
  assert.deepEqual(tokenOffset({ ...p, still: true }), { x: 0, y: 0 });
  assert.deepEqual(tokenOffset({ ...p, k: 'dazed' }), { x: 0, y: 0 });
  const shiver = tokenOffset({ ...p, age: 5, lt: 2.4 });
  assert.ok(Math.abs(shiver.y) > 0 || Math.abs(shiver.x) > 0, 'the shiver runs across the way fear points');
});

test('every look draws at every beat, both endings and every motion level without throwing', () => {
  for (const motion of ['full', 'calm', 'off']) {
    for (const end of ['save', 'time']) {
      for (const [t0, tOff, t] of [[0, null, 0.1], [0, null, 0.5], [0, null, 30], [0, 30, 30.3], [0, 30, 31]]) {
        const frames = LOOK_ORDER.map((k, i) => ({ ...conditionFrame(k, { t0, tOff, end }, t, t, motion, i), mem: {}, ux: 0.6, uy: 0.8 }));
        const c = fakeContext();
        drawConditions(c, frames);
        assert.ok(c.calls.length > 10, `${motion}/${end}/${t}: something was drawn`);
      }
    }
  }
});

test('the token circle is cleared after the ground, so the ground lies under the token', () => {
  const c = fakeContext();
  const ops = [];
  const frames = [{ ...conditionFrame('frightened', { t0: 0, tOff: null }, 5, 5, 'full'), ux: 1, uy: 0 }];
  const proxy = new Proxy(c, { set(o, key, value) { if (key === 'globalCompositeOperation') ops.push(value); o[key] = value; return true; } });
  drawConditions(proxy, frames);
  assert.equal(ops[0], 'destination-out');
});

test('the looks only read: no writes, only Draw Steel worlds, only tokens this person can see', () => {
  const src = readFileSync(resolve(ROOT, 'scripts/condition-looks.mjs'), 'utf8');
  assert.doesNotMatch(src, /(actor|document|effect)\??\.(update|delete)\(|setFlag\(|EmbeddedDocuments\(/);
  assert.match(src, /game\?\.system\?\.id !== 'draw-steel'/);
  assert.match(src, /token\.visible && !s\.token\.document\?\.isSecret/);
  assert.match(src, /find\(\(o\) => o\.visible && !o\.document\?\.isSecret\)/, 'a hidden source of fear gives no direction');
  assert.match(src, /find\(\(o\) => o\.visible && !o\.document\?\.isSecret && o\.id !== s\.token\.id\)/, 'a hidden caster gets no thread');
  assert.match(readFileSync(resolve(ROOT, 'scripts/module.mjs'), 'utf8'), /registerConditionLooks\(\)/);
});

test('weakened drains the token: none at first, full once arrived, back to none as it leaves', () => {
  const at = (t, tOff = null, motion = 'full') => tokenDrain(conditionFrame('weakened', { t0: 0, tOff, end: 'time' }, t, t, motion));
  assert.equal(at(0), 0);
  assert.equal(at(5), 1);
  assert.ok(at(30.45, 30) > 0 && at(30.45, 30) < 1, 'part-way out');
  assert.equal(at(31, 30), 0);
  assert.equal(at(5, null, 'off'), 1, 'Off shows it at once');
  assert.equal(tokenDrain(conditionFrame('dazed', { t0: 0, tOff: null }, 5, 5, 'full')), 0, 'only weakened drains');
  assert.deepEqual(tokenOffset(conditionFrame('weakened', { t0: 0, tOff: null }, 5, 5, 'full')), { x: 0, y: 0 }, 'it never moves the token');
});

test('the drain matrix leaves colours alone at 0 and greys and dims them at 1', () => {
  const id = drainMatrix(0);
  [0, 6, 12, 18].forEach((i) => assert.ok(Math.abs(id[i] - 1) < 1e-9));
  [1, 2, 5, 7, 11, 13].forEach((i) => assert.ok(Math.abs(id[i]) < 1e-9));
  const m = drainMatrix(1), red = [m[0], m[5], m[10]];
  // Pure red keeps a quarter of its colour and loses a fifth of its light.
  assert.ok(red[0] > red[1] && red[1] > 0, 'red is greyed, not removed');
  assert.ok(Math.abs(m[0] + m[1] + m[2] - 0.78) < 1e-9, 'a white pixel dims to 78%');
  assert.equal(m[18], 1, 'opacity is untouched');
});

test('the drain filter comes off when weakened leaves or the look is dropped', () => {
  const src = readFileSync(resolve(ROOT, 'scripts/condition-looks.mjs'), 'utf8');
  assert.match(src, /try \{ drain\(s, 0\); \} catch[^\n]*\n  s\.sprite\?\.destroy/);
  assert.match(src, /mesh\.filters = list; return;/);
  assert.match(src, /if \(s\.drainK && s\.token\.visible && !s\.token\.document\?\.isSecret\) drain\(s, s\.drainK\)/, 'a refresh puts the grey back');
});

test('restrained follows what restrained the token, else the world\'s choice', () => {
  assert.deepEqual(RESTRAINED_VARIANTS, ['manacles', 'stone', 'net', 'lines', 'spectral']);
  assert.equal(restrainedVariant(['Restrained', 'Throw Net']), 'net');
  assert.equal(restrainedVariant(['Restrained', 'Lasso']), 'net');
  assert.equal(restrainedVariant(['Restrained', 'Earthen Grip']), 'stone');
  assert.equal(restrainedVariant(['Restrained', 'Chain Lash']), 'manacles');
  assert.equal(restrainedVariant(['Restrained', 'Ghostly Grasp']), 'spectral');
  assert.equal(restrainedVariant(['Restrained', 'Telekinetic Bind']), 'spectral');
  assert.equal(restrainedVariant(['Restrained', 'Net of Souls']), 'net', 'a net still wins');
  assert.equal(restrainedVariant(['Ghostwalk Fiasco', 'Spiritual'], 'lines'), 'lines', 'only whole words');
  assert.equal(restrainedVariant(['Restrained', 'Grab'], 'lines'), 'lines');
  assert.equal(restrainedVariant([undefined, null], 'stone'), 'stone');
  assert.equal(restrainedVariant(['Cornet'], 'lines'), 'lines', 'a word that only contains "net" is not a net');
  for (const name of ['Nether Grasp', 'Network Lock', 'Rocket Punch', 'Mudslide', 'Ironclad']) assert.equal(restrainedVariant([name], 'lines'), 'lines', name);
  assert.equal(restrainedVariant(['Petrifying Gaze']), 'stone');
});

test('every restrained look draws at every beat and both endings', () => {
  for (const variant of RESTRAINED_VARIANTS) {
    for (const motion of ['full', 'off']) {
      for (const [tOff, t, end] of [[null, 0.2, 'time'], [null, 30, 'time'], [30, 30.4, 'save'], [30, 30.4, 'time']]) {
        const c = fakeContext();
        drawConditions(c, [{ ...conditionFrame('restrained', { t0: 0, tOff, end }, t, t, motion), variant, mem: {} }]);
        assert.ok(c.calls.length > 5, `${variant}/${motion}/${t}/${end}`);
        if (variant === 'spectral') {
          const c2 = fakeContext();
          drawConditions(c2, [{ ...conditionFrame('restrained', { t0: 0, tOff, end }, t, t, motion), variant, src: { x: 60, y: -40 }, mem: {} }]);
          assert.ok(c2.calls.length > 5, `spectral with a caster/${motion}/${t}/${end}`);
        }
      }
    }
  }
});

test('restrained falls back to the world setting, which starts on manacles, and a hidden token shows no look', () => {
  const src = readFileSync(resolve(ROOT, 'scripts/condition-looks.mjs'), 'utf8');
  assert.match(src, /scope: 'world',\n    config: true,\n    type: String,\n    default: 'manacles',/);
  assert.match(src, /fallback: k === 'restrained' \? setting\(RESTRAINED_SETTING\) : undefined/);
  assert.match(src, /return pickLook\(k, \{/);
  for (const v of RESTRAINED_VARIANTS) assert.equal(restrainedVariant(['Restrained'], v), v, `setting ${v} is used when nothing says otherwise`);
  // A token this person can't see: no sprite, and its grey comes off.
  assert.match(src, /if \(!s\.token\.visible \|\| s\.token\.document\?\.isSecret\) \{ s\.sprite\.visible = false;[^\n]*drain\(s, 0\)/);
  assert.match(src, /s\.sprite\.visible = !!s\.token\.visible && !s\.token\.document\?\.isSecret/);
});
