#!/usr/bin/env node
/**
 * The blast, the spray and the lightning comet and lance: which shape and
 * element each is guessed for and may be picked on, that the old looks stay
 * pickable and the order of picks is the same, each clock, the program each
 * plays through, and that each shader matches its clock, is an overlay and
 * reads only its own pictures. The pictures are drawn by
 * tools/render-spell-fx.mjs (needs a browser).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AREA_LOOKS, ALL_LOOKS, STRIKE_LOOKS, guessLook, parseSpellPick, pickSpell, standIn, strikeClock, strikeElements, strikeFallback, strikeHitAt, strikeProgram } from '../scripts/_spell-fx.mjs';
import { strikeShaders } from '../scripts/_spell-fx-strike-shader.mjs';
import { AREA_TEXTURES } from '../scripts/_spell-fx-area-shader.mjs';
import { LIGHTNING_TEXTURES } from '../scripts/_spell-fx-lightning-shader.mjs';
import { texturePaths } from '../scripts/_spell-fx-textures.mjs';

const DRAWN = ['fire', 'frost', 'shadow'];

test('a burst is guessed a blast and a cone a spray, in fire, frost and shadow only', () => {
  for (const element of DRAWN) {
    assert.equal(guessLook('burst', element), 'blast', element);
    assert.equal(guessLook('cone', element), 'spray', element);
    assert.deepEqual(pickSpell({ shape: 'burst', element }), { shape: 'burst', element, look: 'blast' });
    assert.equal(pickSpell({ shape: 'cone', element }, { worldLook: 'auto' }).look, 'spray', "the world's Best for each ability keeps the guess");
  }
  assert.equal(guessLook('burst', 'lightning'), 'matter', 'no lightning blast');
  assert.equal(guessLook('cone', 'lightning'), 'matter', 'no lightning spray');
  for (const e of ['fire', 'frost', 'shadow']) assert.equal(guessLook('ring', e), 'blast', `a ring round the caster is the blast, set off where they stand (${e})`);
  assert.equal(guessLook('ring', 'lightning'), 'matter');
  assert.equal(guessLook('aura', 'fire'), 'matter', 'an aura keeps its look');
  assert.deepEqual(AREA_LOOKS, ['blast', 'spray']);
  for (const look of AREA_LOOKS) {
    assert.ok(STRIKE_LOOKS.includes(look) && ALL_LOOKS.includes(look), look);
    assert.deepEqual(strikeElements(look), DRAWN, look);
  }
});

test('the old looks stay pickable by name on a burst and a cone, in the same order of picks', () => {
  const burst = { shape: 'burst', element: 'fire' };
  for (const look of ['matter', 'light', 'sigil']) {
    assert.equal(pickSpell(burst, { worldLook: look }).look, look, `the world can choose ${look}`);
    assert.equal(pickSpell({ shape: 'cone', element: 'frost' }, { campaign: { defaults: { spell: look } } }).look, look, `the campaign can choose ${look}`);
  }
  assert.equal(pickSpell(burst, { worldLook: 'comet' }).look, 'comet', 'a world on Comet still throws a comet at a blast, as before');
  assert.deepEqual(parseSpellPick('frost-blast'), { element: 'frost', look: 'blast' });
  assert.deepEqual(parseSpellPick('cone-spray-shadow'), { shape: 'cone', look: 'spray', element: 'shadow' });
  assert.equal(parseSpellPick('blast-spray'), null, 'two looks spoil the pick');
  const campaign = { defaults: { spell: 'light' }, abilities: { 'fire storm': { spell: 'sigil' } } };
  assert.equal(pickSpell(burst, { campaign, worldLook: 'blast' }).look, 'light', 'the campaign beats the world');
  assert.equal(pickSpell(burst, { campaign, abilityNames: ['Fire Storm'] }).look, 'sigil', 'the ability beats the campaign');
  const creature = { looks: { 'fire storm': { spell: 'blast' } }, hero: false };
  assert.equal(pickSpell(burst, { campaign, abilityNames: ['Fire Storm'], caster: creature }).look, 'blast', "the caster's own pick wins");
  const hero = { looks: { 'fire storm': { spell: 'blast' } }, hero: true };
  assert.equal(pickSpell(burst, { campaign: { ...campaign, offered: { spell: ['light'] } }, abilityNames: ['Fire Storm'], caster: hero }).look, 'sigil', "a hero's pick the campaign doesn't offer is ignored");
});

test('a blast or a spray where it cannot be drawn plays that shape\'s own guess', () => {
  assert.equal(pickSpell({ shape: 'bolt', element: 'fire' }, { worldLook: 'blast' }).look, 'comet', 'a world on Blast still throws bolts as comets');
  assert.equal(pickSpell({ shape: 'beam', element: 'frost' }, { worldLook: 'spray' }).look, 'lance');
  assert.equal(pickSpell({ shape: 'cone', element: 'fire' }, { worldLook: 'blast' }).look, 'spray', 'a cone on Blast is a spray');
  assert.equal(pickSpell({ shape: 'ring', element: 'shadow' }, { worldLook: 'blast' }).look, 'blast');
  assert.equal(pickSpell({ shape: 'aura', element: 'shadow' }, { worldLook: 'blast' }).look, 'matter');
  assert.equal(pickSpell({ shape: 'burst', element: 'lightning' }, { worldLook: 'blast' }).look, 'matter', 'no lightning blast');
  for (const look of AREA_LOOKS) {
    assert.equal(strikeFallback(look), 'matter', 'a computer that cannot build it plays the old look');
    assert.deepEqual(standIn({ shape: 'burst', element: 'fire', look }, 'calm'), { shape: 'burst', element: 'fire', look: 'matter' }, 'below Full motion, its stand-in');
  }
});

test('lightning: the comet and the lance, through programs of their own', () => {
  assert.deepEqual(pickSpell({ shape: 'bolt', element: 'lightning' }), { shape: 'bolt', element: 'lightning', look: 'comet' });
  assert.deepEqual(pickSpell({ shape: 'beam', element: 'lightning' }), { shape: 'beam', element: 'lightning', look: 'lance' });
  assert.equal(strikeProgram('comet', 'lightning'), 'comet-lightning');
  assert.equal(strikeProgram('lance', 'lightning'), 'lance-lightning');
  for (const element of DRAWN) for (const look of ['comet', 'lance', 'blast', 'spray']) assert.equal(strikeProgram(look, element), look, `${look} ${element} keeps its one program`);
  assert.equal(strikeFallback('comet'), 'matter');
  assert.deepEqual(strikeElements('painted'), DRAWN, 'no painted lightning');
});

test('clocks: the blast holds still on its landing, the spray runs straight', () => {
  assert.equal(strikeHitAt('blast'), 0.8);
  assert.ok(strikeClock('blast', 0.88) - strikeClock('blast', 0.8) < 0.02, 'a beat of hit-stop');
  assert.ok(Math.abs(strikeClock('blast', 2) - (2 - 0.088)) < 1e-9);
  assert.equal(strikeHitAt('spray'), 0.66);
  assert.equal(strikeClock('spray', 1.3), 1.3);
});

test('shaders: each builds as an overlay, keeps its JavaScript clock and reads only its own pictures', () => {
  const cases = { blast: { TH: 0.8, textures: AREA_TEXTURES, voidFix: true }, spray: { TS: 0.72, textures: AREA_TEXTURES, voidFix: true }, 'comet-lightning': { TH: 0.92, textures: LIGHTNING_TEXTURES, voidFix: false }, 'lance-lightning': { TH: 0.58, textures: LIGHTNING_TEXTURES, voidFix: false } };
  for (const [program, want] of Object.entries(cases)) {
    const s = strikeShaders(program, '/*noise*/');
    assert.deepEqual(s.textures, want.textures, program);
    assert.equal(s.voidFix, want.voidFix, `${program} void fix`);
    assert.ok(s.count > 0 && s.count <= 600, program);
    if (want.TH) assert.equal(Number(s.scene.match(/TH=([.\d]+)/)?.[1]), want.TH, `${program} hit time`);
    for (const src of [s.scene, s.partVS]) {
      assert.doesNotMatch(src, /\$\{|undefined/, `${program} every number filled in`);
      assert.doesNotMatch(src, /uniform sampler2D (tx|fl|tk)/, `${program} declares no page sampler`);
      assert.doesNotMatch(src, /texture(Lod)?\((flA|flN|tkA|tkB|fxTex[3-5]),/, `${program} reads no map and no other picture`);
      assert.doesNotMatch(src, /\bwarp\(|grade\(|\bshk\b|\bkb\b|HURT/, `${program} never bends or regrades the map, shakes it or moves a token`);
    }
    assert.equal(s.scene.match(/\balb\s*[-+*/]?=[^=]/g)?.length, 1, `${program} only declares the albedo, never paints it`);
  }
  assert.equal(strikeHitAt('spray') < 0.72, true, 'the target is struck before the front reaches the end of the spray');
  assert.equal(strikeShaders('lance', '').voidFix, true, 'the dark lance keeps its void fix');
  assert.equal(strikeShaders('comet', '').voidFix, false);
});

test('pictures: area-a clamped and area-b repeating, lightning reads the marks first, all in the release', () => {
  const area = texturePaths(AREA_TEXTURES, 'chronicle-sync');
  assert.deepEqual(area.map((p) => [p.name, p.repeat]), [['area-a.png', false], ['area-b.png', true]], 'the flame tongues tile; the figures do not');
  assert.deepEqual(texturePaths(LIGHTNING_TEXTURES).map((p) => [p.name, p.repeat]), [['marks-a.png', false], ['marks-b.png', false], ['area-a.png', false]]);
  for (const n of ['area-a', 'area-b']) {
    const file = fileURLToPath(new URL(`../assets/fx/${n}.png`, import.meta.url));
    assert.ok(existsSync(file), n);
    const png = readFileSync(file);
    const w = png.readUInt32BE(16), h = png.readUInt32BE(20);
    assert.ok(w === h && (w === 512 || w === 1024), `${n} is ${w}x${h}`);
    assert.equal(png[25], 2, `${n} is RGB with no alpha channel`);
    assert.ok(!png.includes(Buffer.from('tRNS')), `${n} has no transparency chunk`);
  }
});
