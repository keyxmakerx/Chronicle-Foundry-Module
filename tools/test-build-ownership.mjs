#!/usr/bin/env node
/**
 * Tests for the visibility → Foundry ownership mapping.
 *
 * Covers:
 *   - The shared `_ownership` helper honors the operator's `dmOnlyHidden` +
 *     `defaultOwnership` dashboard settings; JournalSync._buildOwnership
 *     must consume it.
 *   - JournalSync._buildOwnership fails CLOSED (NONE) when the
 *     custom-visibility permissions API errors — a transient error must
 *     never widen a GM-restricted entity to player-visible.
 *   - Per-user Chronicle grants map to specific Foundry users via the
 *     user-mapping table; unmapped users are dropped (under-share, no leak).
 *
 * Plus static-source regression pins so a refactor can't silently
 * reintroduce fail-open behavior or unwire the settings.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');

// --- Foundry global stubs (must exist before importing the modules) ---

globalThis.CONST = globalThis.CONST || {
  DOCUMENT_OWNERSHIP_LEVELS: { NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3 },
};
const L = globalThis.CONST.DOCUMENT_OWNERSHIP_LEVELS;

// Configurable settings store — tests mutate `settings` then call the code.
const settings = { dmOnlyHidden: true, defaultOwnership: L.OBSERVER };

globalThis.foundry = globalThis.foundry || {
  applications: {
    api: { ApplicationV2: class {}, HandlebarsApplicationMixin: (b) => b },
  },
};
globalThis.game = globalThis.game || {
  settings: {
    get: (_mod, key) => settings[key],
    set: () => {},
    register: () => {},
    registerMenu: () => {},
  },
  i18n: { localize: (k) => k, format: (k) => k },
  modules: { get: () => null },
};
globalThis.Hooks = globalThis.Hooks || { on: () => {}, once: () => {}, off: () => {} };
globalThis.ui = globalThis.ui || { notifications: { warn: () => {}, error: () => {}, info: () => {} } };

const { JournalSync } = await import('../scripts/journal-sync.mjs');
const { defaultLevelForVisibility, configuredDefaultOwnership } =
  await import('../scripts/_ownership.mjs');

/** Reset settings to the registered defaults before each behavioral test. */
function resetSettings() {
  settings.dmOnlyHidden = true;
  settings.defaultOwnership = L.OBSERVER;
}

// ---------------------------------------------------------------------
// §1 — shared helper honors the settings
// ---------------------------------------------------------------------

test('helper: default behavior (dmOnlyHidden on, defaultOwnership OBSERVER)', () => {
  resetSettings();
  // Private/DM-only → hidden; public → observer. Matches the pre-wire hardcode.
  assert.equal(defaultLevelForVisibility(true), L.NONE);
  assert.equal(defaultLevelForVisibility(false), L.OBSERVER);
});

test('helper: dmOnlyHidden OFF surfaces DM-only content at the default level', () => {
  resetSettings();
  settings.dmOnlyHidden = false;
  assert.equal(defaultLevelForVisibility(true), L.OBSERVER);
  assert.equal(defaultLevelForVisibility(false), L.OBSERVER);
});

test('helper: defaultOwnership=OWNER raises the player-visible level', () => {
  resetSettings();
  settings.defaultOwnership = L.OWNER;
  assert.equal(defaultLevelForVisibility(false), L.OWNER);
  // dmOnlyHidden still hides private content regardless of default level.
  assert.equal(defaultLevelForVisibility(true), L.NONE);
});

test('helper: defaultOwnership=NONE (explicit) is honored for public docs', () => {
  resetSettings();
  settings.defaultOwnership = L.NONE;
  assert.equal(defaultLevelForVisibility(false), L.NONE);
});

test('helper: configuredDefaultOwnership clamps garbage to OBSERVER', () => {
  resetSettings();
  for (const bad of [undefined, null, NaN, -1, 4, 99, 'x', 1.5]) {
    settings.defaultOwnership = bad;
    assert.equal(configuredDefaultOwnership(), L.OBSERVER, `bad=${String(bad)}`);
  }
  // Valid values pass through (including the explicit NONE).
  for (const ok of [0, 1, 2, 3]) {
    settings.defaultOwnership = ok;
    assert.equal(configuredDefaultOwnership(), ok);
  }
});

// ---------------------------------------------------------------------
// §1 — JournalSync._buildOwnership (default visibility) reads the settings
// ---------------------------------------------------------------------

