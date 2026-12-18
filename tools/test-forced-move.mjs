#!/usr/bin/env node
/**
 * Pushes, pulls and slides: where the rules let a creature land, what it runs
 * into and what that costs.
 *
 * Run: `node --test tools/test-forced-move.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { forcedDistance, forcedEnds, gap, sizeRank, slamDamage } from '../scripts/_forced-move.mjs';

/** A 12 by 8 map with creatures at named squares, walls between squares and pits. */
function map({ creatures = {}, objects = {}, walls = [], pits = {} } = {}) {
  const at = (c) => `${c.i},${c.j}`;
  const cells = new Map();
  for (const [id, c] of Object.entries(creatures)) cells.set(at(c), { id, type: 'creature' });
  for (const [id, c] of Object.entries(objects)) cells.set(at(c), { id, type: 'object' });
  const wallSet = new Set(walls.map(([a, b]) => `${at(a)}|${at(b)}`));
  return {
    inBounds: (c) => c.i >= 0 && c.j >= 0 && c.i < 12 && c.j < 8,
    wallBetween: (a, b) => wallSet.has(`${at(a)}|${at(b)}`) || wallSet.has(`${at(b)}|${at(a)}`),
    occupant: (c, except) => { const o = cells.get(at(c)); return o && o.id !== except ? o : null; },
    drop: (c) => pits[at(c)] ?? 0,
  };
}
const key = (e) => `${e.end.i},${e.end.j}`;
const src = { i: 3, j: 3, id: 'hero' };
const tgt = { i: 4, j: 3, id: 'foe' };

test('a push goes straight away, each square farther, the full distance', () => {
  const ends = forcedEnds({ kind: 'push', n: 3, source: src, target: tgt, world: map({ creatures: { hero: src } }) });
  const keys = ends.map(key).sort();
  assert.ok(keys.includes('7,3'), 'straight east');
  assert.ok(keys.includes('7,6') && keys.includes('7,0'), 'diagonals away');
  assert.ok(!keys.includes('4,6'), 'straight down keeps the same distance from the source, so it is not a push');
  assert.ok(ends.every((e) => e.path.length === 3 && !e.stop));
});

test('a pull ends beside the source rather than going through it', () => {
  const far = { i: 8, j: 3, id: 'foe' };
  const ends = forcedEnds({ kind: 'pull', n: 6, source: src, target: far, world: map({ creatures: { hero: src } }) });
  const west = ends.find((e) => e.end.j === 3);
  assert.deepEqual(west.end, { i: 4, j: 3 });
  assert.equal(west.stop, null);
});

test('running into a creature stops it, and both take 1 per square left', () => {
  const ends = forcedEnds({ kind: 'push', n: 3, source: src, target: tgt, world: map({ creatures: { hero: src, other: { i: 6, j: 3 } } }) });
  const e = ends.find((x) => x.stop?.id === 'other');
  assert.deepEqual(e.end, { i: 5, j: 3 });
  assert.equal(e.stop.left, 2);
  assert.deepEqual(slamDamage(e.stop), { target: 2, other: 2 });
});

test('a wall, an object or the map edge stops it for 2 plus 1 per square left', () => {
  const w = map({ creatures: { hero: src }, walls: [[{ i: 5, j: 3 }, { i: 6, j: 3 }]], objects: { crate: { i: 5, j: 2 } } });
  const ends = forcedEnds({ kind: 'push', n: 3, source: src, target: tgt, world: w });
  const east = ends.find((e) => e.end.j === 3 && e.end.i === 5);
  assert.equal(east.stop.type, 'wall'); assert.equal(east.stop.left, 2);
  assert.deepEqual(slamDamage(east.stop), { target: 4, other: 0 });
  const ne = ends.find((e) => e.stop?.type === 'object');
  assert.deepEqual(ne.end, { i: 4, j: 3 }); assert.equal(ne.stop.left, 3);
  const edge = forcedEnds({ kind: 'push', n: 3, source: { i: 9, j: 3, id: 'hero' }, target: { i: 10, j: 3, id: 'foe' }, world: map() });
  assert.ok(edge.some((e) => e.stop?.type === 'wall' && e.end.i === 11 && e.stop.left === 2));
});

test('a creature left over open space falls after the whole move; one that flies does not', () => {
  const w = map({ creatures: { hero: src }, pits: { '7,3': 4, '5,3': 9 } });
  const east = forcedEnds({ kind: 'push', n: 3, source: src, target: tgt, world: w }).find((e) => e.end.i === 7 && e.end.j === 3);
  assert.equal(east.fall, 4);
  const flier = forcedEnds({ kind: 'push', n: 3, source: src, target: { ...tgt, flies: true }, world: w }).find((e) => e.end.i === 7 && e.end.j === 3);
  assert.equal(flier.fall, 0);
});

test('a slide may stop anywhere within reach, around creatures and walls', () => {
  const ends = forcedEnds({ kind: 'slide', n: 2, source: src, target: tgt, world: map({ creatures: { hero: src, other: { i: 5, j: 3 } } }) });
  const keys = new Set(ends.map(key));
  assert.ok(keys.has('6,3'), 'around the creature');
  assert.ok(!keys.has('5,3') && !keys.has('3,3'));
  assert.ok(ends.every((e) => e.path.length <= 2 && !e.stop));
});

test('big creatures: every square they cover must be clear, and distance is between nearest squares', () => {
  assert.equal(gap({ i: 0, j: 0 }, 2, { i: 3, j: 0 }, 1), 2);
  assert.equal(gap({ i: 0, j: 0 }, 2, { i: 2, j: 1 }, 1), 1);
  const big = { i: 4, j: 3, w: 2, id: 'ogre' };
  const ends = forcedEnds({ kind: 'push', n: 2, source: src, target: big, world: map({ creatures: { hero: src, imp: { i: 7, j: 4 } } }) });
  const east = ends.find((e) => e.end.j === 3 && (e.end.i === 6 || e.stop));
  assert.ok(east.stop?.id === 'imp' || east.end.i === 6);
  assert.equal(ends.find((e) => e.stop?.id === 'imp').stop.left, 1);
});

test('stability shortens it unless ignored; a bigger creature\'s melee weapon ability adds 1', () => {
  assert.equal(forcedDistance({ distance: 3, stability: 1 }), 2);
  assert.equal(forcedDistance({ distance: 3, stability: 5 }), 0);
  assert.equal(forcedDistance({ distance: 3, stability: 2, ignoresStability: true }), 3);
  assert.equal(forcedDistance({ distance: 2, meleeWeapon: true, moverSize: { value: 2 }, targetSize: { value: 1, letter: 'M' } }), 3);
  assert.equal(forcedDistance({ distance: 2, meleeWeapon: true, moverSize: { value: 1, letter: 'S' }, targetSize: { value: 1, letter: 'L' } }), 2);
  assert.ok(sizeRank({ value: 1, letter: 'T' }) < sizeRank({ value: 1, letter: 'L' }));
  assert.equal(forcedEnds({ kind: 'push', n: 0, source: src, target: tgt, world: map() }).length, 0);
});
