#!/usr/bin/env node
/**
 * Things a character says in passing: which line comes next, when nobody may
 * speak, and that a player's client is only ever sent the words being said.
 *
 * Run: node --test tools/test-npc-sayings.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLOSE, EARSHOT, SPEAKER_GAP_MS, VOICE_GAP_MS, caught, clarity, gapOf, listeners, maySpeakAlone, pickLine, pickMurmur, readPage, wordOrder, wordsHeard,
} from '../scripts/_npc-sayings.mjs';
import { decryptReply, encryptReply, generateRequestKeys } from '../scripts/_stash-crypto.mjs';

/** Sealing takes real time, also while a test holds the clock. */
const realTimeout = globalThis.setTimeout;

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
  const ok = { now: 1e9, lastVoiceAt: 0, lastSpokeAt: 0, way: 'near', hidden: false, playerOwned: false, paused: false, talkOn: false, quiet: false };
  assert.equal(maySpeakAlone(ok), true);
  assert.equal(maySpeakAlone({ ...ok, way: 'press' }), false);
  for (const no of ['hidden', 'playerOwned', 'paused', 'talkOn', 'quiet']) assert.equal(maySpeakAlone({ ...ok, [no]: true }), false, no);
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
    { entityId: 'e1', way: 'near', sayings: [{ id: 'a', line: 'Hm.', moment: 'near', once: true, said: 2 }] });
});

test('an unknown way of speaking reads as the first', () => {
  assert.equal(readPage({ entityId: 'e', way: 'shout', sayings: [] }).way, 'near');
  assert.equal(readPage({ entityId: 'e', way: 'overheard', sayings: [] }).way, 'overheard');
});

test('distance is the floor between two tokens, and another floor is out of reach', () => {
  const at = (x, y, more) => ({ x: x * 100, y: y * 100, width: 1, height: 1, ...more });
  assert.equal(gapOf(at(0, 0), at(1, 0), 100), 0);
  assert.equal(gapOf(at(0, 0), at(3, 0), 100), 2);
  assert.ok(gapOf(at(0, 0), at(1, 1), 100) < CLOSE);
  assert.equal(gapOf(at(0, 0, { width: 2, height: 2 }), at(2, 0, { y: 50 }), 100), 0);
  assert.equal(gapOf(at(0, 0, { level: 'a' }), at(1, 0, { level: 'b' }), 100), Infinity);
  assert.equal(clarity(0), 1);
  assert.equal(clarity(EARSHOT), 0);
  assert.equal(clarity(NaN), 0);
  assert.ok(clarity(3) > clarity(6));
});

test('closer adds words and never swaps them', () => {
  const line = 'Paid her twice to sink her own ship.';
  const order = wordOrder(line);
  assert.equal(caught(line, order, 8), line);
  assert.equal(caught(line, order, 0), '');
  assert.equal(caught('a b c d', [3, 0, 1, 2], 1), '\u2026 d');
  assert.equal(caught('a b c d', [3, 0, 1, 2], 2), 'a \u2026 d');
  let had = [];
  for (let n = 1; n <= 8; n += 1) {
    const words = order.slice(0, n);
    assert.ok(had.every((w) => words.includes(w)));
    had = words;
  }
  assert.equal(wordsHeard(8, 0), 0);
  assert.equal(wordsHeard(8, 0.01), 1);
  assert.equal(wordsHeard(8, 1), 8);
});

test('someone overheard murmurs more often', () => {
  const all = [{ id: 'a', way: 'near' }, { id: 'b', way: 'overheard' }];
  const got = [0, 0.3, 0.6, 0.9].map((r) => pickMurmur(all, () => r).id);
  assert.deepEqual(got, ['a', 'b', 'b', 'b']);
  assert.equal(pickMurmur([]), null);
});

// ---- The client, against a stand-in Foundry ----------------------------------

