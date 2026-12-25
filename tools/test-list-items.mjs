#!/usr/bin/env node
/**
 * Perks and bought ancestry traits picked in Chronicle reach a Draw Steel
 * hero as items, found like identity items; only items sync added are ever
 * removed; and a hero's bought traits go to Chronicle as the list of names it
 * keeps, signature traits left out. No Foundry needed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  planListItems, listItemFieldDefs, countsForField, namesForField, madeListItem, buyList, listEntry, LIST_FIELD_FLAG,
  seedListApplied, sentListRecord, heldListKeys,
} from '../scripts/_list-items.mjs';
import { applyListItems } from '../scripts/_list-items-apply.mjs';
import { createGenericAdapter, extractCollectionField } from '../scripts/adapters/generic-adapter.mjs';

const FLAG = 'chronicle-sync';
// The fields as the Draw Steel package maps them.
const PERKS = {
  key: 'perks_json', type: 'string', json_list: true, foundry_collection: 'items', foundry_item_type: ['perk'],
  foundry_item_fields: { name: 'name', perkType: 'system.perkType', description: 'system.description.value', dsid: 'system._dsid' },
  foundry_writable: true,
};
const TRAITS = {
  key: 'ancestry_choices_json', type: 'string', json_list: true, foundry_collection: 'items', foundry_item_type: ['ancestryTrait'],
  foundry_item_fields: { name: 'name', points: 'system.points' }, foundry_format: 'names', foundry_writable: true,
};
const TITLES = {
  key: 'titles_json', type: 'string', json_list: true, foundry_collection: 'items', foundry_item_type: ['title'],
  foundry_item_fields: { name: 'name', echelon: 'system.echelon', description: 'system.description.value', story: 'system.story', dsid: 'system._dsid' },
  foundry_writable: true,
};
const FEATURES = { key: 'features_json', type: 'string', foundry_collection: 'items', foundry_item_type: ['feature'] };
// As the package maps features once Chronicle writes them.
const FEATURES_WRITTEN = {
  ...FEATURES, json_list: true, foundry_writable: true,
  foundry_item_fields: { name: 'name', description: 'system.description.value', level: 'system.prerequisites.level', dsid: 'system._dsid', sourceBook: 'system.source.book' },
};
const added = (field) => ({ [FLAG]: { [LIST_FIELD_FLAG]: field } });

test('only written list fields of one item type are planned; class, single and read-only ones are not', () => {
  const defs = [PERKS, TRAITS, FEATURES, { ...PERKS, key: 'x', foundry_item_type: ['class'] }, { ...PERKS, key: 'y', foundry_item_single: true },
    { ...PERKS, key: 'z', gm_only: true }, { ...PERKS, key: 'w', foundry_item_type: ['perk', 'title'] }];
  assert.deepEqual(listItemFieldDefs(defs).map((f) => f.key), ['perks_json', 'ancestry_choices_json']);
});

test('a hero built in Chronicle gets every perk and bought trait it lacks, and the names are recorded', () => {
  const items = [{ id: 'p1', name: 'Lucky Dog', type: 'perk' }];
  const { steps, record } = planListItems({
    items, fields: [PERKS, TRAITS], fieldsData: { perks_json: '["Lucky Dog","Arcane Trick"]', ancestry_choices_json: '["Wings"]' }, applied: null,
  });
  assert.deepEqual(steps, [
    { fieldKey: 'perks_json', itemType: 'perk', add: ['Arcane Trick'], removeIds: [] },
    { fieldKey: 'ancestry_choices_json', itemType: 'ancestryTrait', add: ['Wings'], removeIds: [] },
  ]);
  assert.deepEqual(record, { perks_json: ['Lucky Dog', 'Arcane Trick'], ancestry_choices_json: ['Wings'] });
});

test('a perk Chronicle dropped takes away only the item sync added; the GM\'s own stays', () => {
  const items = [
    { id: 'p1', name: 'Arcane Trick', type: 'perk', flags: added('perks_json') },
    { id: 'p2', name: 'Lucky Dog', type: 'perk' },
  ];
  const { steps } = planListItems({
    items, fields: [PERKS], fieldsData: { perks_json: '[]' }, applied: { perks_json: ['Arcane Trick', 'Lucky Dog'] },
  });
  assert.deepEqual(steps, [{ fieldKey: 'perks_json', itemType: 'perk', add: [], removeIds: ['p1'] }]);
  // With nothing recorded, nothing is ever removed.
  assert.deepEqual(planListItems({ items, fields: [PERKS], fieldsData: { perks_json: '[]' }, applied: null }).steps, []);
});

test('a perk the GM removed in Foundry is not added back until Chronicle names it anew', () => {
  const { steps, record } = planListItems({
    items: [], fields: [PERKS], fieldsData: { perks_json: '["Arcane Trick"]' }, applied: { perks_json: ['arcane trick'] },
  });
  assert.deepEqual(steps, []);
  assert.deepEqual(record, { perks_json: ['Arcane Trick'] });
});

test('a field hidden on this page, or whose items have a Foundry change still to push, is left alone', () => {
  const args = { items: [], fields: [PERKS], fieldsData: { perks_json: '["Arcane Trick"]' }, applied: null };
  assert.deepEqual(planListItems({ ...args, hidden: new Set(['perks_json']) }), { steps: [], record: {} });
  assert.deepEqual(planListItems({ ...args, busyTypes: new Set(['perk']) }), { steps: [], record: {} });
  assert.deepEqual(planListItems({ ...args, fieldsData: { perks_json: '["Arcane' } }), { steps: [], record: {} }, 'unreadable value');
});

test('a signature trait is not a bought one: it neither counts for the list nor goes to Chronicle', () => {
  const items = [
    { id: 't1', name: 'Silver Tongue', type: 'ancestryTrait', system: { points: null } },
    { id: 't2', name: 'Wings', type: 'ancestryTrait', system: { points: 2 } },
    { id: 't3', name: 'Barbed Tail', type: 'ancestryTrait', system: {}, flags: added('ancestry_choices_json') },
    { id: 'p1', name: 'Lucky Dog', type: 'perk', system: {} },
  ];
  assert.equal(countsForField(items[0], TRAITS), false);
  assert.equal(countsForField(items[1], TRAITS), true);
  assert.equal(countsForField(items[2], TRAITS), true, 'one sync added counts whatever it holds');
  assert.deepEqual(namesForField(items, TRAITS), ['Wings', 'Barbed Tail']);
  assert.equal(extractCollectionField({ items: { contents: items } }, TRAITS), '["Wings","Barbed Tail"]');
  // Perks keep the object shape they were always sent in.
  assert.deepEqual(JSON.parse(extractCollectionField({ items: { contents: items } }, PERKS)).map((p) => p.name), ['Lucky Dog']);
});

test('a perk no Foundry item matches is made from Chronicle\'s own object, GM-only text left out', () => {
  const made = madeListItem({
    field: PERKS, name: 'Homebrew Perk',
    listed: { name: 'Homebrew Perk', perkType: 'exploration', description: '<p>Find doors.</p>', dsid: 'homebrew-perk' },
  });
  assert.deepEqual(made, {
    name: 'Homebrew Perk', type: 'perk',
    flags: { [FLAG]: { chronicleMade: true, [LIST_FIELD_FLAG]: 'perks_json' } },
    system: { perkType: 'exploration', description: { value: '<p>Find doors.</p>' }, _dsid: 'homebrew-perk' },
  });
  const secret = madeListItem({ field: PERKS, name: 'X', listed: { name: 'X', description: '<section class="secret" data-secret>hidden</section>' } });
  assert.equal(secret.system, undefined, 'no text that still holds a GM-only part');
  assert.deepEqual(madeListItem({ field: PERKS, name: 'Plain' }), { name: 'Plain', type: 'perk', flags: { [FLAG]: { chronicleMade: true, [LIST_FIELD_FLAG]: 'perks_json' } } });
});

test('a bought trait no Foundry item matches is made from the hero\'s ancestry entry: its cost and text', () => {
  const entry = { name: 'Skyborn', properties: {
    ancestry_points: 3,
    purchased_traits: [{ name: 'Wings', cost: 2, description: 'You can fly.' }, { name: 'Keen Eyes', cost: 1, description: 'You see far.' }],
    signature_traits: [{ name: 'Gale', description: 'Wind follows you.' }],
  } };
  assert.deepEqual(buyList(entry).map((t) => t.name), ['Wings', 'Keen Eyes'], 'the list with costs, not the signature traits');
  const made = madeListItem({ field: TRAITS, name: 'wings', entry });
  assert.equal(made.name, 'wings');
  assert.equal(made.type, 'ancestryTrait');
  assert.equal(made.system.points, 2);
  assert.match(made.system.description.value, /You can fly\./);
  assert.equal(made.flags[FLAG][LIST_FIELD_FLAG], 'ancestry_choices_json');
  assert.equal(madeListItem({ field: TRAITS, name: 'Nope', entry }).system, undefined, 'no cost is ever guessed');
  assert.deepEqual(listEntry('[{"name":"Wings","points":2}]', 'WINGS'), { name: 'Wings', points: 2 });
});

test('a title is made with its description, story and an echelon that is a whole number 1 to 4', () => {
  const made = (listed) => madeListItem({ field: TITLES, name: 'Doorwarden', listed });
  const full = made({ name: 'Doorwarden', echelon: 2, description: '<p>Guards doors.</p>', story: 'Won it at the gate.' });
  assert.equal(full.type, 'title');
  assert.deepEqual(full.system, { echelon: 2, description: { value: '<p>Guards doors.</p>' }, story: 'Won it at the gate.' });
  assert.equal(made({ name: 'D', echelon: '2nd' }).system.echelon, 2);
  assert.equal(made({ name: 'D', echelon: '3' }).system.echelon, 3);
  for (const bad of ['first', '9th', 0, 5, 2.5, '', true]) {
    assert.equal(made({ name: 'D', echelon: bad }).system, undefined, `echelon ${JSON.stringify(bad)} is left out`);
  }
  assert.equal(made({ name: 'D', description: 'Just words' }).system.echelon, undefined, 'none is never guessed');
});

/** An actor whose embedded writes are recorded. */
function fakeActor(items = []) {
  const writes = [];
  return {
    name: 'Ash', items, writes,
    async createEmbeddedDocuments(type, data, options) { writes.push({ op: 'create', data, options }); },
    async deleteEmbeddedDocuments(type, ids, options) { writes.push({ op: 'delete', ids, options }); },
  };
}

