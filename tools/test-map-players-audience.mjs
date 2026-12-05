#!/usr/bin/env node
/**
 * The player copy of a map's page flags is built from the lists Chronicle
 * filtered for players (`?audience=players`, proven by the
 * X-Chronicle-Audience answer header), with the module's own filters run on
 * top. Where Chronicle did not filter a list (an older server, a failed
 * fetch) a hex map gets nothing with a position, because the hex fog cannot
 * be applied here.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

const settings = {
  apiUrl: 'http://localhost:8080', apiKey: 'k', campaignId: '11111111-2222-3333-4444-555555555555', syncMaps: true,
};
globalThis.foundry ??= { applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: (b) => b } } };
globalThis.CONST ??= { DOCUMENT_OWNERSHIP_LEVELS: { NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3 } };
globalThis.Hooks ??= { on: () => {}, once: () => {}, off: () => {}, callAll: () => {} };
globalThis.ui ??= { notifications: { info: () => {}, warn: () => {}, error: () => {} } };
globalThis.game ??= {
  settings: { get: (_m, k) => settings[k], set: (_m, k, v) => { settings[k] = v; }, register: () => {}, registerMenu: () => {} },
  i18n: { localize: (k) => k, format: (k) => k },
  modules: { get: () => null },
  user: { id: 'gm1', isGM: true },
  journal: { contents: [] },
};

const {
  isPlayersAudienceAnswer, hexFogUnreadable, playerFlagItems,
} = await import('../scripts/_map-flag-filter.mjs');
const { MapSync } = await import('../scripts/map-sync.mjs');
const { ChronicleAPI } = await import('../scripts/api-client.mjs');

const headers = (h) => ({ get: (name) => h[name.toLowerCase()] ?? null });
const PLAYERS = headers({ 'x-chronicle-audience': 'players' });

const pin = (id, extra = {}) => ({ id, x: 10, y: 10, visibility: 'everyone', ...extra });
const token = (id, extra = {}) => ({ id, x: 5, y: 5, is_hidden: false, ...extra });
const drawing = (id, extra = {}) => ({ id, visibility: 'everyone', drawing_type: 'line', points: [{ x: 1, y: 1 }, { x: 2, y: 2 }], ...extra });
const HEX = { hexGrid: true };
const SQUARE = { hexGrid: false };

test('the answer header, not a 200, proves Chronicle filtered the list', () => {
  assert.equal(isPlayersAudienceAnswer(PLAYERS), true);
  assert.equal(isPlayersAudienceAnswer(headers({})), false);
  assert.equal(isPlayersAudienceAnswer(headers({ 'x-chronicle-audience': 'owner' })), false);
  assert.equal(isPlayersAudienceAnswer(null), false);
});

test('hexFogUnreadable: a list Chronicle filtered needs no mask here', () => {
  assert.equal(hexFogUnreadable(HEX, true), false);
  assert.equal(hexFogUnreadable(HEX, false), true);
  assert.equal(hexFogUnreadable(null, false), true);
  assert.equal(hexFogUnreadable(SQUARE, false), false);
});

test('playerFlagItems: on a hex map the players answer is what is kept', () => {
  const gm = { markers: [pin('seen'), pin('fogged')], drawings: [], tokens: [token('a'), token('b')], layers: [] };
  const players = { markers: [pin('seen')], drawings: [drawing('d')], tokens: [token('a')], layers: [{ id: 'l', layer_type: 'map' }] };
  const out = playerFlagItems(gm, players, { meta: HEX, gmLayerIds: new Set() });
  assert.deepEqual(out.markers.map((m) => m.id), ['seen']);
  assert.deepEqual(out.drawings.map((d) => d.id), ['d']);
  assert.deepEqual(out.tokens.map((t) => t.id), ['a']);
  assert.deepEqual(out.layers.map((l) => l.id), ['l']);
});

test('playerFlagItems: with no players answer a hex map gets nothing positioned', () => {
  const gm = { markers: [pin('a')], drawings: [drawing('d')], tokens: [token('t')], layers: [{ id: 'l', layer_type: 'map' }] };
  for (const players of [null, {}, { markers: null, drawings: null, tokens: null }]) {
    const out = playerFlagItems(gm, players, { meta: HEX, gmLayerIds: new Set() });
    assert.deepEqual([out.markers, out.drawings, out.tokens], [[], [], []]);
  }
});

test('playerFlagItems: each list falls back on its own', () => {
  const gm = { markers: [pin('gm-pin')], drawings: [drawing('gm-d')], tokens: [token('gm-t')], layers: [] };
  const out = playerFlagItems(gm, { markers: [pin('p-pin')], drawings: null, tokens: null }, { meta: HEX, gmLayerIds: new Set() });
  assert.deepEqual(out.markers.map((m) => m.id), ['p-pin']);
  assert.deepEqual(out.drawings, []);
  assert.deepEqual(out.tokens, []);
});

test('playerFlagItems: a square map without a players answer keeps the old behaviour', () => {
  const gm = { markers: [pin('a'), pin('b', { visibility: 'dm_only' })], drawings: [], tokens: [token('t'), token('h', { is_hidden: true })], layers: [] };
  const out = playerFlagItems(gm, null, { meta: SQUARE, gmLayerIds: new Set() });
  assert.deepEqual(out.markers.map((m) => m.id), ['a']);
  assert.deepEqual(out.tokens.map((t) => t.id), ['t']);
});

const FAR = { points: [{ x: 50, y: 50 }, { x: 60, y: 60 }] };

test('playerFlagItems: the module filters still run on the players answer', () => {
  const shadow = drawing('sh', { drawing_type: 'shadow', visibility: 'dm_only', points: [{ x: 0, y: 0 }, { x: 20, y: 20 }] });
  const players = {
    markers: [pin('ok', { x: 50, y: 50 }), pin('dm', { visibility: 'dm_only', x: 50, y: 50 }),
      pin('rules', { visibility_rules: '{"allowed_users":["u"]}', x: 50, y: 50 }), pin('shaded', { x: 5, y: 5 })],
    drawings: [drawing('ok', FAR), drawing('onGm', { ...FAR, layer_id: 'L-gm' }), drawing('dmd', { ...FAR, visibility: 'dm_only' }), drawing('shaded')],
    tokens: [token('ok'), token('hid', { is_hidden: true }), token('gm', { layer_id: 'L-gm' })],
    layers: [{ id: 'L-gm', layer_type: 'gm' }, { id: 'L-map', layer_type: 'map' }],
  };
  const out = playerFlagItems({ markers: [], drawings: [shadow], tokens: [], layers: players.layers }, players, {
    meta: HEX, gmLayerIds: new Set(['L-gm']),
  });
  assert.deepEqual(out.markers.map((m) => m.id), ['ok']);
  assert.deepEqual(out.drawings.map((d) => d.id), ['ok']);
  assert.deepEqual(out.tokens.map((t) => t.id), ['ok']);
  assert.deepEqual(out.layers.map((l) => l.id), ['L-map']);
});

// --- MapSync: what is fetched and what is written -------------------------

/** A MapSync on a hex map whose API answers from `routes`: [body, headers] or an Error. */
function make({ routes, hex = true }) {
  const flags = { chronicleMapMeta: { hexGrid: hex } };
  const page = {
    getFlag: (_s, k) => flags[k],
    update: async (u) => { page.updates = { ...page.updates, ...u }; },
    updates: null,
  };
  const ms = new MapSync();
  ms.findPageByMapId = () => page;
  ms._logError = () => {};
  ms._noteShadows = async () => {};
  const calls = [];
  ms._api = {
    get: async (path) => {
      calls.push(path);
      const kind = path.split('/').pop();
      const r = routes.gm[kind];
      if (r instanceof Error) throw r;
      return r ?? null;
    },
    fetch: async (path, opts = {}) => {
      calls.push(path);
      assert.equal(opts.method, 'GET');
      const kind = path.split('?')[0].split('/').pop();
      const r = routes.players?.[kind];
      if (r instanceof Error) throw r;
      if (r === undefined) throw Object.assign(new Error('not found'), { status: 404 });
      opts.onHeaders?.(r.headers ?? headers({}));
      return r.body;
    },
  };
  return { ms, page, calls };
}
const KEY = (k) => `flags.chronicle-sync.${k}`;
const ids = (page, k) => (page.updates[KEY(k)] || []).map((x) => x.id);