const world = (() => {
  const sent = [];
  const bubbles = [];
  const heard = [];
  const calls = [];
  const handlers = {};
  const flags = {};
  const scene = { id: 'inn', grid: { size: 100 } };
  const td = {
    id: 't1', name: 'Old Bram', hidden: false, parent: scene, actorId: 'x', actor: { hasPlayerOwner: false },
    x: 0, y: 0, width: 1, height: 1, getFlag: (_s, k) => flags[k],
  };
  const hero = (id, owner, x) => ({
    id, name: id, hidden: false, parent: scene, x, y: 0, width: 1, height: 1, getFlag: () => undefined,
    actor: { hasPlayerOwner: true, testUserPermission: (u) => u.id === owner },
  });
  const near = hero('vessa', 'mira', 2000);
  const far = hero('corin', 'tomas', 2000);
  scene.tokens = { contents: [td, near, far], get: (id) => (id === 't1' ? td : undefined) };
  const gm = { id: 'gm', isGM: true, active: true, viewedScene: 'inn' };
  const mira = { id: 'mira', isGM: false, active: true, viewedScene: 'inn' };
  const tomas = { id: 'tomas', isGM: false, active: false, viewedScene: 'inn' };
  const users = [gm, mira, tomas];
  users.get = (id) => users.find((u) => u.id === id);
  users.activeGM = gm;
  const page = { entityId: 'e1', way: 'near', sayings: [s('a', 'any', { line: 'Mind <b>the</b> step & all.' }), s('b')] };
  globalThis.foundry = { applications: { api: {} }, utils: {} };
  globalThis.game = {
    user: gm, users, paused: false, actors: new Map(), combats: { contents: [] },
    journal: [{ name: 'Old Bram', getFlag: (_s, k) => ({ entityId: 'e1', entityType: 'NPCs' }[k]) }],
    socket: { on: (_c, fn) => { handlers.socket = fn; }, emit: (_c, data, opts) => sent.push({ data, to: opts?.recipients }) },
    i18n: { localize: (k) => k, format: (k) => k }, settings: { get: () => undefined },
  };
  globalThis.setInterval = (fn) => { handlers.tick = fn; };
  globalThis.document = { hidden: false };
  globalThis.CONFIG = { Canvas: { polygonBackends: { sound: { testCollision: () => handlers.wall === true } } } };
  globalThis.Hooks = { on: (name, fn) => { handlers[name] = fn; }, once: () => {}, callAll: (name, data) => { if (name === 'chronicleNpcSaid') heard.push([name, data]); } };
  globalThis.ui = { notifications: { info: (m) => calls.push(['note', m]) } };
  globalThis.canvas = {
    ready: true, scene, tokens: { get: () => ({ visible: true, document: td }) },
    hud: { bubbles: { say: async (_t, text, opts) => { bubbles.push([text, opts]); } } },
  };
  const api = {
    get: async (p) => { calls.push(['get', p]); return { pages: [page] }; },
    post: async (p) => { calls.push(['post', p]); },
  };
  return { sent, bubbles, heard, calls, handlers, flags, td, page, api, mira, tomas, near, far };
})();

test('the GM client speaks, tells players only the words, and reports it', async (t) => {
  const { npcSay, npcSayings, registerNpcSayings } = await import('../scripts/npc-sayings.mjs');
  const w = world;
  registerNpcSayings();
  await new Promise((ok) => setTimeout(ok, 50));
  w.sent.length = 0;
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
  assert.equal(w.calls.filter((c) => c[0] === 'post').length, 1, 'a line no player heard is not counted');
  assert.deepEqual(w.bubbles.map((b) => b[0].replace(/\u200b/g, '').trimEnd()).sort(), ['Mind &lt;b&gt;the&lt;/b&gt; step &amp; all.', 'line b']);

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

test('an overheard line reaches each player only as far as their hero can catch it', async (t) => {
  const { npcSay, npcSayings, sayLine } = await import('../scripts/npc-sayings.mjs');
  const w = world;
  const line = 'Paid her twice to sink her own ship.';
  w.page.way = 'overheard';
  w.page.sayings = [s('o', 'any', { line })];
  w.mira.viewedScene = 'inn';
  w.tomas.active = true;
  const keys = { mira: await generateRequestKeys(), tomas: await generateRequestKeys() };
  for (const id of ['mira', 'tomas']) w.handlers.socket({ type: 'npc-ear', publicKey: keys[id].publicJwk }, id);
  // What a player's own window can read of what was sent to them.
  const to = async (id) => {
    await new Promise((ok) => realTimeout(ok, 40));
    return Promise.all(w.sent.filter((m) => m.to?.includes(id)).map(async ({ data }) => (
      data.envelope ? decryptReply(keys[id].privateKey, data.envelope) : data)));
  };
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 2e9 });
  await npcSayings.init(w.api);

  w.sent.length = 0;
  assert.equal(await npcSay(w.td), false, 'nobody is in earshot');
  assert.equal(w.sent.length, 0);

  w.near.x = 100;
  w.far.x = 700;
  assert.equal(await npcSay(w.td), true);
  assert.equal((await to('mira'))[0].line, line);
  const part = (await to('tomas'))[0].line.split(' ');
  assert.ok(part.includes('\u2026') && part.length < 8, part.join(' '));
  assert.ok(w.sent.every((m) => m.data.line === undefined), 'overheard words never travel in the open');
  const mine = w.sent.find((m) => m.to.includes('mira'));
  await assert.rejects(decryptReply(keys.tomas.privateKey, mine.data.envelope), 'another player cannot open it');
  assert.ok(w.sent.every((m) => m.to.length === 1), 'no two players share a message with words');

  // Walking closer while it is being said adds words; walking off takes none back.
  const move = async (x) => {
    w.far.x = x;
    w.handlers.updateToken(w.far, { x });
    t.mock.timers.tick(500);
    await new Promise((ok) => setImmediate(ok));
  };
  await move(400);
  assert.equal((await to('tomas')).length, 2);
  assert.equal((await to('tomas'))[1].more, true);
  await move(700);
  assert.equal((await to('tomas')).length, 2);
  await move(100);
  assert.equal((await to('tomas'))[2].line, line);

  // A wall makes it further off, and out of earshot means no words at all.
  w.sent.length = 0;
  w.far.x = 600;
  w.handlers.wall = true;
  await sayLine(w.td, 'o');
  assert.deepEqual(Object.keys((await to('tomas'))[0]).sort(), ['sceneId', 'tokenId', 'type']);
  w.handlers.wall = false;
  w.page.way = 'near';
});

