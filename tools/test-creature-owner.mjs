#!/usr/bin/env node
/**
 * A creature page a player owns in Chronicle gives that player OWNER on the
 * creature's actor: create, hand-over, connect, never demoting, GM only.
 *
 * Run: `node --test tools/test-creature-owner.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { settings, notes } from './_journal-test-env.mjs';

globalThis.Hooks = globalThis.Hooks || { on: () => {}, once: () => {}, off: () => {} };
settings.syncCreatures = true;
const { CreatureSync, CREATURE_FLAG } = await import('../scripts/creature-sync.mjs');

const WRITE = { chronicleSync: true, chronicleSyncApply: true };

function fakeActor(ownership, flags = {}) {
  const calls = [];
  const actor = {
    calls, name: 'Wolf', ownership,
    getFlag: (_s, k) => flags[k],
    update: async (data, opts) => {
      calls.push([data, opts]);
      if (data.ownership) Object.assign(actor.ownership, data.ownership);
      for (const [k, v] of Object.entries(data)) if (k.startsWith('flags.')) flags[k.split('.').pop()] = v;
    },
  };
  return actor;
}

function setup({ active = true } = {}) {
  settings.userMappings = JSON.stringify({ cA: 'uA', cB: 'uB' });
  const list = [{ id: 'gm', isGM: true, name: 'GM' }, { id: 'uA', isGM: false, name: 'Ann' }, { id: 'uB', isGM: false, name: 'Bo' }];
  globalThis.game.user = { id: 'gm', isGM: true };
  globalThis.game.users = { contents: list, activeGM: active ? list[0] : list[1], get: (id) => list.find((u) => u.id === id) };
  notes.warn.length = 0;
  const s = new CreatureSync();
  s._defs = { fields: [] };
  return s;
}

const grants = (a) => a.calls.filter((c) => c[0].ownership).map((c) => c[0].ownership);

test('a new owner is granted OWNER with the sync write options and noted on the actor', async () => {
  const s = setup();
  const a = fakeActor({ default: 0 });
  await s._applyOwner(a, { id: 'e1', owner_user_id: 'cA' }, { previous: null });
  assert.deepEqual(a.calls[0], [{ ownership: { uA: 3 } }, WRITE]);
  assert.deepEqual(a.calls[1], [{ 'flags.chronicle-sync.creatureOwnerUserId': 'cA' }, WRITE]);
  assert.deepEqual(notes.warn, []);
});

test('a pulled update with the same owner writes nothing', async () => {
  const s = setup();
  const a = fakeActor({ default: 0, uA: 3 }, { creatureOwnerUserId: 'cA' });
  await s._applyOwner(a, { id: 'e1', owner_user_id: 'cA' });
  assert.deepEqual(a.calls, []);
});

test('a hand-over grants the new owner, keeps the old one, and tells the GM', async () => {
  const s = setup();
  const a = fakeActor({ default: 0, uA: 3 }, { creatureOwnerUserId: 'cA' });
  await s._applyOwner(a, { id: 'e1', owner_user_id: 'cB' });
  assert.deepEqual(grants(a), [{ uB: 3 }]);
  assert.equal(a.getFlag('x', 'creatureOwnerUserId'), 'cB');
  assert.equal(notes.warn.length, 1);
  assert.match(notes.warn[0], /PreviousOwnerKept.*Ann/);
});

test('a page with no owner demotes no one and rewrites nothing', async () => {
  const s = setup();
  const a = fakeActor({ default: 0, uA: 3 }, { creatureOwnerUserId: 'cA' });
  await s._applyOwner(a, { id: 'e1', owner_user_id: null });
  await s._applyOwner(a, { id: 'e1' });
  assert.deepEqual(a.calls, []);
  assert.deepEqual(notes.warn, []);
});

test('an owner with no Foundry user changes nothing and warns once per session', async () => {
  const s = setup();
  const a = fakeActor({ default: 0 });
  await s._applyOwner(a, { id: 'e1', owner_user_id: 'cZ' });
  await s._applyOwner(a, { id: 'e1', owner_user_id: 'cZ' });
  assert.deepEqual(grants(a), []);
  assert.equal(notes.warn.length, 1);
});

test('a client that is not the active GM does nothing', async () => {
  const s = setup({ active: false });
  const a = fakeActor({ default: 0 });
  await s._applyOwner(a, { id: 'e1', owner_user_id: 'cA' });
  await s.reconcileOwnership();
  assert.deepEqual(a.calls, []);
});

test('connect: linked creature actors get the owners Chronicle named, once', async () => {
  const s = setup();
  const fresh = fakeActor({ default: 0 }, { [CREATURE_FLAG]: 'e1' });
  const done = fakeActor({ default: 0, uB: 3 }, { [CREATURE_FLAG]: 'e2' });
  const forged = fakeActor({ default: 0 }, { [CREATURE_FLAG]: 'e3', creatureOwnerUserId: 'cA' });
  globalThis.game.actors = Object.assign([fresh, done, forged], { contents: [fresh, done, forged] });
  s._owners.set('e1', 'cA');
  s._owners.set('e2', 'cB');
  await s.reconcileOwnership();
  assert.deepEqual(grants(fresh), [{ uA: 3 }]);
  assert.deepEqual(grants(done), []);
  assert.deepEqual(grants(forged), [], 'an owner flag on the actor alone grants nothing');
  await s.reconcileOwnership();
  assert.deepEqual(grants(fresh), [{ uA: 3 }], 'idempotent: a user who already owns it is not granted again');
});

test('a page hidden from players gives no one OWNER, and a page hidden later is dropped from connect', async (t) => {
  for (const [name, page] of [
    ['private', { id: 'e1', owner_user_id: 'cA', is_private: true }],
    ['shown to chosen people', { id: 'e1', owner_user_id: 'cA', visibility: 'custom' }],
  ]) {
    await t.test(name, async () => {
      const s = setup();
      const a = fakeActor({ default: 0 }, { [CREATURE_FLAG]: 'e1' });
      await s._applyOwner(a, page, { previous: null });
      assert.deepEqual(grants(a), []);
      assert.equal(a.calls.length, 0);
    });
  }
  const s = setup();
  s._owners.set('e1', 'cA');
  const a = fakeActor({ default: 0 }, { [CREATURE_FLAG]: 'e1' });
  await s._applyOwner(a, { id: 'e1', owner_user_id: 'cA', is_private: true });
  globalThis.game.actors = Object.assign([a], { contents: [a] });
  await s.reconcileOwnership();
  assert.deepEqual(grants(a), [], 'connect does not replay an owner whose page is now hidden');
});

test('an untied page is dropped from connect, so its old player is not handed it back', async () => {
  const s = setup();
  const a = fakeActor({ default: 0 }, { [CREATURE_FLAG]: 'e1' });
  await s._applyOwner(a, { id: 'e1', owner_user_id: 'cA' }, { previous: null });
  assert.equal(s._owners.get('e1'), 'cA');
  a.ownership.uA = 0; // the GM takes the actor back by hand after the untie
  await s._applyOwner(a, { id: 'e1' });
  assert.equal(s._owners.has('e1'), false);
  globalThis.game.actors = Object.assign([a], { contents: [a] });
  await s.reconcileOwnership();
  assert.deepEqual(grants(a), [{ uA: 3 }], 'only the grant from when it was tied');
});

test("a player's companion sends Foundry changes back with no state set; the director's off still wins", async () => {
  const s = setup();
  s._defs = { fields: [], system_id: 'drawsteel' };
  const states = { e1: null, e2: { gm: { sendBack: false } }, e3: null };
  s._api = { get: async (path) => {
    const id = path.split('/')[2];
    if (states[id] === null) throw Object.assign(new Error('none'), { status: 404 });
    return states[id];
  } };
  s._owners.set('e1', 'cA');
  s._owners.set('e2', 'cA');
  assert.equal(await s._sendBackAllowed('e1'), true, 'companion, nothing set');
  assert.equal(await s._sendBackAllowed('e2'), false, 'companion, director said off');
  assert.equal(await s._sendBackAllowed('e3'), false, 'no owner: still off by default');
  s._owners.delete('e1');
  assert.equal(await s._sendBackAllowed('e1'), false, 'untied: the cached state is read again for the new answer');
});

function fakeCombat(rows) {
  const made = [];
  const moved = [];
  const groups = [];
  const combatants = rows.map((r) => ({ id: r.id, actorId: r.actor.id, actor: r.actor, name: r.actor.name, group: null }));
  combatants.get = (id) => combatants.find((c) => c.id === id);
  return {
    id: 'cb1', made, moved, groups, combatants,
    createEmbeddedDocuments: async (kind, data, opts) => {
      made.push([kind, data, opts]);
      const g = { id: `g${groups.length + 1}`, type: data[0].type };
      groups.push(g);
      return [g];
    },
    updateEmbeddedDocuments: async (kind, data, opts) => {
      moved.push([kind, data, opts]);
      for (const u of data) combatants.get(u._id).group = groups.find((g) => g.id === u.group);
    },
  };
}

test("a companion and its hero share one initiative group the player can act on", async () => {
  const s = setup();
  const hero = { id: 'ana', name: 'Ana', img: 'ana.webp', getFlag: () => undefined };
  const wolf = { id: 'wolf', name: 'Wolf', getFlag: (_s, k) => (k === CREATURE_FLAG ? 'e1' : undefined) };
  globalThis.game.actors = Object.assign([hero, wolf], { get: (id) => [hero, wolf].find((a) => a.id === id) });
  globalThis.game.users.get('uA').character = hero;
  globalThis.game.i18n = { format: (k, d) => `${d.hero} and ${d.pets}`, localize: (k) => k };
  s._owners.set('e1', 'cA');
  const combat = fakeCombat([{ id: 'c1', actor: hero }, { id: 'c2', actor: wolf }]);
  await s._groupCompanions(combat);
  assert.equal(combat.made.length, 1);
  const [kind, [data], opts] = combat.made[0];
  assert.equal(kind, 'CombatantGroup');
  assert.deepEqual(data, { type: 'base', name: 'Ana and Wolf', img: 'ana.webp', ownership: { uA: 3 } });
  assert.deepEqual(opts, WRITE);
  assert.deepEqual(combat.moved[0][1], [{ _id: 'c1', group: 'g1' }, { _id: 'c2', group: 'g1' }]);
  await s._groupCompanions(combat);
  assert.equal(combat.made.length, 1, 'already grouped: nothing more');
  combat.combatants.get('c2').group = null;
  await s._groupCompanions(combat);
  assert.equal(combat.moved.length, 1, 'a pet the GM took out of the group stays out');
  delete globalThis.game.users.get('uA').character;
});

test('a creature no player owns is never grouped', async () => {
  const s = setup();
  const hero = { id: 'ana', name: 'Ana', getFlag: () => undefined };
  const wolf = { id: 'wolf', name: 'Wolf', getFlag: (_s, k) => (k === CREATURE_FLAG ? 'e1' : undefined) };
  globalThis.game.users.get('uA').character = hero;
  const combat = fakeCombat([{ id: 'c1', actor: hero }, { id: 'c2', actor: wolf }]);
  await s._groupCompanions(combat);
  assert.deepEqual(combat.made, []);
  delete globalThis.game.users.get('uA').character;
});

test('two grouping runs in one fight never make two groups', async () => {
  const s = setup();
  s._defs = { fields: [] };
  globalThis.game.system = { id: 'draw-steel' };
  const hero = { id: 'ana', name: 'Ana', img: 'a.webp', getFlag: () => undefined };
  const wolf = { id: 'wolf', name: 'Wolf', getFlag: (_s, k) => (k === CREATURE_FLAG ? 'e1' : undefined) };
  globalThis.game.actors = Object.assign([hero, wolf], { get: (id) => [hero, wolf].find((a) => a.id === id) });
  globalThis.game.users.get('uA').character = hero;
  globalThis.game.i18n = { format: (k, d) => `${d.hero} and ${d.pets}`, localize: (k) => k };
  s._owners.set('e1', 'cA');
  const combat = fakeCombat([{ id: 'c1', actor: hero }, { id: 'c2', actor: wolf }]);
  const slow = combat.createEmbeddedDocuments;
  combat.createEmbeddedDocuments = async (...a) => { await new Promise((r) => setTimeout(r, 400)); return slow(...a); };
  combat.groups = combat.groups;
  const fire = () => s._handleCombatant({ parent: combat });
  fire();
  await new Promise((r) => setTimeout(r, 350));
  fire();
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(combat.made.length, 1, 'one group');
  delete globalThis.game.users.get('uA').character;
});
