/**
 * Malice features in the Combat tab: which group a creature is in, which
 * features a fight shows, which the Director can afford, and the folds in the turn panel.
 * Run: `node --test tools/test-malice-features.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { affordable, drawerView, featuresForFight, groupOf, keywordForms, plainRules } from '../scripts/_malice-features.mjs';
import { liveHtml, maliceFoldHtml, scoreLine } from '../scripts/_fight-view.mjs';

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

test('fold view: cost text, tiers, markup reduced, dimmed', () => {
  assert.equal(plainRules('is {@condition taunted|taunts} and {@condition slowed}'), 'is taunts and slowed');
  const sections = featuresForFight([f('Spit', 'Goblins', { cost: 3, tier1: '2 damage', tier2: '4', tier3: '6', effect: 'It {@condition bleeds}' }),
    f('Free', '', { cost_text: 'Special' })], [{ keywords: ['Goblin'], level: 1 }], 1);
  const v = drawerView(sections, { basic: 'Basic', cost: (n) => `${n} Malice` });
  assert.equal(v[0].title, 'Goblins');
  assert.deepEqual(v[0].items[0], { name: 'Spit', cost: '3 Malice', dim: true, lines: ['It bleeds', '2 damage', '4', '6'] });
  assert.equal(v[1].title, 'Basic');
  assert.equal(v[1].items[0].cost, 'Special');
});

const tt = (k, d) => (d ? `${k}:${d.n}` : k);
const foldView = (malice, over = {}) => {
  const features = drawerView(featuresForFight([f('Cheap <b>x</b>', 'Goblins', { cost: 2 }), f('Dear', 'Goblins', { cost: 7 }), f('Dearer', '', { cost: 8 })],
    [{ keywords: ['Goblin'], level: 1 }], malice), { basic: 'Basic', cost: (n) => `${n} M` });
  return { gm: true, malice, tokens: null, maliceFeatures: features, ...over };
};

test('the turn panel folds in only what Malice covers, counts the rest, escaped', () => {
  const html = scoreLine(foldView(5), tt);
  assert.ok(html.includes('MaliceNow:1') && html.includes('MaliceMoreMany:2'));
  assert.equal((html.match(/<details/g) ?? []).length, 1);
  assert.ok(!html.includes('Dear') && !html.includes('<b>x</b>') && html.includes('Cheap &lt;b&gt;x'));
  assert.ok(html.includes('<summary><b>') && html.includes('2 M') && !html.includes('malicefeatures'));
  assert.ok(!/<details[^>]* open/.test(html));
  assert.ok(scoreLine(foldView(7), tt).includes('MaliceMoreOne:1'));
  assert.ok(!scoreLine(foldView(9), tt).includes('MaliceMore'));
});

test('nothing affordable leaves only the more line; no features leaves nothing', () => {
  const html = maliceFoldHtml(foldView(0), tt);
  assert.ok(html.includes('MaliceMoreMany:3') && !html.includes('<details') && !html.includes('MaliceNow'));
  assert.equal(maliceFoldHtml(foldView(5, { maliceFeatures: [] }), tt), '');
  assert.equal(maliceFoldHtml(foldView(5, { maliceFeatures: null }), tt), '');
});

test('open folds come back from the passed set; players get nothing', () => {
  const open = maliceFoldHtml(foldView(5, { maliceOpen: new Set(['Cheap <b>x</b>']) }), tt);
  assert.ok(/<details[^>]* open>/.test(open));
  assert.ok(!/<details[^>]* open/.test(maliceFoldHtml(foldView(5, { maliceOpen: new Set(['Other']) }), tt)));
  const base = { title: 'F', round: 1, pick: 'foes', heroes: [], foes: [], notes: [] };
  assert.ok(liveHtml({ ...foldView(5), ...base }, tt).includes('cs-fmalice'));
  const player = liveHtml({ ...foldView(5, { gm: false }), ...base, maliceOpen: new Set(['Cheap <b>x</b>']) }, tt);
  assert.ok(!player.includes('cs-fmalice') && !player.includes('Cheap'));
});

test('camel-case keyword keys match spaced group names', () => {
  const items = [{ properties: { group: 'Voiceless Talkers' } }, { properties: { group: 'High Elves' } }];
  assert.equal(groupOf(['voicelessTalker'], items), 'Voiceless Talkers');
  assert.equal(groupOf(['highElf'], items), 'High Elves');
});