/** Build a JournalSync with an injected api + syncManager. */
function makeJournalSync({ apiGet, getFoundryUserId, members = [] } = {}) {
  const js = new JournalSync();
  js._api = { get: apiGet || (async () => null) };
  js._syncManager = { getFoundryUserId: getFoundryUserId || (() => null), getMembers: () => members };
  return js;
}

test('_buildOwnership: default visibility + private → NONE (dmOnlyHidden on)', async () => {
  resetSettings();
  const js = makeJournalSync();
  assert.deepEqual(await js._buildOwnership({ is_private: true }), { default: L.NONE });
  assert.deepEqual(await js._buildOwnership({ visibility: 'default', is_private: true }), { default: L.NONE });
});

test('_buildOwnership: default visibility + public → defaultOwnership', async () => {
  resetSettings();
  const js = makeJournalSync();
  assert.deepEqual(await js._buildOwnership({ is_private: false }), { default: L.OBSERVER });
  settings.defaultOwnership = L.OWNER;
  assert.deepEqual(await js._buildOwnership({ is_private: false }), { default: L.OWNER });
});

test('_buildOwnership: dmOnlyHidden OFF surfaces private entity at default level', async () => {
  resetSettings();
  settings.dmOnlyHidden = false;
  const js = makeJournalSync();
  assert.deepEqual(await js._buildOwnership({ is_private: true }), { default: L.OBSERVER });
});

// ---------------------------------------------------------------------
// Custom visibility — role grants
// ---------------------------------------------------------------------

test('_buildOwnership: custom + player "view" grant → OBSERVER default', async () => {
  resetSettings();
  const js = makeJournalSync({
    apiGet: async () => ({ permissions: [{ subject_type: 'role', subject_id: '1', permission: 'view' }] }),
  });
  assert.deepEqual(await js._buildOwnership({ id: 'e1', visibility: 'custom' }), { default: L.OBSERVER });
});

test('_buildOwnership: custom + player "edit" grant → OWNER default', async () => {
  resetSettings();
  const js = makeJournalSync({
    apiGet: async () => ({ permissions: [{ subject_type: 'role', subject_id: '1', permission: 'edit' }] }),
  });
  assert.deepEqual(await js._buildOwnership({ id: 'e1', visibility: 'custom' }), { default: L.OWNER });
});

test('_buildOwnership: custom + no player grant → default stays NONE', async () => {
  resetSettings();
  const js = makeJournalSync({
    apiGet: async () => ({ permissions: [{ subject_type: 'role', subject_id: '2', permission: 'view' }] }),
  });
  assert.deepEqual(await js._buildOwnership({ id: 'e1', visibility: 'custom' }), { default: L.NONE });
});

// ---------------------------------------------------------------------
// §3 — fail CLOSED on the custom-visibility error / empty paths
// ---------------------------------------------------------------------

test('§3 _buildOwnership: custom + permissions API THROWS → NONE (fail closed)', async () => {
  resetSettings();
  const js = makeJournalSync({
    apiGet: async () => { throw new Error('500 boom'); },
  });
  // The crux: even an is_private=false entity must NOT fall open to OBSERVER.
  assert.deepEqual(
    await js._buildOwnership({ id: 'e1', visibility: 'custom', is_private: false }),
    { default: L.NONE },
  );
  assert.deepEqual(
    await js._buildOwnership({ id: 'e1', visibility: 'custom', is_private: true }),
    { default: L.NONE },
  );
});

test('§3 _buildOwnership: custom + empty permissions payload → NONE (fail closed)', async () => {
  resetSettings();
  const jsNull = makeJournalSync({ apiGet: async () => null });
  assert.deepEqual(await jsNull._buildOwnership({ id: 'e1', visibility: 'custom', is_private: false }), { default: L.NONE });
  const jsNoField = makeJournalSync({ apiGet: async () => ({}) });
  assert.deepEqual(await jsNoField._buildOwnership({ id: 'e1', visibility: 'custom', is_private: false }), { default: L.NONE });
});

// ---------------------------------------------------------------------
// §4 — per-user grants map to Foundry users; unmapped users dropped
// ---------------------------------------------------------------------

test('§4 _buildOwnership: known per-user grant maps to the Foundry user', async () => {
  resetSettings();
  const js = makeJournalSync({
    apiGet: async () => ({ permissions: [{ subject_type: 'user', subject_id: 'chronicle-u1', permission: 'edit' }] }),
    getFoundryUserId: (cid) => (cid === 'chronicle-u1' ? 'foundry-u9' : null),
  });
  const ownership = await js._buildOwnership({ id: 'e1', visibility: 'custom' });
  assert.equal(ownership.default, L.NONE, 'default stays GM-only');
  assert.equal(ownership['foundry-u9'], L.OWNER, 'per-user grant applied');
});

