#!/usr/bin/env node
/**
 * Things a character says in passing: which line comes next, when nobody may
 * speak, and that a player's client is only ever sent the words being said.
 *
 * Run: node --test tools/test-npc-sayings.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { SPEAKER_GAP_MS, VOICE_GAP_MS, listeners, maySpeakAlone, pickLine, readPage } from '../scripts/_npc-sayings.mjs';

const s = (id, moment = 'any', more = {}) => ({ id, line: `line ${id}`, moment, once: false, said: 0, ...more });
const ids = (sayings, when) => {
  const out = new Set();
  for (let i = 0; i < 20; i += 1) out.add(pickLine(sayings, { ...when, rand: () => i / 20 })?.saying.id);
  return [...out].sort().join(' ');
};

test('a moment gets only the lines that fit it', () => {
  const all = [s('a'), s('b'), s('n', 'near'), s('f', 'fight')];
  assert.equal(ids(all, {}), 'a b');
  assert.equal(ids(all, { moment: 'near' }), 'n');
  assert.equal(ids(all, { moment: 'near', round: ['n'] }), 'a b');
  assert.equal(ids(all, { fight: true }), 'f');
  assert.equal(ids(all, { moment: 'near', fight: true }), 'f');
  assert.equal(pickLine([s('a')], { fight: true }), null);
  assert.equal(pickLine([], {}), null);
  assert.equal(pickLine([s('a', 'someday')], {}), null);
});

test('no line returns until the others were used, and never twice running', () => {
  const all = [s('a'), s('b'), s('c'), s('n', 'near')];
  let round = [];
  const order = [];
  for (let i = 0; i < 30; i += 1) {
    const got = pickLine(all, { round });
    round = got.round;
    order.push(got.saying.id);
  }
  for (let i = 0; i < 30; i += 3) assert.equal([...order.slice(i, i + 3)].sort().join(''), 'abc');
  for (let i = 1; i < 30; i += 1) assert.notEqual(order[i], order[i - 1]);
  assert.ok(round.length <= 4, 'the round never grows past the lines');
  assert.equal(pickLine([s('a')], { round: ['a'] }).saying.id, 'a');
});

test('a line said only once is not picked again', () => {
  assert.equal(pickLine([s('a', 'any', { once: true, said: 1 })], {}), null);
  assert.equal(pickLine([s('a', 'any', { once: true })], {}).saying.id, 'a');
});

test('nobody speaks by themselves when it is not their time', () => {
  const ok = { now: 1e9, lastVoiceAt: 0, lastSpokeAt: 0, byHand: false, hidden: false, playerOwned: false, paused: false, talkOn: false };
  assert.equal(maySpeakAlone(ok), true);
  for (const no of ['byHand', 'hidden', 'playerOwned', 'paused', 'talkOn']) assert.equal(maySpeakAlone({ ...ok, [no]: true }), false, no);
  assert.equal(maySpeakAlone({ ...ok, lastVoiceAt: ok.now - VOICE_GAP_MS + 1 }), false);
  assert.equal(maySpeakAlone({ ...ok, lastVoiceAt: ok.now - VOICE_GAP_MS, lastSpokeAt: ok.now - SPEAKER_GAP_MS + 1 }), false);
  assert.equal(maySpeakAlone({ ...ok, lastVoiceAt: undefined, lastSpokeAt: undefined }), true);
});

test('only people looking at the scene are sent the words', () => {
  const users = [
    { id: 'gm', active: true, viewedScene: 'inn' }, { id: 'mira', active: true, viewedScene: 'inn' },
    { id: 'tomas', active: true, viewedScene: 'road' }, { id: 'away', active: false, viewedScene: 'inn' },
  ];
  assert.deepEqual(listeners(users, 'inn', 'gm'), { words: ['mira'], rest: ['tomas'] });
});

test("Chronicle's answer is read defensively", () => {
  assert.equal(readPage(null), null);
  assert.equal(readPage({ entityId: 'e1' }), null);
  assert.deepEqual(readPage({ entityId: 'e1', sayings: [{ id: 'a', line: 'Hm.', moment: 'near', once: true, said: 2 }, { id: 'b' }, null] }),
    { entityId: 'e1', byHand: false, sayings: [{ id: 'a', line: 'Hm.', moment: 'near', once: true, said: 2 }] });
});

// ---- The client, against a stand-in Foundry ----------------------------------

const world = (() => {
  const sent = [];
  const bubbles = [];
  const heard = [];
  const calls = [];
  const handlers = {};
  const flags = {};
  const scene = { id: 'inn' };
  const td = {
    id: 't1', name: 'Old Bram', hidden: false, parent: scene, actorId: 'x', actor: { hasPlayerOwner: false },
    getFlag: (_s, k) => flags[k],
  };
  scene.tokens = { contents: [td], get: (id) => (id === 't1' ? td : undefined) };
  const gm = { id: 'gm', isGM: true, active: true, viewedScene: 'inn' };
  const mira = { id: 'mira', isGM: false, active: true, viewedScene: 'inn' };
  const users = [gm, mira];
  users.get = (id) => users.find((u) => u.id === id);
  users.activeGM = gm;
  const page = { entityId: 'e1', byHand: false, sayings: [s('a', 'any', { line: 'Mind <b>the</b> step & all.' }), s('b')] };
  globalThis.foundry = { applications: { api: {} }, utils: {} };
  globalThis.game = {
    user: gm, users, paused: false, actors: new Map(), combats: { contents: [] },
    journal: [{ name: 'Old Bram', getFlag: (_s, k) => ({ entityId: 'e1', entityType: 'NPCs' }[k]) }],
    socket: { on: (_c, fn) => { handlers.socket = fn; }, emit: (_c, data, opts) => sent.push({ data, to: opts?.recipients }) },
    i18n: { localize: (k) => k, format: (k) => k }, settings: { get: () => undefined },
  };
  globalThis.Hooks = { on: () => {}, once: () => {}, callAll: (name, data) => heard.push([name, data]) };
  globalThis.ui = { notifications: { info: (m) => calls.push(['note', m]) } };
  globalThis.canvas = {
    ready: true, scene, tokens: { get: () => ({ visible: true, document: td }) },
    hud: { bubbles: { say: async (_t, text, opts) => { bubbles.push([text, opts]); } } },
  };
  const api = {
    get: async (p) => { calls.push(['get', p]); return { pages: [page] }; },
    post: async (p) => { calls.push(['post', p]); },
  };
  return { sent, bubbles, heard, calls, handlers, flags, td, page, api, mira };
})();

test('the GM client speaks, tells players only the words, and reports it', async (t) => {
  const { npcSay, npcSayings, registerNpcSayings } = await import('../scripts/npc-sayings.mjs');
  const w = world;
  registerNpcSayings();
  assert.equal(await npcSay(w.td), false, 'nothing to say before Chronicle answers');
  await npcSayings.init(w.api);
  assert.deepEqual(w.calls[0], ['get', '/sayings?pages=e1']);
  t.mock.timers.enable({ apis: ['Date'], now: 1e9 });

  w.flags.talking = { at: 1e9 };
  assert.equal(await npcSay(w.td), false, 'quiet while the GM talks as someone');
  delete w.flags.talking;
  assert.equal(await npcSay(w.td, { moment: 'any' }), true);
  assert.equal(w.sent.length, 1);
  assert.deepEqual(Object.keys(w.sent[0].data).sort(), ['line', 'sceneId', 'tokenId', 'type']);
  assert.deepEqual(w.sent[0].to, ['mira']);
  assert.deepEqual(w.heard[0], ['chronicleNpcSaid', { sceneId: 'inn', tokenId: 't1' }]);
  assert.match(w.calls.at(-1)[1], /^\/sayings\/[ab]\/said$/);
  assert.equal(await npcSay(w.td), false, 'too soon');

  t.mock.timers.tick(SPEAKER_GAP_MS);
  w.mira.viewedScene = 'road';
  assert.equal(await npcSay(w.td), true);
  assert.equal(w.sent[1].data.line, undefined, 'someone on another scene gets no words');
  assert.deepEqual(w.bubbles.map((b) => b[0]).sort(), ['Mind &lt;b&gt;the&lt;/b&gt; step &amp; all.', 'line b']);

  t.mock.timers.tick(SPEAKER_GAP_MS);
  w.td.hidden = true;
  assert.equal(await npcSay(w.td), false, 'hidden');
  await npcSayings.onMessage({ type: 'npc.say', resourceId: 'e1', payload: { sayingId: 'a' } });
  assert.deepEqual(w.calls.at(-1), ['note', 'CHRONICLE.Sayings.Hidden']);
  w.td.hidden = false;
  await npcSayings.onMessage({ type: 'npc.say', resourceId: 'e1', payload: { sayingId: 'a' } });
  assert.equal(w.bubbles.length, 3, 'a press is not held back');

  w.handlers.socket({ type: 'npc-said', sceneId: 'inn', tokenId: 't1', line: 'I am a traitor' }, 'mira');
  assert.equal(w.bubbles.length, 3, "a player can't make an NPC speak");

  game.user = w.mira;
  assert.equal(await npcSay(w.td), false, 'a player client never picks a line');
  game.user = game.users.get('gm');
  assert.equal(await npcSay(null), false, 'never throws');
});

test('an older Chronicle is asked once', async () => {
  const { npcSay, npcSayings } = await import('../scripts/npc-sayings.mjs');
  let asked = 0;
  await npcSayings.init({ get: async () => { asked += 1; throw Object.assign(new Error('gone'), { status: 404 }); } });
  await npcSay(world.td);
  assert.equal(asked, 1);
});
