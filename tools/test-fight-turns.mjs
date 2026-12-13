#!/usr/bin/env node
/**
 * Who goes when in a Draw Steel fight: sides alternate picks from the side
 * that went first, a side with nobody left hands the rest over, raised hands
 * jump the queue, and turns taken out of order are not picks.
 *
 * Run: `node --test tools/test-fight-turns.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  afterStart, armedNow, interjects, moveInOrder, newRound, nextUp, normalFight, pickSide,
  roundOver, sideOf, sideQueue, toggleHand, upcoming,
} from '../scripts/_fight-turns.mjs';

const e = (id, side, left = 1, max = 1) => ({ id, side, left, max });
const party = () => [e('tyne', 'heroes'), e('orrin', 'heroes'), e('jade', 'heroes'), e('A', 'foes'), e('B', 'foes')];

test('sides: heroes and friendly player-owned things stand with the heroes', () => {
  assert.equal(sideOf({ type: 'hero' }), 'heroes');
  assert.equal(sideOf({ type: 'npc', friendly: true, playerOwned: true }), 'heroes');
  assert.equal(sideOf({ type: 'npc', friendly: true, playerOwned: false }), 'foes');
  assert.equal(sideOf({ type: 'npc' }), 'foes');
});

test('nobody picks before the first side is known', () => {
  assert.equal(pickSide(party(), {}), null);
  assert.equal(nextUp(party(), {}), null);
  assert.deepEqual(upcoming(party(), {}), []);
});

test('picks alternate from the side that went first', () => {
  const list = party();
  const fight = { first: 'heroes' };
  assert.equal(pickSide(list, fight), 'heroes');
  list[0].left = 0;
  assert.equal(pickSide(list, fight), 'foes');
  list[3].left = 0;
  assert.equal(pickSide(list, fight), 'heroes');
});

test('a side with nobody left hands the rest of the picks over', () => {
  const list = party();
  list[3].left = 0; list[4].left = 0; list[0].left = 0;
  assert.equal(pickSide(list, { first: 'foes' }), 'heroes');
});

test('the round is over when nobody has a turn left', () => {
  const list = party().map((x) => ({ ...x, left: 0 }));
  assert.ok(roundOver(list));
  assert.equal(pickSide(list, { first: 'heroes' }), null);
});

test("the heroes' agreed order decides who goes, and raised hands jump ahead", () => {
  const list = party();
  const fight = { first: 'heroes', order: { heroes: ['orrin', 'tyne', 'jade'] } };
  assert.equal(nextUp(list, fight), 'orrin');
  assert.equal(nextUp(list, { ...fight, hands: ['jade'] }), 'jade');
  assert.deepEqual(sideQueue(list, { ...fight, hands: ['jade', 'tyne'] }, 'heroes'), ['jade', 'tyne', 'orrin']);
});

test('anyone missing from the agreed order comes after it', () => {
  assert.deepEqual(sideQueue(party(), { order: { heroes: ['jade'] } }, 'heroes'), ['jade', 'tyne', 'orrin']);
});

test('the rest of the round alternates, then the side with turns left finishes', () => {
  const fight = { first: 'heroes', order: { heroes: ['tyne', 'orrin', 'jade'], foes: ['A', 'B'] } };
  assert.deepEqual(upcoming(party(), fight), ['tyne', 'A', 'orrin', 'B', 'jade']);
});

test('a solo with two turns shows twice', () => {
  const list = [e('tyne', 'heroes'), e('orrin', 'heroes'), e('lich', 'foes', 2, 2)];
  assert.deepEqual(upcoming(list, { first: 'foes' }), ['lich', 'tyne', 'lich', 'orrin']);
});

test('a turn taken out of order is not a pick', () => {
  const list = party();
  let fight = { first: 'heroes' };
  list[0].left = 0; fight = afterStart(fight, 'tyne');
  assert.equal(pickSide(list, fight), 'foes');
  // Jade goes straight after Tyne with an ability: still the Director's pick.
  list[2].left = 0; fight = afterStart(fight, 'jade', { outOfTurn: true });
  assert.equal(pickSide(list, fight), 'foes');
});

test('starting a turn lowers the hand and clears what was set ahead for them', () => {
  const f = afterStart({ hands: ['jade', 'tyne'], armed: { id: 'jade', after: 'tyne' } }, 'jade');
  assert.deepEqual(f.hands, ['tyne']);
  assert.equal(f.armed, null);
  assert.deepEqual(f.taken, ['jade']);
});

test('a new round clears hands, the log and anything set ahead, and keeps the order', () => {
  const f = newRound({ first: 'foes', order: { heroes: ['jade'] }, hands: ['tyne'], taken: ['tyne'], extra: ['tyne'], armed: { id: 'jade', after: 'tyne' } });
  assert.deepEqual([f.first, f.order.heroes, f.hands, f.taken, f.extra, f.armed], ['foes', ['jade'], [], [], [], null]);
});

test('moving in the order and raising hands', () => {
  assert.deepEqual(moveInOrder(['a', 'b', 'c'], 'c', 'a'), ['c', 'a', 'b']);
  assert.deepEqual(moveInOrder(['a', 'b', 'c'], 'a', null), ['b', 'c', 'a']);
  assert.deepEqual(toggleHand(['a'], 'b'), ['a', 'b']);
  assert.deepEqual(toggleHand(['a', 'b'], 'a'), ['b']);
});

test('only an ability that triggers on a turn ending lets its owner go out of order', () => {
  assert.ok(interjects({ type: 'freeTriggered', trigger: 'Another hero ends their turn.' }));
  assert.ok(interjects({ type: 'triggered', trigger: 'An ally ends its turn adjacent to you.' }));
  assert.ok(!interjects({ type: 'triggered', trigger: 'A creature targets you with a strike.' }));
  assert.ok(!interjects({ type: 'main', trigger: 'Another hero ends their turn.' }));
});

test('set ahead fires only after the named creature, and only with a turn left', () => {
  const list = party();
  const fight = { armed: { id: 'jade', after: 'tyne' } };
  assert.equal(armedNow(list, fight, 'tyne'), 'jade');
  assert.equal(armedNow(list, fight, 'orrin'), null);
  list[2].left = 0;
  assert.equal(armedNow(list, fight, 'tyne'), null);
});

test('a stored record with junk in it is made safe', () => {
  const f = normalFight({ first: 'villains', order: { heroes: ['a', 3, null] }, hands: 'x', armed: { id: 1 } });
  assert.deepEqual(f, { first: null, order: { heroes: ['a'], foes: [] }, hands: [], taken: [], extra: [], armed: null, practice: false });
});

test('the ribbon shows turns taken, the one now, then the rest', async () => {
  const { ribbonOrder } = await import('../scripts/_fight-turns.mjs');
  const list = party();
  list[0].left = 0; list[3].left = 0;
  const fight = { first: 'heroes', taken: ['tyne', 'A'], order: { heroes: ['tyne', 'orrin', 'jade'] } };
  assert.deepEqual(ribbonOrder(list, fight, 'A'), [
    { id: 'tyne', when: 'done' }, { id: 'A', when: 'now' },
    { id: 'orrin', when: 'next' }, { id: 'B', when: 'later' }, { id: 'jade', when: 'later' },
  ]);
});

test('a unit that is all down keeps the turns it took and has none left', async () => {
  const { entryOf, pickSide: side } = await import('../scripts/_fight-turns.mjs');
  assert.equal(entryOf({ id: 'x', side: 'foes', left: 1, max: 1, hidden: true }), null);
  assert.deepEqual(entryOf({ id: 'A', side: 'foes', left: 0, max: 1, down: true }), { id: 'A', side: 'foes', left: 0, max: 1 });
  assert.deepEqual(entryOf({ id: 'B', side: 'foes', left: 1, max: 1, down: true }), { id: 'B', side: 'foes', left: 0, max: 0 });
  // Heroes first, a hero went, the foe that went has since died: still the heroes' pick.
  const list = [e('tyne', 'heroes', 0), e('orrin', 'heroes'), entryOf({ id: 'A', side: 'foes', left: 0, max: 1, down: true }), e('B', 'foes', 1)];
  assert.equal(side(list, { first: 'heroes' }), 'heroes');
});

test('a player starts only their own hero, on the heroes\' pick or with Go next', async () => {
  const { playerMayStart } = await import('../scripts/_fight-turns.mjs');
  const base = { owns: true, side: 'heroes', left: 1, someoneActing: false, pick: 'heroes', canGoNext: false };
  assert.equal(playerMayStart(base), 'pick');
  assert.equal(playerMayStart({ ...base, owns: false }), false);
  assert.equal(playerMayStart({ ...base, side: 'foes' }), false);
  assert.equal(playerMayStart({ ...base, left: 0 }), false);
  assert.equal(playerMayStart({ ...base, someoneActing: true }), false);
  assert.equal(playerMayStart({ ...base, pick: 'foes' }), false);
  assert.equal(playerMayStart({ ...base, pick: 'foes', canGoNext: true }), 'out');
});

test('only the Director can call a turn out of order', async () => {
  const { outOfTurnFor } = await import('../scripts/_fight-turns.mjs');
  assert.equal(outOfTurnFor('pick', false, true), false, 'a player cannot make a pick not count');
  assert.equal(outOfTurnFor('out', false, false), true);
  assert.equal(outOfTurnFor(true, true, true), true);
  assert.equal(outOfTurnFor(true, true, false), false);
});

test('set ahead needs the ability and a different hero who still has a turn', async () => {
  const { mayArm } = await import('../scripts/_fight-turns.mjs');
  const me = { id: 'jade', owns: true, side: 'heroes', hasAbility: true };
  const tyne = { id: 'tyne', side: 'heroes', left: 1 };
  assert.equal(mayArm(me, tyne), true);
  assert.equal(mayArm({ ...me, hasAbility: false }, tyne), false);
  assert.equal(mayArm({ ...me, owns: false }, tyne), false);
  assert.equal(mayArm(me, { ...tyne, left: 0 }), false);
  assert.equal(mayArm(me, { ...tyne, id: 'jade' }), false);
  assert.equal(mayArm(me, { ...tyne, side: 'foes' }), false);
  assert.equal(mayArm(me, null), false);
});
