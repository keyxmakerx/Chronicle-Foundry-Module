#!/usr/bin/env node
/** Pins the one screen's shared markup: everything escaped, Stamina and rules read right. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { counter, figures, findRules, person, plainRule, rule, staminaLine, word } from '../scripts/_screen-parts.mjs';

test('names and labels from the world are escaped everywhere', () => {
  const bad = '<img src=x onerror=1>';
  for (const html of [word(bad, { act: bad }), counter(bad, 1, { note: bad }), person({ id: bad, name: bad, img: '"x', tag: bad, right: bad, press: true }),
    figures([[bad, bad]]), rule({ slug: bad, name: bad, short: bad, full: `${bad} more`, open: true })]) {
    assert.ok(!html.includes('<img src=x'), html);
  }
});

test('Stamina is amber at half or less, never wider than its line, and blank without a figure', () => {
  assert.match(staminaLine({ value: 20, max: 40 }), /is-low.*50%/);
  assert.doesNotMatch(staminaLine({ value: 21, max: 40 }), /is-low/);
  assert.match(staminaLine({ value: -8, max: 40 }), /width:0%/);
  assert.match(staminaLine({ value: 90, max: 40 }), /width:100%/);
  assert.match(staminaLine(null), /is-blank/);
});

test('a counter shows − and + only to whoever may change it', () => {
  assert.doesNotMatch(counter('Malice', 3), /<button/);
  assert.equal(counter('Malice', 3, { less: { pool: 'malice', d: -1, label: 'Spend' }, more: { pool: 'malice', d: 1, label: 'Add' } }).match(/<button/g).length, 2);
});

test('glossary marks read as plain words', () => {
  assert.equal(plainRule('Until {@duration eot|the end of the turn} they are {@condition bleeding}.'), 'Until the end of the turn they are bleeding.');
});

test('a rule opens only when there is more to read', () => {
  assert.doesNotMatch(rule({ slug: 'a', name: 'A', short: 'One line.', full: 'One  line.' }), /<button/);
  assert.match(rule({ slug: 'a', name: 'A', short: 'One line.', full: 'One line. Two.' }), /aria-expanded="false"/);
  assert.match(rule({ slug: 'a', name: 'A', short: 'One.', full: 'One.\n\nTwo.', open: true }), /<p>One.<\/p><p>Two.<\/p>/);
});

test('a search puts names first, then rules that mention the words', () => {
  const g = [{ slug: 'prone', name: 'Prone', summary: 'Strikes take a bane.', description: '' }, { slug: 'bane', name: 'Bane', summary: '', description: '' }, { slug: 'double-bane', name: 'Double bane', summary: '', description: '' }];
  assert.deepEqual(findRules(g, 'bane').map((e) => e.slug), ['bane', 'double-bane', 'prone']);
  assert.deepEqual(findRules(g, '  '), []);
});
