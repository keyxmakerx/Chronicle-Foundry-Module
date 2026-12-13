#!/usr/bin/env node
/** What a player's push names and what Chronicle holds back (scripts/_player-picks-held.mjs). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { actingMemberOf, heldKeysOf, describeHeld, HeldNotices, heldPlayerMessage, acceptsHeldMessage, PICKS_HELD_MESSAGE, PlayerHeldPacer } from '../scripts/_player-picks-held.mjs';

const mappings = { m1: 'fp1', m2: 'fp2' };
const memberFor = (id) => Object.entries(mappings).find(([, f]) => f === id)?.[0] ?? null;

test('a player burst is made for the member the player is matched to', () => {
  assert.equal(actingMemberOf(new Set(['fp2']), memberFor), 'm2');
});

test('a GM-only burst, or an unmatched player, names nobody', () => {
  assert.equal(actingMemberOf(undefined, memberFor), null);
  assert.equal(actingMemberOf(new Set(), memberFor), null);
  assert.equal(actingMemberOf(new Set(['stranger']), memberFor), null);
});

test('held keys are read from the answer, in key order', () => {
  const held = heldKeysOf({ status: 'ok', held: [{ key: 'kit', reason: 'b' }, { key: 'class', reason: 'a' }, { nope: 1 }, null] });
  assert.deepEqual(held, [{ key: 'class', reason: 'a' }, { key: 'kit', reason: 'b' }]);
});

test('an older Chronicle, or an answer with nothing held, holds nothing', () => {
  for (const answer of [undefined, null, {}, { status: 'ok' }, { held: 'x' }, { held: [] }]) {
    assert.deepEqual(heldKeysOf(answer), []);
  }
});

test('the GM reads Chronicle\'s own reasons', () => {
  assert.equal(
    describeHeld([{ key: 'class', reason: '"Wizard" is not on the class list' }, { key: 'kit', reason: '' }]),
    '"Wizard" is not on the class list; "kit" can\'t be changed here',
  );
});

test('the same refusal is told once per actor; a different one, or a clean push then the same again, is told', () => {
  const n = new HeldNotices();
  const a = [{ key: 'class', reason: 'x' }];
  assert.equal(n.shouldTell('act1', a), true);
  assert.equal(n.shouldTell('act1', a), false);
  assert.equal(n.shouldTell('act2', a), true);
  assert.equal(n.shouldTell('act1', [{ key: 'class', reason: 'y' }]), true);
  assert.equal(n.shouldTell('act1', []), false);
  assert.equal(n.shouldTell('act1', [{ key: 'class', reason: 'y' }]), true);
});

test('the keys recorded as held for an actor are remembered until a clean push clears them', () => {
  const n = new HeldNotices();
  assert.deepEqual([...n.heldKeys('act1')], []);
  n.shouldTell('act1', [{ key: 'class', reason: 'x' }, { key: 'kit', reason: 'y' }]);
  assert.deepEqual([...n.heldKeys('act1')].sort(), ['class', 'kit']);
  assert.deepEqual([...n.heldKeys('act2')], [], 'another actor is untouched');
  n.shouldTell('act1', [{ key: 'class', reason: 'x' }]);
  assert.deepEqual([...n.heldKeys('act1')], ['class'], 'a told-again answer replaces the earlier keys');
  n.shouldTell('act1', []);
  assert.deepEqual([...n.heldKeys('act1')], []);
});

const overBudget = [{ key: 'ancestry_choices_json', reason: 'those choices cost 4 points; Devil has 3' }];
const gms = new Set(['gm1']);
const isGM = (id) => gms.has(id);

test('the players behind a held change get a message naming the actor and the reason', () => {
  const msg = heldPlayerMessage({ actorName: 'Peistos', held: overBudget, players: new Set(['fp1', 'gm1']), isGM });
  assert.deepEqual(msg, {
    type: PICKS_HELD_MESSAGE,
    actor: 'Peistos',
    reasons: 'those choices cost 4 points; Devil has 3',
    toUserIds: ['fp1'],
  });
});

test('nothing held, a GM-only burst, or no players, sends no message', () => {
  assert.equal(heldPlayerMessage({ actorName: 'P', held: [], players: new Set(['fp1']), isGM }), null);
  assert.equal(heldPlayerMessage({ actorName: 'P', held: overBudget, players: new Set(['gm1']), isGM }), null);
  assert.equal(heldPlayerMessage({ actorName: 'P', held: overBudget, players: undefined, isGM }), null);
});

test('a player shows the message only from a GM, only when it is addressed to them', () => {
  const msg = heldPlayerMessage({ actorName: 'Peistos', held: overBudget, players: ['fp1'], isGM });
  assert.equal(acceptsHeldMessage(msg, true, 'fp1'), true);
  assert.equal(acceptsHeldMessage(msg, false, 'fp1'), false, 'a player cannot fake one');
  assert.equal(acceptsHeldMessage(msg, true, 'fp2'), false, 'another player does not see it');
  assert.equal(acceptsHeldMessage({ ...msg, type: 'other' }, true, 'fp1'), false);
  assert.equal(acceptsHeldMessage({ ...msg, reasons: '' }, true, 'fp1'), false);
  assert.equal(acceptsHeldMessage({ ...msg, reasons: 'x'.repeat(601) }, true, 'fp1'), false);
  assert.equal(acceptsHeldMessage({ ...msg, toUserIds: 'fp1' }, true, 'fp1'), false);
});

test('a long reason is cut to what a player will accept', () => {
  const long = [{ key: 'k', reason: 'y'.repeat(900) }];
  const msg = heldPlayerMessage({ actorName: 'P', held: long, players: ['fp1'], isGM });
  assert.equal(msg.reasons.length, 600);
  assert.equal(acceptsHeldMessage(msg, true, 'fp1'), true);
});

test('a player hears the same refusal again when they try again later, but once per burst', () => {
  let now = 0;
  const pacer = new PlayerHeldPacer({ gapMs: 30000, now: () => now });
  assert.deepEqual(pacer.due('a1', overBudget, ['fp1']), ['fp1']);
  now = 5000;
  assert.deepEqual(pacer.due('a1', overBudget, ['fp1']), [], 'same burst: not repeated');
  assert.deepEqual(pacer.due('a1', overBudget, ['fp2']), ['fp2'], 'another player still hears it');
  assert.deepEqual(pacer.due('a2', overBudget, ['fp1']), ['fp1'], 'another hero still says it');
  const other = [{ key: 'kit', reason: 'not on the list' }];
  assert.deepEqual(pacer.due('a1', other, ['fp1']), ['fp1'], 'a different refusal still says it');
  now = 31000;
  assert.deepEqual(pacer.due('a1', overBudget, ['fp1']), ['fp1'], 'trying again later says it again');
});
