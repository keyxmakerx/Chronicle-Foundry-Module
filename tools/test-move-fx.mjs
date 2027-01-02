#!/usr/bin/env node
/**
 * Moves on the board: which move an ability plays when nothing else draws it,
 * which pick wins, and that every move, drawn at any moment, asks only for
 * pictures that ship, gives finite numbers and has let go of the tokens by its
 * end. The pictures themselves are drawn by Foundry's own PIXI and were
 * checked by eye.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { AIMED_MOVES, FOE_MOVES, FRIEND_MOVES, MOVES, MOVE_KEY, MOVE_LENGTH, OWN_MOVES, borrowed, clearSpot, mobBeats, moveFor, pickMove, sunFor, swarmKind, villainAct } from '../scripts/_move-fx.mjs';
import { playMove } from '../scripts/_move-fx-plays.mjs';

test('the name says what its user does', () => {
  const cases = { 'Earth-Breaking Jump': 'leap', Pounce: 'leap', 'Retaliatory Dive': 'leap', Charge: 'charge', Trample: 'charge', 'Blazing Charge': 'charge', Howl: 'roar', 'Horrible Bellow': 'roar', 'Summon Elemental': 'rise', 'Call Forth': 'rise', 'Burrowing Strike': 'burrow' };
  for (const [name, move] of Object.entries(cases)) assert.equal(moveFor({ name }), move, name);
  for (const name of ['Stand Up', 'Search', 'Surprise', 'Enterprise', 'Boundless', 'Songbird']) assert.equal(moveFor({ name }), null, name);
});

test('then its damage, its kind and its words', () => {
  assert.equal(moveFor({ name: 'Smite', damageTypes: ['holy'] }), 'window');
  assert.equal(moveFor({ name: 'Break', damageTypes: ['sonic'] }), 'roar');
  assert.equal(moveFor({ name: 'You Are Mine', type: 'villain' }), 'shadow');
  assert.equal(moveFor({ name: 'Howl of the Pack', type: 'villain' }), 'roar', 'a villain that howls, howls');
  assert.equal(moveFor({ name: 'My Life for Yours', type: 'triggered', onAlly: true, text: 'You take the damage instead.' }), 'guard');
  assert.equal(moveFor({ name: 'My Life for Yours', type: 'triggered', text: 'You take half the damage.' }), 'aside', 'nobody to step in front of, so it is their own hurt');
  assert.equal(moveFor({ name: 'Reinforce', text: 'The captain summons two guards.' }), 'rise');
  assert.equal(moveFor({ name: 'Quake', distanceType: 'burst', text: '5 damage; prone' }), 'wave');
  assert.equal(moveFor({ name: 'Dance of Blows', distanceType: 'burst', text: '5 damage; prone' }), null, 'nothing says what it looks like');
  assert.equal(moveFor({ name: 'Inspire', distanceType: 'burst', text: 'Each ally may shift.' }), null);
  assert.equal(borrowed(['holy']), true);
  assert.equal(borrowed(['fire', 'holy']), false);
  assert.equal(borrowed(['acid']), true);
});

test('reactions, orders, tricks and monsters go by whole phrases, never by a hint', () => {
  const cases = [
    ['aside', { type: 'triggered', text: 'You take half the damage.' }],
    ['guard', { type: 'triggered', onAlly: true, text: 'The target takes half the damage.' }],
    ['answer', { type: 'triggered', onAlly: true, text: 'The target makes a free strike against the creature who made the triggering strike.' }],
    ['plan', { onAlly: true, text: 'Each target can move up to their speed.' }],
    [null, { onAlly: true, text: 'The target can move through solid matter.' }],
    ['song', { keywords: ['Area', 'Performance'], text: 'Each target gains 1 surge.' }],
    ['lane', { foes: 1, text: 'The target is taunted until the end of their next turn.' }],
    ['cups', { text: 'You turn invisible until the start of your next turn.' }],
    [null, { rolled: true, text: 'The creature becomes invisible.' }],
    ['beast', { text: 'You can enter your animal form or hybrid form.' }],
    ['lift', { foes: 1, text: 'vertical pull 5' }],
    ['sundial', { onAlly: true, text: 'The target has an additional main action.' }],
    ['drain', { foes: 1, text: 'The dragon regains Stamina equal to half the total damage dealt.' }],
    ['acid', { damageTypes: ['acid'] }], ['blight', { damageTypes: ['poison'] }],
    ['maw', { name: 'Engulf' }], ['swarm', { name: 'Plague of Flies', type: 'villain' }], [null, { name: 'Swarm of Spirits' }],
    ['gale', { distanceType: 'burst', foes: 3, text: 'damage 3; push 2' }],
    [null, { distanceType: 'burst', foes: 3, keywords: ['weapon'], text: 'damage 3; push 2' }],
    [null, { distanceType: 'ranged', foes: 1, text: 'push 2' }],
    ['beast', { type: 'villain', text: 'The werewolf transforms into a massive wolf of size 3.' }],
  ];
  for (const [move, info] of cases) assert.equal(moveFor(info), move, JSON.stringify(info));
});

test('a villain\'s three actions are the black sun\'s three acts, in their own order', () => {
  const three = [{ id: 'c', sort: 3 }, { id: 'a', sort: 1 }, { id: 'b', sort: 2 }];
  assert.deepEqual(['a', 'b', 'c'].map((id) => villainAct(three, id, 2)), ['sun1', 'sun2', 'sun3']);
  assert.equal(villainAct(three, 'a', 0), 'sun1', 'an opener needs nobody');
  assert.equal(villainAct(three, 'c', 0), 'shadow', 'nobody for it to fall on');
  assert.equal(villainAct(three.slice(0, 2), 'a', 2), 'shadow', 'not a story of three');
  assert.notDeepEqual(sunFor(['Undead']), sunFor(['Demon']));
  assert.ok(sunFor([]).every(Number.isFinite));
  assert.deepEqual([swarmKind('Plague of Flies', 'Mummy Lord'), swarmKind('Flurry', 'Bat Swarm'), swarmKind('Flurry', 'Animal Swarm')], ['flies', 'bats', 'rats']);
});

test('a pick for the ability wins, a hero\'s only when offered', () => {
  const names = { abilityNames: ['Pounce'] };
  assert.deepEqual(pickMove('leap', names), { move: 'leap', picked: false });
  const campaign = { abilities: { pounce: { [MOVE_KEY]: 'charge' } } };
  assert.deepEqual(pickMove('leap', { ...names, campaign }), { move: 'charge', picked: true });
  const caster = { hero: true, looks: { pounce: { [MOVE_KEY]: 'roar' } } };
  assert.equal(pickMove('leap', { ...names, campaign, caster }).move, 'roar');
  const key = Object.keys(campaign.abilities)[0];
  assert.deepEqual(pickMove('leap', { ...names, campaign: { abilities: { [key]: { [MOVE_KEY]: 'none' } } } }), { move: null, picked: false }, 'a Director can turn a move off');
  assert.equal(pickMove('leap', { ...names, campaign: { ...campaign, offered: { [MOVE_KEY]: ['leap'] } }, caster }).move, 'charge');
  assert.equal(pickMove('leap', { ...names, campaign: { abilities: { pounce: { [MOVE_KEY]: 'moonwalk' } } } }).move, 'leap', 'a typo plays nothing new');
});

test('what is called up lands where nobody stands', () => {
  const a = { x: 5, y: 5, r: 0.46 };
  const first = clearSpot(a, []);
  const second = clearSpot(a, [{ ...first, r: 0.46 }]);
  assert.notDeepEqual(first, second);
});

test('a squad strikes one after another, however many', () => {
  for (const n of [2, 4, 8]) { const b = mobBeats(n); assert.equal(b.length, n); assert.ok(b.at(-1) < MOVE_LENGTH.mob - 0.9, `${n}`); assert.ok(b.every((x, i) => !i || x > b[i - 1])); }
});

/** A frame that records what is asked of it. */
function frame(alone) {
  const poses = new Map(), draws = [], token = (id, x, y, r = 0.46) => ({ id, x, y, r }), a = token('a', 5, 5, 0.92);
  const pose = (t) => { if (!poses.has(t.id)) poses.set(t.id, { x: 0, y: 0, z: 0, r: 0, q: 0, s: 1, a: 1, dk: 0, top: 0 }); return poses.get(t.id); };
  const d = (o) => draws.push(o);
  return { poses, draws, K: { all: [token('b', 2, 4), token('c', 3, 6)], foes: alone ? [] : [token('b', 2, 4)], kind: 'flies', sun: [1, 1, 1], way: 0, vanish: alone, floor: !alone, len: 5, face: (t, o) => d(o), a, bs: alone ? [] : [token('b', 2, 4), token('c', 3, 6)], squad: [token('e', 1, 4), token('f', 2, 5)], foe: null, from: { x: 9, y: 2 }, to: { x: 5, y: 5 }, words: 'Kneel', pose, d, brush: (pts, w, h, t, o) => d({ ...o, pts, w, h, e: t }), line: (pts, w, o) => d({ ...o, pts, w }), over: (fn) => fn(), dim: (v) => d({ a: v }), ripple: (r) => d(r), type: () => {} } };
}