test('§4 _buildOwnership: unmapped per-user grant is dropped (no leak, under-share)', async () => {
  resetSettings();
  const js = makeJournalSync({
    apiGet: async () => ({ permissions: [{ subject_type: 'user', subject_id: 'stranger', permission: 'view' }] }),
    getFoundryUserId: () => null, // no mapping known
  });
  const ownership = await js._buildOwnership({ id: 'e1', visibility: 'custom' });
  // No per-user key added; default unchanged. The doc under-shares rather
  // than leaking to the wrong player.
  assert.deepEqual(ownership, { default: L.NONE });
});

test('§4 _buildOwnership: mixed role + user grants combine', async () => {
  resetSettings();
  const js = makeJournalSync({
    apiGet: async () => ({ permissions: [
      { subject_type: 'role', subject_id: '1', permission: 'view' },
      { subject_type: 'user', subject_id: 'cu', permission: 'edit' },
    ] }),
    getFoundryUserId: (cid) => (cid === 'cu' ? 'fu' : null),
  });
  const ownership = await js._buildOwnership({ id: 'e1', visibility: 'custom' });
  assert.equal(ownership.default, L.OBSERVER);
  assert.equal(ownership['fu'], L.OWNER);
});

// ---------------------------------------------------------------------
// Audit §5 — consume `public` subject + `tag_grants`
// ---------------------------------------------------------------------

test('§5 _buildOwnership: custom + public "view" grant → OBSERVER default', async () => {
  resetSettings();
  const js = makeJournalSync({
    apiGet: async () => ({ permissions: [{ subject_type: 'public', subject_id: 'public', permission: 'view' }] }),
  });
  assert.deepEqual(await js._buildOwnership({ id: 'e1', visibility: 'custom' }), { default: L.OBSERVER });
});

test('§5 _buildOwnership: custom + public "edit" grant → OWNER default', async () => {
  resetSettings();
  const js = makeJournalSync({
    apiGet: async () => ({ permissions: [{ subject_type: 'public', subject_id: 'public', permission: 'edit' }] }),
  });
  assert.deepEqual(await js._buildOwnership({ id: 'e1', visibility: 'custom' }), { default: L.OWNER });
});

test('§5 _buildOwnership: public never LOWERS an existing higher role grant', async () => {
  resetSettings();
  const js = makeJournalSync({
    apiGet: async () => ({ permissions: [
      { subject_type: 'role', subject_id: '1', permission: 'edit' }, // OWNER
      { subject_type: 'public', subject_id: 'public', permission: 'view' }, // OBSERVER
    ] }),
  });
  // Fail-closed-toward-intent: the broader of the two wins, never a downgrade.
  assert.deepEqual(await js._buildOwnership({ id: 'e1', visibility: 'custom' }), { default: L.OWNER });
});

test('§5 _buildOwnership: tag_grants present → activity warning, default unchanged', async () => {
  resetSettings();
  const logged = [];
  const js = makeJournalSync({
    apiGet: async () => ({ permissions: [], tag_grants: [{ tag_id: 't1', permission: 'view' }] }),
  });
  js._syncManager.logActivity = (type, msg) => logged.push({ type, msg });
  const ownership = await js._buildOwnership({ id: 'e1', name: 'Secret', visibility: 'custom' });
  // Fail-closed: tag grants can't be expanded to Foundry users, so the default
  // stays NONE — but the operator is warned the tag-scoped access isn't honored.
  assert.deepEqual(ownership, { default: L.NONE });
  assert.ok(logged.some((l) => l.type === 'warning' && /tag-based/.test(l.msg)));
});

// ---------------------------------------------------------------------
// Audit §3 — surface dropped grants + fail-closed errors
// ---------------------------------------------------------------------

test('§3 _buildOwnership: dropped per-user grant logs a warning', async () => {
  resetSettings();
  const logged = [];
  const js = makeJournalSync({
    apiGet: async () => ({ permissions: [{ subject_type: 'user', subject_id: 'stranger', permission: 'view' }] }),
    getFoundryUserId: () => null,
  });
  js._syncManager.logActivity = (type, msg) => logged.push({ type, msg });
  const ownership = await js._buildOwnership({ id: 'e1', name: 'Plot', visibility: 'custom' });
  assert.deepEqual(ownership, { default: L.NONE }, 'still under-shares (no leak)');
  assert.ok(logged.some((l) => l.type === 'warning' && /per-user grant/.test(l.msg)), 'dropped grant warned');
});

