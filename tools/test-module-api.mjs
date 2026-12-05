#!/usr/bin/env node
/**
 * The module's public api hands out the live sync manager. The start-up
 * ready hook awaits before it makes the manager, so a value copied into the
 * api object on ready is null, and Settings > Players, the claim indicator,
 * the first-connect wizard and the map viewer then find no manager.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../scripts/module.mjs', import.meta.url), 'utf8');

test('api.syncManager is a getter, not a copy taken on ready', () => {
  const api = source.match(/module\.api = \{([\s\S]*?)\n {4}\};/);
  assert.ok(api, 'module.api object found');
  assert.match(api[1], /get syncManager\(\) \{ return syncManager; \}/);
  assert.doesNotMatch(api[1], /^\s*syncManager,\s*$/m);
});

test('the start-up hook still awaits before it makes the manager', () => {
  // If this stops being true the getter is still right; the test only
  // records why it is needed.
  const hook = source.indexOf("Hooks.once('ready', async () => {");
  const awaitAt = source.indexOf('await ensureCurrentWorldIdentity()', hook);
  const makeAt = source.indexOf('syncManager = new SyncManager()', hook);
  assert.ok(hook >= 0 && awaitAt > hook && makeAt > awaitAt);
});
