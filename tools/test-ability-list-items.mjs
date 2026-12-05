#!/usr/bin/env node
/**
 * Abilities Chronicle lists on a Draw Steel hero (`abilities_json`) reach the
 * hero as ability items through the hero-list path: found first, else made
 * as a Draw Steel 1.1 ability; never duplicated; only items sync added are
 * removed; and the push to Chronicle is the one it always was. No Foundry
 * needed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  planListItems, listItemFieldDefs, madeListItem, LIST_FIELD_FLAG, heldListKeys, sentListRecord,
} from '../scripts/_list-items.mjs';
import { applyListItems } from '../scripts/_list-items-apply.mjs';
import { extractCollectionField } from '../scripts/adapters/generic-adapter.mjs';
import { abilityTextMissing, onlyNamedAbilities } from '../scripts/_list-ability.mjs';

const FLAG = 'chronicle-sync';
// The field as the Draw Steel package maps it.
const ABILITIES = {
  key: 'abilities_json', type: 'string', json_list: true, foundry_collection: 'items', foundry_item_type: ['ability'],
  foundry_item_fields: {
    name: 'name', type: 'system.type', category: 'system.category', cost: 'system.resource', keywords: 'system.keywords',
    distanceType: 'system.distance.type', distance: 'system.distance.primary', distanceSecondary: 'system.distance.secondary',
    targetType: 'system.target.type', target: 'system.target.value', targetCustom: 'system.target.custom',
    powerRollFormula: 'system.power.roll.formula', powerRollChars: 'system.power.roll.characteristics', tiers: 'system.power.effects',
    trigger: 'system.trigger', effectBefore: 'system.effect.before', effectAfter: 'system.effect.after', effects: 'system.effects',
    story: 'system.story', damageDisplay: 'system.damageDisplay',
  },
  foundry_writable: true,
};
const made = (listed, extra = {}) => madeListItem({ field: ABILITIES, name: listed.name, listed, ...extra });
const plan = (items, fieldsData, applied = null) => planListItems({
  items, fields: [ABILITIES], fieldsData: typeof fieldsData === 'string' ? { abilities_json: fieldsData } : fieldsData, applied,
});
const list = (...a) => JSON.stringify(a);

test('the abilities field is a written list field', () => {
  assert.deepEqual(listItemFieldDefs([ABILITIES]).map((f) => f.key), ['abilities_json']);
  assert.equal(listItemFieldDefs([{ ...ABILITIES, foundry_writable: undefined }]).length, 0, 'read-only without the mark');
});

test('an ability is made as a Draw Steel ability: scalars, sets as arrays, a roll over characteristics', () => {
  const item = made({
    name: 'Shadow Lunge', type: 'main', category: 'signature', cost: 3, keywords: ['Melee', 'Strike', 'Weapon'],
    powerRollChars: ['Agility', 'reason'], trigger: 'You take damage', story: 'A quick stab.', damageDisplay: 'melee',
    distanceType: 'melee', distance: '1', targetType: 'creature', target: 1,
  });
  assert.equal(item.type, 'ability');
  assert.deepEqual(item.flags, { [FLAG]: { chronicleMade: true, [LIST_FIELD_FLAG]: 'abilities_json' } });
  assert.deepEqual(item.system, {
    type: 'main', category: 'signature', resource: 3, keywords: ['Melee', 'Strike', 'Weapon'],
    power: { roll: { formula: '@chr', characteristics: ['agility', 'reason'], reactive: false } },
    trigger: 'You take damage', story: 'A quick stab.', damageDisplay: 'melee',
    distance: { type: 'melee', primary: '1' }, target: { type: 'creature', value: 1 },
  });
  assert.ok(Array.isArray(item.system.keywords) && Array.isArray(item.system.power.roll.characteristics), 'arrays, which become Sets');
  assert.ok(!('description' in item.system) || typeof item.system.description === 'object', 'no bare description string');
});

test('only keys the system knows are written, and the cost only as a positive whole number', () => {
  const bad = made({ name: 'Odd', type: 'bonus', category: 'villain', cost: 0, keywords: ['', 7, 'has space', 'Melee'], powerRollChars: ['luck'], damageDisplay: 'both', distanceType: 'sideways', targetType: 'everyone' });
  assert.deepEqual(bad.system, { keywords: ['Melee'] });
  for (const c of [0, -1, 1.5, '2.5', 'two', '', null, true]) assert.equal(made({ name: 'C', cost: c }).system, undefined, `cost ${JSON.stringify(c)}`);
  assert.equal(made({ name: 'C', cost: '2' }).system.resource, 2, 'numeric text');
  assert.equal(made({ name: 'C', type: 'FREEMANEUVER' }).system.type, 'freeManeuver', 'canonical key');
  // With the system's own lists known, anything else is dropped.
  const known = { keywords: ['melee', 'strike'], types: ['main', 'maneuver'] };
  const k = made({ name: 'K', type: 'move', keywords: ['Melee', 'Magic', 'strike'] }, { known });
  assert.deepEqual(k.system, { keywords: ['melee', 'strike'] }, 'a type and keyword the system lacks is left out; known ones take their key');
});

test('rules text goes in the shape creature abilities use; tiers and spends are never written as effects', () => {
  const tiers = [{ _id: 'abcdefghij012345', type: 'damage', damage: { tier1: { value: '2' } } }];
  const item = made({
    name: 'Strike', tiers,
    effects: [
      { description: '<p>You vanish.</p>', before: true, type: 'base' },
      { description: 'You turn hidden.', before: false },
      { description: 'Deal 2 more.', type: 'spend', resource: { value: 1, multiple: false } },
    ],
  });
  assert.equal(item.system.power, undefined, 'tiers never reach power.effects');
  assert.deepEqual(Object.values(item.system.effects).map((e) => [e._id, e.type, e.before, e.name, e.img, e.sort]), [
    ['before0000000000', 'base', true, '', null, 0],
    ['after00000000000', 'base', false, '', null, 1],
  ]);
  assert.match(item.system.effects.before0000000000.description, /You vanish\./);
  assert.match(item.system.effects.after00000000000.description, /You turn hidden\./);
  // Draw Steel abilities have no description field, so spend text joins the block below the roll.
  assert.equal(item.system.description, undefined);
  assert.match(item.system.effects.after00000000000.description, /Spend 1.*Deal 2 more\./s);
  // Older Foundry versions sent effectBefore and effectAfter.
  const old = made({ name: 'Old', effectBefore: 'Before text', effectAfter: 'After text' });
  assert.equal(Object.keys(old.system.effects).length, 2);
  // No tiers and no text: nothing to write beyond the name.
  assert.equal(made({ name: 'Bare' }).system, undefined);
  assert.equal(madeListItem({ field: ABILITIES, name: 'Bare' }).system, undefined, 'a name with no Chronicle object');
});

test('GM-only text never goes into a saved ability', () => {
  const secret = '<section class="secret" data-secret>hidden</section>';
  const item = made({
    name: 'Leaky', trigger: secret, story: secret, targetType: 'special', targetCustom: secret,
    effects: [{ description: secret, before: true }, { description: 'Safe words.', before: false }],
  });
  assert.equal(item.system.trigger, undefined);
  assert.equal(item.system.story, undefined);
  assert.equal(item.system.target.custom, undefined);
  assert.equal(item.system.effects.before0000000000, undefined);
  assert.match(item.system.effects.after00000000000.description, /Safe words\./);
  assert.ok(!JSON.stringify(item).includes('hidden'));
});

test('an ability Foundry already has is never added again, flagged or not, whatever the case', () => {
  const items = [
    { id: 'a1', name: 'Heroic Strike', type: 'ability' },
    { id: 'a2', name: 'Kit Signature', type: 'ability', flags: { [FLAG]: { chronicleMade: true, entryAbility: 'kit:sword:sig' } } },
    { id: 'a3', name: 'Granted Move', type: 'ability', flags: { [FLAG]: { [LIST_FIELD_FLAG]: 'abilities_json' } } },
  ];
  const { steps } = plan(items, list({ name: 'heroic strike' }, { name: 'KIT SIGNATURE' }, { name: 'granted move' }, { name: 'New One' }));
  assert.deepEqual(steps, [{ fieldKey: 'abilities_json', itemType: 'ability', add: ['New One'], removeIds: [] }]);
});

test('an ability made from an entry is never removed by the list path, even when Chronicle drops the name', () => {
  const items = [
    { id: 'a2', name: 'Kit Signature', type: 'ability', flags: { [FLAG]: { chronicleMade: true, entryAbility: 'kit:sword:sig' } } },
    { id: 'a1', name: 'Hand Added', type: 'ability' },
    { id: 'a3', name: 'Sync Added', type: 'ability', flags: { [FLAG]: { [LIST_FIELD_FLAG]: 'abilities_json' } } },
  ];
  const { steps } = plan(items, list({ name: 'Other' }), { abilities_json: ['Kit Signature', 'Hand Added', 'Sync Added'] });
  assert.deepEqual(steps[0].removeIds, ['a3'], 'only the one sync added for this field');
  assert.deepEqual(steps[0].add, ['Other']);
});

test('a hero built in Chronicle with no abilities removes nothing, whether empty, missing or unreadable', () => {
  const items = [
    { id: 'a1', name: 'Basic Attack', type: 'ability' },
    { id: 'a2', name: 'Kit Signature', type: 'ability', flags: { [FLAG]: { entryAbility: 'x' } } },
  ];
  for (const fieldsData of [{}, { abilities_json: '' }, { abilities_json: '[]' }, { abilities_json: null }]) {
    for (const applied of [null, { abilities_json: [] }, { abilities_json: ['Basic Attack', 'Kit Signature'] }]) {
      const { steps } = plan(items, fieldsData, applied);
      assert.deepEqual(steps, [], `${JSON.stringify(fieldsData)} / ${JSON.stringify(applied)}`);
    }
  }
  assert.deepEqual(plan(items, { abilities_json: '[{"name": ' }, { abilities_json: ['Basic Attack'] }).steps, [], 'unreadable changes nothing');
});

test('a name the GM removed is not added back until Chronicle names it anew', () => {
  const applied = { abilities_json: ['Gone'] };
  assert.deepEqual(plan([], list({ name: 'Gone' }), applied).steps, []);
  assert.equal(plan([], list({ name: 'Gone' }, { name: 'Fresh' }), applied).steps[0].add[0], 'Fresh');
});

test('applying adds a found ability as a copy flagged for the field, and makes one nothing matches', async () => {
  const source = { toObject: () => ({ _id: 'src', name: 'Heroic Strike', type: 'ability', folder: 'f', ownership: { default: 3 }, system: { type: 'main' } }) };
  const game = {
    items: { find: (fn) => [{ name: 'Heroic Strike', type: 'ability', ...source }].find(fn) },
    packs: [],
  };
  const created = [];
  const actor = { name: 'Hero', createEmbeddedDocuments: async (kind, docs, opts) => { created.push({ kind, docs, opts }); }, deleteEmbeddedDocuments: async () => {} };
  const fieldsData = { abilities_json: list({ name: 'Heroic Strike' }, { name: 'Brand New', type: 'maneuver', cost: 2, keywords: ['Magic'] }) };
  const steps = [{ fieldKey: 'abilities_json', itemType: 'ability', add: ['Heroic Strike', 'Brand New'], removeIds: [] }];
  const res = await applyListItems(actor, steps, game, { fieldsByKey: { abilities_json: ABILITIES }, fieldsData });
  assert.deepEqual(res, { done: ['abilities_json'], failed: [] });
  const [found, built] = created[0].docs;
  assert.equal(found._id, undefined);
  assert.equal(found.flags[FLAG][LIST_FIELD_FLAG], 'abilities_json');
  assert.deepEqual(built.system, { type: 'maneuver', resource: 2, keywords: ['Magic'] });
  assert.equal(built.flags[FLAG].chronicleMade, true);
  assert.equal(created[0].opts.chronicleSyncApply, true, 'marked as sync\'s own write');
});

test('the push is unchanged: abilities still go to Chronicle as full objects, held until the list was applied', () => {
  const item = (name, system, flags) => ({
    name, type: 'ability', flags,
    system: { type: 'main', category: 'heroic', resource: 3, keywords: new Set(['melee']), trigger: '', ...system },
  });
  const actor = { items: { contents: [item('Strike', {}), item('Made', {}, { [FLAG]: { [LIST_FIELD_FLAG]: 'abilities_json' } })] } };
  const sent = JSON.parse(extractCollectionField(actor, ABILITIES));
  assert.equal(sent.length, 2, 'every ability item, not names');
  assert.deepEqual(Object.keys(sent[0]), Object.keys(ABILITIES.foundry_item_fields), 'the whole projection');
  assert.equal(sent[0].name, 'Strike');
  assert.equal(sent[0].cost, 3);
  assert.deepEqual(sent[0].keywords, ['melee']);
  // Not applied yet: left out of a push, so a Chronicle-built hero is not erased.
  assert.deepEqual([...heldListKeys({ fields: [ABILITIES], applied: null, seeded: null })], ['abilities_json']);
  assert.deepEqual([...heldListKeys({ fields: [ABILITIES], applied: { abilities_json: ['Strike'] }, seeded: null })], []);
  // A push that sends the objects records their names.
  const rec = sentListRecord({ fields: [ABILITIES], sent: { abilities_json: JSON.stringify(sent) }, applied: null, seeded: null });
  assert.deepEqual(rec.applied, { abilities_json: ['Strike', 'Made'] });
});

test('a distance with dice is left out, since the system wants a fixed formula', async () => {
  const { listAbilitySystem } = await import('../scripts/_list-ability.mjs');
  const sys = listAbilitySystem({ distanceType: 'ranged', distance: '2d6', distanceSecondary: '5' }, { html: (t) => t });
  assert.deepEqual(sys.distance, { type: 'ranged', secondary: '5' });
});

test('a tier Chronicle wrote in words becomes a result of the roll, and stays text when there is no roll', () => {
  const tiers = [
    { description: '<p>11 or less: 3 + M lightning damage</p>', before: false, sort: 1, tier: 1, text: '3 + M lightning damage' },
    { description: '<p>12 to 16: 6 + M lightning damage</p>', before: false, sort: 2, tier: 2, text: '6 + M lightning damage' },
    { description: '<p>17 or more: 9 + M lightning damage</p>', before: false, sort: 3, tier: 3, text: '9 + M lightning damage' },
    { description: '<p>You shift 1.</p>', before: false, sort: 4 },
  ];
  const known = { damageTypes: ['lightning'], types: ['main', 'none'], categories: ['signature', 'freeStrike'] };
  const rolled = made({ name: 'Bolt', type: 'none', category: 'freeStrike', powerRollChars: ['might'], effects: tiers }, { known }).system;
  assert.equal(rolled.type, 'none');
  assert.equal(rolled.category, 'freeStrike');
  const damage = Object.values(rolled.power.effects).find((e) => e.type === 'damage');
  assert.deepEqual([damage.damage.tier1.value, damage.damage.tier2.value, damage.damage.tier3.value], ['3 + @chr', '6 + @chr', '9 + @chr']);
  assert.deepEqual(damage.damage.tier1.types, ['lightning']);
  const text = Object.values(rolled.effects).map((e) => e.description).join('');
  assert.match(text, /You shift 1/);
  assert.doesNotMatch(text, /11 or less/, 'a tier is not also written as text under the roll');

  const unrolled = made({ name: 'Bolt', effects: tiers }, { known }).system;
  assert.equal(unrolled.power, undefined);
  assert.match(Object.values(unrolled.effects).map((e) => e.description).join(''), /11 or less: 3 \+ M lightning damage/);

  const hidden = made({ name: 'Bolt', powerRollChars: ['might'], effects: [{ ...tiers[0], text: '3 damage <span data-secret="1">x</span>' }] }, { known }).system;
  assert.equal(hidden.power.effects, undefined, 'GM-only words never reach the roll');

  const old = made({ name: 'Bolt', type: 'none', category: 'freeStrike' }, { known: { types: ['main'], categories: ['signature'] } });
  assert.equal(old.system, undefined, 'a system without these keys is not given them');
});

// Chronicle's copy of a hero pushed before the module sent `effects`: the
// frame of each ability, no words (a real hero's page, trimmed).
const OLD_COPY = JSON.stringify([
  { name: 'Catch Breath', effectBefore: null, effectAfter: null, keywords: [], tiers: [], type: 'maneuver' },
  { name: 'Melee Free Strike', effectBefore: null, effectAfter: null, tiers: [{ _id: 'a', type: 'damage' }], type: 'main' },
]);
const FOUNDRY_NOW = JSON.stringify([
  { name: 'Catch Breath', effectBefore: null, effectAfter: null, effects: [{ _id: 'before0000000000', type: 'base', before: true, description: '<p>A creature who uses the Catch Breath maneuver spends a Recovery.</p>' }], tiers: [] },
  { name: 'Melee Free Strike', effects: [], tiers: [{ _id: 'a', type: 'damage' }] },
]);

test('an old Chronicle copy without rules text is filled from the hero', () => {
  assert.equal(abilityTextMissing(OLD_COPY, FOUNDRY_NOW), true);
});

test('a copy that already has the words is left alone', () => {
  assert.equal(abilityTextMissing(FOUNDRY_NOW, FOUNDRY_NOW), false);
  // The hero has no words either: nothing to fill.
  assert.equal(abilityTextMissing(OLD_COPY, OLD_COPY), false);
});

test('never sent while Chronicle names an ability the hero lacks', () => {
  const more = JSON.stringify([...JSON.parse(OLD_COPY), { name: 'Mark', tiers: [] }]);
  assert.equal(abilityTextMissing(more, FOUNDRY_NOW), false);
});

test('names match ignoring case, and unreadable lists send nothing', () => {
  const lower = JSON.stringify(JSON.parse(OLD_COPY).map((a) => ({ ...a, name: a.name.toLowerCase() })));
  assert.equal(abilityTextMissing(lower, FOUNDRY_NOW), true);
  assert.equal(abilityTextMissing('not json', FOUNDRY_NOW), false);
  assert.equal(abilityTextMissing(OLD_COPY, '[]'), false);
  assert.equal(abilityTextMissing(null, FOUNDRY_NOW), false);
});

test('an older Foundry text field counts as rules text', () => {
  const older = JSON.stringify([{ name: 'Catch Breath', effectBefore: '<p>Spend a Recovery.</p>' }, { name: 'Melee Free Strike', tiers: [{}] }]);
  assert.equal(abilityTextMissing(OLD_COPY, older), true);
});

test('filling in text sends only the abilities Chronicle already names', () => {
  const extra = JSON.stringify([...JSON.parse(FOUNDRY_NOW), { name: 'Made Up Power', effects: [], tiers: [] }]);
  const named = onlyNamedAbilities(OLD_COPY, extra);
  assert.equal(typeof named, 'string', 'a JSON string stays a string');
  assert.deepEqual(JSON.parse(named).map((a) => a.name), ['Catch Breath', 'Melee Free Strike']);
  assert.deepEqual(onlyNamedAbilities(JSON.parse(OLD_COPY), JSON.parse(extra)).map((a) => a.name), ['Catch Breath', 'Melee Free Strike']);
  assert.equal(onlyNamedAbilities('not json', extra), null);
});
