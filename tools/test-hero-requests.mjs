#!/usr/bin/env node
/**
 * Hero picks waiting on the Director ("Ask first" in Chronicle) in Table
 * tools' Waiting tab: what is read, what an answer sends, and that a row
 * can't carry markup.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { NOTE_MAX, cleanRequests, noteBody, requestRowHtml } from '../scripts/_hero-requests.mjs';

const hooks = [];
globalThis.Hooks = { callAll: (name) => hooks.push(name), on: () => 1, off: () => {} };
const { ASKS_HOOK } = await import('../scripts/homebrew-asks.mjs');
const { HeroRequests, waitingCount } = await import('../scripts/hero-requests.mjs');

const row = (id, over = {}) => ({ id, entryName: 'Fury', fieldLabel: 'Class', playerName: 'Pat', entityName: 'Corro', userId: 'u1', ...over });
const fail = (status) => Object.assign(new Error('no'), { status });

async function started(api) {
  const s = new HeroRequests();
  await s.init({ get: async () => ({ data: [row(7), row(8)], total: 2 }), post: async () => null, ...api });
  await s.onInitialSync();
  return s;
}

test('rows without an id or an entry are left out', () => {
  assert.deepEqual(cleanRequests({ data: [row(7), row(0), row('8'), row(9, { entryName: '' }), null] }),
    [{ id: '7', player: 'Pat', entry: 'Fury', hero: 'Corro', field: 'class' }]);
  assert.deepEqual(cleanRequests([row(7)]).length, 1);
  assert.deepEqual(cleanRequests(null), []);
});

test('a row escapes every word and offers Allow and Suggest another only', () => {
  const [r] = cleanRequests([row(7, { entryName: '<img src=x onerror=1>', playerName: '<b>P', entityName: '"><i>' })]);
  const html = requestRowHtml(r, (k, d) => `${k} ${Object.values(d ?? {}).join(' ')}`);
  assert.doesNotMatch(html, /<img|<b>P|"><i>/);
  assert.deepEqual([...html.matchAll(/data-hb-pane="([^"]+)"/g)].map((m) => m[1]), ['allow', 'other', 'send-other']);
});

test('a note is one line and no longer than Chronicle keeps', () => {
  assert.deepEqual(noteBody('  Try\nthe  Fury\u0000 '), { message: 'Try the Fury' });
  assert.equal(noteBody('é'.repeat(400)).message.length, NOTE_MAX);
  assert.deepEqual(noteBody(undefined), { message: '' });
});

test('allow and suggest go to their own routes, and the row leaves the count', async () => {
  const posts = [];
  const s = await started({ post: async (path, body) => { posts.push([path, body]); return path.endsWith('allow') ? { heroUpdated: true } : null; } });
  assert.equal(waitingCount(), 2);
  hooks.length = 0;
  assert.deepEqual(await s.answer('7', true), { ok: true, heroUpdated: true });
  assert.deepEqual(hooks, [ASKS_HOOK]);
  assert.equal(waitingCount(), 1);
  assert.equal((await s.answer('8', false, 'Try the Tactician')).ok, true);
  assert.deepEqual(posts, [['/hero-requests/7/allow', {}], ['/hero-requests/8/suggest', { message: 'Try the Tactician' }]]);
  s.destroy();
});

test('an answer given elsewhere first reads the list again; a failure keeps the row', async () => {
  let reads = 0;
  let status = 409;
  const s = await started({ get: async () => { reads++; return { data: reads > 1 ? [row(8)] : [row(7), row(8)] }; }, post: async () => { throw fail(status); } });
  assert.deepEqual(await s.answer('7', true), { ok: false, code: 'answered' });
  assert.deepEqual(s.requests.map((r) => r.id), ['8']);
  status = 500;
  assert.deepEqual(await s.answer('8', true), { ok: false, code: 'unreachable' });
  assert.equal(s.requests.length, 1);
  s.destroy();
});

test('an older Chronicle or a key that may not answer shows nothing; a failed read keeps what was there', async () => {
  let status = 404;
  const s = await started({ get: async () => { if (status) throw fail(status); return [row(7)]; } });
  assert.deepEqual([s.error, s.requests], ['', []]);
  status = 403;
  await s.refresh();
  assert.equal(s.error, '');
  status = 0;
  await s.refresh();
  status = 500;
  await s.refresh();
  assert.deepEqual([s.error, s.requests.length], ['unreachable', 1]);
  s.destroy();
});
