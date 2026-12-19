#!/usr/bin/env node
/**
 * The style and shape a hero's ability effects play in: who wins when the
 * campaign, the ability and the hero have each chosen, the offered rule, the
 * fallbacks, that Ember is the look the shaders were written with, and that
 * the shaped programs and their picture ship. The drawing itself is
 * tools/render-spell-fx.mjs (needs a browser).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { EVERY, SHAPES, STYLES, blowStyleUniforms, campaignStyle, heroLook, level1StyleUniforms, shapeFor, styleFor } from '../scripts/_hero-styles.mjs';
import { pageLooks } from '../scripts/_condition-variants.mjs';
import { BLADE_SHAPES, BLOWS, KNOCK_MAX, TWIN_DELAY, blowClock, blowFrame, blowHitAt, blowProgram, blowUniforms } from '../scripts/_spell-fx-blow.mjs';
import { LEVEL1_LOOKS, level1Clock, level1Frame, level1Uniforms } from '../scripts/_spell-fx-level1.mjs';
import { LEVEL1_TEXTURES } from '../scripts/_spell-fx-level1-shader.mjs';
import { BLOW_PREFIX, LEVEL1_PREFIX, strikeShaders } from '../scripts/_spell-fx-strike-shader.mjs';
import { spellGeometry } from '../scripts/_spell-fx.mjs';
import { texturePaths } from '../scripts/_spell-fx-textures.mjs';

test('the campaign style is the floor; absent or unknown is Ember', () => {
  assert.equal(styleFor(null, null, 'mend', true), 'ember');
  assert.equal(styleFor({ defaults: { style: 'grave' } }, null, 'mend', true), 'grave');
  assert.equal(styleFor({ defaults: { style: 'plaid' } }, null, 'mend', true), 'ember');
  assert.equal(campaignStyle({ defaults: { style: 'wild' } }), 'wild');
  assert.equal(campaignStyle({}), 'ember');
});

test('precedence, closest last: campaign, its look on the ability, hero for all, hero for the ability', () => {
  const campaign = { defaults: { style: 'grave' }, abilities: { 'healing grace': { style: 'wild' } } };
  assert.equal(styleFor(campaign, null, 'smite', true), 'grave');
  assert.equal(styleFor(campaign, null, 'healing grace', true), 'wild', 'the campaign look on the ability beats its style');
  const every = { [EVERY]: { style: 'void' } };
  assert.equal(styleFor(campaign, every, 'healing grace', true), 'void', 'the hero for all beats the campaign look on the ability');
  assert.equal(styleFor(campaign, every, 'smite', true), 'void');
  const both = { [EVERY]: { style: 'void' }, 'healing grace': { style: 'hallowed' } };
  assert.equal(styleFor(campaign, both, 'healing grace', true), 'hallowed', 'the hero for the ability wins');
  assert.equal(styleFor(campaign, both, 'smite', true), 'void');
  assert.equal(styleFor(campaign, both, '', true), 'void', 'no key asks for the hero style for every ability');
});

test('a hero pick counts only while offered; a creature always plays what is set', () => {
  const picks = { [EVERY]: { style: 'void' }, mend: { style: 'wild' } };
  assert.equal(styleFor({ offered: { style: ['void', 'wild'] } }, picks, 'mend', true), 'wild');
  assert.equal(styleFor({ offered: { style: ['void'] } }, picks, 'mend', true), 'void', 'the ability pick is not offered, the all pick is');
  assert.equal(styleFor({ offered: { style: ['hallowed'] } }, picks, 'mend', true), 'ember', 'neither is offered');
  assert.equal(styleFor({ offered: { style: [] } }, picks, 'mend', true), 'ember', 'an empty list offers none');
  assert.equal(styleFor({ offered: {} }, picks, 'mend', true), 'wild', 'an absent list offers all');
  assert.equal(styleFor({ offered: { style: [] } }, picks, 'mend', false), 'wild', 'a creature is not held to the list');
  assert.equal(styleFor({ offered: { style: ['void'] }, defaults: { style: 'grave' } }, { mend: { style: 'wild' } }, 'mend', true), 'grave', 'an unoffered pick leaves the campaign style');
});

test('a value that names nothing is passed over', () => {
  assert.equal(styleFor({ defaults: { style: 'grave' } }, { mend: { style: 'plaid' }, [EVERY]: { style: 7 } }, 'mend', true), 'grave');
  assert.equal(styleFor({ defaults: { style: 'grave' }, abilities: { mend: { style: 'nope' } } }, null, 'mend', false), 'grave');
  assert.equal(styleFor(null, { mend: 'void' }, 'mend', true), 'ember', 'a pick that is not an object');
});

test('shapes: the first for a creature, the first offered for a hero who has not chosen', () => {
  assert.equal(shapeFor(null, null, 'mend', 'mend', true), 'thread');
  assert.equal(shapeFor(null, null, 'mend', 'mend', false), 'thread');
  const campaign = { offered: { shape: ['hands', 'pillar', 'rune-shell'] } };
  assert.equal(shapeFor(campaign, null, 'mend', 'mend', true), 'hands', 'thread is turned off, so no hero sees it');
  assert.equal(shapeFor(campaign, null, 'mend', 'mend', false), 'thread', 'a creature plays the first shape');
  assert.equal(shapeFor({ offered: { shape: [] } }, null, 'mend', 'mend', true), 'thread', 'none offered falls back to the first');
  assert.equal(shapeFor(campaign, null, 'ward', 'ward', true), 'rune-shell');
});

test('shapes: the campaign look on the ability, then the hero pick if offered', () => {
  const campaign = { abilities: { smite: { shape: 'brand' } }, offered: { shape: ['sigil', 'chain'] } };
  assert.equal(shapeFor(campaign, null, 'smite', 'judge', true), 'brand', 'the campaign look is not held to the list');
  assert.equal(shapeFor(campaign, { smite: { shape: 'chain' } }, 'smite', 'judge', true), 'chain');
  assert.equal(shapeFor(campaign, { smite: { shape: 'sigil' } }, 'smite', 'judge', true), 'sigil');
  assert.equal(shapeFor({ offered: { shape: ['sigil'] } }, { smite: { shape: 'chain' } }, 'smite', 'judge', true), 'sigil', 'a pick not offered is ignored');
  assert.equal(shapeFor({ offered: { shape: ['sigil'] } }, { smite: { shape: 'chain' } }, 'smite', 'judge', false), 'chain', 'a creature is not held to it');
});

test('shapes: unknown or another look\'s shape falls back; a look with one shape has none', () => {
  assert.equal(shapeFor(null, { smite: { shape: 'wobble' } }, 'smite', 'judge', true), 'sigil');
  assert.equal(shapeFor(null, { 'iron ring': { shape: 'thread' } }, 'iron ring', 'ward', true), 'iron-ring', 'thread is a mending shape');
  assert.equal(shapeFor(null, { smite: { shape: 'sigil' } }, 'smite', 'curse', true), '');
  assert.equal(shapeFor(null, null, 'x', 'blade', true), 'clean-arc');
  assert.equal(shapeFor(null, { cleave: { shape: 'heavy-cleave' } }, 'cleave', 'blade', true), 'heavy-cleave');
});

test('a page\'s token_effects, with its "*" key, resolve through the ability key', () => {
  const picks = pageLooks({ token_effects: { '*': { style: 'void' }, 'Healing   Grace': { style: 'wild', shape: 'pillar' } } });
  assert.deepEqual(Object.keys(picks).sort(), ['*', 'healing grace']);
  assert.deepEqual(heroLook({ name: 'Healing Grace', look: 'mend', picks, hero: true }), { style: 'wild', shape: 'pillar' });
  assert.deepEqual(heroLook({ name: 'Smite', look: 'judge', picks, hero: true }), { style: 'void', shape: 'sigil' });
  assert.deepEqual(heroLook({ name: 'Smite', look: 'judge', picks: null, hero: false, campaign: { defaults: { style: 'hallowed' } } }), { style: 'hallowed', shape: 'sigil' });
});

test('Ember is the look the shaders were written with', () => {
  const ember = { mend: [[1, 0.7, 0.4], [1, 0.5, 0.2]], ward: [[0.9, 0.8, 0.62], [0.9, 0.8, 0.62]], rally: [[1, 0.42, 0.1], [1, 0.8, 0.5]], curse: [[0.3, 0.035, 0.05], [0.3, 0.035, 0.05]], judge: [[1, 0.74, 0.36], [1, 0.95, 0.85]], ash: [[1, 0.33, 0.08], [1, 0.33, 0.08]], mind: [[0.62, 0.62, 0.85], [0.62, 0.62, 0.85]] };
  for (const look of LEVEL1_LOOKS) {
    const u = level1StyleUniforms(look, 'ember', SHAPES[look]?.[0]);
    assert.deepEqual([u.sC, u.sL], ember[look], look);
    assert.deepEqual(u.sK, [1, 1, 1]);
    assert.equal(u.sM, 0);
    assert.equal(u.vr, 0);
  }
  assert.deepEqual(blowStyleUniforms('ember'), { sT: [1, 1, 1, 0], sA: [1, 1, 1, 0] }, 'a mix amount of 0 leaves a blow as it was');
});

test('every style has every look, and unknown values are Ember and the first shape', () => {
  for (const style of STYLES) {
    for (const look of LEVEL1_LOOKS) {
      const u = level1StyleUniforms(look, style);
      for (const k of ['sC', 'sL', 'sK', 'sP']) assert.ok(u[k].length === 3 && u[k].every(Number.isFinite), `${style} ${look} ${k}`);
    }
    const b = blowStyleUniforms(style);
    assert.ok(b.sT.length === 4 && b.sA.length === 4);
    assert.ok(style === 'ember' ? b.sT[3] === 0 : b.sT[3] > 0 && b.sA[3] > 0);
  }
  assert.deepEqual(level1StyleUniforms('mend', 'plaid', 'nope'), level1StyleUniforms('mend', 'ember', 'thread'));
  assert.deepEqual(blowStyleUniforms('plaid'), blowStyleUniforms('ember'));
  assert.equal(level1StyleUniforms('mend', 'wild', 'pillar').vr, 2);
  assert.equal(level1StyleUniforms('judge', 'void', 'brand').vr, 1);
  assert.deepEqual(new Set(STYLES.map((s) => level1StyleUniforms('mend', s).sM)), new Set([0, 1, 2, 3, 4]), 'five kinds of mote');
});

test('the frame carries the style, and Ember and shape one when none is given', () => {
  const geo = spellGeometry({ gridSize: 68, caster: { x: 170, y: 185 }, target: { x: 440, y: 185 }, stage: { a: 1, d: 1, tx: 0, ty: 0 }, view: { w: 640, h: 360 }, rect: { left: 0, top: 0, width: 640, height: 360 } });
  const frame = level1Frame(geo, 360, {});
  const bare = level1Uniforms(frame, level1Clock('ward', 1), { look: 'ward' });
  assert.deepEqual(bare, level1Uniforms(frame, level1Clock('ward', 1), { look: 'ward', style: 'ember', shape: 'iron-ring' }));
  const void3 = level1Uniforms(frame, level1Clock('ward', 1), { look: 'ward', style: 'void', shape: 'bone-cage' });
  assert.equal(void3.vr, 2);
  assert.equal(void3.sM, 4);
  const blow = blowUniforms(blowFrame(geo, 360, {}, 'blade'), blowClock('blade', 1), 'grave');
  assert.deepEqual(blow.sT, blowStyleUniforms('grave').sT);
  assert.deepEqual(blowUniforms(blowFrame(geo, 360, {}, 'blade'), blowClock('blade', 1)).sA, [1, 1, 1, 0]);
});

test('every look reads the style and shape uniforms, and takes the second picture', () => {
  for (const look of LEVEL1_LOOKS) {
    const s = strikeShaders(`${LEVEL1_PREFIX}${look}`, '');
    assert.match(s.scene, /uniform float sM,vr;uniform vec3 sC,sL,sK,sP;/, look);
    assert.match(s.partVS, /uniform float sM,vr;uniform vec3 sC,sL,sK,sP;/, look);
  }
  for (const look of ['mend', 'ward', 'judge']) assert.match(strikeShaders(`${LEVEL1_PREFIX}${look}`, '').scene, /\bvr\b[<>]/, `${look} branches on its shape`);
  assert.match(strikeShaders(`${LEVEL1_PREFIX}ward`, '').scene, /fxTex1/);
});

test('the blade has three shapes, each a program of its own', () => {
  assert.deepEqual([...BLADE_SHAPES], [...SHAPES.blade]);
  assert.equal(blowProgram('blade', 'clean-arc'), 'blade');
  assert.equal(blowProgram('blade'), 'blade');
  assert.equal(blowProgram('blade', 'double-cut'), 'blade-double-cut');
  assert.equal(blowProgram('blade', 'heavy-cleave'), 'blade-heavy-cleave');
  assert.equal(blowProgram('dagger', 'double-cut'), 'dagger', 'only the blade has shapes');
  const counts = Object.fromEntries(['blade', 'blade-double-cut', 'blade-heavy-cleave'].map((n) => [n, strikeShaders(`${BLOW_PREFIX}${n}`, '').count]));
  assert.deepEqual(counts, { blade: 150, 'blade-double-cut': 300, 'blade-heavy-cleave': 190 });
  const twin = strikeShaders(`${BLOW_PREFIX}blade-double-cut`, '');
  assert.match(twin.scene, /#define t T2/);
  assert.match(twin.partVS, new RegExp(`id<150\\.`));
  assert.ok(!BLOWS.includes('blade-double-cut'), 'a shape is not a blow a pick can name');
  assert.match(strikeShaders(`${BLOW_PREFIX}blade-heavy-cleave`, '').scene, /TH=\.65/);
  assert.equal(blowHitAt('blade-heavy-cleave'), 0.65);
});

test('the double cut\'s clock is the blade\'s plus a second one a beat late, and still keeps the target put', () => {
  assert.equal(TWIN_DELAY, 0.2);
  assert.equal(blowClock('blade-double-cut', 0.2).kb, blowClock('blade', 0.2).kb, 'before the second blade lands it is the blade');
  assert.ok(blowClock('blade-double-cut', 0.2).shk.every((v) => v === 0));
  const a = blowClock('blade', 0.5), twin = blowClock('blade-double-cut', 0.5);
  assert.equal(twin.t, a.t);
  assert.equal(twin.step, a.step);
  for (let t = 0; t < 2.95; t += 0.01) assert.ok(Math.abs(blowClock('blade-double-cut', t).kb) <= KNOCK_MAX, 'knock-back stays small');
  assert.ok(blowClock('blade-heavy-cleave', 0.7).shk.some((v) => v !== 0));
});

test('the second picture ships: a clamped RGB atlas under a name the loader accepts', () => {
  assert.equal(LEVEL1_TEXTURES.length, 2);
  const paths = texturePaths(LEVEL1_TEXTURES, 'chronicle-sync');
  assert.ok(paths.every((p) => p && !p.repeat));
  assert.equal(paths[1].url, 'modules/chronicle-sync/assets/fx/hero-shapes.png');
  const png = readFileSync(fileURLToPath(new URL(`../assets/fx/${paths[1].name}`, import.meta.url)));
  assert.equal(png.toString('latin1', 1, 4), 'PNG');
  assert.equal(png.readUInt32BE(16), 512, 'width');
  assert.equal(png.readUInt32BE(20), 512, 'height');
  assert.equal(png[25], 2, 'colour type RGB: one mask per channel, no alpha');
});
