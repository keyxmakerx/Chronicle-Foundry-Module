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
  COMPANION_MSG, companionIds, companionPlace, isCompanionRequest, mayHandle, sceneGrid,
} from '../scripts/_companions.mjs';
import {
  canRide, dismountPlace, dropTarget, followPlace, footScale, mayMount, mountedPlace, rideableChange, rideChoiceOf, rideReaction, rideRules, RIDER_SCALE, shouldSaveRideRule, sizeRank, touching,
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

test('the table rule from Chronicle lets a same-size mount carry its rider', () => {
  const orrin = { id: 'o', ...at(4, 4), size: { value: 1, letter: 'M' } };
  const goat = { id: 'g', ...at(5, 4), size: { value: 1, letter: 'M' } };
  const same = rideRules(rideChoiceOf({ ride_same_size: true }));
  assert.equal(canRide(orrin, goat, grid).code, 'too_small', 'the book: a mount must be bigger');
  assert.deepEqual(canRide(orrin, goat, grid, same), { ok: true });
  assert.equal(canRide(orrin, { ...goat, size: { value: 1, letter: 'S' } }, grid, same).code, 'too_small', 'a smaller mount still cannot carry');
  assert.equal(canRide({ ...orrin, ...at(1, 1) }, goat, grid, same).code, 'too_far', 'it still has to touch');
  for (const sent of [null, undefined, {}, { ride_same_size: 'yes' }, 'x', { ride_same_size: false }]) {
    assert.equal(rideChoiceOf(sent), 'book', `${JSON.stringify(sent)} from Chronicle reads as the book`);
  }
  for (const kept of [undefined, null, '', 'book', 'SAME', true]) {
    assert.deepEqual(rideRules(kept), { sameSize: false }, `setting ${JSON.stringify(kept)} reads as the book`);
  }
  assert.deepEqual(rideRules('same'), { sameSize: true });
});

test('the rider sits on the mount and follows it by its offset', () => {
  const goat = { id: 'g', ...at(5, 3, 2) };
  const place = mountedPlace(goat, { scaleX: 0.5, scaleY: 0.5 });
  assert.deepEqual(place, {
    x: 500, y: 300, scaleX: 0.5 * RIDER_SCALE, scaleY: 0.5 * RIDER_SCALE,
    flag: { mount: 'g', dx: 0, dy: 0, scaleX: 0.5, scaleY: 0.5 },
  });
  assert.deepEqual(footScale(place.flag), { scaleX: 0.5, scaleY: 0.5 }, 'its own scale comes back on foot');
  assert.deepEqual(footScale(null), { scaleX: 1, scaleY: 1 });
  // Its size changed while it rode: the size now decides, a mirror is kept.
  assert.deepEqual(footScale(place.flag, { value: 1, letter: 'M' }), { scaleX: 1, scaleY: 1 });
  assert.deepEqual(footScale({ scaleX: -1, scaleY: 1 }, { value: 1, letter: 'T' }), { scaleX: -0.5, scaleY: 0.5 });
  assert.ok(RIDER_SCALE < 1);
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
  const g = { id: 'g', x: 500, y: 300, flag: null };
  const o = { id: 'o', x: 500, y: 300, flag: { mount: 'g', dx: 0, dy: 0 } };
  const tokens = [g, o, { id: 't', x: 0, y: 0, flag: null }];
  assert.deepEqual(rideReaction(g, { moved: true, follow: false }, tokens), { dismount: false, riders: ['o'] });
  const walked = { ...o, x: 900 };
  assert.deepEqual(rideReaction(walked, { moved: true, follow: false }, [g, walked]), { dismount: true, riders: [] });
  assert.deepEqual(rideReaction(walked, { moved: true, follow: true }, [g, walked]), { dismount: false, riders: [] });
  assert.deepEqual(rideReaction(g, { moved: false, follow: false }, tokens), { dismount: false, riders: [] });
});

test('rider and mount dragged together: the rider is still in its seat', () => {
  const g = { id: 'g', x: 800, y: 500, flag: null };
  const o = { id: 'o', x: 800, y: 500, flag: { mount: 'g', dx: 0, dy: 0 } };
  assert.equal(rideReaction(o, { moved: true, follow: false }, [g, o]).dismount, false);
});

test('the scene grid reads padding and keeps placing inside the scene', () => {
  const grid = sceneGrid({ size: 100, sceneX: 250, sceneY: 150, sceneWidth: 500, sceneHeight: 300 });
  assert.deepEqual(grid, { size: 100, originX: 250, originY: 150, bounds: { minI: 0, minJ: 0, maxI: 4, maxJ: 2 } });
  // A hero at the right edge: the companion goes left or below, never off the scene.
  const hero = { x: 250 + 400, y: 150, width: 1, height: 1 };
  const spot = companionPlace(hero, { width: 1, height: 1 }, [hero], grid);
  assert.ok(spot.x >= 250 && spot.x <= 250 + 400 && spot.y >= 150 && spot.y <= 150 + 200);
  assert.equal((spot.x - 250) % 100, 0, 'on the grid');
  assert.deepEqual(sceneGrid(undefined, 50).size, 50);
});

test('who may climb onto a mount', () => {
  const player = { ownsRider: true, ownsMount: false, mountHidden: false, mountFriendly: true };
  assert.equal(mayMount(player), true, 'own rider onto a friendly mount');
  assert.equal(mayMount({ ...player, mountFriendly: false, ownsMount: true }), true, 'own rider onto own mount');
  assert.equal(mayMount({ ...player, mountHidden: true }), false, 'hidden mount');
  assert.equal(mayMount({ ...player, mountHidden: true, ownsMount: true }), false, 'hidden even if owned');
  assert.equal(mayMount({ ...player, mountFriendly: false }), false, 'hostile mount');
  assert.equal(mayMount({ ...player, ownsRider: false }), false, 'rider not theirs');
  assert.equal(mayMount({ isGM: true, mountHidden: true }), true, 'a GM always');
});

test('a riding change goes back to Chronicle only from the active GM, and never as an echo', () => {
  assert.equal(shouldSaveRideRule({ activeGM: true, value: 'same', fromChronicle: 'book' }), true);
  assert.equal(shouldSaveRideRule({ activeGM: true, value: 'same' }), true, 'before the first connect it still tries');
  assert.equal(shouldSaveRideRule({ activeGM: true, value: 'same', fromChronicle: 'same' }), false, 'Chronicle sent it');
  assert.equal(shouldSaveRideRule({ activeGM: false, value: 'same', fromChronicle: 'book' }), false, 'other clients stay quiet');
  assert.equal(shouldSaveRideRule({ activeGM: true, value: 'huge', fromChronicle: 'book' }), false);
});

test('a token let go on a marked mount climbs on; near or on an unmarked one, nothing', () => {
  const goat = { id: 'goat', ...at(3, 3, 2), marked: true };
  const brute = { id: 'brute', ...at(0, 5, 2), marked: false };
  const tokens = [goat, brute];
  assert.equal(dropTarget({ id: 'orrin', ...at(3, 3) }, tokens, grid)?.id, 'goat');
  assert.equal(dropTarget({ id: 'orrin', ...at(4, 4) }, tokens, grid)?.id, 'goat');
  assert.equal(dropTarget({ id: 'orrin', ...at(2, 3) }, tokens, grid), null, 'beside the goat is not on it');
  assert.equal(dropTarget({ id: 'orrin', ...at(0, 5) }, tokens, grid), null, 'the brute is not a mount');
  assert.equal(dropTarget({ id: 'goat', ...at(3, 3, 2) }, tokens, grid), null, 'a mount never catches itself');
  assert.equal(dropTarget({ id: 'orrin', ...at(3, 3), elevation: 20 }, tokens, grid), null, 'a flyer passes over');
  assert.equal(dropTarget({ id: 'orrin', ...at(3, 3), level: 'upstairs' }, tokens, grid), null, 'a hero upstairs passes over');
  assert.equal(dropTarget({ id: 'orrin', ...at(3, 3), elevation: 5 }, [{ ...goat, elevation: 5 }], grid)?.id, 'goat');
});

test("the mount flag follows the page's rideable mark", () => {
  const scope = 'chronicle-sync';
  assert.deepEqual(rideableChange({ rideable: true }, undefined, scope), { 'flags.chronicle-sync.rideable': true });
  assert.deepEqual(rideableChange({ rideable: true }, true, scope), {});
  assert.deepEqual(rideableChange({}, undefined, scope), {});
  assert.deepEqual(rideableChange(null, undefined, scope), {});
  assert.deepEqual(Object.keys(rideableChange({}, true, scope)), ['flags.chronicle-sync.-=rideable']);
});
