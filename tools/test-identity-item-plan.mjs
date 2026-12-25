#!/usr/bin/env node
/**
 * The identity-item planner and applier: which of an actor's ancestry,
 * culture, career and kit items Chronicle's pick replaces, and how the
 * replacement is found. No Foundry needed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { planIdentityItems, identityFieldDefs, identityPicks } from '../scripts/_identity-item-plan.mjs';
import { findIdentityItem, applyIdentityItem, applyIdentityPlan } from '../scripts/_identity-item-apply.mjs';
import { cleanPrefer, preferFlagChange } from '../scripts/_item-declared.mjs';

const single = (key, type) => ({ key, type: 'string', foundry_collection: 'items', foundry_item_type: [type], foundry_item_single: true });
const DEFS = [
  single('class', 'class'),
  single('subclass', 'subclass'),
  single('ancestry', 'ancestry'),
  single('culture', 'culture'),
  single('career', 'career'),
  single('kit', 'kit'),
  { key: 'level', type: 'number', foundry_collection: 'items', foundry_item_type: ['class'], foundry_item_single: true },
  { key: 'heroic_resource_name', type: 'string', foundry_collection: 'items', foundry_item_type: ['kit'], foundry_item_single: true },
  { key: 'abilities_json', type: 'json', foundry_collection: 'items', foundry_item_type: ['ability'] },
  { key: 'multi', type: 'string', foundry_collection: 'items', foundry_item_type: ['a', 'b'], foundry_item_single: true },
  { key: 'hp', type: 'number', foundry_path: 'system.hp' },
];

test('only ancestry, culture, career and kit are eligible', () => {
  assert.deepEqual(identityFieldDefs(DEFS).map((d) => d.key), ['ancestry', 'culture', 'career', 'kit']);
});

test('a pick Chronicle has not changed since the last apply leaves the GM\'s own swap alone', () => {
  const items = [{ id: 'k2', name: 'Panther', type: 'kit' }, { id: 'a1', name: 'Human', type: 'ancestry' }];
  const fieldsData = { kit: 'Shining Armor', ancestry: 'Dwarf' };
  // The GM swapped the kit in Foundry; Chronicle still has the old one.
  const plan = planIdentityItems({ items, fieldDefs: DEFS, fieldsData, applied: { kit: 'shining armor ', ancestry: 'Human' } });
  assert.deepEqual(plan, [{ fieldKey: 'ancestry', itemType: 'ancestry', wantName: 'Dwarf', removeIds: ['a1'] }]);
  // With nothing recorded (first apply), the actor's own items stay too.
  assert.deepEqual(planIdentityItems({ items, fieldDefs: DEFS, fieldsData }), []);
});

test('a first apply fills an empty slot but never replaces an item the actor already has', () => {
  const items = [{ id: 'r1', name: 'Hill Dwarf', type: 'ancestry' }];
  const plan = planIdentityItems({ items, fieldDefs: DEFS, fieldsData: { ancestry: 'Dwarf', kit: 'Panther' } });
  assert.deepEqual(plan, [{ fieldKey: 'kit', itemType: 'kit', wantName: 'Panther', removeIds: [] }]);
  // Once applied (even with no pick for that field then), a new pick is Chronicle's change and swaps.
  const later = planIdentityItems({ items, fieldDefs: DEFS, fieldsData: { ancestry: 'Dwarf' }, applied: {} });
  assert.deepEqual(later, [{ fieldKey: 'ancestry', itemType: 'ancestry', wantName: 'Dwarf', removeIds: ['r1'] }]);
});

test('the recorded picks are the trimmed, non-empty eligible ones', () => {
  assert.deepEqual(
    identityPicks(DEFS, { kit: ' Panther ', ancestry: '', class: 'Censor', culture: 3, career: 'Sage' }),
    { kit: 'Panther', career: 'Sage' },
  );
  assert.deepEqual(identityPicks(DEFS, null), {});
});

test('a differing pick plans a swap that removes the old item of that type only', () => {
  const items = [
    { id: 'a1', name: 'Human', type: 'ancestry' },
    { id: 'c1', name: 'Censor', type: 'class' },
    { id: 'k1', name: 'Shining Armor', type: 'kit' },
  ];
  const plan = planIdentityItems({ items, fieldDefs: DEFS, fieldsData: { ancestry: 'Dwarf', kit: 'Shining Armor' }, applied: { ancestry: 'Human' } });
  assert.deepEqual(plan, [{ fieldKey: 'ancestry', itemType: 'ancestry', wantName: 'Dwarf', removeIds: ['a1'] }]);
});

test('same name is a no-op, ignoring case and spaces', () => {
  const items = [{ id: 'a1', name: 'Human', type: 'ancestry' }];
  assert.deepEqual(planIdentityItems({ items, fieldDefs: DEFS, fieldsData: { ancestry: '  hUMAN ' } }), []);
});

test('an empty, missing or non-string value does nothing', () => {
  const items = [{ id: 'a1', name: 'Human', type: 'ancestry' }];
  for (const v of ['', '   ', null, undefined, 7, ['x']]) {
    assert.deepEqual(planIdentityItems({ items, fieldDefs: DEFS, fieldsData: { ancestry: v } }), []);
  }
  assert.deepEqual(planIdentityItems({ items, fieldDefs: DEFS, fieldsData: null }), []);
});

test('an actor with no item of the type plans an add; with two items only the first is replaced', () => {
  const none = planIdentityItems({ items: [], fieldDefs: DEFS, fieldsData: { career: 'Soldier' } });
  assert.deepEqual(none, [{ fieldKey: 'career', itemType: 'career', wantName: 'Soldier', removeIds: [] }]);
  const two = planIdentityItems({
    items: [{ id: 'x', name: 'Old', type: 'culture' }, { id: 'y', name: 'Older', type: 'culture' }],
    fieldDefs: DEFS, fieldsData: { culture: 'Urban' }, applied: { culture: 'Old' },
  });
  assert.deepEqual(two[0].removeIds, ['x']);
});

test('class, subclass, level and heroic_resource_name are never planned', () => {
  const plan = planIdentityItems({
    items: [], fieldDefs: DEFS,
    fieldsData: { class: 'Fury', subclass: 'Berserker', level: 'Fury', heroic_resource_name: 'Rage', multi: 'x', hp: 'x' },
  });
  assert.deepEqual(plan, []);
});

// --- applier, against a fake world -----------------------------------------

function fakeWorld({ worldItems = [], packs = [] } = {}) {
  return { items: worldItems, packs };
}
const doc = (name, type, extra = {}) => ({ name, type, toObject: () => ({ _id: 'src', name, type, folder: 'f', ownership: { default: 3 }, ...extra }) });
function fakePack(collection, packageType, docs, { documentName = 'Item' } = {}) {
  const calls = { index: 0, fields: null, got: [] };
  return {
    collection, documentName, metadata: { packageType }, calls,
    async getIndex(opts) { calls.index++; calls.fields = opts?.fields; return docs.map((d, i) => ({ _id: `p${i}`, name: d.name, type: d.type, ...(d.index ?? {}) })); },
    async getDocument(id) { calls.got.push(id); return docs[Number(id.slice(1))]; },
  };
}
function fakeActor() {
  const log = [];
  return {
    name: 'Hero', log,
    async createEmbeddedDocuments(t, list, opts) { log.push(['create', list, opts]); return list; },
    async deleteEmbeddedDocuments(t, ids, opts) { log.push(['delete', ids, opts]); return []; },
  };
}

test('world items win over compendiums', async () => {
  const w = doc('Dwarf', 'ancestry', { from: 'world' });
  const pack = fakePack('sys.a', 'system', [doc('Dwarf', 'ancestry')]);
  const found = await findIdentityItem(fakeWorld({ worldItems: [w], packs: [pack] }), 'ancestry', ' dwarf ');
  assert.equal(found, w);
  assert.equal(pack.calls.index, 0, 'no compendium was read');
});

test('system packs are searched before others, index only asks for type, only Item packs', async () => {
  const mod = fakePack('mod.a', 'module', [doc('Dwarf', 'ancestry', { from: 'module' })]);
  const sys = fakePack('sys.a', 'system', [doc('Dwarf', 'ancestry', { from: 'system' })]);
  const actorsPack = fakePack('sys.actors', 'system', [doc('Dwarf', 'ancestry')], { documentName: 'Actor' });
  const found = await findIdentityItem(fakeWorld({ packs: [mod, actorsPack, sys] }), 'ancestry', 'Dwarf');
  assert.equal(found.toObject().from, 'system');
  assert.deepEqual(sys.calls.fields, ['type']);
  assert.equal(actorsPack.calls.index, 0);
  assert.equal(mod.calls.index, 0);
});

test('the name must match the type too', async () => {
  const pack = fakePack('sys.a', 'system', [doc('Dwarf', 'culture')]);
  assert.equal(await findIdentityItem(fakeWorld({ packs: [pack] }), 'ancestry', 'Dwarf'), null);
});

test('a found item is embedded without _id, folder or ownership, then the old one is removed, with echo options', async () => {
  const actor = fakeActor();
  const step = { fieldKey: 'ancestry', itemType: 'ancestry', wantName: 'Dwarf', removeIds: ['a1'] };
  const how = await applyIdentityItem(actor, step, fakeWorld({ worldItems: [doc('Dwarf', 'ancestry')] }));
  assert.equal(how, 'found');
  assert.deepEqual(actor.log.map((l) => l[0]), ['create', 'delete']);
  const created = actor.log[0][1][0];
  assert.equal(created._id, undefined);
  assert.equal(created.folder, undefined);
  assert.equal(created.ownership, undefined);
  assert.equal(created.name, 'Dwarf');
  for (const l of actor.log) {
    assert.equal(l[2].chronicleSyncApply, true);
    assert.equal(l[2].chronicleSync, true);
  }
  assert.deepEqual(actor.log[1][1], ['a1']);
});

test('no match makes a plain flagged item; nothing to remove means no delete call', async () => {
  const actor = fakeActor();
  const how = await applyIdentityItem(actor, { fieldKey: 'kit', itemType: 'kit', wantName: 'Homebrew Kit', removeIds: [] }, fakeWorld());
  assert.equal(how, 'made');
  assert.deepEqual(actor.log.map((l) => l[0]), ['create']);
  assert.deepEqual(actor.log[0][1][0], {
    name: 'Homebrew Kit', type: 'kit', flags: { 'chronicle-sync': { chronicleMade: true } },
  });
});

test('a failed create leaves the old item and the other steps still run', async () => {
  const actor = fakeActor();
  const real = actor.createEmbeddedDocuments;
  actor.createEmbeddedDocuments = async function (t, list, o) {
    if (list[0].name === 'Boom') throw new Error('nope');
    return real.call(this, t, list, o);
  };
  const quiet = console.error;
  console.error = () => {};
  try {
    const res = await applyIdentityPlan(actor, [
      { fieldKey: 'ancestry', itemType: 'ancestry', wantName: 'Boom', removeIds: ['a1'] },
      { fieldKey: 'kit', itemType: 'kit', wantName: 'Ok', removeIds: [] },
    ], fakeWorld());
    assert.deepEqual(res, { done: ['kit'], failed: ['ancestry'], held: [] });
  } finally {
    console.error = quiet;
  }
  assert.ok(!actor.log.some((l) => l[0] === 'delete'), 'old item kept');
});

test('a made item whose entry text holds GM-only content is reported, with its numbers kept', async () => {
  const actor = fakeActor();
  const entry = { name: 'Reedfolk', slug: 'reedfolk', description: '<p>Kin.</p><span data-secret="true">twist</span>', properties: { stability: 1 } };
  const effects = { stability: { path: 'system.combat.stability', type: 'add', format: 'number' } };
  const res = await applyIdentityPlan(actor, [{ fieldKey: 'ancestry', itemType: 'ancestry', wantName: 'Reedfolk', removeIds: [] }],
    fakeWorld(), { ancestry: [entry] }, {}, { ancestry: effects });
  assert.deepEqual(res, { done: ['ancestry'], failed: [], held: ['Reedfolk'] });
  const made = actor.log[0][1][0];
  assert.equal(made.system.description.value, '<ul><li><strong>Stability:</strong> 1</li></ul>', 'the held text is left out, the safe details stay');
  assert.equal(made.effects[0].system.changes[0].key, 'system.combat.stability');
  assert.ok(!JSON.stringify(made).includes('twist'));
});

test('a joined kit field: each missing kit replaces one Chronicle no longer names, else is added', () => {
  const defs = [{ ...single('kit', 'kit'), foundry_item_join: true }];
  const items = [{ id: 'k1', name: 'Shining Armor', type: 'kit' }, { id: 'k2', name: 'Spellsword', type: 'kit' }];
  const plan = (fields, its, applied = {}) => planIdentityItems({ items: its, fieldDefs: defs, fieldsData: fields, applied: applied === 'none' ? undefined : applied });
  assert.deepEqual(plan({ kit: 'Shining Armor, Spellsword' }, items), [], 'both already there');
  assert.deepEqual(plan({ kit: 'Shining Armor, Panther' }, items),
    [{ fieldKey: 'kit', itemType: 'kit', wantName: 'Panther', removeIds: ['k2'] }], 'the dropped kit is the one replaced');
  assert.deepEqual(plan({ kit: 'Shining Armor, Spellsword' }, [items[0]]),
    [{ fieldKey: 'kit', itemType: 'kit', wantName: 'Spellsword', removeIds: [] }], 'a second kit is added');
  assert.deepEqual(plan({ kit: 'Panther, Spellsword' }, items, 'none'), [], 'first apply keeps the sheet\'s own kits');
});

// --- which edition's item, when the package says ----------------------------

const edition = (name, type, rules, from) => ({ ...doc(name, type, { from }), index: { system: { source: { rules } } } });
const PREFER = { 'system.source.rules': 'B' };

test('with two editions in the system packs, the one the package prefers is found, whichever pack comes first', async () => {
  const older = fakePack('sys.old', 'system', [edition('Bless', 'spell', 'A', 'old')]);
  const newer = fakePack('sys.new', 'system', [edition('Bless', 'spell', 'B', 'new')]);
  const game = fakeWorld({ packs: [older, newer] });
  assert.equal((await findIdentityItem(game, 'spell', 'Bless', PREFER)).toObject().from, 'new');
  assert.deepEqual(older.calls.fields, ['type', 'system.source.rules']);
  assert.equal((await findIdentityItem(game, 'spell', 'Bless', { 'system.source.rules': 'A' })).toObject().from, 'old');
  assert.equal((await findIdentityItem(game, 'spell', 'Bless')).toObject().from, 'old', 'nothing declared: the first pack, as before');
});

test('one pack holding both editions gives the preferred one, and an entry only the other edition has is still found', async () => {
  const both = fakePack('sys.all', 'system', [edition('Bless', 'spell', 'A', 'old'), edition('Bless', 'spell', 'B', 'new'), edition('Relic', 'spell', 'A', 'old')]);
  const game = fakeWorld({ packs: [both] });
  assert.equal((await findIdentityItem(game, 'spell', 'Bless', PREFER)).toObject().from, 'new');
  assert.equal((await findIdentityItem(game, 'spell', 'Relic', PREFER)).toObject().from, 'old');
});

test('the world\'s own item still wins over compendiums, the preferred one first among several', async () => {
  const w = (rules) => ({ ...doc('Bless', 'spell'), system: { source: { rules } } });
  const [a, b] = [w('A'), w('B')];
  const pack = fakePack('sys.new', 'system', [edition('Bless', 'spell', 'B', 'new')]);
  assert.equal(await findIdentityItem(fakeWorld({ worldItems: [a, b], packs: [pack] }), 'spell', 'Bless', PREFER), b);
  assert.equal(await findIdentityItem(fakeWorld({ worldItems: [a], packs: [pack] }), 'spell', 'Bless', PREFER), a);
});

test('an identity pick takes the preferred edition too', async () => {
  const older = fakePack('sys.old', 'system', [edition('Sage', 'background', 'A', 'old')]);
  const newer = fakePack('sys.new', 'system', [edition('Sage', 'background', 'B', 'new')]);
  const actor = fakeActor();
  const step = { fieldKey: 'background', itemType: 'background', wantName: 'Sage', removeIds: [] };
  await applyIdentityPlan(actor, [step], fakeWorld({ packs: [older, newer] }), {}, {}, {}, PREFER);
  assert.equal(actor.log[0][1][0].from, 'new');
});

test('only plain system paths with plain values are taken as a preference', () => {
  assert.deepEqual(cleanPrefer({ 'system.source.rules': 'B', name: 'x', 'system.__proto__.a': 'x', 'system.a': { b: 1 }, 'system.n': 2 }), { 'system.source.rules': 'B', 'system.n': 2 });
  assert.equal(cleanPrefer({ name: 'x' }), null);
  assert.equal(cleanPrefer('system.a'), null);
  assert.equal(cleanPrefer(null), null);
});

test('the preference is noted on a hero only while a class or subclass waits to be finished', () => {
  assert.deepEqual(preferFlagChange(null, PREFER, true), PREFER);
  assert.equal(preferFlagChange({ ...PREFER }, PREFER, true), undefined);
  assert.equal(preferFlagChange({ ...PREFER }, PREFER, false), null);
  assert.equal(preferFlagChange(null, null, true), undefined, 'a package that declares none writes nothing');
});