test('a player opens only what was sealed to them', async () => {
  const w = world;
  const bubble = () => w.bubbles.at(-1)?.[0].replace(/\u200b/g, '').trim();
  w.sent.length = 0;
  w.handlers.socket({ type: 'npc-ear-ask' }, 'gm');
  await new Promise((ok) => setTimeout(ok, 50));
  const { publicKey } = w.sent.find((m) => m.data.type === 'npc-ear').data;
  const envelope = await encryptReply(publicKey, { line: 'Hush, now.' });
  const said = { type: 'npc-said', sceneId: 'inn', tokenId: 't1', envelope };
  await w.handlers.socket({ ...said, toUserId: 'mira' }, 'gm');
  assert.notEqual(bubble(), 'Hush, now.');
  await w.handlers.socket({ ...said, toUserId: 'gm' }, 'mira');
  assert.notEqual(bubble(), 'Hush, now.', 'a player cannot speak for an NPC');
  await w.handlers.socket({ ...said, toUserId: 'gm' }, 'gm');
  assert.equal(bubble(), 'Hush, now.');
});

test('two asking at once: only one speaks, and the other leaves the lock alone', async (t) => {
  const { npcSay, npcSayings } = await import('../scripts/npc-sayings.mjs');
  const w = world;
  t.mock.timers.enable({ apis: ['Date'], now: 2.5e9 });
  w.page.sayings = [s('a'), s('b'), s('c')];
  await npcSayings.init(w.api);
  w.near.x = 100;
  const got = await Promise.all([npcSay(w.td), npcSay(w.td), npcSay(w.td)]);
  assert.deepEqual(got, [true, false, false]);
});

test('a hero who walks up is greeted once, and a press-only character keeps quiet', async (t) => {
  const { npcSay, npcSayings } = await import('../scripts/npc-sayings.mjs');
  const w = world;
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 3e9 });
  w.page.way = 'near';
  w.page.sayings = [s('a'), s('b'), s('c'), s('d')];
  w.near.x = w.far.x = 2000;
  await npcSayings.init(w.api);
  const walk = async (td, x) => {
    td.x = x;
    w.handlers.updateToken(td, { x });
    t.mock.timers.tick(500);
    for (let i = 0; i < 5; i += 1) await new Promise((ok) => setImmediate(ok));
  };
  const said = () => w.calls.filter((c) => c[0] === 'post').length;
  const before = said();
  await walk(w.near, 100);
  assert.equal(said(), before + 1);
  t.mock.timers.tick(SPEAKER_GAP_MS);
  await walk(w.near, 0);
  assert.equal(said(), before + 1, 'still beside them');
  await walk(w.near, 2000);
  await walk(w.near, 100);
  assert.equal(said(), before + 2, 'came back');

  t.mock.timers.tick(200 * 1000);
  w.handlers.tick();
  for (let i = 0; i < 5; i += 1) await new Promise((ok) => setImmediate(ok));
  assert.equal(said(), before + 3, 'a murmur with a hero in earshot');

  w.page.way = 'press';
  await npcSayings.init(w.api);
  t.mock.timers.tick(SPEAKER_GAP_MS);
  assert.equal(await npcSay(w.td), false);
});

test('an older Chronicle is asked once', async () => {
  const { npcSay, npcSayings } = await import('../scripts/npc-sayings.mjs');
  let asked = 0;
  await npcSayings.init({ get: async () => { asked += 1; throw Object.assign(new Error('gone'), { status: 404 }); } });
  await npcSay(world.td);
  assert.equal(asked, 1);
});
