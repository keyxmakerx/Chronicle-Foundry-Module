// A campaign's own class as a Draw Steel class item: its numbers, and its
// level table as advancements in the shape Draw Steel 1.3 defines (a
// collection keyed by id; `requirements.level`; an item grant's `pool` of
// uuids and `chooseN`; a skill step's `skills.choices`; a language step's
// `languages`; a characteristic step's per-key 1 / -1 and `max`).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  classFieldDef, classLevels, classParts, classPerkNames, classAdvancements, classItemData, classItemStep, partKey, stableId,
  ENTRY_CLASS_FLAG, ENTRY_CLASS_PART_FLAG,
} from '../scripts/_class-entry-item.mjs';
import { applyClassEntry } from '../scripts/_class-entry-apply.mjs';

const FLAG = 'chronicle-sync';
const SKILLS = { navigate: { label: 'Navigate' }, handleAnimals: { label: 'Handle Animals' } };
const LANGS = { caelian: { label: 'Caelian' }, vaslorian: { label: 'Vaslorian' } };
const CLASS_DEF = {
  key: 'class', foundry_collection: 'items', foundry_item_type: ['class'], foundry_item_single: true,
  foundry_entry_fields: {
    starting_stamina: { path: 'system.stamina.starting', format: 'number' },
    stamina_per_level: { path: 'system.stamina.level', format: 'number' },
    recoveries: { path: 'system.recoveries', format: 'number' },
    heroic_resource: { path: 'system.primary', format: 'text' },
  },
};
const entry = (levels, extra = {}) => ({
  slug: 'stormcaller', name: 'Stormcaller', summary: 'Weather on a leash.', description: 'Calls the storm.', updatedAt: '2026-12-01T00:00:00Z',
  properties: { starting_stamina: 18, stamina_per_level: 9, recoveries: 8, heroic_resource: 'tempest', levels, ...extra },
});
const TABLE = () => [
  { level: 1, gives: [
    { id: 'g1', kind: 'feature', name: 'Storm Surge', description: 'Wind at your back.' },
    { id: 'g2', kind: 'ability', ability: { name: 'Crackle', type: 'Action', distance: 'Ranged 5', effect: 'Zap.' } },
  ], asks: [{ id: 'a1', kind: 'skill', count: 1, from: ['Navigate', 'Handle Animals', 'Juggling'] }] },
  { level: 4, gives: [
    { id: 'g3', kind: 'increase', stat: 'reason', amount: 1 },
    { id: 'g4', kind: 'increase', stat: 'stamina_max', amount: 3 },
  ], asks: [
    { id: 'a2', kind: 'language', count: 1, from: ['Caelian', 'Vaslorian'] },
    { id: 'a3', kind: 'perk', count: 1, from: ['Team Leader', 'No Such Perk'] },
    { id: 'a4', kind: 'feature', count: 1, options: [{ name: 'Thunderhead', description: 'Boom.' }, { name: 'Eye of the Gale' }] },
  ] },
  { level: 12, gives: [{ id: 'g9', kind: 'feature', name: 'Too High' }] },
];

test('the class field opts in by mapping its entry onto the item', () => {
  assert.equal(classFieldDef([{ ...CLASS_DEF, foundry_entry_fields: undefined }]), null);
  assert.equal(classFieldDef([{ key: 'level', foundry_item_type: ['class'], foundry_item_single: true, foundry_entry_fields: {} }, CLASS_DEF]), CLASS_DEF);
});

test('only levels the system has are read, and each feature and ability becomes one item', () => {
  const e = entry(TABLE());
  assert.deepEqual(classLevels(e).map((r) => r.level), [1, 4]);
  const parts = classParts(e);
  assert.deepEqual(parts.map((p) => `${p.type}:${p.name}`), ['feature:Storm Surge', 'ability:Crackle', 'feature:Thunderhead', 'feature:Eye of the Gale']);
  assert.deepEqual(parts[0].data, {
    name: 'Storm Surge', type: 'feature', system: { description: { value: '<p>Wind at your back.</p>' } },
    flags: { [FLAG]: { chronicleMade: true, [ENTRY_CLASS_PART_FLAG]: 'stormcaller:feature:storm surge' } },
  });
  assert.equal(parts[1].data.type, 'ability');
  assert.equal(parts[1].data.flags[FLAG][ENTRY_CLASS_PART_FLAG], 'stormcaller:ability:crackle');
  assert.deepEqual(classPerkNames(e), ['Team Leader', 'No Such Perk']);
});

test('a feature whose text still holds GM-only content is left out, never saved', () => {
  const e = entry([{ level: 1, gives: [{ kind: 'feature', name: 'Hidden', description: '<p>Open <span data-secret="true">SECRET</span></p>' }] }]);
  const [part] = classParts(e);
  assert.deepEqual(part, { key: 'stormcaller:feature:hidden', type: 'feature', name: 'Hidden', held: true });
  const { advancements, skipped } = classAdvancements(e, { partUuid: () => null, perkUuid: () => null });
  assert.deepEqual(advancements, {});
  assert.deepEqual(skipped, ['Level 1: feature “Hidden”']);
});

