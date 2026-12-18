#!/usr/bin/env node
/**
 * Spell effects: which spell an ability plays, which choice wins, the timing
 * of each spell, and where it sits at any pan and zoom. The picture itself is
 * compiled and drawn by tools/render-spell-fx.mjs (needs a browser).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { abilityItem } from '../scripts/_creature-abilities.mjs';
import { abilityUuidOf, cardVisible, ELEMENTS, LOOKS, SHAPES, TOKEN_RADIUS, backingScale, damageTypesIn, elementOf, parseSpellPick, partUniforms, pickSpell, shapeOf, spellFor, spellGeometry, spellLevel, spellScore } from '../scripts/_spell-fx.mjs';
import { spellShader } from '../scripts/_spell-fx-shader.mjs';

test('an ability is a spell only with an element and a reach', () => {
  assert.equal(elementOf({ damageTypes: ['cold'] }), 'frost');
  assert.equal(elementOf({ damageTypes: ['psychic', 'fire'] }), 'shadow', 'the first damage type that has an element');
  assert.equal(elementOf({ damageTypes: ['sonic'] }), 'lightning');
  assert.equal(elementOf({ damageTypes: [], name: 'Inferno Step' }), 'fire');
  assert.equal(elementOf({ damageTypes: [], name: 'Sword Strike' }), null, 'a plain blow plays no spell');
  assert.equal(shapeOf('ranged'), 'bolt');
  assert.equal(shapeOf('line'), 'beam');
  assert.equal(shapeOf('burst'), 'ring');
  assert.equal(shapeOf('cube'), 'burst');
  assert.equal(shapeOf('melee'), null);
  assert.equal(shapeOf('self'), null);
  assert.equal(shapeOf(undefined), null);
});

test('damage types are found wherever Draw Steel keeps them', () => {
  const effects = { power: { effects: { a: { damage: { tier1: { types: new Set(['fire']) }, tier2: { types: ['fire', 'cold'] } } } } } };
  assert.deepEqual(damageTypesIn(effects), ['fire', 'cold']);
  assert.deepEqual(damageTypesIn({ damage: { type: 'acid' } }), ['acid']);
  assert.deepEqual(damageTypesIn({ types: ['untyped', 'wet'] }), []);
  const loop = { types: ['holy'] }; loop.self = loop;
  assert.deepEqual(damageTypesIn(loop), ['holy'], 'a data loop ends');
  assert.deepEqual(damageTypesIn(null), []);
});

test('a pick is words in any order; a stray word spoils it', () => {
  assert.deepEqual(parseSpellPick('frost-sigil'), { element: 'frost', look: 'sigil' });
  assert.deepEqual(parseSpellPick('light-bolt-fire'), { look: 'light', shape: 'bolt', element: 'fire' });
  assert.deepEqual(parseSpellPick('shadow'), { element: 'shadow' });
  for (const bad of ['frost-sigl', 'fire-fire', '', 'x'.repeat(40), 7, null, 'frost-']) assert.equal(parseSpellPick(bad), null, String(bad));
});

test('the closest choice wins, field by field', () => {
  const base = { shape: 'bolt', element: 'fire', look: 'matter' };
  assert.deepEqual(pickSpell(base), base);
  assert.equal(pickSpell(base, { worldLook: 'light' }).look, 'light', 'the world default look');
  const campaign = { defaults: { spell: 'sigil' }, abilities: { 'fire bolt': { spell: 'frost' } }, offered: { spell: ['shadow-light'] } };
  assert.deepEqual(pickSpell(base, { campaign, worldLook: 'light' }), { shape: 'bolt', element: 'fire', look: 'sigil' }, 'the campaign beats the world');
  assert.deepEqual(pickSpell(base, { campaign, abilityNames: ['Fire  Bolt'] }), { shape: 'bolt', element: 'frost', look: 'sigil' }, 'the ability beats the campaign default, keeping what it leaves alone');
  const creature = { looks: { 'fire bolt': { spell: 'light' } }, hero: false };
  assert.equal(pickSpell(base, { campaign, abilityNames: ['Fire Bolt'], caster: creature }).look, 'light', "a creature's own pick wins");
  const hero = { looks: { 'fire bolt': { spell: 'light' } }, hero: true };
  assert.equal(pickSpell(base, { campaign, abilityNames: ['Fire Bolt'], caster: hero }).look, 'sigil', "a hero's pick the campaign doesn't offer is ignored");
  const open = { ...campaign, offered: { spell: ['light'] } };
  assert.equal(pickSpell(base, { campaign: open, abilityNames: ['Fire Bolt'], caster: hero }).look, 'light', 'and used when offered');
  const free = { ...campaign, offered: undefined };
  assert.equal(pickSpell(base, { campaign: free, abilityNames: ['Fire Bolt'], caster: hero }).look, 'light', 'no list offers every look');
  assert.equal(pickSpell(base, { campaign: { defaults: { spell: 'nonsense' } } }).look, 'matter', 'a spoiled pick changes nothing');
});

test("a person's own dial only ever turns spells down", () => {
  assert.equal(spellLevel('on', 'full'), 'full');
  assert.equal(spellLevel('on', 'calm'), 'low');
  assert.equal(spellLevel('low', 'full'), 'low');
  assert.equal(spellLevel('on', 'off'), 'off');
  assert.equal(spellLevel('off', 'full'), 'off');
  assert.equal(spellLevel(undefined, 'full'), 'full');
});

test('every shape has its note, and a sigil is held whole before the spell leaves it', () => {
  const part = { bolt: 'bolt', beam: 'beam', cone: 'cone', ring: 'ring', burst: 'burst', aura: 'aura' };
  for (const shape of SHAPES) for (const look of LOOKS) {
    const notes = spellScore(shape, look);
    assert.ok(notes.some((n) => n.do === part[shape] && n.for > 0), `${shape}/${look}`);
    const leaves = notes.find((n) => n.do === part[shape]).at;
    if (look === 'sigil') {
      const held = notes.find((n) => n.do === 'sigilheld'), rel = notes.find((n) => n.do === 'release');
      assert.ok(Math.abs(held.at + held.for - rel.at) < 1e-9, 'held right up to the release');
      assert.ok(leaves >= rel.at - 1e-9, 'nothing leaves a half-written circle');
    } else assert.ok(notes.some((n) => n.do === 'gather'), `${shape} gathers`);
  }
});

test('what the picture is told for each part of a spell', () => {
  const at = (note, k, age) => ({ note, k, age });
  assert.deepEqual(partUniforms([]).uSigil, [-1, -1]);
  assert.deepEqual(partUniforms([at({ do: 'gather' }, 0.5, 0.1)]).uGather, [0.5, 1]);
  assert.deepEqual(partUniforms([at({ do: 'sigil' }, 0.4, 0.2)]).uSigil, [0.4, -1], 'while it is being written');
  assert.deepEqual(partUniforms([at({ do: 'sigilheld' }, 0.5, 0.1)]).uSigil, [1, -1], 'then held whole');
  assert.deepEqual(partUniforms([at({ do: 'release' }, 0.2, 0.24)]).uSigil, [1, 0.24]);
  assert.deepEqual(partUniforms([at({ do: 'aura', for: 1.9 }, 0.5, 0.95)]).uAura, [0.95, 1.9]);
  assert.equal(partUniforms([at({ do: 'burst' }, 0.5, 0.7)]).uBurst, 0.7);
});

test('a spell is the same size on the board at any zoom, and follows a pan', () => {
  const caster = { x: 500, y: 500 }, target = { x: 800, y: 500 };
  const view = { w: 1600, h: 900 };
  const at = (a, tx, ty, extra) => spellGeometry({ gridSize: 100, caster, target, stage: { a, d: a, tx, ty }, view, ...extra });
  const one = at(1, 0, 0), half = at(0.5, 0, 0);
  assert.ok(Math.abs(one.ppu - 100 / 2 / TOKEN_RADIUS) < 1e-9, 'a token radius is R units');
  assert.ok(Math.abs(half.ppu * 2 - one.ppu) < 1e-9);
  assert.ok(Math.abs(one.B[0] - 300 / one.ppu) < 1e-9, 'three squares away');
  assert.ok(Math.abs(half.B[0] - 150 / half.ppu) < 1e-9, 'the same three squares, seen from further off');
  assert.ok(Math.abs(one.B[0] - half.B[0]) < 1e-9);
  const panned = at(1, -200, 50, { rect: one.rect });
  assert.deepEqual(panned.rect, one.rect, 'the canvas stays put while the spell moves in it');
  assert.equal(panned.org[0], one.org[0] - 200);
  assert.equal(panned.org[1], one.org[1] - 50, 'screen y runs down, the picture up');
  const edge = spellGeometry({ gridSize: 100, caster: { x: 10, y: 10 }, stage: { a: 1, d: 1, tx: 0, ty: 0 }, view });
  assert.equal(edge.rect.left, 0);
  assert.equal(edge.rect.top, 0);
  assert.ok(edge.rect.width <= view.w && edge.rect.height <= view.h);
  const sharp = at(1, 0, 0, { scale: 1.5 });
  assert.ok(Math.abs(sharp.ppu - one.ppu * 1.5) < 1e-9 && Math.abs(sharp.org[0] - one.org[0] * 1.5) < 1e-9);
});

test('a spell never costs more pixels than its level allows', () => {
  for (const [w, h] of [[400, 300], [1600, 900], [3840, 2160]]) {
    for (const level of ['full', 'low']) {
      const k = backingScale(w, h, 2, level);
      assert.ok(w * h * k * k <= (level === 'low' ? 450000 : 1500000) * 1.001 || k === 0.25, `${w}x${h} ${level}`);
    }
  }
  assert.ok(backingScale(400, 300, 2, 'full') <= 1.5);
  assert.ok(backingScale(400, 300, 2, 'low') <= 0.75);
});

test('the shader carries every shape, element and look and no lab leftovers', () => {
  const src = spellShader('/*noise*/');
  for (const name of ['uGather', 'uSigil', 'uBolt', 'uBeam', 'uCone', 'uRing', 'uBurst', 'uCharge', 'uAura', 'uOrg', 'uPpu']) assert.ok(src.includes(name), name);
  for (const gone of ['tokA', 'hasTok', 'ground', 'uniform float hurt']) assert.ok(!src.includes(gone), gone);
  assert.equal(ELEMENTS.length * SHAPES.length * LOOKS.length, 72);
});

