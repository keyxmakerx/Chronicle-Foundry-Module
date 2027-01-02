#!/usr/bin/env node
/**
 * A Foundry roll's wait for Chronicle's dice, run through the real modules
 * (scripts/chronicle-dice.mjs, scripts/roll-relay.mjs) in a minimal world:
 * it still throws with no answer, each roll gets its own answer, and what is
 * written on the message says nothing about the roll.
 *
 * Run: node --test tools/test-dice-picks.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';

const SCOPE = 'chronicle-sync';
const handlers = new Map();
let nextHook = 1;
globalThis.Hooks = {
  on(name, fn) {
    const id = nextHook++;
    handlers.set(id, { name, fn });
    return id;
  },
  once(name, fn) { return this.on(name, fn); },
  off(name, id) { handlers.delete(id); },
  callAll(name, ...args) {
    for (const h of [...handlers.values()]) if (h.name === name) h.fn(...args);
  },
};

const settings = new Map();
const users = new Map([['gm', { id: 'gm', isGM: true }], ['p1', { id: 'p1', isGM: false }], ['p2', { id: 'p2', isGM: false }]]);
users.activeGM = { isSelf: true };
const messages = new Map();
globalThis.game = {
  user: users.get('gm'),
  users,
  messages,
  system: { id: 'dnd5e' },
  settings: { get: (_, key) => settings.get(key), set: async (_, key, v) => settings.set(key, v) },
  i18n: { localize: (k) => k },
};
globalThis.foundry = {
  utils: {},
  applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: (b) => b } },
};

const { throwMessage } = await import('../scripts/chronicle-dice.mjs');
const { rollRelay } = await import('../scripts/roll-relay.mjs');

/** A chat message with one d20 roll per value, keeping every update made to it. */
function message(id, values, { author = 'p1', whisper = [], blind = false, visible = true } = {}) {
  const msg = {
    id, author: { id: author }, whisper, blind, isRoll: true, isContentVisible: visible, flags: {}, updates: [],
    rolls: values.map((v) => {
      const results = [{ result: v, active: true }];
      return {
        formula: '1d20', total: v, dice: [{ faces: 20, results }],
        toJSON: () => ({ terms: [{ faces: 20, results }] }),
      };
    }),
    async update(change) {
      this.updates.push(change);
      for (const [path, value] of Object.entries(change)) {
        const keys = path.split('.');
        const last = keys.pop();
        keys.reduce((o, k) => (o[k] ??= {}), this)[last] = value;
      }
      Hooks.callAll('updateChatMessage', this);
    },
  };
  messages.set(id, msg);
  return msg;
}

/** The dice engine as throwMessage sees it, recording what it is asked to throw. */
function engine() {
  const thrown = [];
  return { thrown, load: async () => ({ roll: async (groups, opts) => thrown.push({ groups, opts }) }) };
}

const echo = (originId, critSucc, extra = {}) => ({
  type: 'roll.made',
  payload: {
    id: `r-${originId}`, origin: 'foundry', originId, mode: 'public',
    rollerDice: { set: 'vampire', colour: 'ruby', critSucc, critFail: 'coffin', own: false }, ...extra,
  },
});

function reset({ memberLooks = '', mappings = '{}' } = {}) {
  settings.clear();
  messages.clear();
  handlers.clear();
  settings.set('diceCrits', true);
  settings.set('diceLook', '{"set":"oak","colour":"walnut"}');
  settings.set('diceMemberLooks', memberLooks);
  settings.set('userMappings', mappings);
  settings.set('diceLooks', '{}');
}

const settle = () => new Promise((r) => setImmediate(r));

for (const [who, stored, table] of [
  ['the member\'s own look', '{"u1":{"set":"opal","colour":"fire","succ":"seal"}}', { set: 'opal', colour: 'fire', succ: 'seal' }],
  ['the campaign\'s look', '{}', { set: 'oak', colour: 'walnut' }],
]) {
  test(`with no answer from Chronicle a crit still flies after 2.5 s, in ${who}`, async (t) => {
    reset({ memberLooks: stored, mappings: '{"u1":"p1"}' });
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const dice = engine();
    const done = throwMessage(message('m1', [20]), dice.load);
    t.mock.timers.tick(2499);
    await settle();
    assert.equal(dice.thrown.length, 0, 'still waiting');
    t.mock.timers.tick(1);
    await done;
    assert.deepEqual(dice.thrown[0].opts.table, table);
    assert.deepEqual(dice.thrown[0].opts.results, [[20]]);
    assert.equal([...handlers.values()].filter((h) => h.name === 'updateChatMessage').length, 0, 'the wait is cleaned up');
  });
}

