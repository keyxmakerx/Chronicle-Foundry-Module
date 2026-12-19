#!/usr/bin/env node
/**
 * The summoner's turn mark on the map and the point-at-a-minion choice
 * (scripts/_minion-marks.mjs): which token ids carry the mark, who a pointed-at
 * token belongs to, and that the ring settles and never loops.
 *
 * Run: `node --test tools/test-minion-marks.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { actingMarks, minionPointedAt, ringLook, SWELL_MS } from '../scripts/_minion-marks.mjs';

const mem = (tokenId, extra = {}) => ({ id: `m-${tokenId}`, tokenId, sceneId: 's1', defeated: false, hidden: false, ...extra });
const row = (id, members) => ({ id, name: id, squad: true, total: members.length, standing: members.filter((m) => !m.defeated).length, stamina: null, members });
const summoner = (id, tokenId, minions = [], extra = {}) => ({ id, members: [mem(tokenId, extra)], minions });
const units = [
  summoner('u1', 'tS', [row('g1', [mem('tA'), mem('tB', { defeated: true }), mem('tC', { hidden: true })])]),
  summoner('u2', 'tOther', [row('g2', [mem('tZ')])]),
  summoner('u3', 'tLone'),
];

test('the acting summoner and its standing minions are marked, nobody else', () => {
  assert.deepEqual([...actingMarks(units, 'u1', 's1', true)].sort(), ['tA', 'tC', 'tS']);
});

test('a hidden minion is not marked for a player', () => {
  assert.deepEqual([...actingMarks(units, 'u1', 's1', false)].sort(), ['tA', 'tS']);
});

test('a hidden summoner is not marked for a player', () => {
  const u = [summoner('u1', 'tS', [row('g1', [mem('tA')])], { hidden: true })];
  assert.deepEqual([...actingMarks(u, 'u1', 's1', false)], ['tA']);
  assert.deepEqual([...actingMarks(u, 'u1', 's1', true)].sort(), ['tA', 'tS']);
});

test('a summoner with no minion standing, no acting unit and another scene mark nothing', () => {
  assert.equal(actingMarks(units, 'u3', 's1', true).size, 0);
  assert.equal(actingMarks(units, null, 's1', true).size, 0);
  assert.equal(actingMarks(units, 'nope', 's1', true).size, 0);
  assert.equal(actingMarks(units, 'u1', 's2', true).size, 0);
  const down = [summoner('u1', 'tS', [row('g1', [mem('tA', { defeated: true })])])];
  assert.equal(actingMarks(down, 'u1', 's1', true).size, 0);
});

test('a standing minion on another scene is left off', () => {
  const u = [summoner('u1', 'tS', [row('g1', [mem('tA'), mem('tFar', { sceneId: 's2' })])])];
  assert.deepEqual([...actingMarks(u, 'u1', 's1', true)].sort(), ['tA', 'tS']);
});

test('pointing at a minion names its summoner; a summoner, a downed or an unseen minion names none', () => {
  assert.deepEqual(minionPointedAt(units, 'tA', false), { unitId: 'u1', tokenId: 'tA' });
  assert.deepEqual(minionPointedAt(units, 'tZ', true), { unitId: 'u2', tokenId: 'tZ' });
  assert.equal(minionPointedAt(units, 'tS', true), null);
  assert.equal(minionPointedAt(units, 'tB', true), null);
  assert.equal(minionPointedAt(units, 'tC', false), null);
  assert.equal(minionPointedAt(units, '', true), null);
  assert.equal(minionPointedAt(units, 'tC', true)?.unitId, 'u1');
});

test('Full swells once and then rests; the answer stops changing', () => {
  const start = ringLook('full', 0, false);
  const crest = ringLook('full', SWELL_MS * 0.4, false);
  const rest = ringLook('full', SWELL_MS, false);
  assert.ok(crest.width > rest.width && crest.grow > 0 && rest.grow === 0);
  assert.ok(start.alpha < rest.alpha || start.alpha <= crest.alpha);
  assert.equal(rest.done, true);
  assert.deepEqual(ringLook('full', SWELL_MS * 5, false), rest);
});

test('Calm only fades in and Off is steady at once', () => {
  assert.equal(ringLook('calm', 50, false).grow, 0);
  assert.equal(ringLook('calm', 50, false).width, ringLook('calm', 9999, false).width);
  assert.ok(ringLook('calm', 0, false).alpha < ringLook('calm', 9999, false).alpha);
  const off = ringLook('off', 0, false);
  assert.equal(off.done, true);
  assert.equal(off.grow, 0);
  assert.deepEqual(off, ringLook('off', 9999, false));
});

test('a pointed-at ring is stronger than the acting one at rest', () => {
  for (const m of ['full', 'calm', 'off']) {
    const a = ringLook(m, 9999, false), p = ringLook(m, 9999, true);
    assert.ok(p.alpha > a.alpha && p.width > a.width, m);
  }
});
