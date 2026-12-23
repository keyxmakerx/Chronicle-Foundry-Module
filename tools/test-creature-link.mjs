#!/usr/bin/env node
/**
 * Only sync says which creature page an actor follows (scripts/creature-sync.mjs):
 * another user's change to it is undone before anything uses the link, a GM's
 * stands, and a write under way stops when the actor no longer follows the page.
 *
 * Run: node --test tools/test-creature-link.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { settings, notes } from './_journal-test-env.mjs';

const hooks = new Map();
globalThis.Hooks = {
  on: (n, f) => hooks.set(n, [...(hooks.get(n) || []), f]),
  off: (n, f) => hooks.set(n, (hooks.get(n) || []).filter((x) => x !== f)),
  once: () => {},
};
const call = (n, ...args) => { for (const f of hooks.get(n) || []) f(...args); };
const { CreatureSync, CREATURE_FLAG } = await import('../scripts/creature-sync.mjs');

const SCOPE = 'chronicle-sync';
let ids = 0;

function actorWith(flags = {}) {
  const actor = {
    id: `a${++ids}`, name: 'Biscuit', flags: { ...flags }, writes: [], held: null,
    getFlag: (_s, k) => actor.flags[k],
    update: async (data) => {
      actor.writes.push(data);
      if (actor.held) await actor.held;
      const text = JSON.stringify(data);
      if (text.includes(`-=${CREATURE_FLAG}`)) delete actor.flags[CREATURE_FLAG];
      return actor;
    },
  };
  return actor;
}

async function setup({ creatures = true, actors = [] } = {}) {
  hooks.clear();
  settings.syncCreatures = creatures;
  const users = [{ id: 'gm', isGM: true, name: 'GM' }, { id: 'gm2', isGM: true, name: 'GM 2' }, { id: 'ann', isGM: false, name: 'Ann' }];
  globalThis.game.user = users[0];
  globalThis.game.users = { contents: users, activeGM: users[0], get: (id) => users.find((u) => u.id === id) };
  globalThis.game.actors = Object.assign(actors, { contents: actors, get: (id) => actors.find((a) => a.id === id) });
  notes.warn.length = 0;
  const s = new CreatureSync();
  await s.init({ get: async () => { throw Object.assign(new Error('off'), { status: 404 }); } });
  return s;
}

const relink = (actor, page, by, options = {}) => {
  actor.flags[CREATURE_FLAG] = page;
  call('updateActor', actor, { flags: { [SCOPE]: { [CREATURE_FLAG]: page } } }, options, by);
};
const settle = () => new Promise((r) => { setTimeout(r, 0); });

test('a player\'s change to the page an actor follows is undone, whatever options it carries, with creatures on or off', async () => {
  for (const creatures of [true, false]) {
    const pet = actorWith();
    const s = await setup({ creatures, actors: [pet] });
    relink(pet, 'elsewhere', 'ann', { chronicleSync: true, chronicleSyncApply: true });
    assert.equal(s._findActor('elsewhere'), null, 'found by no lookup, even before the unlink lands');
    await settle();
    assert.equal(pet.flags[CREATURE_FLAG], undefined);
    assert.ok(notes.warn.some((m) => m.includes('PlayerLinkUndone')));
    s.destroy();
    assert.equal([...hooks.values()].flat().length, 0, 'every hook is taken off');
  }
});

test('an actor a player makes with the link on it is unlinked; one a GM makes keeps it', async () => {
  const theirs = actorWith({ [CREATURE_FLAG]: 'elsewhere' });
  const honest = actorWith({ [CREATURE_FLAG]: 'goblin' });
  const s = await setup({ actors: [theirs, honest] });
  call('createActor', theirs, {}, 'ann');
  call('createActor', honest, {}, 'gm');
  await settle();
  assert.equal(theirs.flags[CREATURE_FLAG], undefined);
  assert.equal(s._findActor('elsewhere'), null);
  assert.equal(s._findActor('goblin'), honest);
  relink(honest, 'orc', 'gm2');
  await settle();
  assert.equal(s._findActor('orc'), honest, 'another GM\'s change stands');
});

test('a player\'s other edits to a creature leave its link alone', async () => {
  const wolf = actorWith({ [CREATURE_FLAG]: 'wolf' });
  const s = await setup({ actors: [wolf] });
  call('updateActor', wolf, { system: { stamina: { value: 3 } } }, {}, 'ann');
  call('updateActor', wolf, { flags: { [SCOPE]: { creatureNew: false } } }, {}, 'ann');
  await settle();
  assert.equal(s._findActor('wolf'), wolf);
  assert.deepEqual(wolf.writes, []);
});

test('an update under way for a page stops when a player moves the actor to another', async () => {
  const wolf = actorWith({ [CREATURE_FLAG]: 'wolf', creatureForm: 'dire' });
  const s = await setup({ actors: [wolf] });
  s._defs = { fields: [], foundry_actor_type: 'npc', system_id: 'x' };
  // The form is read from Chronicle before anything is written to the actor.
  s._readState = async () => { relink(wolf, 'other', 'ann'); return null; };
  const granted = [];
  s._applyOwner = async () => { granted.push('owner'); };
  assert.equal(await s._upsertNow({ id: 'wolf', name: 'Wolf', fields_data: {}, updated_at: 'now' }, false), true);
  await settle();
  assert.deepEqual(granted, []);
  assert.deepEqual(wolf.writes.map((w) => JSON.stringify(w).includes(`-=${CREATURE_FLAG}`)), [true], 'only the unlink was written');
});

test('Stamina goes to the page the actor follows, or nowhere', async () => {
  const wolf = actorWith({ [CREATURE_FLAG]: 'wolf' });
  const s = await setup({ actors: [wolf] });
  const sent = [];
  s._defs = { fields: [], foundry_pull_fields: ['hp'], system_id: 'x' };
  s._api = { put: async (path) => { sent.push(path); } };
  s._sendBackAllowed = async () => { relink(wolf, 'other', 'ann'); return true; };
  await s._pull(wolf.id);
  await settle();
  assert.deepEqual(sent, []);
});

test('a link whose unlink fails is used by nothing until a GM links the actor again', async () => {
  const pet = actorWith();
  const s = await setup({ actors: [pet] });
  const update = pet.update;
  pet.update = async () => { throw new Error('refused'); };
  relink(pet, 'elsewhere', 'ann');
  await settle();
  assert.equal(pet.flags[CREATURE_FLAG], 'elsewhere');
  assert.equal(s._findActor('elsewhere'), null);
  pet.update = update;
  const { creatureFence } = await import('../scripts/_link-fence.mjs');
  creatureFence.linkedByGM(pet.id);
  assert.equal(s._findActor('elsewhere'), pet);
});