test('an added name is found in a compendium, flagged as added, before the removals; all marked as sync\'s own', async () => {
  const doc = { toObject: () => ({ _id: 'pk1', name: 'Arcane Trick', type: 'perk', folder: 'f', ownership: { a: 3 }, system: { perkType: 'lore' }, flags: { core: { x: 1 } } }) };
  const game = { items: [], packs: [{ collection: 'ds.perks', documentName: 'Item', metadata: { packageType: 'system' },
    getIndex: async () => [{ _id: 'pk1', name: 'Arcane Trick', type: 'perk' }], getDocument: async () => doc }] };
  const actor = fakeActor();
  const out = await applyListItems(actor, [{ fieldKey: 'perks_json', itemType: 'perk', add: ['arcane trick', 'Homebrew'], removeIds: ['old'] }], game, {
    fieldsByKey: { perks_json: PERKS }, fieldsData: { perks_json: '["arcane trick","Homebrew"]' },
  });
  assert.deepEqual(out, { done: ['perks_json'], failed: [] });
  assert.deepEqual(actor.writes.map((w) => w.op), ['create', 'delete']);
  const [found, made] = actor.writes[0].data;
  assert.deepEqual(found, { name: 'Arcane Trick', type: 'perk', system: { perkType: 'lore' }, flags: { core: { x: 1 }, [FLAG]: { [LIST_FIELD_FLAG]: 'perks_json' } } });
  assert.equal(made.flags[FLAG].chronicleMade, true);
  for (const w of actor.writes) assert.deepEqual([w.options.chronicleSync, w.options.chronicleSyncApply], [true, true]);
});