for (const order of [['a', 'b'], ['b', 'a']]) {
  test(`two crits close together each get their own pick (answers ${order.join(' then ')})`, async (t) => {
    reset();
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const made = { a: message('msgA', [20]), b: message('msgB', [20]) };
    const dice = { a: engine(), b: engine() };
    const done = ['a', 'b'].map((k) => throwMessage(made[k], dice[k].load));
    const picks = { a: ['msgA', 'bloodcrown'], b: ['msgB', 'halo'] };
    await rollRelay.onMessage(echo(...picks[order[0]]));
    await settle();
    assert.equal(dice[order[0]].thrown.length, 1, 'the answered roll flies');
    assert.equal(dice[order[1]].thrown.length, 0, 'the other keeps waiting');
    await rollRelay.onMessage(echo(...picks[order[1]]));
    await Promise.all(done);
    assert.equal(dice.a.thrown[0].opts.table.succ, 'bloodcrown');
    assert.equal(dice.b.thrown[0].opts.table.succ, 'halo');
    assert.equal(made.a.flags[SCOPE].dicePick[0].succ, 'bloodcrown');
    assert.equal(made.b.flags[SCOPE].dicePick[0].succ, 'halo');
  });
}

test('two rolls of one message each play their own crit, answered in either order', async (t) => {
  reset();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const dice = engine();
  const done = throwMessage(message('msgA', [20, 20]), dice.load);
  await rollRelay.onMessage(echo('msgA:1', 'halo'));
  await settle();
  assert.equal(dice.thrown.length, 0, 'waits for both');
  await rollRelay.onMessage(echo('msgA', 'bloodcrown'));
  await done;
  assert.deepEqual(dice.thrown[0].groups.map((g) => g.dice[0].succ), ['bloodcrown', 'halo']);
});

// Foundry sends a message and its updates to every client, whispers and blind
// rolls included, so the flag may hold nothing a player could read a result from.
for (const [kind, options, mode] of [
  ['whispered', { whisper: ['gm', 'p2'] }, 'gm'],
  ['blind', { whisper: ['gm'], blind: true }, 'blind'],
]) {
  test(`a ${kind} roll's flag is only a look, the same whether it crit or not`, async () => {
    reset();
    const written = [];
    for (const value of [20, 7]) {
      const msg = message(`m${value}`, [value], options);
      await rollRelay.onMessage(echo(msg.id, 'bloodcrown', {
        mode, total: value, dice: [{ sides: 20, value, crit: value === 20 ? 'succ' : '' }], outcome: 'Tier 3', label: 'Secret',
      }));
      assert.equal(msg.updates.length, 1, 'written for every answered roll, so its presence says nothing');
      written.push(msg.updates[0]);
    }
    assert.deepEqual(written[0], written[1]);
    assert.deepEqual(written[0], { [`flags.${SCOPE}.dicePick.0`]: { set: 'vampire', colour: 'ruby', succ: 'bloodcrown', fail: 'coffin' } });
  });
}

test('a player who can\'t see a roll\'s result throws nothing for it', async () => {
  reset();
  const made = message('m1', [20], { whisper: ['gm'], blind: true, visible: false });
  const thrown = [];
  const { registerChronicleDiceHooks } = await import('../scripts/chronicle-dice.mjs');
  registerChronicleDiceHooks();
  globalThis.ui = { notifications: { warn: () => thrown.push('warned') } };
  Hooks.callAll('createChatMessage', made);
  await settle();
  // No wait was started (and with no WebGL here, a started throw would have warned).
  assert.equal([...handlers.values()].filter((h) => h.name === 'updateChatMessage').length, 0);
  assert.deepEqual(thrown, []);
});

test('the same crit roll, seen by someone who can read it, does wait', async (t) => {
  reset();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.ui = { notifications: { warn() {} } };
  const { registerChronicleDiceHooks } = await import('../scripts/chronicle-dice.mjs');
  registerChronicleDiceHooks();
  Hooks.callAll('createChatMessage', message('m1', [20], { whisper: ['gm'], blind: true }));
  assert.equal([...handlers.values()].filter((h) => h.name === 'updateChatMessage').length, 1);
});
