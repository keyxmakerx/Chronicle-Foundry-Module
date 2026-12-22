// test-sync-wire-fix.mjs — behavioral pins for wire-contract fixes that can't
// be exercised through the pure helpers:
//   - sync.status listener revives initial sync (accepts both emit shapes)
//   - visibility toggle routes to POST /entities/:id/reveal, not a bare PUT
//   - item relations use the flat /relations/:id routes + snake_case body
//
// Run: node --test tools/test-sync-wire-fix.mjs

import test from 'node:test';
import assert from 'node:assert/strict';

// --- Foundry global stubs shared by every import chain below ---
globalThis.foundry = globalThis.foundry || {
  applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: (b) => b } },
};
globalThis.game = globalThis.game || {
  settings: { get: () => '', set: () => {}, register: () => {}, registerMenu: () => {} },
  i18n: { localize: (k) => k, format: (k) => k },
  modules: { get: () => null },
  users: [],
  user: { id: 'u1', isGM: true },
  journal: { find: () => null },
};
globalThis.Hooks = globalThis.Hooks || { on: () => {}, once: () => {}, off: () => {} };
globalThis.CONST = globalThis.CONST || { DOCUMENT_OWNERSHIP_LEVELS: { OBSERVER: 2, NONE: 0 } };
globalThis.Actor = globalThis.Actor || class {};

globalThis.ui = globalThis.ui || { notifications: { warn: () => {}, info: () => {}, error: () => {} } };

const { SyncManager } = await import('../scripts/sync-manager.mjs');
const { ItemSync } = await import('../scripts/item-sync.mjs');
const { SyncDashboard } = await import('../scripts/sync-dashboard.mjs');
const { JournalSync } = await import('../scripts/journal-sync.mjs');

// ═══════════════════════════════════════════════════════════════════════════
// Fix 1 — sync.status listener revives initial sync
// ═══════════════════════════════════════════════════════════════════════════

function makeManagerSpy() {
  const sm = new SyncManager();
  let count = 0;
  sm._performInitialSync = async () => { count += 1; };
  return { sm, calls: () => count };
}

test('fix1: the UNWRAPPED emit shape {status:"connected"} fires initial sync (the actual bug)', async () => {
  const { sm, calls } = makeManagerSpy();
  await sm._onSyncStatus({ status: 'connected' });
  assert.equal(calls(), 1, 'initial sync fired for the real emit shape');
  assert.equal(sm._initialSyncDone, true, 'latch set so the reconnect resync path is now live');
});

test('fix1: the wrapped shape {payload:{status:"connected"}} still fires it (defensive)', async () => {
  const { sm, calls } = makeManagerSpy();
  await sm._onSyncStatus({ payload: { status: 'connected' } });
  assert.equal(calls(), 1);
  assert.equal(sm._initialSyncDone, true);
});

test('fix1: initial sync is one-shot — a second connected event does not re-run it', async () => {
  const { sm, calls } = makeManagerSpy();
  await sm._onSyncStatus({ status: 'connected' });
  await sm._onSyncStatus({ status: 'connected' });
  assert.equal(calls(), 1, 'the _initialSyncDone latch prevents a double initial sync');
});

test('fix1: a non-connected status never fires initial sync', async () => {
  const { sm, calls } = makeManagerSpy();
  await sm._onSyncStatus({ status: 'disconnected' });
  await sm._onSyncStatus({ payload: { status: 'reconnecting' } });
  await sm._onSyncStatus({});
  await sm._onSyncStatus(null);
  assert.equal(calls(), 0);
  assert.equal(sm._initialSyncDone, false);
});

// ═══════════════════════════════════════════════════════════════════════════
// Fix 4 — visibility toggle routes to POST /entities/:id/reveal
// ═══════════════════════════════════════════════════════════════════════════

function recordingApi() {
  const calls = [];
  const rec = (method) => async (path, body) => { calls.push({ method, path, body }); return {}; };
  return { calls, get: rec('GET'), post: rec('POST'), put: rec('PUT'), delete: rec('DELETE') };
}

const writesOf = (api) => api.calls.filter((c) => c.method !== 'GET');

/** A manager whose journals part sends through `api`. */
function managerFor(api) {
  const journals = new JournalSync();
  journals._api = api;
  return { api, _modules: [journals] };
}