test('§3 _buildOwnership: permissions API error logs a warning (still fails closed)', async () => {
  resetSettings();
  const logged = [];
  const js = makeJournalSync({ apiGet: async () => { throw new Error('boom'); } });
  js._syncManager.logActivity = (type, msg) => logged.push({ type, msg });
  const ownership = await js._buildOwnership({ id: 'e1', name: 'X', visibility: 'custom', is_private: false });
  assert.deepEqual(ownership, { default: L.NONE });
  assert.ok(logged.some((l) => l.type === 'warning' && /GM-only/.test(l.msg)));
});

// ---------------------------------------------------------------------
// Audit §1A — DM-only-hidden counting
// ---------------------------------------------------------------------

test('§1A _buildOwnership: private+default+dmOnlyHidden increments the hidden counter', async () => {
  resetSettings();
  let count = 0;
  const js = makeJournalSync();
  js._syncManager.noteDmOnlyHidden = () => { count++; };
  await js._buildOwnership({ is_private: true });
  await js._buildOwnership({ visibility: 'default', is_private: true });
  assert.equal(count, 2, 'each hidden private entity counted');
  // Public entity does NOT count.
  await js._buildOwnership({ is_private: false });
  assert.equal(count, 2);
});

test('§1A _buildOwnership: dmOnlyHidden OFF does NOT count (entity is visible)', async () => {
  resetSettings();
  settings.dmOnlyHidden = false;
  let count = 0;
  const js = makeJournalSync();
  js._syncManager.noteDmOnlyHidden = () => { count++; };
  await js._buildOwnership({ is_private: true });
  assert.equal(count, 0, 'not hidden → not counted');
});

// ---------------------------------------------------------------------
// A DM-only category (Adventures) is private whatever the page says
// ---------------------------------------------------------------------

test('_buildOwnership: a page in a DM-only category is hidden, its own visibility ignored', async () => {
  resetSettings();
  let asked = 0;
  let counted = 0;
  const js = makeJournalSync({
    apiGet: async () => { asked++; return { permissions: [{ subject_type: 'role', subject_id: '1', permission: 'edit' }] }; },
  });
  js._syncManager.noteDmOnlyHidden = () => { counted++; };
  assert.deepEqual(await js._buildOwnership({ id: 'a1', is_private: false, visibility: 'default', type_dm_only: true }), { default: L.NONE });
  assert.deepEqual(await js._buildOwnership({ id: 'a1', visibility: 'custom', type_dm_only: true }), { default: L.NONE });
  assert.equal(asked, 0, 'a player grant never widens it, so it is not even read');
  assert.equal(counted, 2);
});

test('_buildOwnership: the category alone hides a page sent without the mark', async () => {
  resetSettings();
  const js = makeJournalSync();
  js._tree.types = new Map([[5, { id: 5, name: 'Adventures', preset_category: 'adventures' }]]);
  assert.deepEqual(await js._buildOwnership({ id: 'a2', is_private: false, entity_type_id: 5 }), { default: L.NONE });
  assert.deepEqual(await js._buildOwnership({ id: 'a3', is_private: false, entity_type_id: 6 }), { default: L.OBSERVER });
});

test('_buildOwnership: dmOnlyHidden OFF treats a DM-only category like any private page', async () => {
  resetSettings();
  settings.dmOnlyHidden = false;
  const js = makeJournalSync();
  assert.deepEqual(await js._buildOwnership({ id: 'a4', type_dm_only: true }), { default: L.OBSERVER });
});

// ---------------------------------------------------------------------
// Static-source regression pins
// ---------------------------------------------------------------------

test('pin: journal-sync custom-visibility catch fails closed (no is_private fallback)', () => {
  const src = readFileSync(resolve(REPO_ROOT, 'scripts/journal-sync.mjs'), 'utf8');
  const m = src.match(/async _buildOwnership\([^)]*\)\s*\{([\s\S]*?)\n {2}\}/);
  assert.ok(m, '_buildOwnership body could not be located');
  const body = m[1];
  // The catch block must NOT reintroduce the fail-open ternary that returned
  // OBSERVER for non-private entities on a permissions error.
  assert.ok(
    !/catch[\s\S]*?entity\.is_private\s*\?/.test(body),
    'custom-visibility catch must not branch on is_private — that would fail open',
  );
  // And it must reference the shared helper for the default-visibility path.
  assert.ok(
    /defaultLevelForVisibility\(/.test(body),
    '_buildOwnership must use defaultLevelForVisibility',
  );
});