test('a failed write is reported for its field and the next field still runs', async () => {
  const actor = fakeActor();
  let calls = 0;
  actor.createEmbeddedDocuments = async () => { calls += 1; if (calls === 1) throw new Error('refused'); };
  const out = await applyListItems(actor, [
    { fieldKey: 'perks_json', itemType: 'perk', add: ['A'], removeIds: [] },
    { fieldKey: 'ancestry_choices_json', itemType: 'ancestryTrait', add: ['B'], removeIds: [] },
  ], { items: [], packs: [] }, { fieldsByKey: { perks_json: PERKS, ancestry_choices_json: TRAITS }, fieldsData: {} });
  assert.deepEqual(out, { done: ['ancestry_choices_json'], failed: ['perks_json'] });
});

test('the adapter lists the written list fields, and a perk or trait change is pushed straight away', async () => {
  const api = { get: async () => ({ preset_slug: 'drawsteel-character', foundry_actor_type: 'hero', fields: [
    PERKS, TRAITS, FEATURES, { key: 'ancestry', type: 'string', foundry_collection: 'items', foundry_item_type: ['ancestry'], foundry_item_single: true },
  ] }) };
  const adapter = await createGenericAdapter(api, 'drawsteel');
  assert.deepEqual(adapter.listItemFields.map((f) => f.key), ['perks_json', 'ancestry_choices_json']);
  assert.deepEqual([...adapter.itemFieldTypes].sort(), ['ancestry', 'ancestryTrait', 'perk']);
  const actor = { system: {}, items: { contents: [{ id: 't', name: 'Wings', type: 'ancestryTrait', system: { points: 2 } }] } };
  const out = adapter.toChronicleFieldsChanged(actor, { chronicleItems: { ancestryTrait: 'changed' } });
  assert.equal(out.ancestry_choices_json, '["Wings"]');
});