test('making private a page shared with chosen people clears their grants when Chronicle leaves the list in place', async () => {
  const api = recordingApi();
  api.get = async () => ({ visibility: 'custom', is_private: true, permissions: [{ subject_type: 'user', subject_id: 'm1', permission: 'view' }] });
  await managerFor(api)._modules[0].setPagePrivacy('ent-1', true);
  assert.deepEqual(writesOf(api), [
    { method: 'POST', path: '/entities/ent-1/reveal', body: { is_private: true } },
    { method: 'PUT', path: '/entities/ent-1/permissions', body: { visibility: 'default', is_private: true, permissions: [] } },
  ]);
});

test('a Chronicle that says a hidden page is no longer shared is sent only the switch, so it keeps the list', async () => {
  const api = recordingApi();
  api.post = async (path, body) => { api.calls.push({ method: 'POST', path, body }); return { visibility: 'default' }; };
  await managerFor(api)._modules[0].setPagePrivacy('ent-1', true);
  assert.deepEqual(writesOf(api).map((c) => c.path), ['/entities/ent-1/reveal']);
});

/** Show a page whose journal is GM-only, with `page` as Chronicle's copy after; the ownership written, or the error. */
async function shownWith(page, permissions = []) {
  const api = recordingApi();
  api.get = async (path) => {
    if (path.endsWith('/permissions')) return { visibility: page.visibility, permissions };
    if (page instanceof Error) throw page;
    return page;
  };
  const written = {};
  const journals = managerFor(api)._modules[0];
  const journal = { id: 'j1', name: 'Letter', ownership: { default: 0 }, pages: [], getFlag: () => 'ent-1', update: async (d) => Object.assign(written, d) };
  journals._findJournal = () => journal;
  journals._syncManager = { getFoundryUserId: (id) => (id === 'm1' ? 'player1' : null), getChronicleUserId: () => null, getMembers: () => [] };
  const error = await journals.setPagePrivacy('ent-1', false).then(() => null, (e) => e);
  if (error && page !== error) throw error;
  return { written, error };
}

test('a page shown again to the people it was shared with opens its journal to them alone', async () => {
  const { written } = await shownWith({ id: 'ent-1', visibility: 'custom', is_private: false }, [{ subject_type: 'user', subject_id: 'm1', permission: 'view' }]);
  assert.deepEqual(written, { 'ownership.default': 0, 'ownership.player1': 2 });
});

test('a page shown to everyone opens its journal, and one whose sharing cannot be read leaves it closed', async () => {
  assert.deepEqual((await shownWith({ id: 'ent-1', visibility: 'default', is_private: false })).written, { 'ownership.default': 2 });
  const { written, error } = await shownWith(new Error('down'));
  assert.deepEqual(written, {});
  assert.equal(error?.message, 'down');
});

test('fix4: _onToggleVisibility POSTs /entities/:id/reveal with {is_private} (never a bare PUT)', async () => {
  const api = recordingApi();
  // `api` is a getter over `_syncManager.api`, so inject through the manager.
  const dash = Object.assign(Object.create(SyncDashboard.prototype), {
    _syncManager: managerFor(api), _cache: { entities: [] }, render: () => {},
  });
  await dash._onToggleVisibility('ent-42', false);
  const sent = writesOf(api);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].method, 'POST');
  assert.equal(sent[0].path, '/entities/ent-42/reveal');
  assert.deepEqual(sent[0].body, { is_private: true });
  assert.equal(api.calls.some((c) => c.method === 'PUT'), false, 'no bare entity PUT');
});

test('fix4: _onBulkSetVisibility POSTs /reveal for each selected entity', async () => {
  const api = recordingApi();
  const dash = Object.assign(Object.create(SyncDashboard.prototype), {
    _syncManager: managerFor(api),
    _selectedEntities: new Set(['a', 'b']),
    _cache: {},
    _logActivity: () => {},
    render: () => {},
  });
  await dash._onBulkSetVisibility(true);
  const sent = writesOf(api);
  assert.equal(sent.length, 2);
  assert.ok(sent.every((c) => c.method === 'POST' && /\/reveal$/.test(c.path)));
  assert.ok(sent.every((c) => c.body.is_private === true));
});

// ═══════════════════════════════════════════════════════════════════════════
// Fix 5 — item relations: flat /relations/:id routes + snake_case create body
// ═══════════════════════════════════════════════════════════════════════════

function makeItemSync(api) {
  const is = new ItemSync();
  is._api = api;
  return is;
}

function makeItem({ flags = {}, name = 'Sword', system = {} } = {}, actorFlags = {}) {
  const actor = new globalThis.Actor();
  actor.name = 'Hero';
  actor.getFlag = (_scope, key) => actorFlags[key];
  return {
    name,
    system,
    parent: actor,
    getFlag: (_scope, key) => flags[key],
    setFlag: async (_scope, key, val) => { flags[key] = val; },
  };
}

