#!/usr/bin/env node
/**
 * What the player copy of a map's page flags may still carry once a pin's
 * linked page, a drawing's layer or the hex fog is considered
 * (scripts/_map-flag-filter.mjs).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  playerSafeMapItems, playerSafeTokens, gmLayerIdsOf, hexFogUnreadable,
} from '../scripts/_map-flag-filter.mjs';

const pin = (extra = {}) => ({
  id: 'p1', x: 10, y: 10, visibility: 'everyone', name: 'Old keep',
  entity_id: 'e1', entity_name: 'Secret Lair', entity_icon: 'fa-skull', ...extra,
});
const open = (id) => id === 'e1';
const hidden = () => false;

test('a pin linked to a page players can open keeps its link fields', () => {
  const { markers } = playerSafeMapItems([pin()], [], { gmLayerIds: new Set(), pageVisible: open });
  assert.equal(markers[0].entity_id, 'e1');
  assert.equal(markers[0].entity_name, 'Secret Lair');
  assert.equal(markers[0].entity_icon, 'fa-skull');
});

test('a pin linked to a page players cannot open stays, without the page name, icon and id', () => {
  const { markers } = playerSafeMapItems([pin()], [], { gmLayerIds: new Set(), pageVisible: hidden });
  assert.equal(markers.length, 1);
  assert.equal(markers[0].name, 'Old keep');
  assert.ok(!markers[0].entity_id);
  assert.ok(!markers[0].entity_name);
  assert.ok(!markers[0].entity_icon);
});

test('with no way to tell whether the page is visible the link is blanked', () => {
  const { markers } = playerSafeMapItems([pin()], [], { gmLayerIds: new Set() });
  assert.ok(!markers[0].entity_id && !markers[0].entity_name && !markers[0].entity_icon);
});

test('a name or icon with no id to check is blanked too', () => {
  const { markers } = playerSafeMapItems([pin({ entity_id: null })], [], { gmLayerIds: new Set(), pageVisible: open });
  assert.ok(!markers[0].entity_name && !markers[0].entity_icon);
});

test('blanking never rewrites the caller\'s pin', () => {
  const p = pin();
  playerSafeMapItems([p], [], { gmLayerIds: new Set(), pageVisible: hidden });
  assert.equal(p.entity_name, 'Secret Lair');
});

const drawing = (extra = {}) => ({
  id: 'd1', drawing_type: 'rectangle', visibility: 'everyone', points: [{ x: 1, y: 1 }, { x: 2, y: 2 }], layer_id: null, ...extra,
});

test('a drawing on a gm layer is not written for players, whatever its own visibility', () => {
  const layers = [{ id: 'L1', layer_type: 'gm' }, { id: 'L2', layer_type: 'map' }];
  const gm = gmLayerIdsOf(layers);
  const { drawings } = playerSafeMapItems([], [
    drawing({ id: 'a', layer_id: 'L1' }), drawing({ id: 'b', layer_id: 'L2' }), drawing({ id: 'c' }),
  ], { gmLayerIds: gm, pageVisible: open });
  assert.deepEqual(drawings.map((d) => d.id), ['b', 'c']);
});

test('with the layer list unknown, a drawing that names a layer is left out', () => {
  assert.equal(gmLayerIdsOf(undefined), null);
  assert.equal(gmLayerIdsOf('x'), null);
  const { drawings } = playerSafeMapItems([], [drawing({ id: 'a', layer_id: 'L2' }), drawing({ id: 'c' })], { gmLayerIds: null });
  assert.deepEqual(drawings.map((d) => d.id), ['c']);
});

test('a token on a gm layer is dropped; an unknown layer list drops layered tokens', () => {
  const gm = gmLayerIdsOf([{ id: 'L1', layer_type: 'gm' }]);
  const toks = [
    { id: 't1', is_hidden: false, layer_id: 'L1' },
    { id: 't2', is_hidden: false, layer_id: null },
    { id: 't3', is_hidden: false, layer_id: 'L9' },
    { id: 't4', is_hidden: true },
  ];
  assert.deepEqual(playerSafeTokens(toks, { gmLayerIds: gm }).map((t) => t.id), ['t2', 't3']);
  assert.deepEqual(playerSafeTokens(toks, { gmLayerIds: null }).map((t) => t.id), ['t2']);
});

test('where the fog cannot be read, nothing with a position is written for players', () => {
  const opts = { gmLayerIds: new Set(), pageVisible: open, fogUnreadable: true };
  const out = playerSafeMapItems([pin()], [drawing()], opts);
  assert.deepEqual(out, { markers: [], drawings: [] });
  assert.deepEqual(playerSafeTokens([{ id: 't', is_hidden: false }], opts), []);
});

test('only a map known not to be a hex map is treated as having readable (no) fog', () => {
  assert.equal(hexFogUnreadable({ hexGrid: true }), true);
  assert.equal(hexFogUnreadable({ hexGrid: false }), false);
  assert.equal(hexFogUnreadable({}), true);
  assert.equal(hexFogUnreadable(null), true);
});
