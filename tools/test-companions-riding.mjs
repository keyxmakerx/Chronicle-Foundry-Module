#!/usr/bin/env node
/**
 * Companions and riding (scripts/_companions.mjs, scripts/_riding.mjs):
 * whose companion an actor is, who may bring one out, where it lands, and
 * the riding rules (size, touching, follow, climbing down).
 *
 * Run: `node --test tools/test-companions-riding.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COMPANION_MSG, companionIds, companionPlace, isCompanionRequest, mayHandle,
} from '../scripts/_companions.mjs';
import {
  canRide, dismountPlace, followPlace, mountedPlace, rideReaction, sizeRank, touching,
} from '../scripts/_riding.mjs';

const grid = { size: 100, originX: 0, originY: 0 };
const at = (i, j, w = 1, extra = {}) => ({ x: i * 100, y: j * 100, width: w, height: w, ...extra });

test('a companion is a creature owned by the player whose character is the hero', () => {
  const ids = companionIds({
    heroActorId: 'hero1',
    actors: [
      { id: 'pet', creature: true, owner: 'chr-orrin' },
      { id: 'other', creature: true, owner: 'chr-tyne' },
      { id: 'npc', creature: false, owner: 'chr-orrin' },
      { id: 'loose', creature: true, owner: null },
      { id: 'unmapped', creature: true, owner: 'chr-nobody' },
    ],
    mappings: { 'chr-orrin': 'u1', 'chr-tyne': 'u2' },
    users: [{ id: 'u1', characterId: 'hero1' }, { id: 'u2', characterId: 'hero2' }],
  });
  assert.deepEqual(ids, ['pet']);
  assert.deepEqual(companionIds({ heroActorId: '', actors: [{ id: 'a', creature: true, owner: 'x' }] }), []);
});

test('only a GM, or a player owning both hero and companion, may bring one out', () => {
  assert.equal(mayHandle({ senderIsGM: true, isCompanion: true }), true);
  assert.equal(mayHandle({ ownsHero: true, ownsCompanion: true, isCompanion: true }), true);
  assert.equal(mayHandle({ ownsHero: true, ownsCompanion: false, isCompanion: true }), false);
  assert.equal(mayHandle({ ownsHero: false, ownsCompanion: true, isCompanion: true }), false);
  assert.equal(mayHandle({ senderIsGM: true, isCompanion: false }), false, 'not a companion of this hero');
});

test('a request names a scene, a hero token and an actor by Foundry id', () => {
  const ok = { type: COMPANION_MSG.BRING, sceneId: 'a'.repeat(16), heroTokenId: 'b'.repeat(16), actorId: 'c'.repeat(16) };
  assert.equal(isCompanionRequest(ok), true);
  assert.equal(isCompanionRequest({ ...ok, type: 'other' }), false);
  assert.equal(isCompanionRequest({ ...ok, actorId: '../x' }), false);
  assert.equal(isCompanionRequest(null), false);
});

test('the companion lands in the nearest free square, right of the hero first', () => {
  assert.deepEqual(companionPlace(at(3, 3), { width: 1, height: 1 }, [at(3, 3)], grid), { x: 400, y: 300 });
  const blocked = [at(3, 3), at(4, 3)];
  const spot = companionPlace(at(3, 3), { width: 1, height: 1 }, blocked, grid);
  assert.ok(spot && !(spot.x === 400 && spot.y === 300) && !(spot.x === 300 && spot.y === 300));
  assert.ok(Math.abs(spot.x / 100 - 4) <= 1 && Math.abs(spot.y / 100 - 3) <= 1, 'still beside the hero');
});

test('sizes compare Tiny < Small < Medium < Large < 2 < 3', () => {
  const r = (value, letter) => sizeRank({ value, letter });
  assert.ok(r(1, 'T') < r(1, 'S') && r(1, 'S') < r(1, 'M') && r(1, 'M') < r(1, 'L'));
  assert.ok(r(1, 'L') < r(2) && r(2) < r(3));
  assert.equal(r(1), r(1, 'M'), 'no letter reads as Medium');
  assert.equal(sizeRank(undefined), null);
});

test('a rider climbs onto a bigger mount it touches', () => {
  const orrin = { id: 'o', ...at(4, 4), size: { value: 1, letter: 'M' } };
  const goat = { id: 'g', ...at(5, 3, 2), size: { value: 2 } };
  assert.equal(touching(orrin, goat, grid), true);
  assert.deepEqual(canRide(orrin, goat, grid), { ok: true });
  assert.equal(canRide(goat, orrin, grid).code, 'too_small');
  assert.equal(canRide(orrin, { ...goat, size: { value: 1, letter: 'M' } }, grid).code, 'too_small', 'same size cannot carry');
  assert.equal(canRide({ ...orrin, ...at(1, 1) }, goat, grid).code, 'too_far');
  assert.equal(canRide(orrin, orrin, grid).code, 'same');
  assert.equal(canRide({ ...orrin, riding: 'x' }, goat, grid).code, 'riding');
  assert.equal(canRide(orrin, { ...goat, riding: 'x' }, grid).code, 'mount_riding');
  assert.equal(canRide({ ...orrin, size: null }, goat, grid).code, 'no_size');
});

test('the rider sits on the mount and follows it by its offset', () => {
  const goat = { id: 'g', ...at(5, 3, 2) };
  const place = mountedPlace(goat);
  assert.deepEqual(place, { x: 500, y: 300, flag: { mount: 'g', dx: 0, dy: 0 } });
  assert.deepEqual(followPlace({ x: 800, y: 500 }, place.flag), { x: 800, y: 500 });
  assert.deepEqual(followPlace({ x: 800, y: 500 }, { mount: 'g', dx: 100, dy: 0 }), { x: 900, y: 500 });
});

test('climbing down lands beside the mount, never on it', () => {
  const goat = { id: 'g', ...at(5, 3, 2) };
  const rider = { id: 'o', ...at(5, 3) };
  const spot = dismountPlace(goat, rider, [goat, rider], grid);
  assert.ok(spot);
  const i = spot.x / 100;
  const j = spot.y / 100;
  assert.ok(!(i >= 5 && i <= 6 && j >= 3 && j <= 4), 'not under the mount');
  assert.ok(i >= 4 && i <= 7 && j >= 2 && j <= 5, 'touching the mount');
});

test('a mount moving carries its riders; a rider moving alone climbs down', () => {
  const tokens = [{ id: 'g', flag: null }, { id: 'o', flag: { mount: 'g' } }, { id: 't', flag: null }];
  assert.deepEqual(rideReaction({ id: 'g', flag: null }, { moved: true, follow: false }, tokens), { dismount: false, riders: ['o'] });
  assert.deepEqual(rideReaction({ id: 'o', flag: { mount: 'g' } }, { moved: true, follow: false }, tokens), { dismount: true, riders: [] });
  assert.deepEqual(rideReaction({ id: 'o', flag: { mount: 'g' } }, { moved: true, follow: true }, tokens), { dismount: false, riders: [] });
  assert.deepEqual(rideReaction({ id: 'g', flag: null }, { moved: false, follow: false }, tokens), { dismount: false, riders: [] });
});