test('the table becomes the system\'s advancements, and what it has no step for is named', () => {
  const e = entry(TABLE());
  const uuid = (key) => `Item.${key}`;
  const { advancements, skipped } = classAdvancements(e, {
    partUuid: uuid, perkUuid: (n) => (n === 'Team Leader' ? 'Compendium.ds.perks.Item.tl' : null), skills: SKILLS, languages: LANGS,
  });
  const steps = Object.values(advancements);
  for (const [id, a] of Object.entries(advancements)) {
    assert.equal(a._id, id);
    assert.match(id, /^[A-Za-z0-9]{16}$/);
    assert.ok(a.name && a.type && Number.isInteger(a.requirements.level));
  }
  const at = (level, type) => steps.filter((a) => a.requirements.level === level && a.type === type);
  assert.deepEqual(at(1, 'itemGrant').map((a) => [a.pool, a.chooseN]), [[[{ uuid: uuid(partKey(e, 'feature', 'Storm Surge')) }, { uuid: uuid(partKey(e, 'ability', 'Crackle')) }], null]]);
  assert.deepEqual(at(1, 'skill').map((a) => [a.chooseN, a.skills]), [[1, { groups: [], choices: ['navigate', 'handleAnimals'] }]]);
  assert.deepEqual(at(4, 'characteristic').map((a) => [a.characteristics, a.max]), [[{ might: -1, agility: -1, reason: 1, intuition: -1, presence: -1 }, 5]]);
  assert.deepEqual(at(4, 'language').map((a) => [a.chooseN, a.languages]), [[1, ['caelian', 'vaslorian']]]);
  const grants = at(4, 'itemGrant');
  assert.deepEqual(grants.map((a) => [a.chooseN, a.pool.map((p) => p.uuid)]), [
    [1, ['Compendium.ds.perks.Item.tl']],
    [1, [uuid(partKey(e, 'feature', 'Thunderhead')), uuid(partKey(e, 'feature', 'Eye of the Gale'))]],
  ]);
  assert.deepEqual(skipped, ['Level 1: skill “Juggling”', 'Level 4: +3 stamina_max', 'Level 4: a perk']);
});

test('two raises of one characteristic at a level are two steps, and a choice that changes kind is a new step', () => {
  const ctx = { partUuid: () => null, perkUuid: () => null, skills: SKILLS, languages: LANGS };
  const twice = entry([{ level: 4, gives: [{ kind: 'increase', stat: 'might', amount: 1 }, { kind: 'increase', stat: 'might', amount: 1 }] }]);
  assert.equal(Object.keys(classAdvancements(twice, ctx).advancements).length, 2);
  const ask = (kind, from) => entry([{ level: 2, asks: [{ id: 'a1', kind, count: 1, from }] }]);
  const [skill] = Object.keys(classAdvancements(ask('skill', ['Navigate']), ctx).advancements);
  const [language] = Object.keys(classAdvancements(ask('language', ['Caelian']), ctx).advancements);
  assert.notEqual(skill, language);
});

test('a rebuilt table keeps each step\'s id, so a hero\'s picks under it survive', () => {
  const ctx = { partUuid: (k) => `Item.${k}`, perkUuid: () => null, skills: SKILLS, languages: LANGS };
  const before = Object.keys(classAdvancements(entry(TABLE()), ctx).advancements);
  const changed = TABLE();
  changed[0].gives[0].description = 'Rewritten.';
  changed[1].asks.pop();
  const after = Object.keys(classAdvancements(entry(changed), ctx).advancements);
  assert.deepEqual(after, before.slice(0, after.length));
  assert.equal(stableId('a'), stableId('a'));
  assert.notEqual(stableId('a'), stableId('b'));
});

test('the class item holds the entry\'s numbers, text and flags, and never a level', () => {
  const e = entry(TABLE());
  const data = classItemData(e, { advancements: { x: { _id: 'x' } }, entryFields: CLASS_DEF.foundry_entry_fields });
  assert.equal(data.name, 'Stormcaller');
  assert.equal(data.type, 'class');
  assert.deepEqual(data.system.stamina, { starting: 18, level: 9 });
  assert.equal(data.system.recoveries, 8);
  assert.equal(data.system.primary, 'tempest');
  assert.equal('level' in data.system, false);
  assert.match(data.system.description.value, /Calls the storm/);
  assert.doesNotMatch(data.system.description.value, /Levels/, 'the table is not printed in the description');
  assert.deepEqual(data.system.advancements, { x: { _id: 'x' } });
  assert.equal(data.flags[FLAG].chronicleMade, true);
  assert.equal(data.flags[FLAG][ENTRY_CLASS_FLAG], 'stormcaller');
  assert.equal(data.flags[FLAG].entryUpdatedAt, '2026-12-01T00:00:00Z');
});

