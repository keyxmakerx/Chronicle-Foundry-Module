#!/usr/bin/env node
/** Pins what the respite, letters and the night share (scripts/_moments.mjs), and that each word they use exists. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answersFor, cleanLines, dayPart, readState } from '../scripts/_moments.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const en = JSON.parse(read('lang/en.json')).CHRONICLE;

test('the part of the day, on any length of day', () => {
  assert.deepEqual([0, 4, 5, 11, 12, 16, 17, 20, 21, 23].map((h) => dayPart(h)),
    ['BeforeDawn', 'BeforeDawn', 'Morning', 'Morning', 'Afternoon', 'Afternoon', 'Evening', 'Evening', 'Night', 'Night']);
  assert.equal(dayPart(5, 10), 'Afternoon');
  for (const bad of [undefined, -1, 24, 'x']) assert.equal(dayPart(bad), '');
});

test('a stored state is read only when it is whole and of this version', () => {
  assert.deepEqual(readState('{"v":1,"a":2}'), { v: 1, a: 2 });
  for (const bad of ['', null, '{', '[]', 'null', '{"v":2}', { v: 1 }]) assert.equal(readState(bad), null);
});

test('a box of lines comes back clean and capped', () => {
  assert.deepEqual(cleanLines(' a \n\n b\r\nc', 2, 10), ['a', 'b']);
  assert.deepEqual(cleanLines(undefined, 2, 10), []);
});

test('a hero answers to its assigned player, not to everyone who owns it', () => {
  const ann = { id: 'ann', isGM: false, character: { id: 'h1' } };
  const bob = { id: 'bob', isGM: false, character: null };
  const gm = { id: 'gm', isGM: true, character: { id: 'h1' } };
  const users = [ann, bob, gm];
  const all = () => true;
  assert.equal(answersFor(ann, 'h1', users, all), true);
  assert.equal(answersFor(bob, 'h1', users, all), false);
  assert.equal(answersFor(bob, 'h2', users, all), true, 'nobody is assigned, so any owner answers');
  assert.equal(answersFor(bob, 'h2', users, () => false), false);
  assert.equal(answersFor(gm, 'h1', users, all), false);
  assert.equal(answersFor(ann, 'h1', users, (u) => u !== ann), false, 'assigned but no longer an owner');
});

test('every string the three windows ask for is in the language file', () => {
  const missing = [];
  for (const [file, root] of [['respite', 'Respite'], ['letters', 'Letter'], ['night', 'Night']]) {
    for (const [, key] of read(`scripts/${file}.mjs`).matchAll(/'((?:[A-Z][A-Za-z]+)(?:\.[A-Za-z]+)*)'/g)) {
      const at = key.split('.').reduce((o, k) => o?.[k], en[root]);
      const used = new RegExp(`t\\((?:[^()]*[?:] )?'${key.replace('.', '\\.')}'`).test(read(`scripts/${file}.mjs`));
      if (used && typeof at !== 'string') missing.push(`${root}.${key}`);
    }
  }
  assert.deepEqual(missing, []);
  for (const e of ['Empty', 'TooLong', 'NotYours', 'Read', 'NoGM', 'NotSecure', 'NoAnswer', 'Gone']) assert.equal(typeof en.Letter.Errors[e], 'string', e);
  for (const p of ['BeforeDawn', 'Morning', 'Afternoon', 'Evening', 'Night']) assert.equal(typeof en.Moments.Part[p], 'string', p);
});

test('the three states are world settings nobody edits by hand, and the night is covered before the map draws', () => {
  const src = read('scripts/settings.mjs');
  for (const k of ['respiteState', 'heldLetters', 'nightState']) assert.ok(src.includes(`['${k}', 'chronicle`), k);
  const mod = read('scripts/module.mjs');
  assert.ok(mod.indexOf('coverMapEarly();') < mod.indexOf("Hooks.once('ready'"), 'at init, before ready');
  assert.match(read('scripts/night.mjs'), /Hooks\.once\('canvasInit'/);
});

test('a moment over a picture stays dark, and the letter\'s panel follows the theme', () => {
  assert.match(read('scripts/respite.mjs'), /'cs-mo theme-dark'/);
  assert.match(read('scripts/night.mjs'), /'cs-mo theme-dark'/);
  assert.match(read('scripts/letters.mjs'), /className = 'cs-mo'/);
  assert.match(read('styles/moments.css'), /\.cs-mo-panel \{[^}]*var\(--cs-surface\)/);
});
