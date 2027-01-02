#!/usr/bin/env node
/**
 * Weapon blows: which blow a weapon ability plays from its keywords, name
 * and text, which pick wins, each blow's clock (the hit-stop, a knock-back
 * that stays on the token, a gentle shake), where it sits, and that each
 * blow's shader matches its clock and reads only its own pictures. The
 * pictures are drawn by tools/render-spell-fx.mjs (needs a browser).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { BLOWS, BLOW_CLOCKS, BLOW_KEY, BLOW_LENGTH, KNOCK_MAX, RANGED_BLOWS, abilityText, blowClock, blowFor, blowFrame, blowHitAt, blowUniforms, pickBlow } from '../scripts/_spell-fx-blow.mjs';
import { spellFor, spellGeometry } from '../scripts/_spell-fx.mjs';
import { BLOW_PREFIX, strikeShaders } from '../scripts/_spell-fx-strike-shader.mjs';
import { BLOW_TEXTURES } from '../scripts/_spell-fx-blow-shader.mjs';
import { texturePaths } from '../scripts/_spell-fx-textures.mjs';

const melee = (name, more = {}) => blowFor({ distanceType: 'melee', keywords: ['Melee', 'Strike', 'Weapon'], name, ...more });
const ranged = (name, more = {}) => blowFor({ distanceType: 'ranged', keywords: ['Ranged', 'Strike', 'Weapon'], name, ...more });

test('a weapon ability plays a blow; magic, psionic and area ones do not', () => {
  assert.equal(melee('Strike'), 'blade', 'a melee blow with no named weapon is a blade');
  assert.equal(ranged('Strike'), 'arrow', 'a ranged one is an arrow');
  for (const k of ['Magic', 'Psionic', 'Area']) assert.equal(blowFor({ distanceType: 'melee', keywords: ['Melee', 'Strike', 'Weapon', k], name: 'Sword' }), null, k);
  assert.equal(blowFor({ distanceType: 'melee', keywords: ['Melee'], name: 'Heal' }), null, 'neither Weapon nor Strike');
  assert.equal(blowFor({ distanceType: 'ranged', keywords: ['Ranged'], name: 'Aid' }), null, 'a ranged help is no arrow');
  for (const reach of ['burst', 'cube', 'line', 'aura', 'self', 'special', undefined]) assert.equal(blowFor({ distanceType: reach, keywords: ['Weapon', 'Strike'], name: 'Sword' }), null, String(reach));
  assert.equal(blowFor({ distanceType: 'melee', keywords: new Set(['melee', 'strike', 'weapon']), name: 'Bite' }), 'bite', 'keywords as Draw Steel keeps them, a Set');
});

test('the name picks the blow', () => {
  const cases = {
    'Longsword': 'blade', 'Greataxe': 'blade', 'Longsword Slash': 'blade', 'Axe Swing': 'blade', 'Cleave': 'blade',
    'Warhammer': 'blunt', 'Mace Blow': 'blunt', 'Fist': 'blunt', 'Body Slam': 'blunt',
    'Claw': 'claw', 'Talons': 'claw', 'Rake': 'claw',
    'Grab': 'grab', 'Grapple': 'grab',
    'Dagger': 'dagger', 'Knife Work': 'dagger', 'Stab': 'dagger',
    'Bite': 'bite', 'Crushing Jaws': 'bite', 'Fangs': 'bite', 'Nip': 'bite', 'Charging Chomp': 'bite',
    'Shield Bash': 'blunt', 'Goring Horns': 'blunt', 'Gore': 'blunt', 'Spinous Tail Swing': 'blunt', 'Stomp': 'blunt',
    'Tonguelash': 'grab', 'Tentacle': 'grab', 'Spear Charge': 'dagger', 'Infernal Pike': 'dagger', 'Rapier Flunge': 'dagger',
  };
  for (const [name, blow] of Object.entries(cases)) assert.equal(melee(name), blow, name);
  const far = {
    'Longbow': 'arrow', 'Shortbow': 'arrow', 'Arrow Storm': 'arrow', 'Crossbow': 'arrow', 'Aimed Shot': 'arrow',
    'Hand Axe': 'thrown', 'Throw': 'thrown', 'Thrown Hatchet': 'thrown',
    'Javelin': 'javelin', 'Spear Throw': 'javelin',
  };
  for (const [name, blow] of Object.entries(far)) assert.equal(ranged(name), blow, name);
});

test('the text picks when the name says nothing, and the name wins over the text', () => {
  assert.equal(melee('Rend', { text: '<p>The creature rakes its claws across the target.</p>' }), 'claw');
  assert.equal(melee('Claw', { text: 'The target is grabbed.' }), 'claw', 'the name first');
  assert.equal(melee('Lunge', { text: 'A quick stab with a knife.' }), 'dagger');
  assert.equal(melee('Strike'), 'blade');
});

test('a blow suits the reach: melee never flies, ranged never strikes from beside', () => {
  assert.equal(melee('Longbow'), 'blade', 'a bow named at melee reach falls back to the blade');
  assert.equal(ranged('Claw'), 'arrow', 'a claw at range falls back to the arrow');
  const either = (name, near) => blowFor({ distanceType: 'meleeRanged', keywords: ['Weapon', 'Strike'], name, near });
  assert.equal(either('Hand Axe', true), 'thrown', 'a reach that may be either takes any named blow');
  assert.equal(either('Strike', true), 'blade', 'nothing named, near: a blade');
  assert.equal(either('Strike', false), 'arrow', 'nothing named, far: an arrow');
  assert.equal(blowFor({ distanceType: 'melee', keywords: ['Melee'], name: 'Grab' }), 'grab', 'a grab is a maneuver and needs no Weapon');
  assert.equal(blowFor({ distanceType: 'ranged', keywords: ['Ranged'], name: 'Grab' }), null, 'but not at range without a weapon');
});

test('a blow is only for what plays no spell', () => {
  assert.equal(spellFor({ distanceType: 'ranged', damageTypes: ['fire'], keywords: ['Ranged', 'Weapon', 'Strike'], name: 'Fire Arrow' }), null, 'a fire arrow is not a spell');
  assert.equal(ranged('Fire Arrow'), 'arrow', 'so it flies as an arrow');
  assert.ok(spellFor({ distanceType: 'ranged', damageTypes: ['fire'], keywords: ['Ranged', 'Magic', 'Strike'], name: 'Fire Bolt' }));
  assert.equal(blowFor({ distanceType: 'ranged', keywords: ['Ranged', 'Magic', 'Strike'], name: 'Fire Bolt' }), null);
});

test('ability text: words only, never pictures, ids or the director\'s notes', () => {
  const text = abilityText({
    story: '<p>It <em>bites</em> down.</p>',
    description: { value: 'Jaws close.', director: 'Secret: it is a mimic with claws' },
    img: 'icons/weapons/swords/sword.webp',
    power: { effects: new Map([['a', { text: 'Push 2' }]]) },
    keywords: new Set(['melee']),
    _id: 'abc',
  });
  assert.match(text, /It bites down\./);
  assert.match(text, /Jaws close\./);
  assert.match(text, /Push 2/);
  assert.doesNotMatch(text, /mimic|sword|abc|<p>/);
  const loop = { story: 'x' }; loop.self = loop; loop.parent = { name: 'The whole actor' };
  assert.equal(abilityText(loop), 'x', 'a loop is walked once and the parent never');
  assert.ok(abilityText({ a: 'y'.repeat(9000) }).length <= 4000);
});

test('picks: the guess, the world, the campaign default, the campaign ability, then the caster', () => {
  assert.equal(pickBlow('blade'), 'blade');
  assert.equal(pickBlow('blade', { worldBlow: 'auto' }), 'blade');
  assert.equal(pickBlow('blade', { worldBlow: 'blunt' }), 'blunt');
  const campaign = { defaults: { [BLOW_KEY]: 'claw' }, abilities: { 'big swing': { [BLOW_KEY]: 'dagger' } } };
  assert.equal(pickBlow('blade', { worldBlow: 'blunt', campaign }), 'claw', 'the campaign default beats the world');
  assert.equal(pickBlow('blade', { worldBlow: 'blunt', campaign, abilityNames: ['Big  Swing'] }), 'dagger', 'the campaign\'s pick for the ability beats its default');
  const caster = { looks: { 'big swing': { [BLOW_KEY]: 'bite' } }, hero: false };
  assert.equal(pickBlow('blade', { campaign, abilityNames: ['Big Swing'], caster }), 'bite', 'a creature\'s own pick wins');
  assert.equal(pickBlow('blade', { campaign: { ...campaign, offered: { [BLOW_KEY]: ['grab'] } }, abilityNames: ['Big Swing'], caster: { ...caster, hero: true } }), 'dagger', 'a hero\'s pick only when offered');
  assert.equal(pickBlow('blade', { campaign: { offered: { [BLOW_KEY]: ['bite'] } }, abilityNames: ['Big Swing'], caster: { ...caster, hero: true } }), 'bite');
  for (const bad of ['comet', 'frost-sigil', 'Blade', '', null, 7]) assert.equal(pickBlow('blade', { worldBlow: bad, campaign: { defaults: { [BLOW_KEY]: bad } } }), 'blade', String(bad));
  assert.equal(pickBlow(null, { worldBlow: 'claw' }), null, 'a pick never makes a blow of what plays none');
  for (const b of BLOWS) assert.equal(pickBlow('blade', { campaign: { defaults: { [BLOW_KEY]: b } } }), b, `any blow by name: ${b}`);
});

test('clock: a hit-stop on the hit, a knock-back that stays on the token, the shake gone by the end', () => {
  for (const b of BLOWS) {
    const TH = blowHitAt(b);
    assert.ok(TH > 0.2 && TH < 1, b);
    assert.ok(blowClock(b, 0.1).kb === 0, `${b} nothing moves before the hit`);
    let most = 0;
    for (let t = 0; t <= BLOW_LENGTH; t += 0.005) {
      const c = blowClock(b, t);
      most = Math.max(most, Math.abs(c.kb));
      assert.ok(Math.abs(c.kb) <= KNOCK_MAX, `${b} kb at ${t}`);
      assert.ok(Math.hypot(...c.shk) <= 11, `${b} shake at ${t}`);
      assert.ok(Number.isFinite(c.t) && Number.isFinite(c.step), b);
    }
    assert.ok(most > 0, `${b} is driven back at all`);
    const end = blowClock(b, BLOW_LENGTH);
    assert.ok(end.t >= 2.8, `${b} its own clock reaches the end of its fade`);
    assert.ok(Math.hypot(...end.shk) < 0.01, b);
  }
  // The blade's clock all but stops for its hold, then catches up.
  const { TH, hold } = BLOW_CLOCKS.blade;
  assert.ok(blowClock('blade', TH + hold * 0.9).t - blowClock('blade', TH).t < hold * 0.1 + 1e-9);
});

test('frame: a close blow is drawn from the page\'s distance, a flying one from at least its flight', () => {
  const geo = (cx, tx) => spellGeometry({ gridSize: 68, caster: { x: cx, y: 185 }, target: { x: tx, y: 185 }, stage: { a: 1, d: 1, tx: 0, ty: 0 }, view: { w: 640, h: 360 }, rect: { left: 0, top: 0, width: 640, height: 360 } });
  for (const tx of [348, 416, 484]) {
    const f = blowFrame(geo(280, tx), 360, {}, 'claw');
    assert.ok(Math.abs(f.B[0] - f.A0[0] - 75) < 1e-6, 'claw from 75 away whatever the reach');
    assert.ok(Math.abs(f.Ar[0] - f.A[0]) < 1e-6, 'the real caster stays for the floor marks');
  }
  const near = blowFrame(geo(280, 348), 360, {}, 'arrow');
  assert.ok(near.B[0] - near.A0[0] >= 130 - 1e-6, 'an arrow at an adjacent target still has room to fly');
  const far = blowFrame(geo(100, 500), 360, {}, 'arrow');
  assert.ok(Math.abs(far.B[0] - far.A0[0] - 400) < 1e-6, 'and keeps the real distance when longer');
  const u = blowUniforms(far, blowClock('arrow', 0.3));
  assert.ok(Math.abs(u.F[0] - u.A[0] - 46) < 1e-6);
  for (const k of ['A', 'B', 'D', 'F', 'Ar', 'uOrg', 'uPx', 'rA', 'rB', 't', 'kb', 'shk']) assert.ok(k in u, k);
});

test('shaders: each blow builds, keeps the clock its JavaScript keeps, and reads only its two pictures', () => {
  assert.deepEqual([...RANGED_BLOWS].sort(), ['arrow', 'javelin', 'thrown']);
  for (const b of BLOWS) {
    const s = strikeShaders(`${BLOW_PREFIX}${b}`, '/*noise*/');
    assert.ok(s.count > 0 && s.count <= 200, b);
    assert.deepEqual(s.textures, BLOW_TEXTURES, b);
    const TH = (s.scene.match(/TH=([.\d]+)/) ?? s.scene.match(/TC=([.\d]+)/))?.[1];
    assert.equal(Number(TH), BLOW_CLOCKS[b].TH, `${b} hit time`);
    for (const src of [s.scene, s.partVS]) {
      assert.doesNotMatch(src, /\$\{|undefined/, `${b} every number filled in`);
      assert.doesNotMatch(src, /texture(Lod)?\((tx1|tx2|flA|flN|tkA|tkB|fxTex[2-5]),/, `${b} reads no map and no other picture`);
      assert.doesNotMatch(src, /\bwarp\(p\)|grade\(/, `${b} never bends or regrades the map`);
    }
    assert.match(s.partVS, /\+shk\)\*uPx/, `${b} sprites shake with the picture`);
  }
  assert.throws(() => strikeShaders(`${BLOW_PREFIX}spoon`, ''));
  assert.throws(() => strikeShaders(`${BLOW_PREFIX}toString`, ''));
});

test('pictures: two clamped module files with allowed names, both in the release', () => {
  const paths = texturePaths(BLOW_TEXTURES, 'chronicle-sync');
  assert.equal(paths.length, 2);
  for (const p of paths) {
    assert.ok(p && !p.repeat, 'clamped');
    assert.match(p.url, /^modules\/chronicle-sync\/assets\/fx\/marks-[ab]\.png$/);
    assert.ok(existsSync(fileURLToPath(new URL(`../assets/fx/${p.name}`, import.meta.url))), p.name);
  }
});

test('a melee blow Chronicle calls a blade is one here too, and the other way round', async () => {
  const { lookOf } = await import('../vendor/chronicle/hero_styles.js');
  for (const name of ['Shield Bash', 'Gore', 'Nip', 'Tonguelash', 'Spear Charge', 'Stomp', 'Hammer', 'Claw', 'Longsword', 'Cleave', 'Zweihander']) {
    assert.equal(lookOf({ name, keywords: ['Melee', 'Strike', 'Weapon'], distanceType: 'melee' }) === 'blade', melee(name) === 'blade', name);
  }
});