test('fix5: create SKIPS (no POST) when the item has no linked Chronicle entity, logging once', async () => {
  const api = recordingApi();
  const is = makeItemSync(api);
  const dbg = console.debug;
  let logs = 0;
  console.debug = () => { logs += 1; };
  try {
    // Two custom items, actor synced (source entity present), no item entityId flag.
    await is._handleCreateItem(makeItem({}, { entityId: 'actor-1' }), {}, 'u1');
    await is._handleCreateItem(makeItem({}, { entityId: 'actor-1' }), {}, 'u1');
  } finally {
    console.debug = dbg;
  }
  assert.equal(api.calls.length, 0, 'no relation POST for a target-less custom item');
  assert.equal(logs, 1, 'the skip notice is logged once per session, not per item');
});

test('fix5: create sends snake_case body + object metadata when a target entity IS linked', async () => {
  const api = recordingApi();
  const is = makeItemSync(api);
  const item = makeItem({ flags: { entityId: 'item-entity-9' }, name: 'Rope', system: { quantity: 3, equipped: false } }, { entityId: 'actor-1' });
  await is._handleCreateItem(item, {}, 'u1');
  assert.equal(api.calls.length, 1);
  const call = api.calls[0];
  assert.equal(call.method, 'POST');
  assert.equal(call.path, '/entities/actor-1/relations');
  // snake_case binding — the whole point of the fix.
  assert.equal(call.body.target_entity_id, 'item-entity-9');
  assert.equal(call.body.relation_type, 'Has Item');
  assert.equal(call.body.reverse_relation_type, 'In Inventory Of');
  assert.equal('targetEntityId' in call.body, false, 'no camelCase key leaks through');
  // metadata is a raw OBJECT, not a JSON-encoded string.
  assert.equal(typeof call.body.metadata, 'object');
  assert.equal(call.body.metadata.quantity, 3);
});

test('fix5: delete uses the FLAT route DELETE /relations/:relationId, after the GM agrees', async () => {
  const dialog = globalThis.foundry.applications.api;
  const saved = dialog.DialogV2;
  globalThis.ui ??= { notifications: { info: () => {}, warn: () => {}, error: () => {} } };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    for (const [answer, calls] of [[false, 0], [true, 1]]) {
      dialog.DialogV2 = { confirm: async () => answer };
      const api = recordingApi();
      const is = makeItemSync(api);
      const item = makeItem({ flags: { relationId: 42 } }, { entityId: 'actor-1' });
      await is._handleDeleteItem(item, {}, 'u1');
      await wait(700);
      assert.equal(api.calls.length, calls, answer ? 'Yes deletes' : 'No keeps the relation');
      if (answer) {
        assert.equal(api.calls[0].method, 'DELETE');
        assert.equal(api.calls[0].path, '/relations/42', 'flat route, not /entities/:id/relations/:id');
      }
    }
  } finally {
    dialog.DialogV2 = saved;
  }
});

test('fix5: update uses PUT /relations/:relationId with an object metadata body', async () => {
  const api = recordingApi();
  const is = makeItemSync(api);
  const item = makeItem({ flags: { relationId: 42 }, system: { quantity: 5, equipped: true } }, { entityId: 'actor-1' });
  await is._handleUpdateItem(item, { system: { quantity: 5 } }, {}, 'u1');
  const [sent, ...rest] = writesOf(api);
  assert.equal(rest.length, 0);
  assert.equal(sent.method, 'PUT');
  assert.equal(sent.path, '/relations/42', 'flat route, not /entities/:id/relations/:id/metadata');
  assert.equal(typeof sent.body.metadata, 'object');
  assert.equal(sent.body.metadata.quantity, 5);
  assert.equal(sent.body.metadata.equipped, true);
});

test('an item change that touches neither quantity nor equipped sends nothing', async () => {
  const api = recordingApi();
  const is = makeItemSync(api);
  const item = makeItem({ flags: { relationId: 42 }, system: { quantity: 5, equipped: true } }, { entityId: 'actor-1' });
  await is._handleUpdateItem(item, { system: { uses: { spent: 1 } } }, {}, 'u1');
  await is._handleUpdateItem(item, { system: { equipped: false } }, {}, 'u1');
  assert.equal(writesOf(api).length, 1, 'only the equipped change was sent');
});
