#!/usr/bin/env node
/**
 * The Satchel's Trackers tab relay: who may ask, which member is read (the
 * asker's own, whatever the request says), what a player is given back, and
 * the round trip with real encryption as the GM's and the player's clients
 * run it. Also pins the wiring: the answer is sealed, only a GM's notice or
 * answer counts, and the GM's own Satchel has no tab.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  BOARD_PATH, TRACKERS_MSG, TRACKERS_WS, boardErrorFrom, boardReply, isRequestId, isTrackersMessage, memberBoardPath,
  planBoardAsk, readReply,
} from '../scripts/_trackers-relay.mjs';
import { decryptReply, encryptReply, generateRequestKeys } from '../scripts/_stash-crypto.mjs';
import { showTrackersTab } from '../scripts/_satchel.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const MAPPINGS = { 'member-mira': 'f-mira', 'member-gm': 'f-gm' };

test('message types and the live message name', () => {
  assert.equal(TRACKERS_MSG.LIST, 'trackers:list');
  assert.equal(TRACKERS_MSG.CHANGED, 'trackers:changed');
  assert.equal(TRACKERS_WS, 'trackers.changed');
  assert.ok(isTrackersMessage({ type: 'trackers:list' }));
  assert.ok(!isTrackersMessage({ type: 'stash:request' }) && !isTrackersMessage(null) && !isTrackersMessage({ type: 5 }));
  assert.ok(isRequestId('abcd1234') && !isRequestId('short') && !isRequestId('has space!!'));
});

test('the board is read for the member the sender is matched to, never one the request names', async () => {
  const { publicJwk } = await generateRequestKeys();
  const ask = { requestId: 'abcd1234efgh', publicKey: publicJwk };
  const plan = planBoardAsk({ ...ask, member: 'member-gm', userId: 'f-gm', user: 'member-gm' }, { senderId: 'f-mira', senderIsGM: false, mappings: MAPPINGS });
  assert.deepEqual(plan, { ok: true, member: 'member-mira', path: '/trackers/board?user=member-mira' });
  assert.equal(memberBoardPath('a b&c'), `${BOARD_PATH}?user=a%20b%26c`);
});

test('a sender with no link, a GM sender, a bad request or a bad key gets nothing read', async () => {
  const { publicJwk } = await generateRequestKeys();
  const ok = { requestId: 'abcd1234efgh', publicKey: publicJwk };
  assert.deepEqual(planBoardAsk(ok, { senderId: 'f-tam', senderIsGM: false, mappings: MAPPINGS }), { ok: false, code: 'no_mapping' });
  assert.deepEqual(planBoardAsk(ok, { senderId: 'f-gm', senderIsGM: true, mappings: MAPPINGS }), { ok: false, code: 'not_player' });
  assert.deepEqual(planBoardAsk({ ...ok, requestId: 'x' }, { senderId: 'f-mira', senderIsGM: false, mappings: MAPPINGS }), { ok: false, code: 'bad_request' });
  assert.deepEqual(planBoardAsk({ ...ok, publicKey: { kty: 'oct' } }, { senderId: 'f-mira', senderIsGM: false, mappings: MAPPINGS }), { ok: false, code: 'bad_request' });
  assert.deepEqual(planBoardAsk(ok, { senderId: '', senderIsGM: false, mappings: MAPPINGS }), { ok: false, code: 'not_player' });
  assert.deepEqual(planBoardAsk(ok, { senderId: 'f-mira', senderIsGM: false, mappings: null }), { ok: false, code: 'no_mapping' });
});

test('a failed read is answered with a code, not Chronicle\'s words', () => {
  assert.deepEqual(boardErrorFrom({ status: 403 }), { code: 'off' });
  assert.deepEqual(boardErrorFrom({ status: 404 }), { code: 'missing' });
  assert.deepEqual(boardErrorFrom({ status: 500, serverMessage: 'secret' }), { code: 'unreachable' });
  assert.deepEqual(boardErrorFrom(new Error('network')), { code: 'unreachable' });
  assert.deepEqual(boardReply({ error: { status: 503, serverMessage: 'secret' } }), { ok: false, error: { code: 'unreachable' } });
});

const board = { data: [{ page: { id: 'p1', name: 'Bell' }, trackers: [
  { id: 't1', kindId: 'k', name: 'Clock', shape: 'clock', visibility: 'everyone', value: 2, min: 0, max: 4, now: 'x', canChange: true, logCount: 9, log: [{ note: 'hush' }] },
  { id: 't2', kindId: 'k', name: 'Hunger', shape: 'count', visibility: 'directors', value: 6, min: 0, max: 8, now: 'y' },
] }] };

test('the sealed round trip gives the asker a rebuilt board, and another client\'s key cannot open it', async () => {
  const asker = await generateRequestKeys();
  const other = await generateRequestKeys();
  const sealed = await encryptReply(asker.publicJwk, boardReply({ body: board }));
  const opened = await decryptReply(asker.privateKey, sealed);
  const reply = readReply(opened);
  assert.equal(reply.ok, true);
  assert.deepEqual(reply.data[0].trackers.map((t) => t.name), ['Clock']);
  const json = JSON.stringify(opened);
  for (const leak of ['Hunger', 'canChange', 'hush', 'logCount']) assert.ok(!json.includes(leak), leak);
  await assert.rejects(() => decryptReply(other.privateKey, sealed));
});

test('the player\'s client rebuilds a reply again, so a forged one adds nothing', () => {
  const reply = readReply({ ok: true, data: board.data });
  assert.deepEqual(reply.data[0].trackers.map((t) => t.name), ['Clock']);
  assert.deepEqual(readReply({ ok: false, error: { code: 'no_mapping' } }), { ok: false, error: { code: 'no_mapping' } });
  assert.deepEqual(readReply(null), { ok: false, error: { code: 'unreachable' } });
  assert.deepEqual(readReply({ ok: true, data: 'junk' }), { ok: true, data: [] });
});

test('the GM\'s Satchel has no Trackers tab, a player\'s does', () => {
  assert.equal(showTrackersTab({ isGM: true }), false);
  assert.equal(showTrackersTab({ isGM: false }), true);
});

test('the relay answers sealed, only for the active GM, only from a GM\'s notice or answer', () => {
  const src = read('scripts/trackers-relay.mjs');
  // The asker comes from the socket layer; the payload names no user.
  assert.match(src, /game\.socket\.emit\(CHANNEL, \{ type: TRACKERS_MSG\.LIST, requestId: id, publicKey: pair\.publicJwk \}\)/);
  assert.match(src, /senderIsGM: game\.users\.get\(senderId\)\?\.isGM === true, mappings: getUserMappings\(\)/);
  assert.match(src, /const envelope = await encryptReply\(data\.publicKey, body\);/);
  assert.match(src, /\{ recipients: \[senderId\] \}/);
  assert.match(src, /case TRACKERS_MSG\.LIST:\s*if \(isActiveGM\(\)\) instance\?\.handleList\(data, senderId\);/);
  assert.match(src, /case TRACKERS_MSG\.CHANGED:\s*if \(fromGM\) Hooks\.callAll\(TRACKERS_CHANGED_HOOK\);/);
  assert.match(src, /case TRACKERS_MSG\.LIST_REPLY:\s*if \(fromGM && data\.toUserId === game\.user\.id\) settleSealed\(data\);/);
  // The knock holds no data, and only the active GM sends it.
  assert.match(src, /if \(isActiveGM\(\)\) game\.socket\.emit\(CHANNEL, \{ type: TRACKERS_MSG\.CHANGED \}\);/);
  assert.match(src, /if \(!isActiveGM\(\) \|\| !askLimit\(senderId\)\) return;/);
});

test('the tab refetches on a notice and when a GM comes back, and is torn down with the Satchel', () => {
  const tab = read('scripts/trackers-tab.mjs');
  assert.match(tab, /Hooks\.on\(TRACKERS_CHANGED_HOOK, onChanged\)/);
  assert.match(tab, /Hooks\.off\(TRACKERS_CHANGED_HOOK, onChanged\)/);
  assert.match(tab, /Hooks\.on\('userConnected', onUser\)/);
  assert.match(tab, /Hooks\.off\('userConnected', onUser\)/);
  const satchel = read('scripts/satchel.mjs');
  assert.match(satchel, /else if \(this\.tab === 'trackers'\) this\._showTrackers\(\);/);
  assert.match(satchel, /this\._closeCutscenes\(\);\s*this\._closeTrackers\(\);/);
  assert.match(satchel, /trackers\.hidden = !showTrackersTab\(game\.user\)/);
});

test('Chronicle\'s live types are allowed through, and the relay and cards are registered', () => {
  const api = read('scripts/api-client.mjs');
  assert.match(api, /'trackers\.',/);
  assert.match(api, /'homebrew\.',/);
  assert.match(api, /'decks\.',/);
  const mod = read('scripts/module.mjs');
  assert.match(mod, /syncManager\.registerModule\(new TrackersRelay\(\)\);/);
  assert.match(mod, /syncManager\.registerModule\(new HomebrewAsks\(\)\);/);
  assert.match(mod, /syncManager\.registerModule\(new DecksRelay\(\)\);/);
  assert.match(mod, /registerTrackers\(\);\s*registerDecks\(\);\s*registerHomebrewAsksChat\(\);/);
});
