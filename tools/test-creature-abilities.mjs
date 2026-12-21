#!/usr/bin/env node
/**
 * Chronicle creature abilities as Draw Steel ability items: the text is read
 * into the system's own fields and effects, nothing in a tier is dropped, and
 * only the items sync made are ever replaced or removed.
 *
 * Run: `node --test tools/test-creature-abilities.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ABILITY_FLAG, plainText, parseDistance, parseTarget, parseTier, powerEffects, rollBonus,
  abilityItem, desiredAbilities, planAbilityItems, abilitiesFingerprint, hasAbilityFields, keywordList,
} from '../scripts/_creature-abilities.mjs';

const SCOPE = 'chronicle-sync';

// Entries as the Draw Steel package ships them in data/monsters.json.
const SNIPER = {
  name: 'Shortbow Shot', type: 'signature', keywords: ['Strike', 'Ranged', 'Weapon'], distance: 'Ranged 5',
  target: '1 creature', tier1: '4 damage', tier2: '6 damage', tier3: '7 damage; {@condition bleeding} ({@duration eot})',
  power_roll: '2d10 + 2',
};
const BASILISK = {
  name: 'Petrifying Gaze', type: 'action', keywords: ['Magic', 'Ranged'], distance: 'Ranged 10', target: 'One creature',
  tier1: 'M < 0 {@condition restrained} ({@duration save-ends|save ends})',
  tier2: 'M < 1 {@condition restrained} ({@duration save-ends|save ends})',
  tier3: 'M < 2 {@condition restrained} ({@duration save-ends|save ends})',
  power_roll: '2d10 + 3',
};
const WINDS = {
  name: 'Toxic Winds', type: 'signature', keywords: ['Area', 'Magic'], distance: '3 cube within 15',
  target: 'Each enemy in the area', tier1: '3 poison damage; {@movement slide} 1', tier2: '5 poison damage; {@movement slide} 2',
  tier3: '7 poison damage; vertical {@movement slide} 3; P < 2 {@condition dazed} ({@duration save-ends|save ends})',
  power_roll: '2d10 + 2', effect: 'The area is {@condition dazed|difficult} terrain until the end of the round.',
};

test('markup reads as its shown words', () => {
  assert.equal(plainText('{@condition slowed} ({@duration save-ends|save ends})'), 'slowed (save ends)');
  assert.equal(plainText('  {@movement push}   2 '), 'push 2');
  assert.equal(plainText(null), '');
});

test('distances become the system\'s distance types', () => {
  const cases = [
    ['Melee 1', 'melee', '1', '1', '1', '1'],
    ['Ranged 10', 'ranged', '10', '1', '1', '1'],
    ['Melee 1 or ranged 5', 'meleeRanged', '1', '5', '1', '1'],
    ['3 burst', 'burst', '3', '1', '1', '1'],
    ['2 aura', 'aura', '2', '1', '1', '1'],
    ['Aura 3', 'aura', '3', '1', '1', '1'],
    ['3 cube within 15', 'cube', '3', '15', '1', '1'],
    ['Four 1 cubes within 10', 'cube', '1', '10', '1', '4'],
    ['7 x 2 line within 10', 'line', '7', '2', '10', '1'],
    ['5 wall within 10', 'wall', '5', '10', '1', '1'],
    ['Self', 'self', '1', '1', '1', '1'],
    ['Self; see below', 'self', '1', '1', '1', '1'],
    ['1-mile burst', 'special', '1', '1', '1', '1'],
    ['', 'special', '1', '1', '1', '1'],
  ];
  for (const [text, type, primary, secondary, tertiary, count] of cases) {
    assert.deepEqual(parseDistance(text), { type, primary, secondary, tertiary, count }, text);
  }
});

test('targets become the system\'s target types, keeping words it has no type for', () => {
  const cases = [
    ['Self', 'self', null, ''],
    ['One creature or object', 'creatureObject', 1, ''],
    ['Two creatures or objects', 'creatureObject', 2, ''],
    ['1 creature', 'creature', 1, ''],
    ['Three enemies', 'enemy', 3, ''],
    ['One ally', 'ally', 1, ''],
    ['Each enemy in the area', 'enemy', null, ''],
    ['All creatures in area', 'creature', null, ''],
    ['Each enemy and object in the area', 'enemyObject', null, ''],
    ['Self and each ally in the area', 'selfAlly', null, ''],
    ['Self or one ally', 'selfOrAlly', 1, ''],
    ['One creature or object per minion', 'creatureObject', 1, 'One creature or object per minion'],
    ['The triggering creature', 'creature', 1, 'The triggering creature'],
    ['The triggering creature or object', 'creatureObject', 1, 'The triggering creature or object'],
    ['Self and three allies', 'selfAlly', 3, 'Self and three allies'],
    ['Each enemy', 'enemy', null, ''],
    ['Self or one creature', 'selfOrCreature', 1, ''],
    ['One war dog', 'special', null, 'One war dog'],
  ];
  for (const [text, type, value, custom] of cases) {
    assert.deepEqual(parseTarget(text), { type, value, custom }, text);
  }
});

test('a tier splits into damage, conditions with potency, forced movement and other text', () => {
  assert.deepEqual(parseTier('9 fire damage; M < 2 {@condition weakened} ({@duration save-ends|save ends})'), [
    { kind: 'damage', value: '9', types: ['fire'] },
    { kind: 'applied', condition: 'weakened', end: 'save', potency: { characteristic: 'might', value: '2' }, display: '{{potency}} weakened (save ends)' },
  ]);
  assert.deepEqual(parseTier('{@condition taunted} ({@duration eot|EoT})'), [
    { kind: 'applied', condition: 'taunted', end: 'turn', potency: null, display: 'taunted (EoT)' },
  ]);
  assert.deepEqual(parseTier('6 damage; {@movement push} 2, prone').map((c) => c.kind), ['damage', 'forced', 'applied']);
  assert.deepEqual(parseTier('R < 2 dazed and slowed (save ends)').map((c) => c.condition), ['dazed', 'slowed']);
  assert.deepEqual(parseTier('A < 1 2 damage; the target gains 1 rage'), [
    { kind: 'damage', value: '2', types: [], potency: { characteristic: 'agility', value: '1' } },
    { kind: 'other', text: 'the target gains 1 rage' },
  ]);
  // A damage type or condition the system doesn't list stays text.
  assert.equal(parseTier('3 void damage')[0].kind, 'other');
  assert.equal(parseTier('slowed (save ends)', { conditions: ['dazed'] })[0].kind, 'other');
});

test('power roll effects carry every tier: damage 0 where a tier has none, conditions only on failed potency', () => {
  const effects = Object.values(powerEffects([BASILISK.tier1, BASILISK.tier2, BASILISK.tier3]));
  assert.equal(effects.length, 1);
  const [applied] = effects;
  assert.equal(applied.type, 'applied');
  assert.equal(applied._id.length, 16);
  assert.deepEqual(applied.applied.tier3, {
    display: '{{potency}} restrained (save ends)',
    potency: { value: '2', characteristic: 'might' },
    effects: { restrained: { condition: 'failure', end: 'save', properties: [] } },
  });

  const sniper = Object.values(powerEffects([SNIPER.tier1, SNIPER.tier2, SNIPER.tier3]));
  assert.deepEqual(sniper.map((e) => e.type), ['damage', 'applied']);
  assert.deepEqual(['tier1', 'tier2', 'tier3'].map((t) => sniper[0].damage[t].value), ['4', '6', '7']);
  assert.deepEqual(sniper[1].applied.tier1, { display: '', potency: { value: '@potency.weak', characteristic: 'none' }, effects: {} });
  assert.deepEqual(sniper[1].applied.tier3.effects, { bleeding: { condition: 'always', end: 'turn', properties: [] } });

  const winds = Object.values(powerEffects([WINDS.tier1, WINDS.tier2, WINDS.tier3]));
  const forced = winds.find((e) => e.type === 'forced');
  assert.deepEqual(forced.forced.tier3, {
    display: '{{forced}}', movement: ['slide'], distance: '3', properties: ['vertical'], potency: { value: '@potency.strong', characteristic: '' },
  });
  assert.deepEqual(winds.find((e) => e.type === 'damage').damage.tier1.types, ['poison']);

  const noTier1 = Object.values(powerEffects(['', '2 damage', '3 damage']));
  assert.equal(noTier1[0].damage.tier1.value, '0', 'the system shows no damage for 0');
});

test('a condition a higher tier drops is kept as text, since the system carries tier wording upward', () => {
  const effects = Object.values(powerEffects(['2 damage; prone', '4 damage', '6 damage; prone']));
  assert.deepEqual(effects.map((e) => e.type), ['damage', 'other']);
  assert.deepEqual(['tier1', 'tier2', 'tier3'].map((t) => effects[1].other[t].display), ['prone', '', 'prone']);
});

test('the roll bonus is Chronicle\'s own number', () => {
  assert.equal(rollBonus('2d10 + 2'), '2');
  assert.equal(rollBonus('2d10 - 1'), '-1');
  assert.equal(rollBonus('2d10'), '0');
  assert.equal(rollBonus('Might vs. Agility'), null);
  assert.equal(rollBonus(''), null);
  // Every way Chronicle's stat block reads a bonus: a wrong 0 here would
  // roll the ability in the wrong tier.
  assert.equal(rollBonus('+3'), '3');
  assert.equal(rollBonus('3'), '3');
  assert.equal(rollBonus('-1'), '-1');
  assert.equal(rollBonus('2d10 \u2212 2'), '-2', 'the typographic minus');
  assert.equal(rollBonus('2D10+4'), '4');
  assert.equal(rollBonus('2d10 + Might'), null);
  assert.equal(rollBonus('3d6 + 2'), null);
});

test('an ability with only a description keeps its text', () => {
  const item = abilityItem({ name: 'Lurk', type: 'maneuver', description: 'The stalker hides.' }, { key: 'k', hash: 'h', flagScope: SCOPE });
  assert.match(item.system.effects.after00000000000.description, /The stalker hides\./);
  const both = abilityItem({ name: 'Lurk', effect: 'Effect wins.', description: 'Not shown.' }, { key: 'k', hash: 'h', flagScope: SCOPE });
  assert.match(both.system.effects.after00000000000.description, /Effect wins\./);
});

test('an ability becomes a Draw Steel ability item flagged as made by sync', () => {
  const item = abilityItem(WINDS, { key: 'abilities_json:toxic winds', hash: 'h1', flagScope: SCOPE, known: { keywords: ['area', 'magic'] } });
  assert.equal(item.type, 'ability');
  assert.equal(item.name, 'Toxic Winds');
  assert.equal(item.system.type, 'main');
  assert.equal(item.system.category, 'signature');
  assert.deepEqual(item.system.keywords, ['area', 'magic']);
  assert.deepEqual(item.system.distance, { type: 'cube', primary: '3', secondary: '15', tertiary: '1', count: '1' });
  assert.equal(item.system.target.type, 'enemy');
  assert.deepEqual(item.system.power.roll, { formula: '2', characteristics: [], reactive: false });
  assert.equal(item.system.effects.after00000000000.description, '<p>The area is difficult terrain until the end of the round.</p>');
  assert.deepEqual(item.flags[SCOPE], { [ABILITY_FLAG]: 'abilities_json:toxic winds', [`${ABILITY_FLAG}Hash`]: 'h1' });

  const villain = abilityItem({ name: 'Opener', type: 'villain-action', distance: 'Special; see below', effect: 'Each <b>goblin</b> shifts 2.' },
    { villain: true, key: 'k', hash: 'h', flagScope: SCOPE });
  assert.equal(villain.system.type, 'villain');
  assert.equal(villain.system.category, 'villain');
  assert.deepEqual(villain.system.power.effects, {});
  assert.equal(villain.system.effects.before0000000000.description, '<p>Special; see below</p>');
  assert.match(villain.system.effects.after00000000000.description, /&lt;b&gt;goblin&lt;\/b&gt;/, 'Chronicle text is escaped');

  const odd = abilityItem({ name: 'Grip', type: 'maneuver', power_roll: 'Might vs. Agility', tier1: 'grabbed', tier2: 'grabbed', tier3: 'grabbed' },
    { key: 'k', hash: 'h', flagScope: SCOPE });
  assert.equal(odd.system.type, 'maneuver');
  assert.equal(odd.system.power.roll.formula, '0');
  assert.equal(odd.system.effects.before0000000000.description, '<p>Power roll: Might vs. Agility</p>');
  assert.equal(Object.values(odd.system.power.effects)[0].type, 'applied', 'the tiers are kept');
});

test('a test the targets make is theirs to roll, not the creature\'s', () => {
  const howl = abilityItem({
    name: 'Howl', type: 'villain', distance: '5 burst', target: 'Each enemy in the area',
    tier1: '9 damage; {@condition frightened} ({@duration save-ends|save ends})', tier2: 'Frightened (EoT)', tier3: 'No effect',
    effect: 'Each target makes an Intuition test.',
  }, { key: 'k', hash: 'h', flagScope: SCOPE });
  assert.deepEqual(howl.system.power.roll, { formula: '', characteristics: ['intuition'], reactive: true });
  const applied = Object.values(howl.system.power.effects).find((e) => e.type === 'applied');
  assert.deepEqual(applied.applied.tier1.effects, { frightened: { condition: 'always', end: 'save', properties: [] } }, 'a condition the best result escapes keeps its Apply button');
  assert.deepEqual(applied.applied.tier3.effects, {});

  const either = abilityItem({ name: 'Quake', tier1: 'push 3', tier2: 'push 2', tier3: 'push 1', effect: 'Each target must make either a Might test or an Agility test.' },
    { key: 'k', hash: 'h', flagScope: SCOPE });
  assert.deepEqual(either.system.power.roll.characteristics, ['might', 'agility']);

  // The creature rolls its own power roll even when the text also mentions a test.
  const own = abilityItem({ name: 'Detonator', power_roll: '2d10 + 2', tier1: '4 damage', tier2: '6 damage', tier3: '10 damage', effect: 'A creature can attempt an Agility test to remove it.' },
    { key: 'k', hash: 'h', flagScope: SCOPE });
  assert.deepEqual(own.system.power.roll, { formula: '2', characteristics: [], reactive: false });
});

test('a page\'s abilities and villain actions are keyed by list and name, duplicates numbered', () => {
  const fields = {
    abilities_json: JSON.stringify([SNIPER, BASILISK, { ...SNIPER }]),
    villain_actions_json: JSON.stringify([{ name: 'Shortbow Shot', type: 'villain-action' }, { type: 'action' }]),
  };
  const desired = desiredAbilities(fields, { flagScope: SCOPE });
  assert.deepEqual(desired.map((d) => d.key), [
    'abilities_json:shortbow shot', 'abilities_json:petrifying gaze', 'abilities_json:shortbow shot#2', 'villain_actions_json:shortbow shot',
  ]);
  assert.equal(desired[0].hash, desired[2].hash, 'the hash follows the ability, not its place');
  assert.deepEqual(desiredAbilities({ abilities_json: 'not json' }, { flagScope: SCOPE }), []);
  assert.deepEqual(desiredAbilities({}, { flagScope: SCOPE }), []);
  assert.equal(hasAbilityFields({ abilities_json: '' }), true);
  assert.equal(hasAbilityFields({ level: 1 }), false);
  assert.notEqual(abilitiesFingerprint(fields), abilitiesFingerprint({ ...fields, villain_actions_json: '[]' }));
});

test('only sync-made items change; the GM\'s own abilities stay and are not doubled', () => {
  const d = (key, hash, name) => ({ key, hash, data: { name } });
  const desired = [d('a:bite', 'h1', 'Bite'), d('a:claw', 'h2', 'Claw'), d('a:roar', 'h3', 'Roar'), d('a:gaze', 'h4', 'Gaze')];
  const items = [
    { id: 'i1', name: 'Bite', type: 'ability', key: 'a:bite', hash: 'h1' },
    { id: 'i2', name: 'Claw', type: 'ability', key: 'a:claw', hash: 'old' },
    { id: 'i3', name: 'Tail', type: 'ability', key: 'a:tail', hash: 'h9' },
    { id: 'i4', name: 'roar ', type: 'ability' },
    { id: 'i5', name: 'Gaze', type: 'feature' },
    { id: 'i6', name: 'Homebrew Slam', type: 'ability' },
  ];
  const plan = planAbilityItems(desired, items);
  assert.deepEqual(plan.remove.sort(), ['i2', 'i3'], 'a changed ability is rebuilt, a removed one goes');
  assert.deepEqual(plan.create.map((c) => c.name), ['Claw', 'Gaze'], 'Roar is the GM\'s; a feature named Gaze is not an ability');
  assert.deepEqual(planAbilityItems(desired.slice(0, 1), items.slice(0, 1)), { create: [], remove: [] });
});

test('a GM ability added after sync made one by that name replaces sync\'s copy', () => {
  const desired = [{ key: 'a:bite', hash: 'h1', data: { name: 'Bite' } }];
  const items = [{ id: 'i1', name: 'Bite', type: 'ability', key: 'a:bite', hash: 'h1' }, { id: 'i2', name: 'Bite', type: 'ability' }];
  assert.deepEqual(planAbilityItems(desired, items), { create: [], remove: ['i1'] });
});

test('keywords written as text, as Chronicle\'s creature editor saves them, still make every ability', () => {
  const fields = { abilities_json: JSON.stringify([
    { name: 'Bite', type: 'signature', keywords: 'Melee, Strike, Weapon', distance: 'Melee 1', target: 'One creature',
      power_roll: '+2', tier1: '3 damage', tier2: '5 damage', tier3: '7 damage; A<2 prone' },
    { name: 'Scatter', type: 'maneuver', keywords: '', distance: 'Self', target: 'Self', effect: 'Shift 2.' },
  ]) };
  const desired = desiredAbilities(fields, { flagScope: SCOPE, known: { keywords: ['melee', 'strike', 'weapon'] } });
  assert.deepEqual(desired.map((d) => d.data.name), ['Bite', 'Scatter']);
  assert.deepEqual(desired[0].data.system.keywords, ['melee', 'strike', 'weapon']);
  assert.deepEqual(desired[1].data.system.keywords, []);
});

test('keywordList reads a list or comma text and drops blanks', () => {
  assert.deepEqual(keywordList(['Area', ' Magic ']), ['Area', 'Magic']);
  assert.deepEqual(keywordList('Melee, Strike,, Weapon'), ['Melee', 'Strike', 'Weapon']);
  assert.deepEqual(keywordList(''), []);
  assert.deepEqual(keywordList(null), []);
  assert.deepEqual(keywordList(7), []);
});

test('more of the book\'s wording becomes effects the system can apply', () => {
  const kinds = (t) => parseTier(t).map((c) => c.kind);
  assert.deepEqual(parseTier('weakened (save-ends)')[0], { kind: 'applied', condition: 'weakened', end: 'save', potency: null, display: 'weakened (save ends)' });
  assert.deepEqual(parseTier('M < 2 the target is slowed (save ends)')[0].condition, 'slowed');
  assert.deepEqual(kinds('4 damage, 3 psychic damage'), ['damage', 'damage']);
  assert.deepEqual(kinds('3 damage, vertical push 2'), ['damage', 'forced']);
  assert.deepEqual(kinds('M < 3 4 poison damage, weakened (save ends)'), ['damage', 'applied']);
  assert.deepEqual(parseTier('5 corruption or fire damage')[0].types, ['corruption', 'fire']);
  assert.deepEqual(parseTier('4 cold, fire, lightning, or sonic damage')[0].types, ['cold', 'fire', 'lightning', 'sonic']);
  // A hero's potency by strength, and a characteristic added to forced movement.
  assert.deepEqual(parseTier('I < STRONG, dazed (save ends)')[0].potency, { characteristic: 'intuition', value: '@potency.strong' });
  assert.deepEqual(parseTier('M < WEAK prone')[0].condition, 'prone');
  assert.equal(parseTier('Slide 2 + R')[0].distance, '2 + @R');
  // Wording that is not a plain condition stays text.
  assert.deepEqual(kinds("R < 2 prone and can't stand (save ends)"), ['other']);
  assert.equal(parseTier('3 void damage')[0].kind, 'other');
});

test('a second or potency-gated damage gets its own effect, and tiers without potency say none', () => {
  const effects = Object.values(powerEffects(['4 damage', '6 damage; A < 1 3 acid damage', '8 damage, 4 psychic damage']));
  const damage = effects.filter((e) => e.type === 'damage');
  assert.equal(damage.length, 2);
  assert.deepEqual(['tier1', 'tier2', 'tier3'].map((t) => damage[1].damage[t].value), ['0', '3', '4']);
  assert.deepEqual(damage[1].damage.tier2.potency, { value: '1', characteristic: 'agility' });
  assert.deepEqual(damage[1].damage.tier3.potency, { value: '@potency.strong', characteristic: 'none' });
  assert.notEqual(damage[0]._id, damage[1]._id);
});

test('a Malice cost in the name becomes the ability\'s cost, and leaves the name', () => {
  const item = abilityItem({ name: 'Noxious Bubble (2 Malice)', type: 'action', distance: 'Ranged 5', target: 'One creature' }, { key: 'k', hash: 'h', flagScope: SCOPE });
  assert.equal(item.name, 'Noxious Bubble');
  assert.equal(item.system.resource, 2);
  const free = abilityItem({ name: 'Bite', type: 'signature' }, { key: 'k', hash: 'h', flagScope: SCOPE });
  assert.equal('resource' in free.system, false);
});

test('traits become feature items kept in step like abilities', () => {
  const traits = JSON.stringify([
    { name: 'Toxiferous', description: 'Whenever an adjacent <enemy> grabs {@condition slowed}.\nSecond line.' },
    { name: '' },
  ]);
  const desired = desiredAbilities({ traits }, { flagScope: SCOPE });
  assert.equal(desired.length, 1);
  const { data, key } = desired[0];
  assert.equal(key, 'traits:toxiferous');
  assert.equal(data.type, 'feature');
  assert.equal(data.system.description.value, '<p>Whenever an adjacent &lt;enemy&gt; grabs slowed.</p><p>Second line.</p>');
  assert.equal(data.flags[SCOPE][ABILITY_FLAG], key);

  const made = { id: 'a', name: 'Toxiferous', type: 'feature', key, hash: desired[0].hash };
  assert.deepEqual(planAbilityItems(desired, [made]), { create: [], remove: [] });
  // A trait the GM added by hand under the same name wins; a dropped trait goes.
  assert.deepEqual(planAbilityItems(desired, [{ id: 'g', name: 'toxiferous', type: 'feature' }]), { create: [], remove: [] });
  assert.deepEqual(planAbilityItems([], [made]), { create: [], remove: ['a'] });
  // A hidden field is not copied.
  assert.deepEqual(desiredAbilities({ traits }, { flagScope: SCOPE, hidden: new Set(['traits']) }), []);
});

test('immunities, weaknesses and movement edits re-run the creature sync', () => {
  assert.equal(hasAbilityFields({ traits: '[]' }), true);
  assert.equal(hasAbilityFields({ immunities: '' }), true);
  const f = { abilities_json: '[]' };
  assert.notEqual(abilitiesFingerprint(f), abilitiesFingerprint({ ...f, movement: 'fly' }));
});

test('hiding the traits field changes the fingerprint, so the actor is rebuilt without them', () => {
  const f = { traits: '[{"name":"Toxiferous","description":"x"}]' };
  assert.equal(abilitiesFingerprint(f), abilitiesFingerprint(f, new Set()), 'nothing hidden keeps the old fingerprint');
  assert.equal(abilitiesFingerprint(f), abilitiesFingerprint(f, new Set(['notes'])), 'an unwatched hidden field changes nothing');
  assert.notEqual(abilitiesFingerprint(f), abilitiesFingerprint(f, new Set(['traits'])));
});