// Abilities copied from Chronicle's Draw Steel package (data/monsters.json) and
// turned into Draw Steel items by the module's own converter, so the shape of
// `system.distance` and `system.power.effects` is the one the system is given.
const REAL = {
  dart: { name: 'Poison Dart', type: 'signature', keywords: ['Ranged', 'Strike', 'Weapon'], distance: 'Ranged 8', target: 'One creature per minion', power_roll: '2d10 + 2', tier1: '2 poison damage', tier2: '4 poison damage', tier3: '5 poison damage' },
  grasp: { name: 'Acid Grasp', type: 'signature', keywords: ['Melee', 'Strike', 'Weapon'], distance: 'Melee 1', target: 'Two creatures or objects', power_roll: '2d10 + 3', tier1: '7 acid damage', tier2: '10 acid damage', tier3: '13 acid damage' },
  wink: { name: 'Wink (2 Malice)', type: 'action', keywords: ['Magic', 'Melee', 'Ranged', 'Strike'], distance: 'Melee 1 or ranged 10', target: 'One creature', power_roll: '2d10 + 2', tier1: '8 corruption damage', tier2: '10 corruption damage', tier3: '14 corruption damage' },
  fumes: { name: 'Poison Fumes (5 Malice)', type: 'action', keywords: ['Area', 'Magic'], distance: '3 cube within 1', target: 'Each enemy in the area', power_roll: '2d10 + 2', tier1: '4 poison damage', tier2: '6 poison damage', tier3: '9 poison damage' },
  cacophony: { name: 'Cacophony', type: 'signature', keywords: ['Area', 'Magic'], distance: '5 burst', target: 'Each enemy in the area', power_roll: '2d10 + 3', tier1: '3 sonic damage', tier2: '6 sonic damage', tier3: '8 sonic damage' },
  flame: { name: 'Flamebelcher', type: 'signature', keywords: ['Area', 'Weapon'], distance: '5 x 1 line within 1', target: 'Each creature and object in the area', power_roll: '2d10 + 2', tier1: '2 fire damage', tier2: '4 fire damage', tier3: '5 fire damage' },
  caldera: { name: 'Caldera (5 Malice)', type: 'action', keywords: ['Area'], distance: 'Special', target: 'Each enemy and object in the area', power_roll: '2d10 + 4', tier1: 'The distance is a 2 burst; 8 fire damage', tier2: 'The distance is a 3 burst; 12 fire damage', tier3: 'The distance is a 4 burst; 15 fire damage' },
};
const known = { keywords: ['area', 'magic', 'melee', 'ranged', 'strike', 'weapon'] };
function realSpell(key) {
  const item = abilityItem(REAL[key], { key: 'k', hash: 'h', flagScope: 'chronicle-sync', known });
  return spellFor({ distanceType: item.system.distance.type, damageTypes: damageTypesIn(item.system), name: item.name, keywords: item.system.keywords });
}