test('a perk the GM removes before the first pull, on a hero linked before lists were written, is not added back', () => {
  // No record yet: the removal seeds one from the perks the hero had just before it.
  const left = [{ id: 'p2', name: 'Lucky Dog', type: 'perk' }];
  const gone = { id: 'p1', name: 'Arcane Trick', type: 'perk' };
  const seeded = seedListApplied({ fields: [PERKS, TRAITS], items: left, removed: gone, applied: null, seeded: null });
  assert.deepEqual(seeded, { applied: { perks_json: ['Lucky Dog', 'Arcane Trick'] }, seeded: { perks_json: true } });
  // The first pull still names it, with a new pick: only the new pick is added.
  const { steps, record } = planListItems({
    items: left, fields: [PERKS], fieldsData: { perks_json: '["Lucky Dog","Arcane Trick","Homebrew Perk"]' }, applied: seeded.applied,
  });
  assert.deepEqual(steps, [{ fieldKey: 'perks_json', itemType: 'perk', add: ['Homebrew Perk'], removeIds: [] }]);
  assert.deepEqual(record.perks_json, ['Lucky Dog', 'Arcane Trick', 'Homebrew Perk']);
  // A field already recorded, or an item no list counts, seeds nothing.
  assert.equal(seedListApplied({ fields: [PERKS], items: left, removed: gone, applied: { perks_json: [] }, seeded: null }), null);
  assert.equal(seedListApplied({ fields: [PERKS], items: left, removed: { id: 'f', name: 'Feat', type: 'feature' }, applied: null, seeded: null }), null);
});

test('a seeded record still keeps the list out of pushes until Chronicle\'s list is applied once', () => {
  assert.deepEqual([...heldListKeys({ fields: [PERKS, TRAITS], applied: null, seeded: null })], ['perks_json', 'ancestry_choices_json']);
  assert.deepEqual([...heldListKeys({ fields: [PERKS, TRAITS], applied: { perks_json: ['Arcane Trick'], ancestry_choices_json: [] }, seeded: { perks_json: true } })], ['perks_json']);
  assert.deepEqual([...heldListKeys({ fields: [PERKS, TRAITS], applied: { perks_json: [], ancestry_choices_json: [] }, seeded: {} })], []);
});

