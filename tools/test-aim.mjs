#!/usr/bin/env node
/**
 * Ability then target: which abilities ask for a pick, squares measured as the
 * rules count them, and who a click may pick.
 *
 * Run: `node --test tools/test-aim.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { aimLook, aimPlan, squaresBetween } from '../scripts/_aim.mjs';

const ability = (distance, target, enabled = true) => ({ power: { roll: { enabled } }, distance, target });

test('a melee or ranged ability that picks N asks for a pick; areas, self and "each" do not', () => {
  assert.deepEqual(aimPlan(ability({ type: 'melee', primary: 1 }, { type: 'enemy', value: 1 })), { count: 1, reach: 1, others: 'enemy', self: false });
  assert.equal(aimPlan(ability({ type: 'meleeRanged', primary: 1, secondary: 5 }, { type: 'creature', value: 2 })).reach, 5);
  assert.equal(aimPlan(ability({ type: 'burst', primary: 2 }, { type: 'enemy', value: null })), null);
  assert.equal(aimPlan(ability({ type: 'self' }, { type: 'self', value: null })), null);
  assert.equal(aimPlan(ability({ type: 'ranged', primary: 10 }, { type: 'enemy', value: null })), null);
  assert.equal(aimPlan(ability({ type: 'melee', primary: 1 }, { type: 'enemy', value: 1 }, false)), null);
});

test('squares count from the nearest square each creature takes up, diagonals as one', () => {
  const one = (x, y) => ({ x, y, w: 1, h: 1 });
  assert.equal(squaresBetween(one(0, 0), one(1, 0)), 1);
  assert.equal(squaresBetween(one(0, 0), one(1, 1)), 1);
  assert.equal(squaresBetween(one(0, 0), one(3, 2)), 3);
  // A 2x2 creature is next to anything touching any of its squares.
  assert.equal(squaresBetween({ x: 0, y: 0, w: 2, h: 2 }, one(2, 1)), 1);
  assert.equal(squaresBetween({ x: 0, y: 0, w: 2, h: 2 }, one(4, 0)), 3);
});

test('enemies only for an enemy ability, allies only for an ally one, and reach decides lit or dim', () => {
  const enemy = { count: 1, reach: 1, others: 'enemy', self: false };
  assert.equal(aimLook(enemy, { self: false, sameSide: false, neutral: false, squares: 1 }), 'pick');
  assert.equal(aimLook(enemy, { self: false, sameSide: false, neutral: false, squares: 2 }), 'far');
  assert.equal(aimLook(enemy, { self: false, sameSide: true, neutral: false, squares: 1 }), null);
  assert.equal(aimLook(enemy, { self: true, sameSide: true, neutral: false, squares: 0 }), null);
  const ally = { count: 1, reach: 5, others: 'ally', self: true };
  assert.equal(aimLook(ally, { self: true, sameSide: true, neutral: false, squares: 0 }), 'pick');
  assert.equal(aimLook(ally, { self: false, sameSide: false, neutral: false, squares: 1 }), null);
});

test('an area hits a creature through any square it takes up', async () => {
  const { squareCentres } = await import('../scripts/_aim.mjs');
  assert.deepEqual(squareCentres({ x: 1, y: 2, w: 1, h: 1 }, 100), [{ x: 150, y: 250 }]);
  assert.equal(squareCentres({ x: 0, y: 0, w: 2, h: 2 }, 100).length, 4);
});
