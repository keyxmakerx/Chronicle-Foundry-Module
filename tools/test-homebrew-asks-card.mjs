#!/usr/bin/env node
/**
 * The GM client's side of Homebrew asks, run against stand-ins for Foundry:
 * one whispered card per ask from the active GM only, no second card on a
 * replay, a card settled by an answer given in Chronicle, the Waiting tab or
 * the card itself, and nothing about an ask reaching a player.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const gm = { id: 'gm1', name: 'GM', isGM: true };
const gm2 = { id: 'gm2', name: 'GM2', isGM: true };
const player = { id: 'p1', name: 'Mira', isGM: false };

/** A chat log that keeps what ChatMessage.create and update are given. */
function installWorld({ me = gm, active = gm } = {}) {
  const messages = { contents: [] };
  const created = [];
  const hooks = [];
  globalThis.game = {
    user: me,
    users: { activeGM: active, contents: [gm, gm2, player] },
    messages,
    i18n: { localize: (k) => k, format: (k, d) => `${k} ${JSON.stringify(d)}` },
  };
  globalThis.Hooks = { callAll: (name) => hooks.push(name), on: () => 1, off: () => {} };
  globalThis.ChatMessage = {
    getWhisperRecipients: (who) => (who === 'GM' ? [gm, gm2] : []),
    create: async (data) => {
      const m = {
        ...data,
        author: gm,
        flags: structuredClone(data.flags),
        getFlag(scope, key) { return this.flags?.[scope]?.[key]; },
        async update(patch) { this.content = patch.content; this.flags = structuredClone(patch.flags); },
      };
      created.push(m);
      messages.contents.push(m);
      return m;
    },
  };
  return { messages, created, hooks };
}

const run = (id) => ({ id, recipe: 'Fate\'s pull', kind: 'ask', status: 'held', ask: { asker: 'Mira', ask: 'draw from Omens', later: [{ label: 'Add a condition' }] } });

function makeApi(list, posts = []) {
  return {
    get: async (path) => { assert.equal(path, '/homebrew/asks'); return { data: list.map(run), total: list.length }; },
    post: async (path, body) => { posts.push([path, body]); return {}; },
  };
}

const { HomebrewAsks } = await import('../scripts/homebrew-asks.mjs');

async function started(list, posts) {
  const asks = new HomebrewAsks();
  await asks.init(makeApi(list, posts));
  return asks;
}

test('a new ask posts one card whispered to the GMs, flagged with its run', async () => {
  const world = installWorld();
  const asks = await started(['r1']);
  await asks.onMessage({ type: 'homebrew.ask', payload: { id: 'r1', state: 'waiting' } });
  assert.equal(world.created.length, 1);
  const card = world.created[0];
  assert.deepEqual(card.whisper, ['gm1', 'gm2']);
  assert.equal(card.flags['chronicle-sync'].homebrewAsk.runId, 'r1');
  assert.match(card.content, /Mira wants to draw from Omens|CHRONICLE\.HomebrewAsk\.Wants/);
  assert.match(card.content, /data-hb-action="yes"/);
  assert.equal(asks.asks.length, 1);
});

test('a replay, a second message and the connect catch-up never double-post', async () => {
  const world = installWorld();
  const asks = await started(['r1', 'r2']);
  await asks.onMessage({ type: 'homebrew.ask', payload: { id: 'r1', state: 'waiting' } });
  await asks.onMessage({ type: 'homebrew.ask', payload: { id: 'r1', state: 'waiting' } });
  await asks.onInitialSync();
  assert.equal(world.created.length, 2);
  assert.deepEqual(world.created.map((m) => m.flags['chronicle-sync'].homebrewAsk.runId).sort(), ['r1', 'r2']);
  // Two overlapping refreshes post once each as well.
  const w2 = installWorld();
  const a2 = await started(['r9']);
  await Promise.all([a2.refresh({ post: true }), a2.refresh({ post: true })]);
  assert.equal(w2.created.length, 1);
});

test('a reloaded GM client finds the cards already in the chat log', async () => {
  const world = installWorld();
  const first = await started(['r1']);
  await first.onInitialSync();
  const second = await started(['r1']);
  await second.onInitialSync();
  assert.equal(world.created.length, 1);
});

test('only the active GM posts; another GM and a player post nothing, though a GM still keeps the list', async () => {
  const other = installWorld({ me: gm2, active: gm });
  const asks = await started(['r1']);
  await asks.onMessage({ type: 'homebrew.ask', payload: { id: 'r1', state: 'waiting' } });
  assert.equal(other.created.length, 0);
  assert.equal(asks.asks.length, 1);
  const none = installWorld({ me: player, active: gm });
  const p = await started(['r1']);
  await p.onMessage({ type: 'homebrew.ask', payload: { id: 'r1', state: 'waiting' } });
  assert.equal(none.created.length, 0);
});

