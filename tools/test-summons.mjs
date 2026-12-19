#!/usr/bin/env node
/**
 * A summoner's minions ride on its unit and never take a turn of their own
 * (scripts/_summons.mjs): who counts as a summoner's minion, that they are
 * left out of turn entries and pick order, that they follow the summoner's
 * side, that a summons whose summoner is not in the fight keeps its old
 * behaviour, the strip's open rule and the tokens asked about at the end.
 *
 * Run: `node --test tools/test-summons.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  minionCount, minionOwners, minionRow, splitMinions, stripOpen, stripStamp, summonedTokens, summonerActorId,
  summonerOfActor, visibleMinions,
} from '../scripts/_summons.mjs';
import { entryOf, pickSide, sideQueue, upcoming } from '../scripts/_fight-turns.mjs';

const from = (id, item = 'i1') => ({ flags: { 'draw-steel': { summonSource: `Actor.${id}.Item.${item}` } } });
const actor = (id, extra = {}) => ({ id, name: id, ...extra });
const member = (id, a, extra = {}) => ({ id, name: a.name ?? a.id, img: `${a.id}.webp`, actor: a, ...extra });
const solo = (id, a, side, extra = {}) => ({
  id, kind: 'combatant', members: [member(`m-${id}`, a)], lead: member(`m-${id}`, a), side, left: 1, max: 1, hidden: false, down: false, ...extra,
});
const squad = (id, actors, side, doc = {}) => {
  const members = actors.map((a, i) => member(`${id}-${i}`, a, { tokenId: `t${id}${i}`, sceneId: 's1' }));
  return { id, kind: 'group', doc: { name: 'Skeletons', type: 'squad', ...doc }, members, lead: members[0], side, left: 1, max: 1, hidden: false, down: false };
};

test('the summoner is read from the ability item uuid', () => {
  assert.equal(summonerActorId('Actor.abc123.Item.xyz789'), 'abc123');
  assert.equal(summonerActorId('Scene.s1.Token.t1.Actor.abc123.Item.xyz789'), 'abc123');
  assert.equal(summonerOfActor(from('abc123')), 'abc123');
});

test('anything that is not an ability item names no summoner', () => {
  assert.equal(summonerActorId('Actor.abc123'), null);
  assert.equal(summonerActorId('Compendium.draw-steel.heroes.Actor.abc123.Item.xyz'), null);
  assert.equal(summonerActorId(''), null);
  assert.equal(summonerActorId(undefined), null);
  assert.equal(summonerOfActor(actor('a')), null);
});

const tyne = actor('tyne');
const hero = solo('u-tyne', tyne, 'heroes');
const boss = solo('u-boss', actor('boss'), 'foes');

test('a squad summoned by someone in the fight is not a turn unit and stands with them', () => {
  const sq = squad('g1', [actor('sk1', from('tyne')), actor('sk2', from('tyne'))], 'foes');
  const turns = splitMinions([hero, boss, sq]);
  assert.deepEqual(turns.map((u) => u.id), ['u-tyne', 'u-boss']);
  assert.equal(turns[0].minions.length, 1);
  assert.equal(turns[0].minions[0].name, 'Skeletons');
  assert.equal(turns[0].minions[0].total, 2);
  assert.deepEqual(turns[1].minions, []);
  // Whatever side the squad's own token has, it rides with the summoner's side.
  assert.equal(turns[0].side, 'heroes');
});

test('loose summoned combatants ride along too', () => {
  const turns = splitMinions([hero, solo('u-sk', actor('sk', from('tyne')), 'foes')]);
  assert.deepEqual(turns.map((u) => u.id), ['u-tyne']);
  assert.equal(turns[0].minions.length, 1);
});

test('minions are never in turn entries or pick order', () => {
  const sq = squad('g1', [actor('sk1', from('tyne'))], 'foes');
  const turns = splitMinions([hero, boss, sq]);
  const entries = turns.map(entryOf).filter(Boolean);
  assert.deepEqual(entries.map((e) => e.id), ['u-tyne', 'u-boss']);
  const fight = { first: 'heroes', order: { heroes: [], foes: [] }, hands: [], taken: [], extra: [] };
  assert.equal(pickSide(entries, fight), 'heroes');
  assert.deepEqual(upcoming(entries, fight), ['u-tyne', 'u-boss']);
  assert.deepEqual(sideQueue(entries, fight, 'foes'), ['u-boss']);
});

test('a summons whose summoner is not in the fight keeps its own turn', () => {
  const sq = squad('g1', [actor('sk1', from('gone'))], 'foes');
  const turns = splitMinions([hero, sq]);
  assert.deepEqual(turns.map((u) => u.id), ['u-tyne', 'g1']);
  assert.equal(turns[1].side, 'foes');
  assert.deepEqual(turns[0].minions, []);
});

test('a squad mixing summoners, or minions with others, is left as it is', () => {
  const two = squad('g1', [actor('a', from('tyne')), actor('b', from('boss'))], 'foes');
  const mixed = squad('g2', [actor('c', from('tyne')), actor('d')], 'foes');
  const turns = splitMinions([hero, boss, two, mixed]);
  assert.deepEqual(turns.map((u) => u.id), ['u-tyne', 'u-boss', 'g1', 'g2']);
});

test('a summoner in a group with its companion still collects them', () => {
  const pair = squad('g-hero', [tyne, actor('wolf')], 'heroes', { type: 'base', name: 'Tyne and wolf' });
  const turns = splitMinions([pair, squad('g1', [actor('sk', from('tyne'))], 'foes')]);
  assert.deepEqual(turns.map((u) => u.id), ['g-hero']);
  assert.equal(turns[0].minions.length, 1);
});

test('minions of a minion go up to the first summoner; a loop of summoners keeps its turns', () => {
  const sk = solo('u-sk', actor('sk', from('tyne')), 'foes');
  const imp = solo('u-imp', actor('imp', from('sk')), 'foes');
  assert.deepEqual([...minionOwners([hero, sk, imp])], [['u-sk', 'u-tyne'], ['u-imp', 'u-tyne']]);
  const a = solo('u-a', actor('a', from('b')), 'foes');
  const b = solo('u-b', actor('b', from('a')), 'foes');
  assert.equal(minionOwners([a, b]).size, 0);
  assert.equal(minionOwners([solo('u-self', actor('x', from('x')), 'foes')]).size, 0);
});

test('a row says how many stand and takes a squad\'s pooled Stamina', () => {
  const sq = squad('g1', [actor('a'), actor('b'), actor('c')], 'foes', { system: { staminaValue: 4, staminaMax: 6 } });
  sq.members[2].defeated = true;
  const row = minionRow(sq);
  assert.deepEqual([row.total, row.standing, row.squad], [3, 2, true]);
  assert.deepEqual(row.stamina, { value: 4, max: 6 });
  assert.equal(row.members[0].tokenId, 'tg10');
});

test('loose minions add up their own Stamina; none known gives none', () => {
  const sys = (value, max) => ({ system: { stamina: { value, max } } });
  const row = minionRow(squad('g1', [actor('a', sys(3, 5)), actor('b', sys(2, 5))], 'foes', { type: 'base' }));
  assert.deepEqual(row.stamina, { value: 5, max: 10 });
  assert.equal(minionRow(squad('g2', [actor('a')], 'foes', { type: 'base' })).stamina, null);
});

test('players do not count hidden minions; a squad with nobody standing is left off', () => {
  const sq = squad('g1', [actor('a'), actor('b'), actor('c')], 'foes');
  sq.members[1].hidden = true;
  sq.members[2].defeated = true;
  const rows = [minionRow(sq)];
  assert.equal(minionCount(visibleMinions(rows, false)), 1);
  assert.equal(minionCount(visibleMinions(rows, true)), 2);
  sq.members[0].defeated = true;
  assert.deepEqual(visibleMinions([minionRow(sq)], false), []);
});

test('the strip opens on the summoner\'s turn and a click holds until its next turn starts', () => {
  const stamp = stripStamp(2, ['a', 'b', 'a'], 'a');
  assert.equal(stamp, '2:2');
  assert.equal(stripOpen({ acting: true, pin: null, stamp }), true);
  assert.equal(stripOpen({ acting: false, pin: null, stamp }), false);
  assert.equal(stripOpen({ acting: true, pin: { open: false, stamp }, stamp }), false);
  assert.equal(stripOpen({ acting: false, pin: { open: true, stamp }, stamp }), true);
  // Pointing at a minion opens it, and a click's hold still wins.
  assert.equal(stripOpen({ acting: false, pin: null, stamp, peek: true }), true);
  assert.equal(stripOpen({ acting: false, pin: { open: false, stamp }, stamp, peek: true }), false);
  // The summoner's next turn starts: the click no longer holds.
  const next = stripStamp(2, ['a', 'b', 'a', 'a'], 'a');
  assert.equal(stripOpen({ acting: true, pin: { open: false, stamp }, stamp: next }), true);
  assert.notEqual(stripStamp(3, [], 'a'), stamp);
});

test('the end-of-fight question lists only tokens left by summoners who were in it', () => {
  const tok = (id, a) => ({ id, name: id, actor: a });
  const left = summonedTokens([
    tok('t1', actor('sk1', from('tyne'))),
    tok('t2', actor('sk2', from('stranger'))),
    tok('t3', actor('tyne')),
    tok('t4', actor('self', from('self'))),
    { id: 't5', name: 'empty', actor: null },
  ], ['tyne', 'self']);
  assert.deepEqual(left.map((x) => x.id), ['t1']);
});
