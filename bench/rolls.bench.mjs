#!/usr/bin/env node
/**
 * Dice for a roll made in Foundry, both sides real: Chronicle's pick lands on
 * that roll's own message, a whisper's or blind roll's carries only a look,
 * and with Chronicle out of reach the dice still fly. Only the 3D engine is
 * stood in for.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { openWorld, waitFor, traffic } from './world.mjs';
import { FLAG, scenario } from './scenario.mjs';

const ROLLS = { modules: ['rolls'] };
const PICK_KEYS = ['colour', 'fail', 'set', 'succ'];

/** Vampire for the table, so each roll's fumble is Chronicle's random pick. */
async function vampireTable(seed, mine = null) {
  const at = `/campaigns/${seed.campaignId}/rolls`;
  const table = await seed.web.putJSON(`${at}/settings`, { diceSet: 'vampire', playersPick: true });
  assert.ok(table.status < 300, `dice settings: HTTP ${table.status}`);
  if (mine) {
    const own = await seed.web.putJSON(`${at}/my-dice`, mine);
    assert.ok(own.status < 300, `my dice: HTTP ${own.status}`);
  }
}

async function openRolls(world) {
  world.game.users.activeGM.isSelf = true;
  await openWorld(world, ROLLS);
  await waitFor(() => world.game.settings.get(FLAG, 'diceMemberLooks'), 10000, 'members\' dice');
}

/** A d20 roll made in Foundry chat, as the GM's client sees it. */
function chat(world, n, value = 20, extra = {}) {
  const results = [{ result: value, active: true }];
  const msg = {
    id: `benchRoll${String(n).padStart(7, '0')}`, author: world.game.user, whisper: [], blind: false,
    isRoll: true, isContentVisible: true, flags: {}, speaker: {}, flavor: 'Attack',
    rolls: [{ formula: '1d20', total: value, dice: [{ faces: 20, results }], toJSON: () => ({ terms: [{ faces: 20, results }] }) }],
    async update(change) {
      for (const [path, v] of Object.entries(change)) {
        const keys = path.split('.');
        const last = keys.pop();
        keys.reduce((o, k) => (o[k] ??= {}), this)[last] = v;
      }
      world.Hooks.callAll('updateChatMessage', this);
    },
    ...extra,
  };
  world.game.messages.set(msg.id, msg);
  world.Hooks.callAll('createChatMessage', msg, {}, world.game.user.id);
  return msg;
}

async function thrown(msg) {
  const { throwMessage } = await import('../scripts/chronicle-dice.mjs');
  const out = [];
  await throwMessage(msg, async () => ({ roll: async (groups, opts) => out.push({ groups, opts }) }));
  return out[0];
}

const pickOn = (msg) => msg.flags[FLAG]?.dicePick?.[0];

/** What Chronicle's own log holds for these messages, as its Table draws it. */
async function logged(seed, id) {
  const res = await seed.web.get(`/campaigns/${seed.campaignId}/rolls?limit=50`);
  const d = (await res.json()).rolls.find((r) => r.originId === id)?.rollerDice;
  return d && { set: d.set, colour: d.colour, succ: d.critSucc, fail: d.critFail };
}

const same = (a, b) => {
  for (const k of PICK_KEYS) assert.equal(a[k] ?? '', b[k] ?? '', k);
};

test('crits made close together are each thrown in the pick Chronicle logged for them', () => scenario('fvtt-rolls', async ({ seed, world }) => {
  await vampireTable(seed);
  await openRolls(world);
  const made = Array.from({ length: 8 }, (_, i) => chat(world, i + 1));
  const throws = await Promise.all(made.map(thrown));
  for (const [i, msg] of made.entries()) {
    const want = await logged(seed, msg.id);
    assert.ok(['bloodcrown', 'bleeding'].includes(want.succ), want.succ);
    same(pickOn(msg), want);
    assert.equal(throws[i].opts.table.fail, want.fail);
    assert.equal(throws[i].groups[0].dice[0].fail, want.fail);
  }
}));

test('a whispered and a blind roll get only a look on their message', () => scenario('fvtt-rolls', async ({ seed, world }) => {
  await vampireTable(seed);
  await openRolls(world);
  const gm = world.game.user.id;
  world.game.users.set('benchPlayer00001', { id: 'benchPlayer00001', name: 'Bench Player', isGM: false });
  const made = [
    chat(world, 11, 20, { whisper: [gm, 'benchPlayer00001'] }),
    chat(world, 12, 20, { whisper: [gm], blind: true }),
    chat(world, 13, 7, { whisper: [gm], blind: true }),
  ];
  await waitFor(() => made.every(pickOn), 10000, 'picks');
  for (const msg of made) {
    assert.deepEqual(Object.keys(msg.flags[FLAG]), ['dicePick']);
    assert.deepEqual(Object.keys(pickOn(msg)).sort(), PICK_KEYS);
  }
}));

test('with Chronicle out of reach a crit is still thrown, in the member\'s own dice', () => scenario('fvtt-rolls', async ({ seed, world }) => {
  await vampireTable(seed, { set: 'opal', critSucc: 'seal' });
  await openRolls(world);
  traffic.offline = true;
  try {
    const started = Date.now();
    const msg = chat(world, 21);
    const out = await thrown(msg);
    assert.ok(Date.now() - started >= 2400, 'it waited for an answer');
    assert.equal(pickOn(msg), undefined);
    assert.equal(out.opts.table.set, 'opal');
    assert.equal(out.opts.table.succ, 'seal');
  } finally {
    traffic.offline = false;
  }
}));
