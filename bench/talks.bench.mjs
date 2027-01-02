#!/usr/bin/env node
/**
 * A talk with an NPC, both sides real: the GM's client runs it in Chronicle
 * through the module, and a player raises a hand and rolls through that
 * client. The player's client is played by hand on the module socket, and
 * Chronicle's drawing, which needs a browser, is stood in for.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { openWorld, settle, waitFor } from './world.mjs';
import { scenario } from './scenario.mjs';
import { installTalkSystem } from './talk-system.mjs';
import { TALK_MSG, readTalkReply } from '../scripts/_npc-talk-relay.mjs';
import { decryptReply, generateRequestKeys } from '../scripts/_stash-crypto.mjs';
import { talks } from '../scripts/_npc-talk-open.mjs';

const ANA = 'benchPlayer00001';
const BO = 'benchPlayer00002';

/** Enough of a page for the module to load the drawing and keep its stage. */
function page() {
  const stages = [];
  const node = () => ({ style: { setProperty() {} }, remove() {}, append() {}, addEventListener() {}, getBoundingClientRect: () => ({}) });
  globalThis.window = Object.assign(new EventTarget(), { innerWidth: 1000 });
  globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  globalThis.document = {
    documentElement: { dataset: {} },
    body: node(),
    createElement: node,
    getElementById: () => null,
    querySelector: () => node(),
    head: {
      appendChild: (el) => {
        if (globalThis.Chronicle) globalThis.Chronicle.talkView = {
          player: () => assert.fail("a GM's screen shows the Director's side"),
          director: (cid, eid) => { const s = { eid, shown: 0 }; stages.push(s); return { show: () => { s.shown += 1; }, destroy: () => { s.gone = true; } }; },
        };
        queueMicrotask(() => el.onload?.());
      },
    },
  };
  return stages;
}