test('real Chronicle abilities, converted as the module converts them, pick the right spell', () => {
  assert.equal(realSpell('dart'), null, 'a weapon shot is no spell');
  assert.equal(realSpell('grasp'), null, 'a melee blow is none either');
  assert.deepEqual(realSpell('wink'), { shape: 'bolt', element: 'shadow' }, 'magic at range: corruption');
  assert.deepEqual(realSpell('fumes'), { shape: 'burst', element: 'shadow' }, 'a cube lands on its target');
  assert.deepEqual(realSpell('cacophony'), { shape: 'ring', element: 'lightning' }, 'a burst spreads from the caster');
  assert.deepEqual(realSpell('flame'), { shape: 'beam', element: 'fire' }, 'an area weapon line still burns');
  assert.deepEqual(realSpell('caldera'), { shape: 'burst', element: 'fire' });
  const item = abilityItem(REAL.cacophony, { key: 'k', hash: 'h', flagScope: 'chronicle-sync', known });
  assert.equal(item.system.distance.type, 'burst');
  assert.deepEqual(damageTypesIn(item.system), ['sonic']);
});

test('the ability behind a chat card is the abilityUse part\'s abilityUuid', () => {
  const parts = (list) => ({ system: { parts: { *[Symbol.iterator]() { yield* list; } } } });
  assert.equal(abilityUuidOf(parts([{ type: 'abilityUse', abilityUuid: 'Actor.a.Item.b' }, { type: 'targetResult', abilityUuid: 'Actor.a.Item.b', targetUuid: 'Scene.s.Token.t' }])), 'Actor.a.Item.b');
  assert.equal(abilityUuidOf(parts([{ type: 'targetResult', abilityUuid: 'Actor.a.Item.c' }])), 'Actor.a.Item.c', 'a result part names it too');
  assert.equal(abilityUuidOf(parts([{ type: 'abilityUse' }])), null);
  assert.equal(abilityUuidOf({ system: { uuid: 'Actor.a.Item.b' } }), null, 'system.uuid is only the old migration');
  assert.equal(abilityUuidOf(null), null);
});

