#!/usr/bin/env node
/**
 * Things a character says in passing, both sides real: lines written on a
 * Chronicle page are said over the token, and Chronicle counts them.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { openWorld, waitFor } from './world.mjs';
import { chroniclePage, linked, scenario } from './scenario.mjs';
import { linesFor, npcSay, sayLine } from '../scripts/npc-sayings.mjs';

test('a line from the page is said, counted, and follows a change of mind', () => scenario('fvtt-sayings', async ({ seed, world }) => {
  const scene = { id: 'inn', grid: { size: 100 } };
  const td = { id: 't1', name: 'Old Bram', hidden: false, parent: scene, x: 0, y: 0, width: 1, height: 1, actor: null, getFlag: () => undefined };
  scene.tokens = { contents: [td], get: () => td };
  const bubbles = [];
  globalThis.canvas = {
    ready: true, scene, tokens: { get: () => ({ visible: true, document: td }) },
    hud: { bubbles: { say: async (_t, text) => { bubbles.push(text); } } },
  };
  await openWorld(world, { modules: ['journals', 'sayings'] });
  const npc = await chroniclePage(seed, 'Old Bram');
  await waitFor(() => linked(world).length === 1, 15000, 'the journal');
  const line = await seed.sayings(npc.id, '', 'POST', { line: 'Mind the third step. It bites.', moment: 'any', once: true });
  await waitFor(async () => (await linesFor(td))?.sayings.length === 1, 10000, 'the line to arrive');
  world.game.users.activeGM.isSelf = true;
  world.game.user.viewedScene = 'inn';
  const ana = { id: 'benchPlayer00001', isGM: false, active: true, viewedScene: 'inn' };
  const users = [...world.game.users.contents, ana];
  const real = world.game.users;
  world.game.users = Object.assign(users, { contents: users, activeGM: real.activeGM, get: (id) => users.find((u) => u.id === id) });
  try {
    assert.equal(await npcSay(td), true);
    assert.match(bubbles[0], /^Mind the third step/);
    const held = await seed.sayings(npc.id);
    assert.equal(held.sayings[0].said, 1);
    assert.ok(held.sayings[0].lastSaid);

    // Said only once, until the Director lets it come back; "only when you
    // press" then holds them to a press.
    await seed.sayings(npc.id, `/${line.id}/said`, 'DELETE');
    await seed.sayings(npc.id, '/way', 'PUT', { way: 'press' });
    await waitFor(async () => (await linesFor(td))?.way === 'press' && (await linesFor(td)).sayings[0].said === 0, 10000, 'the change to arrive');
    assert.equal(await npcSay(td), false);
    assert.equal(await sayLine(td, line.id), true);
    assert.equal((await seed.sayings(npc.id)).sayings[0].said, 1);
  } finally {
    world.game.users = real;
    delete globalThis.canvas;
  }
}));
