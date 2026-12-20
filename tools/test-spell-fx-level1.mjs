#!/usr/bin/env node
/**
 * The level 1 ability looks: which look an ability plays from its keywords,
 * name and words, which pick wins, each look's clock (a knock-back that stays
 * on the token, a gentle shake), where it sits, and that each look's shader
 * builds from its own pieces and reads the one atlas. The pictures are drawn
 * by tools/render-spell-fx.mjs (needs a browser).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ALLY_LOOKS, MOVE_LOOKS, LEVEL1_CLOCKS, LEVEL1_KEY, LEVEL1_LENGTH, LEVEL1_LOOKS, level1Clock, level1For, level1Frame, level1Uniforms, pickLevel1 } from '../scripts/_spell-fx-level1.mjs';
import { KNOCK_MAX } from '../scripts/_spell-fx-blow.mjs';
import { spellGeometry } from '../scripts/_spell-fx.mjs';
import { LEVEL1_PREFIX, strikeShaders } from '../scripts/_spell-fx-strike-shader.mjs';
import { LEVEL1_TEXTURES } from '../scripts/_spell-fx-level1-shader.mjs';
import { texturePaths } from '../scripts/_spell-fx-textures.mjs';

test('temporary Stamina, a bane and a teleport have their looks', () => {
  assert.equal(level1For({ keywords: ['Magic', 'Ranged'], distanceType: 'ranged', name: 'Faith Is Our Armor', text: 'Four allies The target gains 10 temporary Stamina.' }), 'ward');
  assert.equal(level1For({ keywords: ['Magic', 'Ranged'], distanceType: 'ranged', name: 'Staggering Curse', text: 'One creature The target is slowed (save ends).' }), 'curse');
  assert.equal(level1For({ keywords: ['Magic', 'Ranged'], distanceType: 'ranged', name: 'Black Ash Teleport', text: 'Self You teleport up to 3 squares.' }), 'ash');
  assert.equal(level1For({ keywords: ['Magic'], distanceType: 'ranged', name: 'Word of Judgment', text: 'The target is judged and weakened.' }), 'judge', 'a mark outranks a bane');
});

test('a recovery is a heal, not a ward, even with temporary Stamina elsewhere', () => {
  assert.equal(level1For({ keywords: ['Magic'], distanceType: 'ranged', name: 'Aid', text: 'The target can spend a recovery.' }), 'mend');
});

test('ash step moves the caster to where it lands, and the rest never do', () => {
  const geo = spellGeometry({ gridSize: 68, caster: { x: 170, y: 185 }, target: { x: 300, y: 185 }, stage: { a: 1, d: 1, tx: 0, ty: 0 }, view: { w: 640, h: 360 }, rect: { left: 0, top: 0, width: 640, height: 360 } });
  const f = level1Frame(geo, 360, {});
  assert.deepEqual(level1Uniforms(f, level1Clock('ash', 0.3)).A, f.A);
  assert.deepEqual(level1Uniforms(f, level1Clock('ash', 1.2)).A, f.B);
  assert.deepEqual(level1Uniforms(f, level1Clock('mind', 1.2)).A, f.A);
  assert.ok(MOVE_LOOKS.includes('ash') && !ALLY_LOOKS.includes('ash'));
});

test('a recovery spent, a boon to an ally and a mark each have their look', () => {
  const healing = { keywords: ['Magic', 'Ranged'], distanceType: 'ranged', name: 'Healing Grace', text: 'Self or one ally The target can spend a recovery.' };
  assert.equal(level1For(healing), 'mend');
  assert.equal(level1For({ ...healing, name: 'Heal', text: 'One ally regains 5 stamina.' }), 'mend');
  assert.equal(level1For({ keywords: ['Magic', 'Ranged'], distanceType: 'ranged', name: 'Word of Guidance', text: 'One ally The power roll gains an edge.' }), 'rally');
  assert.equal(level1For({ keywords: ['Ranged'], distanceType: 'ranged', name: 'Escape Grab', text: 'You gain a surge.' }), null, 'a boon that names no ally lands on no one');
  assert.equal(level1For({ keywords: ['Magic', 'Ranged'], distanceType: 'ranged', name: 'Word of Judgment', text: 'One creature The target is judged.' }), 'judge');
  assert.equal(level1For({ keywords: ['Ranged'], distanceType: 'ranged', name: 'Mark', text: 'The target is marked.' }), 'judge');
  assert.equal(level1For({ keywords: ['Melee'], distanceType: 'melee', name: 'Shove', text: '3 damage' }), null);
});

test('a psionic strike of psychic damage is a mind spike; elemental, weapon and area ones are not', () => {
  const mind = { keywords: ['Psionic', 'Ranged', 'Strike', 'Telepathy'], distanceType: 'ranged', name: 'Mind Spike', text: '4 + R psychic damage' };
  assert.equal(level1For(mind), 'mind');
  assert.equal(level1For({ ...mind, keywords: new Set(['psionic', 'ranged', 'strike']) }), 'mind', 'keywords as Draw Steel keeps them, a Set');
  assert.equal(level1For({ ...mind, text: '6 + R cold damage' }), null, 'a frost bolt keeps its comet');
  assert.equal(level1For({ ...mind, keywords: ['Psionic', 'Melee', 'Strike', 'Weapon'] }), null, 'a weapon strike plays a blow');
  assert.equal(level1For({ ...mind, keywords: ['Psionic', 'Area', 'Strike', 'Ranged'] }), null);
  assert.equal(level1For({ ...mind, text: 'You choose a target.' }), null, 'no damage, no strike');
});

test('picks follow the order spells use, and a typo never plays another look', () => {
  assert.equal(pickLevel1('mend'), 'mend');
  assert.equal(pickLevel1(null), null);
  assert.equal(pickLevel1('mend', { worldLook: 'rally' }), 'rally');
  assert.equal(pickLevel1('mend', { worldLook: 'auto' }), 'mend');
  const campaign = { defaults: { [LEVEL1_KEY]: 'judge' }, abilities: { 'healing grace': { [LEVEL1_KEY]: 'rally' } }, offered: {} };
  assert.equal(pickLevel1('mend', { campaign }), 'judge');
  assert.equal(pickLevel1('mend', { campaign, abilityNames: ['Healing Grace'] }), 'rally');
  assert.equal(pickLevel1('mend', { campaign: { defaults: { [LEVEL1_KEY]: 'nope' } } }), 'mend');
  const own = { looks: { 'healing grace': { [LEVEL1_KEY]: 'mind' } } };
  assert.equal(pickLevel1('mend', { abilityNames: ['Healing Grace'], caster: { ...own, hero: false } }), 'mind', 'a creature picks freely');
  assert.equal(pickLevel1('mend', { abilityNames: ['Healing Grace'], caster: { ...own, hero: true }, campaign: { offered: { [LEVEL1_KEY]: ['mend'] } } }), 'mend', 'a hero only what the campaign offers');
});

test('the clocks keep what is drawn on the token', () => {
  for (const look of LEVEL1_LOOKS) {
    for (let t = 0; t <= LEVEL1_LENGTH; t += 0.01) {
      const c = level1Clock(look, t);
      assert.ok(Math.abs(c.kb) <= KNOCK_MAX, `${look} ${t}`);
      assert.ok(Math.hypot(...c.shk) <= 6, `${look} shake ${t}`);
    }
    assert.deepEqual(level1Clock(look, 0.1), { t: 0.1, kb: 0, shk: [0, 0], moved: false }, `${look} waits for its hit`);
  }
  assert.ok(Math.abs(level1Clock('mind', 0.7).kb) > 0.5, 'a mind spike drives its target back');
  assert.equal(level1Clock('mend', 1.5).kb, 0, 'mending shakes nothing');
});

test('the frame sits the caster and the target as strikes do', () => {
  const geo = spellGeometry({ gridSize: 68, caster: { x: 170, y: 185 }, target: { x: 440, y: 185 }, stage: { a: 1, d: 1, tx: 0, ty: 0 }, view: { w: 640, h: 360 }, rect: { left: 0, top: 0, width: 640, height: 360 } });
  const f = level1Frame(geo, 360, {});
  assert.deepEqual(f.Ar, f.A);
  const u = level1Uniforms(f, level1Clock('judge', 1));
  for (const k of ['A', 'B', 'D', 'F', 'Ar', 'uOrg', 'uPx', 'rA', 'rB', 't', 'kb', 'shk']) assert.ok(k in u, k);
  assert.ok(Math.hypot(...f.D) > 0.99 && Math.hypot(...f.D) < 1.01);
});

test('every look builds from its own pieces and reads the one atlas', () => {
  assert.ok(ALLY_LOOKS.every((l) => LEVEL1_LOOKS.includes(l)));
  for (const look of LEVEL1_LOOKS) {
    const s = strikeShaders(`${LEVEL1_PREFIX}${look}`, '');
    assert.ok(s.scene.includes('void ground(') && s.scene.includes('void body('), look);
    assert.ok(s.partVS.includes('void part('), look);
    assert.ok(!/vec2 warp\(/.test(s.scene), `${look} has no floor bending`);
    assert.equal(s.voidFix, false);
    assert.deepEqual(s.textures, LEVEL1_TEXTURES);
    assert.ok(s.count >= 0);
  }
  assert.throws(() => strikeShaders(`${LEVEL1_PREFIX}nope`, ''));
});

test('the shaders keep the clocks the module times them by', () => {
  const hitOf = { mend: /TA=\.86/, ward: /TL=\.74/, rally: /TG=\.42/, curse: /TS=\.78/, judge: /TS=\.82/, ash: /TN=\.95/, mind: /TH=\.6/ };
  for (const look of LEVEL1_LOOKS) assert.match(strikeShaders(`${LEVEL1_PREFIX}${look}`, '').scene, new RegExp('.'), look);
  for (const [look, re] of Object.entries(hitOf)) assert.match(strikeShaders(`${LEVEL1_PREFIX}${look}`, '').partVS + strikeShaders(`${LEVEL1_PREFIX}${look}`, '').scene, re, look);
  assert.equal(LEVEL1_CLOCKS.mend.hit, 0.86);
  assert.equal(LEVEL1_CLOCKS.judge.hit, 0.82);
  assert.equal(LEVEL1_CLOCKS.mind.hit, 0.6);
  assert.equal(LEVEL1_CLOCKS.ward.hit, 0.74);
  assert.equal(LEVEL1_CLOCKS.curse.hit, 0.78);
  assert.equal(LEVEL1_CLOCKS.ash.hit, 0.95);
});

test('the atlases ship, under names the loader accepts', () => {
  const paths = texturePaths(LEVEL1_TEXTURES);
  assert.equal(paths.length, 2, 'the looks, then the shapes');
  for (const path of paths) {
    assert.ok(path && path.repeat === false, 'clamped');
    assert.ok(existsSync(fileURLToPath(new URL(`../assets/fx/${path.name}`, import.meta.url))));
  }
});
