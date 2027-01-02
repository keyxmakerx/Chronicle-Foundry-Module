#!/usr/bin/env node
/** The Actors tab's build buttons: who sees which, what they open, and a blocked window. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildKind, buildUrl, openAlone } from '../scripts/_build-buttons.mjs';

const user = { id: 'u1', isGM: false };
const hero = (ownership) => ({ id: 'a1', type: 'hero', ownership });
const player = { isGM: false, connected: true, heroType: 'hero', linked: true, user, actors: [] };

test('who gets which button', () => {
  const gm = { isGM: true, connected: true, creatureTypeId: 7 };
  assert.equal(buildKind(gm), 'monster');
  assert.equal(buildKind({ ...gm, connected: false }), null);
  assert.equal(buildKind({ ...gm, creatureTypeId: null }), null, 'creatures do not come in here');
  assert.equal(buildKind(player), 'hero');
  assert.equal(buildKind({ ...player, creatureTypeId: 7 }), 'hero', 'a player never gets the monster button');
  assert.equal(buildKind({ ...player, heroType: '' }), null, 'the campaign does not let players make one');
  assert.equal(buildKind({ ...player, linked: false }), null, 'not matched to a member');
  assert.equal(buildKind({ ...player, actors: [hero({ u1: 3 })] }), null, 'has a hero');
  assert.equal(buildKind({ ...player, actors: [hero({ u2: 3 }), hero({ default: 3 })] }), 'hero', 'someone else\'s hero does not count');
});

test('only the saved Chronicle address is opened, escaped, with nothing secret in it', () => {
  const at = { apiUrl: 'https://c.example/sub/', campaignId: 'a b/../x?y', creatureTypeId: 7 };
  assert.equal(buildUrl({ ...at, kind: 'hero' }), 'https://c.example/sub/campaigns/a%20b%2F..%2Fx%3Fy/characters/new');
  assert.equal(buildUrl({ ...at, kind: 'monster' }), 'https://c.example/sub/campaigns/a%20b%2F..%2Fx%3Fy/entities/new?type=7');
  for (const apiUrl of ['', 'javascript:alert(1)', 'data:text/html,x', 'https://me:pass@c.example', null]) {
    assert.equal(buildUrl({ ...at, apiUrl, kind: 'hero' }), '', String(apiUrl));
  }
  assert.equal(buildUrl({ ...at, campaignId: '', kind: 'hero' }), '');
  assert.equal(buildUrl({ ...at, creatureTypeId: '7&x=1', kind: 'monster' }), '');
});

test('the window has no opener before it goes to Chronicle, and a blocked one is reported', () => {
  const seen = [];
  const win = { opener: {}, location: { replace: (u) => seen.push([u, win.opener]) } };
  assert.equal(openAlone('https://c.example/x', (u) => { assert.equal(u, ''); return win; }), true);
  assert.deepEqual(seen, [['https://c.example/x', null]]);
  assert.equal(openAlone('https://c.example/x', () => null), false);
});