test('a hex map is written from the players lists, which are asked with ?audience=players', async () => {
  const { ms, page, calls } = make({ routes: {
    gm: { markers: [pin('seen'), pin('fogged')], drawings: [], tokens: [token('a'), token('b')], layers: [], fog: null },
    players: {
      markers: { body: [pin('seen')], headers: PLAYERS },
      drawings: { body: [drawing('d')], headers: PLAYERS },
      tokens: { body: [token('a')], headers: PLAYERS },
      layers: { body: [{ id: 'l', layer_type: 'map' }], headers: PLAYERS },
    },
  } });
  await ms._refreshSubResources('m1');
  for (const k of ['markers', 'drawings', 'tokens', 'layers']) {
    assert.ok(calls.includes(`/maps/m1/${k}?audience=players`), k);
  }
  assert.deepEqual(ids(page, 'chronicleMarkers'), ['seen']);
  assert.deepEqual(ids(page, 'chronicleDrawings'), ['d']);
  assert.deepEqual(ids(page, 'chronicleTokens'), ['a']);
  assert.deepEqual(ids(page, 'chronicleLayers'), ['l']);
});

test('an older Chronicle (200, no header) leaves a hex map with nothing positioned', async () => {
  const unfiltered = (body) => ({ body, headers: headers({}) });
  const { ms, page } = make({ routes: {
    gm: { markers: [pin('a')], drawings: [drawing('d')], tokens: [token('t')], layers: [], fog: null },
    players: { markers: unfiltered([pin('a')]), drawings: unfiltered([drawing('d')]), tokens: unfiltered([token('t')]), layers: unfiltered([]) },
  } });
  await ms._refreshSubResources('m1');
  assert.deepEqual(ids(page, 'chronicleMarkers'), []);
  assert.deepEqual(ids(page, 'chronicleDrawings'), []);
  assert.deepEqual(ids(page, 'chronicleTokens'), []);
});

