#!/usr/bin/env node
/**
 * Spell effects: which spell an ability plays, which choice wins, the timing
 * of each spell, and where it sits at any pan and zoom. The picture itself is
 * compiled and drawn by tools/render-spell-fx.mjs (needs a browser).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { abilityItem } from '../scripts/_creature-abilities.mjs';
import { readFileSync } from 'node:fs';
import { ALL_LOOKS, ELEMENTS, LOOKS, MATTER_HIT, PAINTED_LOOKS, SHAPES, STRIKE_ELEMENTS, STRIKE_LENGTH, STRIKE_LOOKS, STRIKE_TOKEN, TOKEN_RADIUS, abilityUuidOf, areaAim, backingScale, cardVisible, damageTypesIn, elementOf, guessLook, parseSpellPick, partUniforms, pickSpell, shapeOf, spellFor, spellGeometry, spellLevel, spellScore, standIn, strikeClock, strikeFallback, strikeFrame, strikeHitAt, turnFade, turnSpan } from '../scripts/_spell-fx.mjs';
import { spellShader } from '../scripts/_spell-fx-shader.mjs';
import { strikeShaders } from '../scripts/_spell-fx-strike-shader.mjs';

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

test('a bolt is guessed a comet, a beam a lance, a burst a blast and a cone a spray, where the element has one', () => {
  assert.equal(guessLook('bolt', 'fire'), 'comet');
  assert.equal(guessLook('bolt', 'shadow'), 'comet');
  assert.equal(guessLook('beam', 'frost'), 'lance');
  assert.equal(guessLook('bolt', 'lightning'), 'comet', 'the comet is drawn in lightning');
  assert.equal(guessLook('beam', 'lightning'), 'lance');
  assert.equal(guessLook('ring', 'fire'), 'blast');
  assert.equal(guessLook('aura', 'fire'), 'matter');
  assert.deepEqual(pickSpell({ shape: 'bolt', element: 'fire' }), { shape: 'bolt', element: 'fire', look: 'comet' }, 'with no look given, the guess');
  assert.equal(pickSpell({ shape: 'beam', element: 'shadow' }).look, 'lance');
  assert.equal(pickSpell({ shape: 'ring', element: 'frost' }).look, 'blast');
  assert.equal(pickSpell({ shape: 'ring', element: 'lightning' }).look, 'matter');
  assert.deepEqual(realSpellPicked('wink'), { shape: 'bolt', element: 'shadow', look: 'comet' }, 'a real magic shot at range');
  assert.deepEqual(realSpellPicked('flame'), { shape: 'beam', element: 'fire', look: 'lance' }, 'a real line');
  assert.equal(realSpellPicked('cacophony').look, 'matter', 'a real burst of sound stays as it was');
});

function realSpellPicked(key) {
  return pickSpell(realSpell(key));
}

test('comet and lance are picked with the same words and order as every look', () => {
  assert.deepEqual(parseSpellPick('frost-comet'), { element: 'frost', look: 'comet' });
  assert.deepEqual(parseSpellPick('lance'), { look: 'lance' });
  assert.equal(parseSpellPick('comet-lance'), null, 'two looks spoil the pick');
  const bolt = { shape: 'bolt', element: 'fire' };
  assert.equal(pickSpell(bolt, { worldLook: 'auto' }).look, 'comet', "the world's Auto keeps the guess");
  assert.equal(pickSpell(bolt, { worldLook: 'matter' }).look, 'matter', 'the world can choose the old look');
  assert.equal(pickSpell({ shape: 'bolt', element: 'fire', look: 'matter' }, { worldLook: 'lance' }).look, 'lance', 'or a lance for every bolt');
  const campaign = { defaults: { spell: 'light' }, abilities: { 'ice spear': { spell: 'lance' } } };
  assert.equal(pickSpell(bolt, { campaign, worldLook: 'comet' }).look, 'light', 'the campaign beats the world');
  assert.deepEqual(pickSpell(bolt, { campaign, abilityNames: ['Ice Spear'] }), { shape: 'bolt', element: 'fire', look: 'lance' }, 'the ability beats the campaign');
  const creature = { looks: { 'ice spear': { spell: 'shadow-comet' } }, hero: false };
  assert.deepEqual(pickSpell(bolt, { campaign, abilityNames: ['Ice Spear'], caster: creature }), { shape: 'bolt', element: 'shadow', look: 'comet' }, "and the caster's own pick wins");
  const hero = { looks: { 'ice spear': { spell: 'comet' } }, hero: true };
  assert.equal(pickSpell(bolt, { campaign: { ...campaign, offered: { spell: ['light'] } }, abilityNames: ['Ice Spear'], caster: hero }).look, 'lance', "a hero's comet the campaign doesn't offer is ignored");
});

test('a comet or a lance that cannot be drawn plays matter, never nothing', () => {
  assert.equal(pickSpell({ shape: 'ring', element: 'fire' }, { worldLook: 'comet' }).look, 'matter', 'a ring has no target to reach');
  assert.equal(pickSpell({ shape: 'aura', element: 'frost' }, { campaign: { defaults: { spell: 'lance' } } }).look, 'matter');
  assert.equal(pickSpell({ shape: 'cone', element: 'fire' }, { worldLook: 'lance' }).look, 'matter', 'a cone is no lance');
  assert.deepEqual(pickSpell({ shape: 'bolt', element: 'fire' }, { campaign: { defaults: { spell: 'lightning' } } }), { shape: 'bolt', element: 'lightning', look: 'comet' }, 'a pick that moves a comet to lightning keeps the comet');
  assert.equal(pickSpell({ shape: 'burst', element: 'fire' }, { worldLook: 'comet' }).look, 'comet', 'a blast on the target can be thrown');
});

test('below Full motion a comet or a lance plays its stand-in', () => {
  const comet = { shape: 'bolt', element: 'fire', look: 'comet' };
  assert.equal(standIn(comet, 'full'), comet);
  assert.deepEqual(standIn(comet, 'calm'), { shape: 'bolt', element: 'fire', look: 'matter' }, 'the same shape and element, as matter');
  assert.equal(standIn({ ...comet, look: 'lance' }, 'off').look, 'matter');
  const sigil = { shape: 'bolt', element: 'fire', look: 'sigil' };
  assert.equal(standIn(sigil, 'calm'), sigil, 'the older looks are left alone');
  assert.equal(spellLevel('on', 'calm'), 'low', 'and Calm still draws it Low');
});

test("the comet's clock holds still on the hit; the lance's runs straight", () => {
  assert.equal(strikeClock('lance', 1.3), 1.3);
  assert.equal(strikeClock('comet', 0.5), 0.5);
  const hit = strikeHitAt('comet');
  assert.ok(strikeClock('comet', hit + 0.1) - strikeClock('comet', hit) < 0.02, 'a beat of hit-stop');
  assert.ok(Math.abs(strikeClock('comet', 2) - (2 - 0.088)) < 1e-9, 'then it runs on, the beat behind');
  for (const look of STRIKE_LOOKS) assert.ok(strikeHitAt(look) > 0 && strikeHitAt(look) < STRIKE_LENGTH, look);
  let prev = -1;
  for (let t = 0; t < STRIKE_LENGTH; t += 0.01) { const c = strikeClock('comet', t); assert.ok(c >= prev); prev = c; }
});

test('a comet or a lance sits on the tokens at the board scale', () => {
  const view = { w: 1600, h: 900 };
  const geo = spellGeometry({ gridSize: 100, caster: { x: 500, y: 500 }, target: { x: 800, y: 300 }, stage: { a: 0.5, d: 0.5, tx: 40, ty: 20 }, view, scale: 1.5 });
  const height = geo.rect.height * 1.5;
  const f = strikeFrame(geo, height);
  // A token's radius on screen, in backing pixels, is STRIKE_TOKEN of the spell's own units.
  assert.ok(Math.abs(f.uPx * STRIKE_TOKEN - 50 * 0.5 * 1.5) < 1e-9);
  const toCanvas = (p) => [p[0] * f.uPx + f.uOrg[0], p[1] * f.uPx + f.uOrg[1]];
  const casterPx = [(500 * 0.5 + 40 - geo.rect.left) * 1.5, (500 * 0.5 + 20 - geo.rect.top) * 1.5];
  const targetPx = [(800 * 0.5 + 40 - geo.rect.left) * 1.5, (300 * 0.5 + 20 - geo.rect.top) * 1.5];
  toCanvas(f.A).forEach((v, i) => assert.ok(Math.abs(v - casterPx[i]) < 1e-6, 'the caster'));
  toCanvas(f.B).forEach((v, i) => assert.ok(Math.abs(v - targetPx[i]) < 1e-6, 'the target, up the screen'));
  assert.ok(Math.abs(Math.hypot(...f.D) - 1) < 1e-9);
  const near = strikeFrame(spellGeometry({ gridSize: 100, caster: { x: 0, y: 0 }, target: { x: 100, y: 0 }, stage: { a: 1, d: 1, tx: 300, ty: 300 }, view }), 900);
  assert.ok(Math.hypot(near.F[0] - near.A[0], near.F[1] - near.A[1]) < Math.hypot(near.B[0] - near.A[0], near.B[1] - near.A[1]) / 2, 'on a short throw the hand stays nearer the caster');
  assert.equal(strikeFrame(geo, height, { target: 2 }).rB, STRIKE_TOKEN * 2, 'a large token keeps the marks off all of it');
  assert.equal(strikeFrame(geo, height, { target: NaN }).rB, STRIKE_TOKEN);
});

test('the strike shaders carry the overlay, not the page', () => {
  assert.deepEqual(STRIKE_ELEMENTS, { fire: 0, frost: 1, shadow: 2, lightning: 3 });
  for (const look of [...STRIKE_LOOKS, 'comet-lightning', 'lance-lightning']) {
    const s = strikeShaders(look, '/*noise*/');
    const own = PAINTED_LOOKS.includes(look) ? ['pal(', 'mark('] : look.endsWith('-lightning') ? ['grimL('] : ['grimEm'];
    for (const name of ['uOrg', 'uPx', 'rA', 'rB', 'dMix', ...own]) assert.ok(s.scene.includes(name), `${look} ${name}`);
    // The page's floor, its tokens and their shadows, its floor bending, its repainting of the floor and its picture shake.
    for (const gone of ['flA', 'flN', 'tkA', 'tkB', 'tshadow', 'tokenDraw', 'HURT', 'vec3 grade(', 'grade(col', 'warp(', 'shk', 'alb*=', 'alb=mix', 'frostPre', 'darkPre']) {
      assert.ok(!s.scene.includes(gone) && !s.partVS.includes(gone) && !s.partFS.includes(gone), `${look} has no ${gone}`);
    }
    assert.equal(s.scene.match(/\balb\s*[-+*/]?=[^=]/g)?.length, 1, `${look} only declares the albedo, never paints it`);
    // Only the module's own sampler names reach the GPU, never the page's.
    for (const src of [s.scene, s.partVS, s.partFS]) assert.doesNotMatch(src, /texture(Lod)?\((pa|pb|pc|pd|pe|flA|flN|tkA|tkB),/, look);
    assert.ok(s.partVS.startsWith('#version 300 es') && s.partFS.startsWith('#version 300 es'));
    assert.ok(s.count > 0);
  }
  for (const bad of ['matter', 'toString', '__proto__', '']) assert.throws(() => strikeShaders(bad, ''), bad);
});