test('an item the GM made is never touched; one sync made is rewritten only when its entry changed', () => {
  const e = entry([]);
  assert.equal(classItemStep(null, e), 'make');
  assert.equal(classItemStep({ flags: {} }, e), null);
  const mine = (at) => ({ flags: { [FLAG]: { chronicleMade: true, [ENTRY_CLASS_FLAG]: 'stormcaller', entryUpdatedAt: at } } });
  assert.equal(classItemStep(mine('2026-12-01T00:00:00Z'), e), null);
  assert.equal(classItemStep(mine('2026-11-01T00:00:00Z'), e), 'update');
});

function fakeWorld(items = [], packs = []) {
  const game = { items: [...items], packs };
  const log = [];
  let n = 0;
  const create = async (data) => data.map((d) => {
    n += 1;
    const doc = { ...d, id: `new${n}`, uuid: `Item.new${n}` };
    game.items.push(doc);
    log.push(['create', d.type, d.name]);
    return doc;
  });
  const update = async (item, changes) => { log.push(['update', item.name, changes]); Object.assign(item, { name: changes.name ?? item.name }); };
  return { game, log, create, update };
}

test('making a class: its parts first, the GM\'s own feature and a compendium perk used as they are, then the class', async () => {
  const gmFeature = { id: 'gm1', uuid: 'Item.gm1', type: 'feature', name: 'Thunderhead', flags: {} };
  const pack = { collection: 'ds.perks', documentName: 'Item', metadata: { packageType: 'system' },
    getIndex: async () => [{ _id: 'tl', name: 'Team Leader', type: 'perk' }], getDocument: async () => ({ uuid: 'Compendium.ds.perks.Item.tl', type: 'perk', name: 'Team Leader' }) };
  const w = fakeWorld([gmFeature], [pack]);
  const res = await applyClassEntry(w.game, entry(TABLE()), { create: w.create, update: w.update, entryFields: CLASS_DEF.foundry_entry_fields, skills: SKILLS, languages: LANGS });
  assert.equal(res.status, 'made');
  assert.deepEqual(w.log, [['create', 'feature', 'Storm Surge'], ['create', 'ability', 'Crackle'], ['create', 'feature', 'Eye of the Gale'], ['create', 'class', 'Stormcaller']]);
  const uuids = Object.values(res.item.system.advancements).flatMap((a) => (a.pool ?? []).map((p) => p.uuid));
  assert.deepEqual(uuids, ['Item.new1', 'Item.new2', 'Compendium.ds.perks.Item.tl', 'Item.gm1', 'Item.new3']);
  assert.deepEqual(res.skipped, ['Level 1: skill “Juggling”', 'Level 4: +3 stamina_max', 'Level 4: a perk']);
  // Run again with nothing changed: nothing is written.
  const again = await applyClassEntry(w.game, entry(TABLE()), { create: w.create, update: w.update, entryFields: CLASS_DEF.foundry_entry_fields, skills: SKILLS, languages: LANGS });
  assert.equal(again.status, 'kept');
  assert.equal(w.log.length, 4);
});

test('a changed entry updates the items sync made, takes out a dropped step, and deletes nothing', async () => {
  const w = fakeWorld();
  await applyClassEntry(w.game, entry(TABLE()), { create: w.create, update: w.update, skills: SKILLS, languages: LANGS });
  const cls = w.game.items.find((i) => i.type === 'class');
  const before = Object.keys(cls.system.advancements);
  // As Foundry holds it: the stored data plain, the prepared collection a Map.
  cls._source = { system: { advancements: cls.system.advancements } };
  cls.system = { ...cls.system, advancements: new Map(Object.entries(cls.system.advancements)) };
  w.log.length = 0;
  const table = TABLE();
  table[0].gives[0].description = 'Stronger wind.';
  table[1].asks = [];
  const changed = { ...entry(table), updatedAt: '2026-12-02T00:00:00Z' };
  const DEL = Symbol('del');
  const res = await applyClassEntry(w.game, changed, { create: w.create, update: w.update, remove: DEL, skills: SKILLS, languages: LANGS });
  assert.equal(res.status, 'updated');
  assert.deepEqual(w.log.map((l) => l.slice(0, 2)), [['update', 'Storm Surge'], ['update', 'Crackle'], ['update', 'Stormcaller']]);
  assert.equal(w.log[0][2].system.description.value, '<p>Stronger wind.</p>');
  const adv = w.log[2][2].system.advancements;
  const dropped = before.filter((id) => adv[id] === DEL);
  assert.equal(dropped.length, 2, 'the language and feature choices of level 4 are taken out');
  assert.equal(w.log[2][2].flags[FLAG].entryUpdatedAt, '2026-12-02T00:00:00Z');
  assert.equal(w.game.items.length, 5, 'the items made for the dropped choice stay in the world');
});

test('a class the world already has, the GM\'s or a compendium\'s, is left as it is', async () => {
  const w = fakeWorld([{ id: 'c1', uuid: 'Item.c1', type: 'class', name: 'stormcaller', flags: {} }]);
  const res = await applyClassEntry(w.game, entry(TABLE()), { create: w.create, update: w.update });
  assert.equal(res.status, 'kept');
  assert.deepEqual(w.log, []);
});