test('an answer from the card or the Waiting tab goes to Chronicle and marks the card answered', async () => {
  const world = installWorld();
  const posts = [];
  const asks = await started(['r1'], posts);
  await asks.onInitialSync();
  const res = await asks.answer('r1', 'other', ' not tonight ');
  assert.deepEqual(res, { ok: true });
  assert.deepEqual(posts, [['/homebrew/asks/r1/answer', { answer: 'other', reply: 'not tonight' }]]);
  const flag = world.created[0].flags['chronicle-sync'].homebrewAsk;
  assert.equal(flag.state, 'other');
  assert.equal(flag.reply, 'not tonight');
  assert.doesNotMatch(world.created[0].content, /<button/);
  assert.equal(asks.asks.length, 0);
});

test('an answer given in Chronicle settles the card from the live message, and a later refresh leaves it', async () => {
  const world = installWorld();
  const list = ['r1'];
  const asks = new HomebrewAsks();
  await asks.init(makeApi(list));
  await asks.onInitialSync();
  list.length = 0;
  await asks.onMessage({ type: 'homebrew.answered', payload: { id: 'r1', state: 'no' } });
  assert.equal(world.created[0].flags['chronicle-sync'].homebrewAsk.state, 'no');
  const content = world.created[0].content;
  await asks.refresh({ post: true });
  assert.equal(world.created[0].content, content);
  assert.equal(world.created.length, 1);
});

test('a card whose ask left the list while nobody listened is settled by the next refresh', async () => {
  const world = installWorld();
  const list = ['r1'];
  const asks = new HomebrewAsks();
  await asks.init(makeApi(list));
  await asks.onInitialSync();
  list.length = 0;
  await asks.refresh();
  assert.equal(world.created[0].flags['chronicle-sync'].homebrewAsk.state, 'gone');
});

test('an answer someone else gave first, or a refusal, leaves the card waiting and says why', async () => {
  const world = installWorld();
  const api = makeApi(['r1']);
  api.post = async () => { throw Object.assign(new Error('conflict'), { status: 409 }); };
  const asks = new HomebrewAsks();
  await asks.init(api);
  await asks.onInitialSync();
  assert.deepEqual(await asks.answer('r1', 'yes'), { ok: false, code: 'answered' });
  assert.equal(world.created[0].flags['chronicle-sync'].homebrewAsk.state, 'waiting');
  api.post = async () => { throw Object.assign(new Error('no'), { status: 403 }); };
  assert.deepEqual(await asks.answer('r1', 'yes'), { ok: false, code: 'off' });
  assert.deepEqual(await asks.answer('r1', 'maybe'), { ok: false, code: 'unreachable' });
});

test('a list that cannot be read keeps the last asks and records why', async () => {
  installWorld();
  const api = makeApi(['r1']);
  const asks = new HomebrewAsks();
  await asks.init(api);
  await asks.refresh();
  api.get = async () => { throw Object.assign(new Error('gone'), { status: 404 }); };
  await asks.refresh();
  assert.equal(asks.error, 'missing');
  assert.equal(asks.asks.length, 1);
});

test('the ask never goes to players: whispered to GMs, no player-facing document, no socket', () => {
  const src = read('scripts/homebrew-asks.mjs');
  assert.match(src, /whisper: ChatMessage\.getWhisperRecipients\('GM'\)\.map\(\(u\) => u\.id\)/);
  assert.doesNotMatch(src, /socket/);
  assert.doesNotMatch(src, /JournalEntry|setFlag|setSetting|\.create\(\{[^}]*ownership/);
  assert.match(src, /if \(!this\._active\(\)\) return;/);
  for (const f of ['scripts/homebrew-asks-chat.mjs', 'scripts/dm-waiting.mjs']) assert.doesNotMatch(read(f), /socket/, f);
  // A card made by a player is not trusted, and its buttons are removed.
  const chat = read('scripts/homebrew-asks-chat.mjs');
  assert.match(chat, /const model = isGmAuthored\(message\) \? askFlagOf\(message\) : null;/);
  assert.match(chat, /if \(!game\.user\.isGM \|\| !model \|\| model\.state !== CARD_STATE\.WAITING\) \{\s*controls\.forEach\(\(c\) => c\.remove\(\)\);/);
  assert.match(chat, /asks\.answer\(model\.runId,/);
});
