#!/usr/bin/env node
/**
 * Hero pictures (scripts/_hero-pictures.mjs): which picture each role takes,
 * and that only a stock or sync-written picture is ever replaced.
 *
 * Run: `node --test tools/test-hero-pictures.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { heroChoice, heroPictureIds, heroPicturePlan, heroUpToDate, HERO_PICTURES_FLAG, tokenLookOf, tokenLookChanged } from '../scripts/_hero-pictures.mjs';
import { picturesToPush } from '../scripts/_hero-picture-push.mjs';

const A = '0f8b6c1e-2d3a-4b5c-8d9e-0a1b2c3d4e5f';
const T = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
const FLAG = `flags.chronicle-sync.${HERO_PICTURES_FLAG}`;
const PA = `worlds/w/chronicle-media/${A}.png`;
const PT = `worlds/w/chronicle-media/${T}.webp`;
const local = new Map([[A, PA], [T, PT]]);
const STOCK = 'icons/svg/mystery-man.svg';

test('the choice per entity', () => {
  const rows = [
    [{ image_path: A, fields_data: { token_image: T } }, { img: A, token: T }],
    [{ image_path: A }, { img: A, token: A }],
    [{ fields_data: { token_image: T } }, { img: T, token: T }],
    [{ image_path: 'https://evil.example/x.png' }, { img: '', token: '' }],
    [{ image_path: '' }, { img: '', token: '' }],
    [null, { img: '', token: '' }],
    [{ standin: { image_path: A } }, { img: A, token: A }],
    [{ image_path: T, standin: { image_path: A } }, { img: T, token: T }],
    [{ fields_data: { token_image: T }, standin: { image_path: A } }, { img: T, token: T }],
  ];
  for (const [entity, want] of rows) assert.deepEqual(heroChoice(entity), want);
  assert.deepEqual(heroPictureIds({ img: A, token: A }), [A]);
  assert.deepEqual(heroPictureIds({ img: '', token: '' }), []);
});

test('a new actor gets both pictures and the record', () => {
  const ch = heroPicturePlan({ choice: { img: A, token: T }, local, applied: null, current: null });
  assert.equal(ch.img, PA);
  assert.equal(ch['prototypeToken.texture.src'], PT);
  assert.deepEqual(ch[FLAG], { img: A, token: T, imgPath: PA, tokenPath: PT });
});

test('stock pictures are replaced', () => {
  const ch = heroPicturePlan({ choice: { img: A, token: A }, local, applied: null, current: { img: STOCK, token: STOCK } });
  assert.equal(ch.img, PA);
  assert.equal(ch['prototypeToken.texture.src'], PA);
});

test('a hand-set picture stays, even when the choice changes later', () => {
  const first = heroPicturePlan({ choice: { img: A, token: A }, local, applied: null, current: { img: 'worlds/w/mine.png', token: STOCK } });
  assert.equal(first.img, undefined);
  assert.equal(first['prototypeToken.texture.src'], PA);
  const later = heroPicturePlan({ choice: { img: T, token: A }, local, applied: first[FLAG], current: { img: 'worlds/w/mine.png', token: PA } });
  assert.equal(later.img, undefined, 'still the GM’s');
  assert.equal(later[FLAG].img, T);
});

test('a picture sync wrote is replaced when Chronicle changes it, a swapped one is not', () => {
  const applied = { img: A, token: A, imgPath: PA, tokenPath: PA };
  const ch = heroPicturePlan({ choice: { img: T, token: T }, local, applied, current: { img: PA, token: 'worlds/w/swapped.png' } });
  assert.equal(ch.img, PT);
  assert.equal(ch['prototypeToken.texture.src'], undefined);
});

test('nothing is written while the choice is unchanged', () => {
  const applied = { img: A, token: T, imgPath: PA, tokenPath: PT };
  assert.deepEqual(heroPicturePlan({ choice: { img: A, token: T }, local, applied, current: { img: STOCK, token: STOCK } }), {});
});

test('an empty choice does nothing, and a failed copy is left for next time', () => {
  assert.deepEqual(heroPicturePlan({ choice: { img: '', token: '' }, local, applied: null, current: { img: STOCK, token: STOCK } }), {});
  const ch = heroPicturePlan({ choice: { img: A, token: T }, local: new Map([[A, PA]]), applied: null, current: null });
  assert.equal(ch['prototypeToken.texture.src'], undefined);
  assert.deepEqual(ch[FLAG], { img: A, imgPath: PA });
});

test('a linked NPC takes the picture chosen in Chronicle over a hand-set one', () => {
  const ch = heroPicturePlan({
    choice: { img: A, token: T }, local, applied: null,
    current: { img: 'worlds/w/mine.png', token: 'worlds/w/mine-token.png' }, chronicleLeads: true,
  });
  assert.equal(ch.img, PA);
  assert.equal(ch['prototypeToken.texture.src'], PT);
  assert.deepEqual(ch[FLAG], { img: A, token: T, imgPath: PA, tokenPath: PT });
});

test('a linked NPC whose picture was kept as hand-set before gets it on the next pull', () => {
  // What the hand-set rule recorded: the choice seen, no path written.
  const stuck = { img: A, token: T, imgPath: '', tokenPath: '' };
  const current = { img: 'worlds/w/mine.png', token: 'worlds/w/mine-token.png' };
  assert.equal(heroUpToDate(stuck, { img: A, token: T }), true, 'a hero stays as it was');
  assert.equal(heroUpToDate(stuck, { img: A, token: T }, { chronicleLeads: true }), false);
  assert.deepEqual(heroPicturePlan({ choice: { img: A, token: T }, local, applied: stuck, current }), {});
  const ch = heroPicturePlan({ choice: { img: A, token: T }, local, applied: stuck, current, chronicleLeads: true });
  assert.equal(ch.img, PA);
  assert.equal(ch['prototypeToken.texture.src'], PT);
});

test('a linked NPC keeps a picture changed in Foundry until Chronicle changes its own', () => {
  const applied = { img: A, token: A, imgPath: PA, tokenPath: PA };
  assert.equal(heroUpToDate(applied, { img: A, token: A }, { chronicleLeads: true }), true);
  const ch = heroPicturePlan({
    choice: { img: T, token: A }, local, applied,
    current: { img: 'worlds/w/mine.png', token: PA }, chronicleLeads: true,
  });
  assert.equal(ch.img, PT, 'the newer Chronicle choice wins');
  assert.equal(ch['prototypeToken.texture.src'], undefined);
});

const W = 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e';
const PW = `worlds/w/chronicle-media/${W}.png`;

test('a look for a state: the token wears it while it is named, and goes back after', () => {
  const entity = { image_path: A, fields_data: { token_image: T, token_motion: 'moving', token_loop: W } };
  const look = tokenLookOf({ layers: [], tokenLook: { state: 'name:wolf', name: 'Wolf', tokenImage: W } });
  assert.deepEqual(look, { state: 'name:wolf', name: 'Wolf', tokenImage: W });
  const on = heroChoice(entity, look);
  assert.equal(on.token, W);
  assert.equal(on.loop, undefined, 'a look is a still: the moving token waits');
  const lit = new Map([[A, PA], [T, PT], [W, PW]]);
  const applied = { img: A, token: T, imgPath: PA, tokenPath: PT };
  const ch = heroPicturePlan({ choice: on, local: lit, applied, current: { img: PA, token: PT } });
  assert.equal(ch['prototypeToken.texture.src'], PW);
  // The look on the token is sync's own write, so it is never sent back as the hero's token.
  assert.deepEqual(picturesToPush({ img: PA, token: PW, applied: ch[FLAG] }), []);
  const off = heroPicturePlan({ choice: heroChoice({ image_path: A, fields_data: { token_image: T } }, null), local: lit, applied: ch[FLAG], current: { img: PA, token: PW } });
  assert.equal(off['prototypeToken.texture.src'], PT);
});

test('a look Chronicle did not name, or named badly, changes nothing', () => {
  assert.equal(tokenLookOf({ layers: [] }), null);
  assert.equal(tokenLookOf({ tokenLook: null }), null);
  assert.equal(tokenLookOf({ tokenLook: { tokenImage: 'https://evil.example/x.png' } }), null);
  assert.equal(tokenLookOf(null), null);
  assert.equal(tokenLookChanged(null, null), false);
  assert.equal(tokenLookChanged({ tokenImage: W }, { tokenImage: W, name: 'renamed' }), false);
  assert.equal(tokenLookChanged({ tokenImage: W }, null), true);
  assert.deepEqual(heroChoice({ image_path: A, fields_data: { token_image: T } }, { tokenImage: 'not-an-id' }), { img: A, token: T });
});

test('an NPC with no picture wears its drawn stand-in, and a GM portrait stays', () => {
  const choice = heroChoice({ standin: { image_path: '', figure: 'guard' } });
  assert.deepEqual(heroPictureIds(choice), [], 'a figure is never fetched from Chronicle');
  const fresh = heroPicturePlan({ choice, local: new Map(), applied: null, current: { img: 'icons/svg/mystery-man.svg', token: 'icons/svg/mystery-man.svg' } });
  assert.equal(fresh.img, 'modules/chronicle-sync/assets/standins/guard.svg');
  const kept = heroPicturePlan({ choice, local: new Map(), applied: null, current: { img: 'worlds/w/my-guard.png', token: 'worlds/w/my-guard.png' } });
  assert.equal(kept.img, undefined, 'a hand-set portrait is never replaced by a stand-in');
});