test('a list a push sent is recorded, so a perk the GM removes after making the hero in Foundry is not added back', () => {
  // The new actor's create sends its perks; that is what Chronicle now holds.
  const sent = { perks_json: JSON.stringify([{ name: 'Arcane Trick', perkType: 'lore' }, { name: 'Lucky Dog' }]), ancestry_choices_json: '["Wings"]', hp: 5 };
  const rec = sentListRecord({ fields: [PERKS, TRAITS], sent, applied: null, seeded: { perks_json: true } });
  assert.deepEqual(rec, { applied: { perks_json: ['Arcane Trick', 'Lucky Dog'], ancestry_choices_json: ['Wings'] }, seeded: {} });
  // The GM removes Arcane Trick before any pull; Chronicle's next copy still names it.
  const { steps } = planListItems({
    items: [{ id: 'p2', name: 'Lucky Dog', type: 'perk' }], fields: [PERKS], fieldsData: { perks_json: sent.perks_json }, applied: rec.applied,
  });
  assert.deepEqual(steps, []);
  // A push without a list field, or with an unreadable one, records nothing.
  assert.equal(sentListRecord({ fields: [PERKS], sent: { hp: 5 }, applied: null, seeded: null }), null);
  assert.equal(sentListRecord({ fields: [PERKS], sent: { perks_json: '[{' }, applied: null, seeded: null }), null);
});

test('a made item keeps a dsid only in the system form', () => {
  const field = { key: 'titles_json', foundry_item_type: ['title'], foundry_item_fields: { name: 'name', dsid: 'system._dsid' } };
  assert.equal(madeListItem({ field, name: 'A', listed: { name: 'A', dsid: 'ancient-loremaster' } }).system._dsid, 'ancient-loremaster');
  assert.equal(madeListItem({ field, name: 'B', listed: { name: 'B', dsid: 'Not a dsid!' } }).system, undefined);
});

test('a copy without the trait key removes nothing and records the actor\'s own traits, so a push puts them back', () => {
  const items = [{ id: 't1', name: 'Graceful Retreat', type: 'ancestryTrait', system: { points: 1 }, flags: { [FLAG]: { [LIST_FIELD_FLAG]: TRAITS.key } } }];
  const applied = { [TRAITS.key]: ['Graceful Retreat', 'Hover'] };
  const absent = planListItems({ items, fields: [TRAITS], fieldsData: { ancestry: 'Fairy' }, applied });
  assert.deepEqual(absent, { steps: [], record: { [TRAITS.key]: ['Graceful Retreat'] } });
  const first = planListItems({ items: [], fields: [TRAITS], fieldsData: {}, applied: null });
  assert.deepEqual(first, { steps: [], record: { [TRAITS.key]: [] } }, 'a hero with none releases the hold, so Foundry picks reach Chronicle');
  const cleared = planListItems({ items, fields: [TRAITS], fieldsData: { [TRAITS.key]: '[]' }, applied });
  assert.deepEqual(cleared.steps, [{ fieldKey: TRAITS.key, itemType: 'ancestryTrait', add: [], removeIds: ['t1'] }], 'an explicit empty list still clears');
});

test('a feature Chronicle added at level-up is found by name in the world, then a compendium, else made from Chronicle\'s text', async () => {
  assert.deepEqual(listItemFieldDefs([FEATURES, FEATURES_WRITTEN]).map((f) => f.key), ['features_json']);
  const list = JSON.stringify([
    { name: 'Growing Ferocity', level: 1 }, { name: 'World Feature' }, { name: 'Pack Feature' },
    { name: 'Table Feature', description: 'Once a round, shift 1.', level: 4 },
  ]);
  // The hero already holds the first; only the three it lacks are added.
  const { steps, record } = planListItems({
    items: [{ id: 'f1', name: 'Growing Ferocity', type: 'feature' }], fields: [FEATURES_WRITTEN], fieldsData: { features_json: list }, applied: null,
  });
  assert.deepEqual(steps, [{ fieldKey: 'features_json', itemType: 'feature', add: ['World Feature', 'Pack Feature', 'Table Feature'], removeIds: [] }]);
  assert.deepEqual(record.features_json, ['Growing Ferocity', 'World Feature', 'Pack Feature', 'Table Feature']);
  const packDoc = { toObject: () => ({ _id: 'pk1', name: 'Pack Feature', type: 'feature', system: { source: { book: 'Heroes' } } }) };
  const game = {
    items: [{ id: 'w1', name: 'World Feature', type: 'feature', toObject: () => ({ _id: 'w1', name: 'World Feature', type: 'feature', system: { _dsid: 'world-feature' } }) },
      // Same name, another type: never taken for the feature.
      { id: 'w2', name: 'Table Feature', type: 'perk', toObject: () => ({ _id: 'w2', name: 'Table Feature', type: 'perk' }) }],
    packs: [{ collection: 'ds.features', documentName: 'Item', metadata: { packageType: 'system' },
      getIndex: async () => [{ _id: 'pk1', name: 'Pack Feature', type: 'feature' }], getDocument: async () => packDoc }],
  };
  const actor = fakeActor();
  const out = await applyListItems(actor, steps, game, { fieldsByKey: { features_json: FEATURES_WRITTEN }, fieldsData: { features_json: list } });
  assert.deepEqual(out, { done: ['features_json'], failed: [] });
  const [world, pack, made] = actor.writes[0].data;
  assert.deepEqual(world, { name: 'World Feature', type: 'feature', system: { _dsid: 'world-feature' }, flags: { [FLAG]: { [LIST_FIELD_FLAG]: 'features_json' } } });
  assert.deepEqual(pack, { name: 'Pack Feature', type: 'feature', system: { source: { book: 'Heroes' } }, flags: { [FLAG]: { [LIST_FIELD_FLAG]: 'features_json' } } });
  assert.deepEqual(made, {
    name: 'Table Feature', type: 'feature',
    flags: { [FLAG]: { chronicleMade: true, [LIST_FIELD_FLAG]: 'features_json' } },
    system: { description: { value: '<p>Once a round, shift 1.</p>' }, prerequisites: { level: 4 } },
  });
});