test("a card this person can't read plays no spell", () => {
  assert.equal(cardVisible({ visible: true, isContentVisible: true }, 'u1'), true);
  assert.equal(cardVisible({ visible: false }, 'u1'), false, "Foundry's own answer: whispered or blind");
  assert.equal(cardVisible({ visible: true, isContentVisible: false }, 'u1'), false);
  assert.equal(cardVisible({ whisper: ['gm'], author: { id: 'gm' } }, 'u1'), false, 'a whisper to someone else');
  assert.equal(cardVisible({ whisper: ['gm', 'u1'], author: { id: 'gm' } }, 'u1'), true, 'a whisper to this person');
  assert.equal(cardVisible({ whisper: ['gm'], author: { id: 'u1' } }, 'u1'), true, 'their own whisper');
  assert.equal(cardVisible({ whisper: [], blind: true, visible: false }, 'u1'), false, 'a blind card, as Foundry reports it');
  assert.equal(cardVisible({ blind: true }, 'u1'), false, 'a blind card with no visible field is hidden from a player');
  assert.equal(cardVisible({ blind: true }, 'gm', true), true, 'and shown to a GM');
  assert.equal(cardVisible({}, 'u1'), true, 'a public card');
  assert.equal(cardVisible(null, 'u1'), false);
});
