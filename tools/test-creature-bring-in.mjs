#!/usr/bin/env node
/**
 * Which creature pages become actors on their own, when a big batch asks
 * first, and the stop list a delete writes. No Foundry needed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASK_ABOVE, BRING_ALL, BRING_USED, asksFirst, bringsAll, creatureTypeId, pagesToBringIn, withExclusion,
} from '../scripts/_creature-bring-in.mjs';

test('every page comes in unless the GM chose "only when used"', () => {
  assert.equal(bringsAll(BRING_ALL), true);
  assert.equal(bringsAll(undefined), true, 'no value keeps the default');
  assert.equal(bringsAll('garbled'), true);
  assert.equal(bringsAll(BRING_USED), false);
});

test('a page with an actor, a stopped page and a Foundry monster are left out', () => {
  const got = pagesToBringIn({
    entities: [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }, {}, null],
    hasActor: (id) => id === 'a',
    excluded: ['b'],
    playsFoundry: (id) => id === 'c',
  });
  assert.deepEqual(got.map((e) => e.id), ['d']);
  assert.deepEqual(pagesToBringIn({ entities: null, hasActor: () => false }), []);
});

test('only a batch over the limit asks, and only until answered', () => {
  assert.equal(asksFirst(ASK_ABOVE, false), false, 'at the limit comes in');
  assert.equal(asksFirst(ASK_ABOVE + 1, false), true);
  assert.equal(asksFirst(ASK_ABOVE + 1, true), false, 'answered once');
  assert.equal(asksFirst(0, false), false);
});

test('stopping and bringing back a page edits only its own entry', () => {
  const start = { excludedTypes: [3], excludedEntities: ['x'] };
  assert.deepEqual(withExclusion(start, 'y', true), { excludedTypes: [3], excludedEntities: ['x', 'y'] });
  assert.equal(withExclusion(start, 'x', true), null, 'already stopped');
  assert.deepEqual(withExclusion(start, 'x', false), { excludedTypes: [3], excludedEntities: [] });
  assert.equal(withExclusion(start, 'y', false), null, 'not stopped');
  assert.deepEqual(withExclusion(null, 'y', true), { excludedTypes: [], excludedEntities: ['y'] });
  assert.equal(withExclusion(start, '', true), null);
});

test('the creature category is found the way Chronicle finds it', () => {
  const preset = { id: 1, slug: 'drawsteel-creature', preset_category: 'creature' };
  const own = { id: 2, slug: 'creature' };
  const monster = { id: 3, slug: 'dnd-monster' };
  assert.equal(creatureTypeId([own, preset], 'drawsteel-creature'), 1, 'the preset first');
  assert.equal(creatureTypeId([own, { ...preset, slug: 'renamed' }], 'drawsteel-creature'), 1, 'then a preset category');
  assert.equal(creatureTypeId([{ id: 9, slug: 'place' }, own], 'drawsteel-creature'), 2, 'a campaign\'s own Creature category');
  assert.equal(creatureTypeId([monster], 'drawsteel-creature'), 3);
  assert.equal(creatureTypeId([{ ...own, enabled: false }], 'drawsteel-creature'), null, 'a switched-off category is not used');
  assert.equal(creatureTypeId([{ id: 4, slug: 'creatures' }], 'drawsteel-creature'), null, 'Chronicle does not count it either');
  assert.equal(creatureTypeId(null), null);
});