test('a players fetch refused (400, 404) or failed (500) fails closed on a hex map', async () => {
  for (const status of [400, 404, 500]) {
    const err = Object.assign(new Error(`status ${status}`), { status });
    const { ms, page } = make({ routes: {
      gm: { markers: [pin('a')], drawings: [drawing('d')], tokens: [token('t')], layers: [], fog: null },
      players: { markers: err, drawings: err, tokens: err, layers: err },
    } });
    await ms._refreshSubResources('m1');
    assert.deepEqual(ids(page, 'chronicleMarkers'), [], String(status));
    assert.deepEqual(ids(page, 'chronicleDrawings'), [], String(status));
    assert.deepEqual(ids(page, 'chronicleTokens'), [], String(status));
  }
});

test('one failed players list falls back alone; the others keep Chronicle\'s answer', async () => {
  const { ms, page } = make({ routes: {
    gm: { markers: [pin('gm')], drawings: [], tokens: [token('gm')], layers: [], fog: null },
    players: {
      markers: { body: [pin('p')], headers: PLAYERS },
      drawings: { body: [], headers: PLAYERS },
      tokens: Object.assign(new Error('boom'), { status: 500 }),
      layers: { body: [], headers: PLAYERS },
    },
  } });
  await ms._refreshSubResources('m1');
  assert.deepEqual(ids(page, 'chronicleMarkers'), ['p']);
  assert.deepEqual(ids(page, 'chronicleTokens'), []);
});

test('a square map still falls back to the Director lists when Chronicle is older', async () => {
  const { ms, page } = make({ hex: false, routes: {
    gm: { markers: [pin('a'), pin('dm', { visibility: 'dm_only' })], drawings: [], tokens: [token('t')], layers: [], fog: null },
    players: {},
  } });
  await ms._refreshSubResources('m1');
  assert.deepEqual(ids(page, 'chronicleMarkers'), ['a']);
  assert.deepEqual(ids(page, 'chronicleTokens'), ['t']);
});

// --- api-client hands the response headers to the caller -------------------

test('ChronicleAPI.fetch passes the response headers to onHeaders', async () => {
  const original = globalThis.fetch;
  let seenOptions = null;
  globalThis.fetch = async (_url, options) => {
    seenOptions = options;
    return {
      ok: true, status: 200, headers: PLAYERS,
      text: async () => '[]',
    };
  };
  try {
    let got = null;
    const api = new ChronicleAPI();
    const body = await api.fetch('/maps/m/markers?audience=players', { method: 'GET', onHeaders: (h) => { got = h; } });
    assert.deepEqual(body, []);
    assert.equal(isPlayersAudienceAnswer(got), true);
    assert.equal('onHeaders' in seenOptions, false, 'the callback is not a fetch option');
  } finally {
    globalThis.fetch = original;
  }
});
