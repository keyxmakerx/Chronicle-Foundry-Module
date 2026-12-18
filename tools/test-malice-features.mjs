/**
 * Malice features in the Combat tab: which group a creature is in, which
 * features a fight shows, which the Director can afford, and the drawer.
 * Run: `node --test tools/test-malice-features.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { affordable, drawerView, featuresForFight, groupOf, keywordForms, plainRules } from '../scripts/_malice-features.mjs';
import { liveHtml, scoreLine } from '../scripts/_fight-view.mjs';

const f = (name, group, props = {}) => ({ slug: name.toLowerCase(), name, description: `${name} text`, properties: { group, cost: 3, ...props } });
const items = [
  f('Goblin Mode', 'Goblins', { cost: 2 }),
  f('Big Goblin', 'Goblins', { cost: 5, min_level: 4 }),
  f('Raise Dead', 'Undead', { cost: 4 }),
  f('Fey Trick', 'Fey', { cost: 1 }),
  f('Elder Wolf', 'Wolves', { cost: 1 }),
  f('Brutal', '', { cost: 2 }),
  f('Rare Basic', '', { cost: 9, min_level: 5 }),
];
const t = (k, d) => (d ? `${k}:${d.n}` : k);

test('keyword forms: plural, y to ies, f and fe to ves', () => {
  assert.ok(keywordForms('Goblin').includes('goblins'));
  assert.ok(keywordForms('Harpy').includes('harpies'));
  assert.ok(keywordForms('Wolf').includes('wolves'));
  assert.ok(keywordForms('Knife').includes('knives'));
  assert.deepEqual(keywordForms(''), []);
});

test('group is found from keywords, case-insensitively, plural or not', () => {
  assert.equal(groupOf(['GOBLIN', 'Humanoid'], items), 'Goblins');
  assert.equal(groupOf(['Wolf'], items), 'Wolves');
  assert.equal(groupOf(new Set(['Fey']), items), 'Fey');
  assert.equal(groupOf(['Humanoid'], items), '');
  assert.equal(groupOf(undefined, items), '');
});

test('a fight shows each group present, then Basic', () => {
  const s = featuresForFight(items, [{ keywords: ['Goblin'], level: 1 }, { keywords: ['Undead'], level: 1 }], 3);
  assert.deepEqual(s.map((x) => x.group), ['Goblins', 'Undead', '']);
  assert.deepEqual(s[0].items.map((x) => x.item.name), ['Goblin Mode']);
});

test('min_level shows an item only when a creature of that group has the level', () => {
  const low = featuresForFight(items, [{ keywords: ['Goblin'], level: 1 }, { keywords: ['Goblin'], level: 3 }], 9);
  assert.ok(!low[0].items.some((x) => x.item.name === 'Big Goblin'));
  const high = featuresForFight(items, [{ keywords: ['Goblin'], level: 1 }, { keywords: ['Goblin'], level: 4 }], 9);
  assert.ok(high[0].items.some((x) => x.item.name === 'Big Goblin'));
  // A basic item looks at every creature in the fight.
  assert.ok(high.at(-1).items.every((x) => x.item.name !== 'Rare Basic'));
  const top = featuresForFight(items, [{ keywords: ['Humanoid'], level: 5 }], 9);
  assert.deepEqual(top.map((x) => x.group), ['']);
  assert.ok(top[0].items.some((x) => x.item.name === 'Rare Basic'));
});

test('no foes, no sections; unknown groups only show Basic', () => {
  assert.deepEqual(featuresForFight(items, [], 5), []);
  assert.deepEqual(featuresForFight(null, [{ keywords: ['Goblin'] }], 5), []);
  assert.deepEqual(featuresForFight(items, [{ keywords: ['Dragon'], level: 1 }], 5).map((x) => x.group), ['']);
});

test('affordability compares cost to current Malice and never hides', () => {
  assert.equal(affordable(items[0], 2), true);
  assert.equal(affordable(items[0], 1), false);
  assert.equal(affordable({ properties: {} }, 0), true);
  assert.equal(affordable(items[0], null), true);
  const s = featuresForFight(items, [{ keywords: ['Goblin'], level: 1 }], 2);
  assert.equal(s.at(-1).items.find((x) => x.item.name === 'Brutal').affordable, true);
  const poor = featuresForFight(items, [{ keywords: ['Goblin'], level: 1 }], 1);
  assert.equal(poor[0].items[0].affordable, false);
});

test('drawer view: cost text, tiers, markup reduced, dimmed', () => {
  assert.equal(plainRules('is {@condition taunted|taunts} and {@condition slowed}'), 'is taunts and slowed');
  const sections = featuresForFight([f('Spit', 'Goblins', { cost: 3, tier1: '2 damage', tier2: '4', tier3: '6', effect: 'It {@condition bleeds}' }),
    f('Free', '', { cost_text: 'Special' })], [{ keywords: ['Goblin'], level: 1 }], 1);
  const v = drawerView(sections, { basic: 'Basic', cost: (n) => `${n} Malice` });
  assert.equal(v[0].title, 'Goblins');
  assert.deepEqual(v[0].items[0], { name: 'Spit', cost: '3 Malice', dim: true, lines: ['It bleeds', '2 damage', '4', '6'] });
  assert.equal(v[1].title, 'Basic');
  assert.equal(v[1].items[0].cost, 'Special');
});

test('the tab shows the word and drawer for the Director only, escaped', () => {
  const features = drawerView(featuresForFight([f('<b>x</b>', 'Goblins')], [{ keywords: ['Goblin'], level: 1 }], 5), { basic: 'Basic', cost: (n) => `${n} M` });
  const base = { gm: true, malice: 5, tokens: null, maliceFeatures: features };
  assert.ok(scoreLine(base, t).includes('data-fight="malicefeatures"'));
  assert.ok(!scoreLine({ ...base, maliceFeatures: null }, t).includes('malicefeatures'));
  assert.ok(!scoreLine({ ...base, gm: false }, t).includes('malicefeatures'));
  const open = liveHtml({ ...base, title: 'F', round: 1, pick: 'foes', heroes: [], foes: [], notes: [], maliceOpen: true }, t);
  assert.ok(open.includes('cs-fmalice') && !open.includes('<b>x</b>') && open.includes('&lt;b&gt;x'));
  const shut = liveHtml({ ...base, title: 'F', round: 1, pick: 'foes', heroes: [], foes: [], notes: [] }, t);
  assert.ok(!shut.includes('cs-fmalice'));
  const player = liveHtml({ ...base, gm: false, title: 'F', round: 1, pick: 'foes', heroes: [], foes: [], notes: [], maliceOpen: true }, t);
  assert.ok(!player.includes('cs-fmalice'));
});

test('camel-case keyword keys match spaced group names', () => {
  const items = [{ properties: { group: 'Voiceless Talkers' } }, { properties: { group: 'High Elves' } }];
  assert.equal(groupOf(['voicelessTalker'], items), 'Voiceless Talkers');
  assert.equal(groupOf(['highElf'], items), 'High Elves');
});
