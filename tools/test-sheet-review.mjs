#!/usr/bin/env node
/** Numbers Chronicle sent to the GM for review (scripts/_sheet-review.mjs). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewKeysOf, entityWithOnly, ReviewNotices } from '../scripts/_sheet-review.mjs';
import { heldKeysOf } from '../scripts/_player-picks-held.mjs';
import { planActorApply } from '../scripts/_actor-apply-plan.mjs';

test('only keys Chronicle filed for review are put back', () => {
  const held = heldKeysOf({ held: [
    { key: 'gp', reason: 'sent to your GM for review', forReview: true },
    { key: 'class', reason: '"Wizard" is not on the class list' },
  ] });
  assert.deepEqual(reviewKeysOf(held), ['gp']);
  assert.deepEqual(reviewKeysOf([]), []);
  assert.deepEqual(reviewKeysOf(undefined), []);
});

test('an older Chronicle, or a refused pick, is never read as a review', () => {
  assert.deepEqual(reviewKeysOf(heldKeysOf({ held: [{ key: 'gp', reason: 'x', forReview: 'yes' }] })), []);
  assert.deepEqual(reviewKeysOf(heldKeysOf({ status: 'ok' })), []);
});

test('the sheet is put back to the stored number and nothing else is touched', () => {
  const entity = { name: 'Ilsa', fields_data: { gp: 120, hp: 30, class: 'Fury' } };
  const only = entityWithOnly(entity, ['gp']);
  assert.deepEqual(only.fields_data, { gp: 120 });
  assert.equal(only.name, 'Ilsa');
  // What an adapter builds from it: the number, at its sheet path.
  const update = { 'system.currency.gp': only.fields_data.gp, name: only.name };
  const actor = { name: 'Ilsa', system: { currency: { gp: 500 }, attributes: { hp: 12 } } };
  assert.deepEqual(planActorApply({ update, actor }), { 'system.currency.gp': 120 });
});

test('a sheet already at the stored number needs no write', () => {
  const actor = { name: 'Ilsa', system: { currency: { gp: 120 } } };
  assert.deepEqual(planActorApply({ update: { 'system.currency.gp': 120 }, actor }), {});
});

test('the player is told once per change; a new number is told again', () => {
  const n = new ReviewNotices();
  assert.deepEqual(n.fresh('a1', ['gp'], { gp: 500 }), ['gp']);
  assert.deepEqual(n.fresh('a1', ['gp'], { gp: 500 }), [], 'same change resent');
  assert.deepEqual(n.fresh('a1', ['gp'], { gp: 700 }), ['gp'], 'a newer number');
  assert.deepEqual(n.fresh('a2', ['gp'], { gp: 700 }), ['gp'], 'another actor');
  assert.deepEqual(n.fresh('a1', ['gp', 'sp'], { gp: 700, sp: 3 }), ['sp'], 'only the new key');
});
