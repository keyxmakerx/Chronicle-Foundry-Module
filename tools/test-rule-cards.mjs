/**
 * Rules at hand on Foundry sheets (scripts/_rule-cards.mjs): the glossary is
 * trimmed and clamped, an actor's abilities name the rules it lists, and the
 * drawer escapes what Chronicle sends.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { trimGlossary, shortOf, rulesFor, actorTexts, drawerHtml, plainText } from '../scripts/_rule-cards.mjs';

const RAW = [
  { slug: 'grabbed', name: 'Grabbed', summary: 'Speed 0. Can\'t be force moved by anyone else.', description: 'A creature who is grabbed has speed 0.\n\nMore of the rule.', properties: { category: 'condition' } },
  { slug: 'potency', name: 'Potency', summary: 'An extra effect lands only if the target\'s characteristic is lower.', description: 'Potency, in full.', properties: { category: 'combat' } },
  { slug: 'malice', name: 'Malice', summary: 'The Director\'s resource.', description: 'Malice, in full.', properties: { category: 'resource' } },
  { slug: 'escape-grab', name: 'Escape Grab', summary: 'A maneuver to escape.', description: 'Escape Grab, in full.', properties: { category: 'action' } },
  { slug: 'speed', name: 'Speed', summary: 'How far.', description: 'Speed, in full.', properties: { category: 'movement' } },
  { slug: 'fury', name: 'Fury', summary: 'A class.', description: 'Not a rule.', properties: { category: 'subclass' } },
  { slug: 'bad slug', name: 'X', properties: { category: 'combat' } },
  'junk', null,
];

test('the glossary keeps rule entries only, once each, with clamped text', () => {
  const g = trimGlossary([...RAW, RAW[0], { slug: 'long', name: 'Long', description: 'x'.repeat(9000), properties: { category: 'combat' } }]);
  assert.deepEqual(g.map((e) => e.slug), ['grabbed', 'potency', 'malice', 'escape-grab', 'speed', 'long']);
  assert.equal(g.find((e) => e.slug === 'long').description.length, 4000);
  assert.deepEqual(trimGlossary({ not: 'a list' }), []);
});

test('a rule opens with its line, or the first sentence of a long one', () => {
  assert.equal(shortOf(RAW[0]), 'Speed 0. Can\'t be force moved by anyone else.');
  assert.equal(shortOf({ summary: 'y'.repeat(300), description: 'First sentence is here. Second.' }), 'First sentence is here.');
});

test('an actor lists the rules its abilities use, in order, once each, without the everyday ones', () => {
  const g = trimGlossary(RAW);
  const items = rulesFor([
    'Haymaker 12 damage; M < 2 grabbed and a bane on the Escape Grab maneuver. Speed 5.',
    'Throw (1 Malice) The target is grabbed again; A < 1 frightened.',
    'It takes a bane on Escape Grab.',
  ], [...g, { slug: 'grab', name: 'Grab', summary: 'Grab.', description: 'Grab, in full.', category: 'action' }]);
  assert.deepEqual(items.map((i) => i.name), ['M < 2', 'Grabbed', 'Escape Grab', '1 Malice', 'A < 1']);
  assert.equal(items[0].line, 'Lands only if the target’s Might is below 2.');
  assert.equal(items[3].kind, 'Director’s resource');
  assert.equal(items[1].full, 'A creature who is grabbed has speed 0.\n\nMore of the rule.');
});

test('the texts come from abilities and features, as plain words', () => {
  const actor = { items: [
    { type: 'ability', name: 'Haymaker', system: { power: { effects: { a: { text: '<p>M &lt; 2 <b>grabbed</b></p>' } } }, keywords: new Set(['Melee']) } },
    { type: 'class', name: 'Fury', system: { description: 'grabbed everywhere' } },
  ] };
  const texts = actorTexts(actor);
  assert.ok(texts.includes('Haymaker'));
  assert.ok(texts.some((x) => /M < 2 grabbed/.test(x)));
  assert.ok(!texts.some((x) => /everywhere/.test(x)), 'a class is not a fighting item');
  assert.equal(plainText('a&nbsp;<i>b</i>'), 'a b ');
});

test('the drawer folds each rule to a line and unfolds a pressed one', () => {
  const g = trimGlossary(RAW);
  const items = rulesFor(['grabbed'], g);
  const words = { who: 'Brawler', title: 'Rules at hand', hint: 'Hint', empty: 'Empty', close: 'Close' };
  const shut = drawerHtml(items, words, new Set());
  assert.match(shut, /data-rah-key="grabbed\|Grabbed" aria-expanded="false"/);
  assert.ok(!/cs-rah-full/.test(shut));
  const open = drawerHtml(items, words, new Set(['grabbed|Grabbed']));
  assert.match(open, /<div class="cs-rah-full"><p>A creature who is grabbed has speed 0\.<\/p><p>More of the rule\.<\/p><\/div>/);
  assert.match(drawerHtml([], words, new Set()), /Empty/);
});

test('the drawer escapes Chronicle text and the actor name', () => {
  const items = [{ id: 'x', name: '<img src=x onerror=1>', kind: '<b>', line: '<script>', full: '"><svg>' }];
  const h = drawerHtml(items, { who: '<i>', title: 'T', hint: 'H', empty: 'E', close: '"x' }, new Set(['x|<img src=x onerror=1>']));
  assert.ok(!/<img|<script|<svg|<i>|<b><\/small>|<small><b>/.test(h));
  assert.match(h, /&lt;img src=x onerror=1&gt;/);
  assert.match(h, /aria-label="&quot;x"/);
});