test('every move draws at every moment, with shipped pictures and finite numbers, and ends by itself', () => {
  for (const move of MOVES) {
    assert.ok(MOVE_LENGTH[move] > 1 && MOVE_LENGTH[move] <= 5, move);
    for (const alone of AIMED_MOVES.includes(move) ? [false] : [false, true]) {
      let drew = 0;
      for (let t = 0; t <= MOVE_LENGTH[move]; t += 0.05) {
        const { K, poses, draws } = frame(alone);
        playMove(move, t, K);
        drew = Math.max(drew, draws.length);
        assert.ok(draws.length < 420, `${move} at ${t.toFixed(2)} draws ${draws.length}`);
        for (const o of draws) {
          if (o.t) assert.ok(existsSync(new URL(`../assets/fx/${o.t}.png`, import.meta.url)), `${move}: ${o.t}`);
          for (const k of ['x', 'y', 's', 'w', 'h', 'r', 'a', 'e']) if (o[k] !== undefined) assert.ok(Number.isFinite(o[k]), `${move} at ${t.toFixed(2)}: ${k}`);
          for (const p of o.pts ?? []) assert.ok(p.every(Number.isFinite), `${move} path`);
        }
        for (const p of poses.values()) assert.ok(Object.values(p).every(Number.isFinite), `${move} pose at ${t.toFixed(2)}`);
      }
      assert.ok(drew > 5, `${move} draws something`);
      const { K, poses } = frame(alone);
      playMove(move, MOVE_LENGTH[move], K);
      for (const [id, p] of poses) assert.ok(Math.hypot(p.x, p.y) < 0.15 && p.a > 0.95 && p.dk < 0.05, `${move} leaves ${id} where it was`);
    }
  }
});

test('a move that needs someone to land on says so', () => {
  for (const m of MOVES) assert.ok(!(OWN_MOVES.includes(m) && AIMED_MOVES.includes(m)), m);
  for (const m of [...FOE_MOVES, ...FRIEND_MOVES]) assert.ok(MOVES.includes(m), m);
});

test('nothing says which of three was real once they have really vanished', () => {
  for (let t = 2.5; t < 3; t += 0.1) {
    const { K, draws } = frame(true);
    playMove('cups', t, K);
    const faces = draws.filter((o) => o.f2 !== undefined && o.t === undefined && o.k === undefined);
    assert.equal(new Set(faces.map((o) => o.a.toFixed(3))).size <= 1, true, `all three fade alike at ${t.toFixed(1)}`);
  }
});
