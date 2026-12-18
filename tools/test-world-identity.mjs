#!/usr/bin/env node
/**
 * Pins the world identity that locks a Chronicle key to one Foundry world:
 * made once and reused, sent on every request path, and the locked-key error
 * recognised.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import {
  WORLD_IDENTITY_HEADER,
  buildWorldIdentityHeaders,
  ensureWorldIdentity,
  isKeyLockedError,
  isValidWorldIdentity,
  newWorldIdentity,
  worldIdentityQuery,
} from '../scripts/_world-identity.mjs';
import { runConnectionTest } from '../scripts/_connection-test.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(resolve(ROOT, p), 'utf8');

test('header name matches what Chronicle reads', () => assert.equal(WORLD_IDENTITY_HEADER, 'X-Device-Fingerprint'));

test('a new identity is 32 hex characters and differs between calls', () => {
  const a = newWorldIdentity();
  const b = newWorldIdentity();
  assert.match(a, /^[0-9a-f]{32}$/);
  assert.notEqual(a, b);
  assert.ok(isValidWorldIdentity(a));
});

test('ensureWorldIdentity makes one when none is stored, then reuses it', async () => {
  let stored = '';
  let writes = 0;
  const io = { read: () => stored, write: async (v) => { writes++; stored = v; } };
  const first = await ensureWorldIdentity(io);
  const second = await ensureWorldIdentity(io);
  assert.equal(first, second);
  assert.equal(writes, 1);
});

for (const [name, value] of [['empty', ''], ['too short', 'abc'], ['has a space', 'not valid identity here'], ['not a string', 42], ['undefined', undefined]]) {
  test(`ensureWorldIdentity replaces an unusable stored value (${name})`, async () => {
    let stored = value;
    const id = await ensureWorldIdentity({ read: () => stored, write: async (v) => { stored = v; }, generate: () => 'a'.repeat(32) });
    assert.equal(id, 'a'.repeat(32));
    assert.equal(stored, 'a'.repeat(32));
  });
}

test('header and query are built only from a usable identity', () => {
  const id = 'b'.repeat(32);
  assert.deepEqual(buildWorldIdentityHeaders(id), { 'X-Device-Fingerprint': id });
  assert.deepEqual(buildWorldIdentityHeaders(''), {});
  assert.deepEqual(buildWorldIdentityHeaders(undefined), {});
  assert.equal(worldIdentityQuery(id), `&device=${id}`);
  assert.equal(worldIdentityQuery(''), '');
});

test('the locked-key refusal is recognised by status and type only', () => {
  assert.ok(isKeyLockedError({ status: 403, code: 'key_locked_to_other_world' }));
  assert.ok(!isKeyLockedError({ status: 403, code: 'forbidden' }));
  assert.ok(!isKeyLockedError({ status: 401, code: 'key_locked_to_other_world' }));
  assert.ok(!isKeyLockedError(null));
});

test('api-client sends the identity on every request path and tells the GM once', () => {
  const src = read('scripts/api-client.mjs');
  assert.equal((src.match(/worldIdentityHeaders\(\)/g) || []).length, 4, 'REST, getBlob, uploadMedia and the live-connection check');
  assert.match(src, /worldIdentityQuery\(currentWorldIdentity\(\)\)/, 'socket upgrade');
  assert.match(src, /isKeyLockedError\(err\)\) this\._noteKeyLocked\(\)/);
});

test('the connection test sends the identity and names a locked key', async () => {
  let sent;
  const steps = await runConnectionTest({
    baseUrl: 'https://c.example', apiKey: 'k', campaignId: 'camp',
    extraHeaders: { 'X-Device-Fingerprint': 'c'.repeat(32) },
    fetchImpl: async (_url, init) => {
      sent = init.headers;
      return { status: 403, ok: false, text: async () => '{"error":"key_locked_to_other_world"}' };
    },
  });
  assert.equal(sent['X-Device-Fingerprint'], 'c'.repeat(32));
  assert.deepEqual(steps.map((s) => s.code), ['Reachable', 'KeyLocked']);
});
