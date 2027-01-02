#!/usr/bin/env node
/**
 * Chronicle's own 3D dice in Foundry (scripts/_dice-engine.mjs,
 * scripts/chronicle-dice.mjs): the engine's same-origin URLs, the dice a
 * chat roll carries, the look and crits a roll is thrown with (Draw
 * Steel's main-action crit included, and the off switch reaching the d10
 * flourish), and the wiring that keeps an installed
 * Dice So Nice from throwing the same roll twice.
 *
 * Run: node --test tools/test-chronicle-dice.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import vm from 'node:vm';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DICE_ENGINE_SOURCES, DICE_MODES, cleanLook, cleanMode, defaultMode, engineUrls, groupsFromRolls,
  readLooks, rememberLook, tableFor, critRolls,
} from '../scripts/_dice-engine.mjs';
import { dieVerdicts } from '../scripts/_crit-rule.mjs';
import {
  buildChatData, buildRollData, chronicleThrowFlag, pickOf, picksOf, sharedRolls,
} from '../scripts/_roll-relay.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

test('the engine loads from the module\'s own folder, by one URL, with any route prefix', () => {
  assert.deepEqual(engineUrls('/modules/chronicle-sync/vendor/chronicle/'), {
    engine: '/modules/chronicle-sync/vendor/chronicle/dice/engine.js',
    libs: {
      three: '/modules/chronicle-sync/vendor/chronicle/three-dice.min.js',
      cannon: '/modules/chronicle-sync/vendor/chronicle/cannon-es.js',
    },
  });
  assert.equal(engineUrls('/game/modules/chronicle-sync/vendor/chronicle').engine, '/game/modules/chronicle-sync/vendor/chronicle/dice/engine.js');
});

test('the vendored engine accepts the module\'s paths (Chronicle\'s own same-origin check)', async () => {
  const E = await import(join(ROOT, 'vendor/chronicle/dice/engine.js'));
  const u = engineUrls('/modules/chronicle-sync/vendor/chronicle');
  assert.equal(E.libAllowed(u.libs.three), true);
  assert.equal(E.libAllowed(u.libs.cannon), true);
  assert.equal(E.libAllowed('https://elsewhere.example/three.js'), false);
});

test('every engine file keeps Chronicle\'s folders, so its relative imports resolve', () => {
  for (const [file, source] of DICE_ENGINE_SOURCES) {
    if (source.startsWith('static/js/dice/')) assert.equal(file, `dice/${source.slice('static/js/dice/'.length)}`);
  }
});

test('the mode is Chronicle\'s dice or off; a stored Dice So Nice reads as Chronicle\'s, and Dice So Nice never changes the default', () => {
  assert.equal(defaultMode(), 'chronicle');
  assert.equal(defaultMode(true), 'chronicle');
  assert.deepEqual([...DICE_MODES], ['chronicle', 'off']);
  assert.equal(cleanMode('dice-so-nice'), 'chronicle');
  assert.equal(cleanMode('dice-so-nice', defaultMode(true)), 'chronicle');
  assert.equal(cleanMode('off'), 'off');
  assert.equal(cleanMode('nonsense'), 'chronicle');
  assert.equal(cleanMode(undefined), 'chronicle');
});

const term = (faces, results) => ({ class: 'Die', faces, results: results.map((r) => (typeof r === 'number' ? { result: r, active: true } : r)) });

test('a roll\'s dice become groups, one per die term, kept dice marked', () => {
  const g = groupsFromRolls([{ terms: [term(10, [7, 12]), { class: 'OperatorTerm', operator: '+' }, { class: 'NumericTerm', number: 2 }] }]);
  // 12 is not a d10 face, so it is left out rather than thrown wrong.
  assert.deepEqual(g, [{ label: '', dice: [{ sides: 10, value: 7, counts: true }] }]);
  const adv = groupsFromRolls([{ terms: [term(20, [{ result: 4, active: false, discarded: true }, { result: 17, active: true }])] }]);
  assert.deepEqual(adv[0].dice.map((d) => d.counts), [false, true]);
});

test('a d100 is thrown as its tens and units dice; unknown dice are left out', () => {
  const g = groupsFromRolls([{ terms: [term(100, [47, 100]), term(3, [2])] }]);
  assert.deepEqual(g[0].dice.map((d) => [d.tens || false, d.value]), [[true, 40], [false, 7], [true, 0], [false, 10]]);
  assert.equal(g.length, 1);
  assert.equal(groupsFromRolls([{ terms: [term(3, [2])] }]), null);
  assert.equal(groupsFromRolls(null), null);
});

test('a huge roll is capped, never thrown in full', () => {
  const g = groupsFromRolls([{ terms: [term(6, Array.from({ length: 100 }, () => 3))] }]);
  assert.equal(g[0].dice.length, 30);
});

test('Draw Steel: only a main action\'s natural 19 or 20 gives the two d10 a crit verdict', () => {
  const roll = (a, b, type = 'ability', ability = 'Actor.a.Item.i') => ({ options: { type, ability }, terms: [term(10, [a, b]), { class: 'OperatorTerm', operator: '+' }, { class: 'NumericTerm', number: 2 }] });
  const verdicts = (r, judge) => dieVerdicts([r], judge);
  assert.deepEqual(verdicts(roll(9, 10), () => true), ['succ', 'succ']);
  assert.deepEqual(verdicts(roll(8, 10), () => false), ['', '']);
  assert.deepEqual(verdicts(roll(9, 10), () => { throw new Error('unreadable'); }), ['', ''], 'a failure is no crit');
  const groups = groupsFromRolls([roll(9, 10)], verdicts(roll(9, 10), () => true));
  assert.deepEqual(groups[0].dice.map((d) => d.crit), ['succ', 'succ']);
  const none = groupsFromRolls([roll(9, 10)], verdicts(roll(9, 10), () => false));
  assert.deepEqual(none[0].dice.map((d) => d.crit), ['none', 'none']);
});

test('a relayed Chronicle roll carries its roller\'s dice and the server\'s crits to every client', () => {
  const payload = {
    id: 'r1', origin: 'chronicle', label: 'Might', total: 22, mode: 'public', formula: '2d10+2', modifier: 2,
    dice: [{ sides: 10, value: 9, crit: 'succ' }, { sides: 10, value: 10, crit: 'succ' }],
    rollerDice: { set: 'opal', colour: 'fire', critSucc: 'seal', critFail: 'pit', own: true },
  };
  assert.deepEqual(chronicleThrowFlag(payload), { look: { set: 'opal', colour: 'fire', succ: 'seal', fail: 'pit' }, crits: ['succ', 'succ'] });
  const data = buildChatData(payload, {});
  assert.deepEqual(data.flags['chronicle-sync'].roll.throw.crits, ['succ', 'succ']);
  const groups = groupsFromRolls([buildRollData(payload)], chronicleThrowFlag(payload).crits);
  assert.deepEqual(groups[0].dice.map((d) => d.crit), ['succ', 'succ']);
});

test('a die Chronicle\'s engine can\'t throw never shifts the crits onto another die', () => {
  const payload = {
    id: 'r2', total: 22, dice: [{ sides: 3, value: 2 }, { sides: 20, value: 20, crit: 'succ' }, { sides: 6, value: 9 }, { sides: 6, value: 1 }],
  };
  const flag = chronicleThrowFlag(payload);
  // The d6 showing 9 is dropped before the chat roll is built, so it has no verdict either.
  assert.deepEqual(flag.crits, ['', 'succ', '']);
  const groups = groupsFromRolls([buildRollData(payload)], flag.crits);
  assert.deepEqual(groups.flatMap((g) => g.dice.map((d) => [d.sides, d.crit])), [[20, 'succ'], [6, 'none']]);
});

test('Chronicle\'s echo of a Foundry roll names its message, roll and dice', () => {
  const rollerDice = { set: 'vampire', colour: 'ruby', critSucc: 'bloodcrown', critFail: 'coffin' };
  const look = { set: 'vampire', colour: 'ruby', succ: 'bloodcrown', fail: 'coffin' };
  assert.deepEqual(pickOf({ origin: 'foundry', originId: 'abc123', rollerDice }), { messageId: 'abc123', index: 0, look });
  assert.equal(pickOf({ origin: 'foundry', originId: 'abc123:2', rollerDice }).index, 2);
  assert.equal(pickOf({ origin: 'chronicle', originId: 'abc123', rollerDice }), null);
  assert.equal(pickOf({ origin: 'foundry', originId: 'a.b', rollerDice }), null);
  assert.equal(pickOf({ origin: 'foundry', originId: 'abc123' }), null);
  assert.deepEqual(picksOf({ flags: { 'chronicle-sync': { dicePick: { 0: look } } } }), { 0: look });
  assert.deepEqual(picksOf({}), {});
});

test('each roll of a message plays its own crit effect', () => {
  const d20 = (result) => ({ terms: [{ faces: 20, results: [{ result, active: true }] }] });
  const rolls = [d20(20), d20(7), d20(1)];
  const groups = groupsFromRolls(rolls, undefined, { 0: { succ: 'bloodcrown' }, 2: { fail: 'coffin' } });
  assert.deepEqual(groups.map((g) => [g.dice[0].succ, g.dice[0].fail]), [['bloodcrown', undefined], [undefined, undefined], [undefined, 'coffin']]);
  assert.deepEqual(critRolls(rolls), [0, 2]);
  // With verdicts (Draw Steel) they alone decide, never the d20 rule.
  assert.deepEqual(critRolls(rolls, ['none', 'succ', 'none']), [1]);
});

test('only a roll Chronicle will be sent is waited for', () => {
  const roll = { formula: '1d20', total: 20, dice: [{ faces: 20, results: [{ result: 20, active: true }] }] };
  const ctx = { isGM: (id) => id === 'gm', foundryUserId: 'p1' };
  const message = { id: 'm1', author: { id: 'p1' }, rolls: [roll, roll] };
  assert.deepEqual(sharedRolls(message, ctx), [0, 1]);
  assert.deepEqual(sharedRolls({ ...message, whisper: ['p1'] }, ctx), []);
});

test('a look keeps only plain ids, so a bad value means the default, never a bad import', () => {
  assert.deepEqual(cleanLook({ set: '../../evil', colour: 'Fire', succ: 'godlight' }), { set: '', colour: '', succ: 'godlight', fail: '' });
  assert.deepEqual(tableFor({ set: 'opal', colour: '' }), { set: 'opal' });
  assert.deepEqual(tableFor({ set: 'opal' }, { crits: false }), { set: 'opal', crits: false });
});

test('the Crit animations setting also turns off the vendored engine\'s d10 flourish', async () => {
  const window = { crypto: webcrypto, Chronicle: {} };
  vm.runInNewContext(read('vendor/chronicle/dice.js'), { window, Uint32Array, Promise, setTimeout });
  const I = window.Chronicle.dice._internal;
  const on = (crits) => I.flourishOn(I.withTable({ table: tableFor({ set: 'opal' }, { crits }) }));
  assert.equal(on(true), true);
  assert.equal(on(false), false);
  // The engine decides which dice from the die alone: a d10's 10 and 1, never the percentile tens die.
  const E = await import(join(ROOT, 'vendor/chronicle/dice/engine.js'));
  const dice = [{ sides: 10, value: 10 }, { sides: 10, value: 1 }, { sides: 100, value: 10 }, { sides: 20, value: 1 }];
  assert.deepEqual(E.flourishes(dice, {}).map((x) => x.kind), ['ten', 'one']);
  assert.deepEqual(E.flourishes(dice, { flourish: false }), []);
});

test('the GM remembers each player\'s Chronicle dice, writing only a change', () => {
  const first = rememberLook('{}', 'abcDEF123', { set: 'opal', colour: 'fire' });
  assert.deepEqual(first, { abcDEF123: { set: 'opal', colour: 'fire', succ: '', fail: '' } });
  assert.equal(rememberLook(JSON.stringify(first), 'abcDEF123', { set: 'opal', colour: 'fire' }), null);
  assert.equal(rememberLook('{}', 'bad id!', { set: 'opal' }), null);
  assert.equal(rememberLook('{}', 'abc', {}), null);
  assert.deepEqual(readLooks('not json'), {});
  assert.deepEqual(readLooks({ 'x y': { set: 'opal' }, ok1: { set: 'opal' } }), { ok1: { set: 'opal', colour: '', succ: '', fail: '' } });
});

test('wiring: every client throws, Dice So Nice is told to skip in both its hooks, and the mat starts the stage first', () => {
  const src = read('scripts/chronicle-dice.mjs');
  assert.match(src, /Hooks\.on\('createChatMessage'/);
  assert.match(src, /Hooks\.on\('diceSoNiceMessagePreProcess', skip\)/);
  assert.match(src, /Hooks\.on\('diceSoNiceMessageProcessed', skip\)/);
  assert.match(src, /isContentVisible === false/);
  assert.match(read('scripts/module.mjs'), /registerChronicleDiceHooks\(\)/);
  const mat = read('scripts/dice-mat.mjs');
  assert.match(mat, /loadVendored\(\[MAT_FILES\[0\], STAGE_FILE, \.\.\.MAT_FILES\.slice\(1\)\]\)/);
  assert.match(mat, /readyTrayStage\(shim\.diceTrayStage\)/);
  const lang = JSON.parse(read('lang/en.json')).CHRONICLE.ThrownDice;
  assert.ok(lang.Mode.chronicle && lang.Mode.off && !lang.Mode['dice-so-nice'] && lang.Crits.Name && lang.Failed);
  // A failed start is said once, and Off keeps an installed Dice So Nice from throwing too.
  assert.match(src, /if \(warned\) return;/);
  assert.match(src, /throwMessage\(message\)\.catch\(warnOnce\)/);
  assert.match(src, /diceMode\(\) === 'off' \|\| throwsHere/);
  assert.match(src, /await engine\.libs\(\)/);
  assert.match(src, /await waitForPicks\(message, waiting\)/);
  assert.match(src, /setTimeout\(done, PICK_WAIT_MS\)/);
  assert.match(read('scripts/roll-relay.mjs'), /origin === 'foundry'\) return this\._keepPick/);
});