test('a talk end to end: started in Foundry, a hand, a roll from the player\'s own side, and nothing of the Director\'s on the way', () => scenario('fvtt-talk', async ({ seed, world }) => {
  const stages = page();
  await installTalkSystem(seed);
  await seed.enableClaiming();
  const ana = await seed.addPlayer('Ana');
  const bo = await seed.addPlayer('Bo');
  const types = await seed.chronicle.entityTypes();
  const character = types.find((x) => x.slug === 'character');
  const hero = await seed.chronicle.post('/entities', { name: 'Vessa', entity_type_id: character.id, is_private: false });
  await seed.declareFields(character.id, ['wit', 'nerve'].map((key) => ({ key, label: key, type: 'number' })));
  await seed.assignOwner(hero.id, ana.userId);
  await seed.chronicle.put(`/entities/${hero.id}/fields`, { fields_data: { wit: 3, nerve: 1 } });
  const npc = await seed.chronicle.post('/entities', { name: 'Ferryman Oll', entity_type_id: types.find((x) => x.id !== character.id).id, is_private: true });

  const emits = [];
  const ears = [];
  world.game.socket.emit = (...args) => emits.push(args);
  world.game.socket.on = (channel, fn) => ears.push(fn);
  world.game.users.activeGM.isSelf = true;
  await world.asPlayer(async () => {}, ANA);
  await world.asPlayer(async () => {}, BO);
  await openWorld(world, { modules: ['talks'] });
  await world.game.settings.set('chronicle-sync', 'userMappings', JSON.stringify({ [ana.userId]: ANA, [bo.userId]: BO }));
  const knocks = () => emits.filter(([, m]) => m.type === TALK_MSG.CHANGED).length;

  /** One player's client: ask, and open the sealed answer. */
  const ask = async (who, what, body) => {
    const keys = await generateRequestKeys();
    const requestId = `req${Math.random().toString(36).slice(2, 12)}`;
    for (const fn of ears) fn({ type: TALK_MSG.ASK, requestId, publicKey: keys.publicJwk, do: what, body }, who);
    const mine = ([, m]) => m.type === TALK_MSG.REPLY && m.requestId === requestId;
    await waitFor(() => emits.some(mine), 10000, 'an answer');
    const [, msg, to] = emits.find(mine);
    assert.deepEqual(to, { recipients: [who] });
    return readTalkReply(what === 'roll', await decryptReply(keys.privateKey, msg.envelope));
  };

  assert.equal(talks.can(), true, 'the sheet and the Cast panel can open a talk');
  assert.deepEqual((await ask(ANA, 'look')).body, { on: false });

  // A first refresh loads the drawing, whose requests the module then answers.
  await seed.chronicle.post(`/talk/npc/${npc.id}/start`, { showHidden: true });
  await waitFor(() => stages.length === 1, 10000, "the Director's screen");
  assert.equal(stages[0].eid, npc.id);
  await waitFor(() => knocks() > 0, 10000, 'the players were told');
  const at = `/campaigns/${seed.campaignId}/talk`;
  const C = globalThis.Chronicle;
  let view = await C.apiAction(`${at}/npc/${npc.id}`, {});
  assert.equal(view.entityId, npc.id);
  const act = async (body) => { view = await C.apiAction(`${at}/npc/${npc.id}`, { method: 'POST', body: { ...body, rev: view.rev } }); };
  await act({ do: 'set', pick: 'rivers', as: 'cares' });
  await act({ do: 'set', pick: 'iron', as: 'offends' });

  // Ana's screen: the NPC and her own hero, and none of what moves him.
  let mine = (await ask(ANA, 'look')).body;
  assert.equal(mine.name, 'Ferryman Oll');
  assert.deepEqual(mine.heroes, [{ id: hero.id, name: 'Vessa', hand: false }]);
  assert.deepEqual((await ask(BO, 'look')).body.heroes, []);
  mine = (await ask(ANA, 'hand', { hero: hero.id, up: true })).body;
  assert.equal(mine.heroes[0].hand, true);
  const refused = await ask(BO, 'hand', { hero: hero.id, up: false });
  assert.ok(refused.status >= 400 && refused.status < 500, `someone else's hero: ${refused.status}`);

  // The Director asks for a roll; only Ana is asked.
  view = await C.apiAction(`${at}/npc/${npc.id}`, {});
  assert.equal(view.heroes.find((h) => h.id === hero.id).hand, true);
  await act({ do: 'ask', hero: hero.id, pick: 'rivers' });
  mine = (await ask(ANA, 'look')).body;
  assert.deepEqual(mine.ask.stats.map((s) => [s.key, s.value]), [['wit', 3], ['nerve', 1]]);
  assert.equal((await ask(BO, 'look')).body.ask, undefined);
  const stolen = await ask(BO, 'roll', { ask: mine.ask.id, stat: 'wit', skill: '' });
  assert.ok(stolen.status >= 400 && stolen.status < 500, `someone else's roll: ${stolen.status}`);
  const rolled = await ask(ANA, 'roll', { ask: mine.ask.id, stat: 'wit', skill: '' });
  assert.equal(rolled.status, 200, JSON.stringify(rolled.body));
  assert.equal(rolled.body.roll.total, rolled.body.roll.dice.reduce((a, b) => a + b, 0) + 3);
  view = await C.apiAction(`${at}/npc/${npc.id}`, {});
  assert.equal(view.turns.at(-1).r.total, rolled.body.roll.total, "the Director's side has the same roll");
  await ask(ANA, 'roll', { ask: mine.ask.id, stat: 'wit', skill: '' });
  const turns = view.turns.length;
  view = await C.apiAction(`${at}/npc/${npc.id}`, {});
  assert.equal(view.turns.length, turns, 'a roll counts once');

  // What went to Ana holds nothing of the Director's, and nothing at all went in the clear.
  const told = JSON.stringify([mine, rolled.body]);
  for (const word of ['rivers', 'Rivers', 'Iron', npc.id, '"interest"', '"patience"']) assert.equal(told.includes(word), false, word);
  const clear = JSON.stringify(emits.map(([, m]) => ({ ...m, envelope: undefined })));
  for (const word of ['Ferryman', 'Vessa', npc.id, hero.id]) assert.equal(clear.includes(word), false, `${word} in the clear`);

  const before = knocks();
  await C.apiAction(`${at}/end`, { method: 'POST', body: {} });
  await waitFor(() => stages[0].gone && knocks() > before, 10000, 'the talk left every screen');
  assert.deepEqual((await ask(ANA, 'look')).body, { on: false });
  await settle();
  assert.equal(world.log.writes.filter((w) => JSON.stringify(w).includes('talk')).length, 0, 'nothing of it was saved in Foundry');
}, { refused: ['/talk/hand'] }));