test('the painted bolt: two fires from one picture set, sprites from the atlases, a faster throw', () => {
  const a = strikeShaders('painted', ''), b = strikeShaders('painted-comet', '');
  assert.match(a.scene, /const int V=0;/);
  assert.match(b.scene, /const int V=1;/);
  assert.match(a.scene, /TH=\.8,/, 'the hit lands at 0.8 s');
  assert.equal(strikeHitAt('painted'), 0.8);
  assert.equal(strikeHitAt('painted-comet'), 0.8);
  assert.match(a.scene, /\*\.6;/, 'the bolt is drawn at 0.6 of the page size');
  for (const k of [10, 11, 12, 13, 14]) assert.match(a.partFS, new RegExp(`k==${k}|k>=11&&k<=14`), `sprite kind ${k}`);
  for (const k of [10, 11, 12, 13, 14]) assert.match(a.partVS, new RegExp(`kind=${k}\\.`), `the painted sprites use kind ${k}`);
  assert.match(a.partFS, /texture\(fxTex1,/);
  assert.match(a.partFS, /texture\(fxTex4,/);
  const hit = strikeHitAt('painted');
  assert.ok(strikeClock('painted', hit + 0.08) - strikeClock('painted', hit) < 0.02, 'a beat of hit-stop');
  assert.ok(Math.abs(strikeClock('painted', 2) - (2 - 0.09 * 0.88)) < 1e-9);
});

test('picture textures: paths are built inside the module, and bad names are refused', async () => {
  const { MAX_TEXTURE_PARTS, TEXTURE_UNIFORMS, texturePaths, validTextureName } = await import('../scripts/_spell-fx-textures.mjs');
  assert.equal(MAX_TEXTURE_PARTS, 6);
  assert.deepEqual(texturePaths(['painted-fire-streak.webp', 'ember.png']), [
    { name: 'painted-fire-streak.webp', url: 'modules/chronicle-sync/assets/fx/painted-fire-streak.webp', repeat: true },
    { name: 'ember.png', url: 'modules/chronicle-sync/assets/fx/ember.png', repeat: true },
  ]);
  for (const bad of ['../x.webp', 'a/b.webp', 'a\\b.webp', 'Streak.webp', 'streak.jpg', 'streak', '.webp', 'streak.webp.exe', '', 'a b.webp', 'a--b.webp', 42, null, undefined, {}]) {
    assert.equal(validTextureName(bad), false, `refuses ${String(bad)}`);
  }
  assert.deepEqual(texturePaths(['../x.webp', 'ok.webp']), [null, { name: 'ok.webp', url: 'modules/chronicle-sync/assets/fx/ok.webp', repeat: true }], 'a bad slot stays empty');
  assert.deepEqual(texturePaths([{ name: 'atlas-b.png', clamp: true }, { name: '../x.png', clamp: true }]), [{ name: 'atlas-b.png', url: 'modules/chronicle-sync/assets/fx/atlas-b.png', repeat: false }, null], 'an atlas can ask not to wrap');
  assert.equal(texturePaths(['a.webp', 'b.webp', 'c.webp', 'd.webp', 'e.webp', 'f.webp', 'g.webp']).length, 6, 'at most 6 parts');
  assert.deepEqual(texturePaths(undefined), []);
  assert.deepEqual(texturePaths('a.webp'), []);
  assert.equal(TEXTURE_UNIFORMS, 'uniform sampler2D fxTex0,fxTex1,fxTex2,fxTex3,fxTex4,fxTex5;uniform float fxHas0,fxHas1,fxHas2,fxHas3,fxHas4,fxHas5;');
});

test('picture textures: a declared texture that is missing or not loaded yet reads as has=0', async () => {
  const { textureFlags } = await import('../scripts/_spell-fx-textures.mjs');
  const none = { fxHas0: 0, fxHas1: 0, fxHas2: 0, fxHas3: 0, fxHas4: 0, fxHas5: 0 };
  assert.deepEqual(textureFlags(undefined), none);
  assert.deepEqual(textureFlags([null, {}, null, null, {}]), { ...none, fxHas1: 1, fxHas4: 1 }, 'only a loaded slot is 1');
  assert.deepEqual(textureFlags([undefined, undefined]), none, 'declared but failed');
});

test('picture textures: a look drawn from pictures is ready only when every one of them is loaded', async () => {
  const { texturesReady } = await import('../scripts/_spell-fx-textures.mjs');
  const names = strikeShaders('painted', '').textures;
  assert.equal(texturesReady(names, [1, 1, 1, 1, 1]), true);
  assert.equal(texturesReady(names, [1, 1, 1, null, 1]), false, 'one missing picture');
  assert.equal(texturesReady(names, []), false, 'none loaded yet');
  assert.equal(texturesReady(names, undefined), false);
  assert.equal(texturesReady([], []), true, 'a code-only look is always ready');
  assert.equal(texturesReady(['../x.png'], [1]), false, 'a refused name never loads');
});

test('picture textures: the fire, frost and shadow comet and lance declare none, and every shader carries the uniforms', async () => {
  const { texturePaths } = await import('../scripts/_spell-fx-textures.mjs');
  for (const look of STRIKE_LOOKS) {
    const s = strikeShaders(look, '');
    if (look === 'comet' || look === 'lance') assert.deepEqual(s.textures, [], look);
    for (const src of [s.scene, s.partVS, s.partFS]) assert.match(src, /uniform float fxHas0,fxHas1,fxHas2,fxHas3,fxHas4,fxHas5;/);
  }
  for (const look of PAINTED_LOOKS) {
    const paths = texturePaths(strikeShaders(look, '').textures);
    assert.deepEqual(paths.map((p) => p.name), ['painted-a.png', 'painted-b.png', 'painted-c.png', 'painted-d.png', 'painted-e.png'], 'atlases A to E in slots 0 to 4');
    assert.deepEqual(paths.map((p) => p.repeat), [true, false, true, false, false], 'A and C tile; B, D and E are clamped');
  }
});

test('picture textures: the painted atlases ship as lossless RGB PNGs with no alpha', () => {
  for (const n of ['a', 'b', 'c', 'd', 'e']) {
    const png = readFileSync(new URL(`../assets/fx/painted-${n}.png`, import.meta.url));
    assert.equal(png.subarray(1, 4).toString('latin1'), 'PNG', n);
    assert.equal(png.subarray(12, 16).toString('latin1'), 'IHDR', n);
    const w = png.readUInt32BE(16), h = png.readUInt32BE(20);
    assert.ok(w === h && (w === 512 || w === 1024), `${n} is ${w}x${h}`);
    assert.equal(png[24], 8, `${n} has 8 bits a channel`);
    assert.equal(png[25], 2, `${n} is RGB with no alpha channel`);
    assert.ok(!png.includes(Buffer.from('tRNS')), `${n} has no transparency chunk`);
  }
});

test('the painted bolt is picked only by a choice, with the same words and order as every look', () => {
  const bolt = { shape: 'bolt', element: 'fire' };
  assert.equal(pickSpell(bolt).look, 'comet', 'the guess for a bolt is still the comet');
  assert.equal(pickSpell(bolt, { worldLook: 'auto' }).look, 'comet');
  assert.equal(pickSpell({ shape: 'bolt', element: 'frost' }).look, 'comet');
  assert.ok(ALL_LOOKS.includes('painted') && ALL_LOOKS.includes('painted-comet'), 'both are world choices');
  assert.deepEqual(parseSpellPick('painted'), { look: 'painted' });
  assert.deepEqual(parseSpellPick('painted-comet'), { look: 'painted-comet' }, 'one look, not two');
  assert.deepEqual(parseSpellPick('frost-painted-comet'), { element: 'frost', look: 'painted-comet' });
  assert.deepEqual(parseSpellPick('painted-comet-bolt'), { shape: 'bolt', look: 'painted-comet' });
  assert.deepEqual(parseSpellPick('shadow-painted'), { element: 'shadow', look: 'painted' });
  for (const bad of ['comet-painted', 'painted-lance', 'painted-painted', 'painted-comet-comet', 'paint', 'painted-']) assert.equal(parseSpellPick(bad), null, bad);
  assert.equal(pickSpell(bolt, { worldLook: 'painted' }).look, 'painted', 'the world');
  assert.equal(pickSpell(bolt, { worldLook: 'comet', campaign: { defaults: { spell: 'painted-comet' } } }).look, 'painted-comet', 'the campaign beats the world');
  const campaign = { defaults: { spell: 'painted' }, abilities: { 'ice spear': { spell: 'comet' } } };
  assert.equal(pickSpell(bolt, { campaign, abilityNames: ['Ice Spear'] }).look, 'comet', 'the ability beats the campaign');
  const creature = { looks: { 'ice spear': { spell: 'frost-painted' } }, hero: false };
  assert.deepEqual(pickSpell(bolt, { campaign, abilityNames: ['Ice Spear'], caster: creature }), { shape: 'bolt', element: 'frost', look: 'painted' }, "the caster's own pick wins");
  const hero = { looks: { 'ice spear': { spell: 'painted' } }, hero: true };
  assert.equal(pickSpell(bolt, { campaign: { ...campaign, offered: { spell: ['comet'] } }, abilityNames: ['Ice Spear'], caster: hero }).look, 'comet', 'a hero only gets it when offered');
  assert.equal(pickSpell(bolt, { campaign: { ...campaign, offered: { spell: ['painted'] } }, abilityNames: ['Ice Spear'], caster: hero }).look, 'painted');
});

test('the painted bolt is only thrown: anywhere else it plays that shape\'s own look', () => {
  assert.equal(pickSpell({ shape: 'beam', element: 'fire' }, { worldLook: 'painted' }).look, 'lance', 'a beam stays a lance');
  assert.equal(pickSpell({ shape: 'burst', element: 'frost' }, { worldLook: 'painted-comet' }).look, 'blast', 'a burst stays a blast');
  assert.equal(pickSpell({ shape: 'ring', element: 'shadow' }, { worldLook: 'painted' }).look, 'blast');
  assert.equal(pickSpell({ shape: 'bolt', element: 'lightning' }, { worldLook: 'painted' }).look, 'comet', 'no painted lightning: the lightning comet');
  assert.equal(strikeFallback('painted'), 'comet', 'no pictures, or no shader: a comet');
  assert.equal(strikeFallback('painted-comet'), 'comet');
  assert.equal(strikeFallback('comet'), 'matter');
  assert.equal(strikeFallback('lance'), 'matter');
  const painted = { shape: 'bolt', element: 'fire', look: 'painted' };
  assert.equal(standIn(painted, 'full'), painted);
  assert.deepEqual(standIn(painted, 'calm'), standIn({ ...painted, look: 'comet' }, 'calm'), 'reduced motion plays the comet\'s stand-in');
});

test('SpellStrike fetches its pictures from where its caller says, else from the module', async () => {
  const { default: SpellStrike } = await import('../scripts/spell-fx-strike.mjs');
  const mine = new SpellStrike({}, '', { pictureUrl: (n) => `/static/img/fx/${n}` });
  mine.loadPictures('l', ['level-one.png', '../up.png']);
  assert.deepEqual(mine.slots.l.map((p) => p && p.url), ['/static/img/fx/level-one.png', null], 'a bad name stays refused');
  const module = new SpellStrike({}, '');
  module.loadPictures('l', ['level-one.png']);
  assert.equal(module.slots.l[0].url, 'modules/chronicle-sync/assets/fx/level-one.png');
});

test('several targets: the first plays in full, the others just the landing, and only the last lingers', () => {
  assert.deepEqual(turnSpan(0.8, 2.8, 0, 1), [0, 2.8], 'one target plays the whole of it');
  const [a, b, c] = [0, 1, 2].map((i) => turnSpan(0.8, 2.8, i, 3));
  assert.equal(a[0], 0);
  assert.ok(a[1] > 0.8 && a[1] < 2, 'the first lands, then gives way');
  for (const turn of [b, c]) assert.ok(turn[0] > 0 && turn[0] < 0.8, 'the next starts just before its hit');
  assert.equal(c[1], 2.8);
  assert.ok(b[1] - b[0] < 1, 'a later target takes under a second');
  assert.equal(turnSpan(0.1, 2.8, 1, 2)[0], 0, 'never before the start');
  assert.equal(turnFade(1, 1.42), 1);
  assert.equal(turnFade(1.42, 1.42), 0);
  assert.ok(MATTER_HIT > 0.5 && MATTER_HIT < 1.2);
});

test('an area with several targets is aimed at all of them', () => {
  const at = (x, y) => ({ center: { x, y } });
  const caster = at(0, 0), near = at(100, 0), far = at(300, 200);
  assert.equal(areaAim('burst', caster, [near]), near);
  assert.deepEqual(areaAim('burst', caster, [near, far]).center, { x: 200, y: 100 });
  assert.equal(areaAim('cone', caster, [near, far]), far);
  assert.equal(areaAim('beam', caster, [far, near]), far);
});
