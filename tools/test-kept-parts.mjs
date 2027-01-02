#!/usr/bin/env node
/**
 * What a Chronicle page's layout shows only to the Director's team:
 * scripts/_kept-parts.mjs, and how a journal follows it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { KEPT_PARTS, keptParts, keepsUnknown, sameParts, readKeptPages } from '../scripts/_kept-parts.mjs';
import { hideWhole, wholePlaceholder, restoreSecrets, applyReveals } from '../scripts/_gm-secrets.mjs';

globalThis.CONST ??= { DOCUMENT_OWNERSHIP_LEVELS: { NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3 } };
globalThis.foundry ??= { applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: (b) => b } } };
const told = [];
globalThis.ui = { notifications: { warn: (m) => told.push(m), info: (m) => told.push(m), error: () => {} } };
globalThis.game = {
  settings: { get: (_m, key) => ({ dmOnlyHidden: true, defaultOwnership: 2 })[key], set: () => {}, register: () => {}, registerMenu: () => {} },
  i18n: { localize: (k) => k, format: (k) => k, has: () => false }, modules: { get: () => null }, users: { contents: [] },
};
globalThis.Hooks ??= { on: () => {}, once: () => {}, off: () => {} };
const { JournalSync } = await import('../scripts/journal-sync.mjs');

test('a page names its kept parts; one that does not say keeps what was last said', () => {
  assert.deepEqual(keptParts({ kept_from_players: ['words', 'picture', 'words'] }), ['picture', 'words']);
  assert.deepEqual(keptParts({ kept_from_players: [] }, ['words']), [], 'said, and it is nothing');
  assert.deepEqual(keptParts({}, ['words']), ['words']);
  assert.deepEqual(keptParts({}), [], 'an older Chronicle');
  assert.equal(sameParts(['words', 'notes'], ['notes', 'words']), true);
  assert.equal(sameParts(undefined, []), true);
  assert.equal(sameParts([], ['notes']), false);
});

test('a part with an unknown name keeps every part and closes the whole journal to players', async () => {
  const page = { id: 'e', visibility: 'default', is_private: false, kept_from_players: ['soundtrack'] };
  assert.equal(keepsUnknown(page), true);
  assert.equal(keepsUnknown({ kept_from_players: ['words'] }), false);
  for (const part of KEPT_PARTS) assert.ok(keptParts(page).includes(part), part);
  const js = Object.create(JournalSync.prototype);
  assert.deepEqual(await js._buildOwnership(page), { default: 0 });
});

test('the list of pages that keep something; null when Chronicle cannot say', async () => {
  const dropped = [];
  const api = (fn) => ({ get: fn, dropLastErrorLogEntry: (e) => dropped.push(e.status) });
  const map = await readKeptPages(api(async () => ({ data: [{ id: 'a', parts: ['words'] }, { id: 'b', parts: ['new'] }], total: 2 })));
  assert.deepEqual(map.get('a'), ['words']);
  assert.ok(map.get('b').includes('picture'), 'an unknown name keeps everything');
  assert.equal(await readKeptPages(api(async () => { throw Object.assign(new Error('no'), { status: 404 }); })), null);
  assert.deepEqual(dropped, [404], 'an older Chronicle is not an error');
  const warn = console.warn;
  console.warn = () => {};
  try { assert.equal(await readKeptPages(api(async () => { throw new Error('down'); })), null); } finally { console.warn = warn; }
  assert.equal(await readKeptPages(api(async () => ({ nope: 1 }))), null);
});

const WHOLE = '<h2>Past</h2><p>A <span data-secret="true">vampire</span>, see <a data-mention-id="m1" href="/x">@Cult</a>.</p>'
  + '<figure class="ce-img ce-img--gm"><img src="/media/11111111-1111-4111-8111-111111111111" alt="x"></figure>';
const keyOf = async () => 'a'.repeat(32);

test('a kept text is one placeholder that holds no word of it, and comes back exactly', async () => {
  const { html, pieces } = await hideWhole(WHOLE, 'GM only', keyOf);
  for (const w of ['Past', 'vampire', 'Cult', 'm1', 'media']) assert.ok(!html.includes(w), w);
  assert.equal(html.match(/<section/g).length, 1);
  assert.deepEqual(wholePlaceholder(html), { present: true, revealed: false });
  const back = restoreSecrets(`${html}<p>Mine.</p>`, pieces, 'GM only');
  assert.deepEqual(back.missing, []);
  assert.equal(back.html, `${WHOLE}<p>Mine.</p>`);
  assert.equal(restoreSecrets(html, new Map(), 'GM only').missing.length, 1, 'not loaded: named, never dropped');
  assert.deepEqual(await hideWhole('  ', 'GM only', keyOf), { html: '', pieces: new Map() });
});

test('Reveal on a kept text shows players nothing', async () => {
  const { html, pieces } = await hideWhole(WHOLE, 'GM only', keyOf);
  const revealed = html.replace('class="secret"', 'class="secret revealed"');
  assert.equal(wholePlaceholder(revealed).revealed, true);
  assert.ok(!String(applyReveals(revealed, pieces, 'GM only') ?? revealed).includes('vampire'));
});

function pushing(pieces, entity) {
  const js = Object.create(JournalSync.prototype);
  Object.assign(js, { _toldKept: new Set(), _warnedUnrestored: new Set(), _api: { get: async () => entity }, _syncManager: null });
  js._piecesOf = () => pieces;
  js._loadSecretPieces = async () => false;
  return js;
}
const journal = { id: 'J', name: 'Duke', getFlag: (_s, k) => (k === 'keptParts' ? ['words'] : undefined) };

test('an edit that lost the line standing for a kept text is not sent, unless Chronicle has no such text', async () => {
  told.length = 0;
  const js = pushing(new Map(), { entry_html: WHOLE });
  assert.equal(await js._keptTextInPlace(journal, '<p>Only this.</p>', 'e', 'words', true), false);
  assert.equal(await js._keptTextInPlace(journal, '<p>Only this.</p>', 'e', 'words', true), false);
  assert.deepEqual(told, ['CHRONICLE.Kept.TextGone'], 'said once');
  assert.equal(await js._keptTextInPlace(journal, '<p>Notes.</p>', 'e', 'notes', true), true, 'a part that is not kept');
  assert.equal(await pushing(new Map(), { entry_html: ' ' })._keptTextInPlace(journal, '<p>New.</p>', 'e', 'words', true), true);
  const { html } = await hideWhole(WHOLE, 'GM only', keyOf);
  assert.equal(await js._keptTextInPlace(journal, html, 'e', 'words', true), true);
});