test('pin: defaultOwnership setting default is OBSERVER (2), not the dead 0', () => {
  const src = readFileSync(resolve(REPO_ROOT, 'scripts/settings.mjs'), 'utf8');
  const m = src.match(/'defaultOwnership',\s*\{([\s\S]*?)\}\);/);
  assert.ok(m, 'defaultOwnership registration could not be located');
  assert.ok(/default:\s*2\b/.test(m[1]),
    'defaultOwnership default must be OBSERVER (2) so wiring the setting is non-breaking');
});

// ---------------------------------------------------------------------
// syncPermissions off: ownership is neither pushed nor pulled
// ---------------------------------------------------------------------

test('syncPermissions off: _pushPermissions sends nothing; on (or unset) still pushes', async () => {
  const puts = [];
  const sync = new JournalSync();
  sync._api = { put: async (...a) => { puts.push(a); }, get: async () => null };
  const ownership = { default: L.NONE };
  settings.syncPermissions = false;
  assert.equal(sync._followsVisibility(), false);
  await sync._pushPermissions('e1', ownership, true, 'Page');
  assert.equal(puts.length, 0);
  for (const on of [true, undefined]) {
    settings.syncPermissions = on;
    assert.equal(sync._followsVisibility(), true);
  }
  await sync._pushPermissions('e1', { default: L.OBSERVER }, false, 'Page');
  assert.equal(puts.length, 1);
  delete settings.syncPermissions;
});

// ---------------------------------------------------------------------
// Scribe grants: role "2" covers Scribes and Co-DMs, never Players
// ---------------------------------------------------------------------

const crew = [
  { user_id: 'c-scribe', role: 2 },
  { user_id: 'c-player', role: 1 },
  { user_id: 'c-old', role: 'scribe' },
];
const crewMap = { 'c-scribe': 'f-scribe', 'c-player': 'f-player', 'c-old': 'f-old' };

test('scribe grant: "view" opens the page to matched Scribes only', async () => {
  resetSettings();
  const js = makeJournalSync({
    apiGet: async () => ({ permissions: [{ subject_type: 'role', subject_id: '2', permission: 'view' }] }),
    getFoundryUserId: (cid) => crewMap[cid] ?? null,
    members: crew,
  });
  const ownership = await js._buildOwnership({ id: 'e1', visibility: 'custom' });
  assert.deepEqual(ownership, { default: L.NONE, 'f-scribe': L.OBSERVER, 'f-old': L.OBSERVER });
});

test('scribe grant: "edit" makes matched Scribes owners', async () => {
  resetSettings();
  const js = makeJournalSync({
    apiGet: async () => ({ permissions: [{ subject_type: 'role', subject_id: '2', permission: 'edit' }] }),
    getFoundryUserId: (cid) => crewMap[cid] ?? null,
    members: crew,
  });
  const ownership = await js._buildOwnership({ id: 'e1', visibility: 'custom' });
  assert.equal(ownership['f-scribe'], L.OWNER);
  assert.equal(ownership['f-player'], undefined, 'a Player never gets a Scribe grant');
});

test('scribe grant: members not read yet → nobody gets it (fail closed)', async () => {
  resetSettings();
  const js = makeJournalSync({
    apiGet: async () => ({ permissions: [{ subject_type: 'role', subject_id: '2', permission: 'edit' }] }),
    getFoundryUserId: (cid) => crewMap[cid] ?? null,
  });
  assert.deepEqual(await js._buildOwnership({ id: 'e1', visibility: 'custom' }), { default: L.NONE });
});

test('scribe grant never lowers a higher user grant, in either order', async () => {
  resetSettings();
  for (const permissions of [
    [{ subject_type: 'user', subject_id: 'c-scribe', permission: 'edit' }, { subject_type: 'role', subject_id: '2', permission: 'view' }],
    [{ subject_type: 'role', subject_id: '2', permission: 'view' }, { subject_type: 'user', subject_id: 'c-scribe', permission: 'edit' }],
  ]) {
    const js = makeJournalSync({ apiGet: async () => ({ permissions }), getFoundryUserId: (cid) => crewMap[cid] ?? null, members: crew });
    assert.equal((await js._buildOwnership({ id: 'e1', visibility: 'custom' }))['f-scribe'], L.OWNER);
  }
});