// A package's list whose items must come out ready to use.
const SPELLS = {
  key: 'spells_json', type: 'string', json_list: true, foundry_collection: 'items', foundry_item_type: ['spell'], foundry_writable: true,
  foundry_item_fields: { name: 'name', level: 'system.level', prepared: 'system.prepared' },
  foundry_item_added: { 'system.prepared': { value: 1, when: 'system.level' } },
};
const spellWorld = () => ({
  items: ['Bless', 'Light', 'Shield'].map((name) => ({
    name, type: 'spell', toObject: () => ({ _id: name, name, type: 'spell', system: { level: name === 'Light' ? 0 : 1, prepared: 0 } }),
  })),
});
async function addSpells(field, list) {
  const actor = fakeActor();
  const fieldsData = { [field.key]: JSON.stringify(list) };
  const { steps } = planListItems({ items: [], fields: [field], fieldsData, applied: null });
  await applyListItems(actor, steps, spellWorld(), { fieldsByKey: { [field.key]: field }, fieldsData });
  return Object.fromEntries(actor.writes[0].data.map((d) => [d.name, d.system]));
}

test('an item sync adds gets the values the package declares, only when its condition holds', async () => {
  const got = await addSpells(SPELLS, ['Bless', 'Light']);
  assert.equal(got.Bless.prepared, 1);
  assert.equal(got.Light.prepared, 0, 'level 0: the condition does not hold');
  const { foundry_item_added: _, ...plain } = SPELLS;
  assert.equal((await addSpells(plain, ['Bless'])).Bless.prepared, 0, 'nothing declared: copied as it is');
});

test('what Chronicle\'s list says of the item wins over the declared value, and one made here gets it too', async () => {
  const got = await addSpells(SPELLS, [{ name: 'Bless', level: 1, prepared: 0 }, { name: 'Shield', prepared: 2 }, { name: 'Homebrew Ray', level: 2 }, { name: 'Homebrew Spark', level: 0 }]);
  assert.equal(got.Bless.prepared, 0);
  assert.equal(got.Shield.prepared, 2);
  assert.equal(got['Homebrew Ray'].prepared, 1);
  assert.equal(got['Homebrew Spark'].prepared, undefined);
});

test('a declared value outside system.* or not plain is never written', async () => {
  const got = await addSpells({ ...SPELLS, foundry_item_added: {
    name: { value: 'x' }, 'flags.core.a': { value: 1 }, 'system.__proto__.a': { value: 1 }, 'system.prepared': { value: { a: 1 } }, 'system.level': 3,
  } }, ['Bless']);
  assert.deepEqual(got.Bless, { level: 1, prepared: 0 });
});

test('an item the hero already holds is not written, declared values or not', () => {
  const items = [{ id: 's1', name: 'Bless', type: 'spell', system: { level: 1, prepared: 0 } }];
  assert.deepEqual(planListItems({ items, fields: [SPELLS], fieldsData: { spells_json: '["Bless"]' }, applied: null }).steps, []);
});
