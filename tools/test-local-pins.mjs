#!/usr/bin/env node
/**
 * A pin the GM keeps to themselves never goes into the map page's flags,
 * which every player can read (scripts/_local-pins.mjs, scripts/map-viewer.mjs).
 * On a page linked to a Chronicle map it is saved there as a Director-only
 * marker instead; the client setting is only the fallback.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { splitPins, mergePins, pinsOfPage, withPagePins, socketPinNote, pinToDmOnlyMarker, pinMarkerKey } from '../scripts/_local-pins.mjs';
import { playerSafeMapItems, userCanSeeMarker } from '../scripts/_map-flag-filter.mjs';

const open = { id: 'a', x: 1, y: 2, shared: true, label: 'Inn' };
const bare = { id: 'b', x: 3, y: 4, label: 'Well' };
const secret = { id: 'c', x: 5, y: 6, shared: false, label: 'Trapdoor' };

test('only a pin marked unshared is kept apart', () => {
  const { open: o, gmOnly } = splitPins([open, bare, secret, null, 'x']);
  assert.deepEqual(o.map((p) => p.id), ['a', 'b']);
  assert.deepEqual(gmOnly.map((p) => p.id), ['c']);
  assert.deepEqual(splitPins(undefined), { open: [], gmOnly: [] });
});

test('merging puts the flag pins first and never repeats an id', () => {
  assert.deepEqual(mergePins([open], [secret, { ...open, label: 'dup' }]).map((p) => p.id), ['a', 'c']);
  assert.deepEqual(mergePins(undefined, undefined), []);
});

test('the store is read and written per page, and an empty page leaves no key', () => {
  assert.deepEqual(pinsOfPage({ p1: [secret] }, 'p1'), [secret]);
  assert.deepEqual(pinsOfPage({ p1: 'junk' }, 'p1'), []);
  assert.deepEqual(pinsOfPage(null, 'p1'), []);
  const next = withPagePins({ p1: [secret], p2: [bare] }, 'p1', []);
  assert.deepEqual(next, { p2: [bare] });
  assert.deepEqual(withPagePins({}, 'p1', [secret]), { p1: [secret] });
});

test('what goes out on the socket names the pin, never carries it', () => {
  const note = socketPinNote('pin-update', secret);
  assert.deepEqual(note, { action: 'pin-update', pinId: 'c' });
  assert.ok(!JSON.stringify(note).includes('Trapdoor'));
});

test('the viewer saves pins through savePagePins, and the socket note carries no pin', () => {
  const src = readFileSync(new URL('../scripts/map-viewer.mjs', import.meta.url), 'utf8');
  assert.match(src, /savePagePins\(this\.document, pins\)/);
  assert.doesNotMatch(src, /setFlag\(FLAG_SCOPE, 'pins', pins\)/, 'the unfiltered pin list is never written to the page');
  const emit = src.match(/_emitPinChange\(action, pin\) \{([\s\S]*?)\n  \}/)?.[1] ?? '';
  assert.match(emit, /socketPinNote\(action, pin\)/);
  assert.doesNotMatch(emit, /\bpin,/, 'the socket message never carries the pin');
});

test('an unshared pin an older version left in the flags moves to this client, then leaves the page', async () => {
  const store = { gmLocalPins: {} };
  globalThis.game = { settings: { get: (_m, k) => store[k], set: async (_m, k, v) => { store[k] = v; } } };
  const flags = { pins: [open, secret] };
  const page = { id: 'p1', getFlag: (_s, k) => flags[k], setFlag: async (_s, k, v) => { flags[k] = v; } };
  const { moveUnsharedPinsOut, pagePins, savePagePins, pageHasPins } = await import('../scripts/local-pins.mjs');
  assert.equal(await moveUnsharedPinsOut(page), true);
  assert.deepEqual(flags.pins.map((p) => p.id), ['a']);
  assert.deepEqual(store.gmLocalPins.p1.map((p) => p.id), ['c']);
  assert.equal(await moveUnsharedPinsOut(page), false);
  assert.deepEqual(pagePins(page, true).map((p) => p.id), ['a', 'c']);
  assert.ok(!JSON.stringify(flags).includes('Trapdoor'));
  // A new unshared pin is saved the same way.
  await savePagePins(page, [open, secret, { id: 'd', shared: false, label: 'Vault' }]);
  assert.ok(!JSON.stringify(flags).includes('Vault'));
  assert.equal(store.gmLocalPins.p1.length, 2);
  assert.equal(pageHasPins(page), true);
  await savePagePins(page, [open]);
  assert.deepEqual(store.gmLocalPins, {});
});

test('an unshared pin becomes a Director-only marker with a stable pairing key', () => {
  const m = pinToDmOnlyMarker({ ...secret, type: 'danger', description: 'Pressure plate', x: 140, y: -3, linkedJournalId: 'JournalEntry.x' });
  assert.equal(m.visibility, 'dm_only');
  assert.equal(m.name, 'Trapdoor');
  assert.equal(m.description, 'Pressure plate');
  assert.equal(m.pin_category, 'danger');
  assert.deepEqual([m.x, m.y], [100, 0], 'coordinates are clamped to the map');
  assert.equal(m.foundry_id, pinMarkerKey(secret));
  assert.ok(!('linkedJournalId' in m));
  // A text pin has no Chronicle category; it is a note. A blank name still saves.
  const t = pinToDmOnlyMarker({ id: 'z', type: 'text', label: '  ', x: 1, y: 1, shared: false });
  assert.equal(t.pin_category, 'note');
  assert.ok(t.name.length > 0);
});

test('a Director-only marker is dropped from the player flags and shown only to a GM', () => {
  const marker = { id: 'm1', visibility: 'dm_only', name: 'Trapdoor', x: 5, y: 6 };
  const everyone = { id: 'm2', visibility: 'everyone', name: 'Inn', x: 1, y: 1 };
  const safe = playerSafeMapItems([marker, everyone], []);
  assert.deepEqual(safe.markers.map((m) => m.id), ['m2']);
  assert.ok(!JSON.stringify(safe).includes('Trapdoor'));
  assert.equal(userCanSeeMarker(marker, true, null), true);
  assert.equal(userCanSeeMarker(marker, false, 'u1'), false);
});

function world({ flagPins, kept, pushOk = true }) {
  const store = { gmLocalPins: kept ? { p1: kept } : {} };
  globalThis.game = { settings: { get: (_m, k) => store[k], set: async (_m, k, v) => { store[k] = v; } } };
  const flags = { pins: flagPins };
  const page = { id: 'p1', getFlag: (_s, k) => flags[k], setFlag: async (_s, k, v) => { flags[k] = v; } };
  const sent = [];
  const push = async (payload) => { sent.push(payload); if (pushOk === 'throw') throw new Error('x'); return pushOk; };
  return { store, flags, page, sent, push };
}

test('unshared pins in the flags and the client setting are pushed once, then removed locally', async () => {
  const { migrateUnsharedPins } = await import('../scripts/local-pins.mjs');
  const w = world({ flagPins: [open, secret], kept: [{ id: 'k', shared: false, label: 'Vault', x: 1, y: 1 }] });
  const r = await migrateUnsharedPins(w.page, { push: w.push, existing: [] });
  assert.deepEqual(w.sent.map((m) => m.name).sort(), ['Trapdoor', 'Vault']);
  assert.equal(r.pushed, 2);
  assert.deepEqual(w.flags.pins.map((p) => p.id), ['a'], 'the shared pin stays; no unshared pin is left in the flags');
  assert.deepEqual(w.store.gmLocalPins, {});
  const again = await migrateUnsharedPins(w.page, { push: w.push, existing: [] });
  assert.equal(again.pushed, 0);
  assert.equal(w.sent.length, 2, 'nothing is pushed twice');
});

test('a failed push keeps the pin on this client and never in the flags', async () => {
  const { migrateUnsharedPins } = await import('../scripts/local-pins.mjs');
  for (const pushOk of [false, 'throw']) {
    const w = world({ flagPins: [open, secret], pushOk });
    const r = await migrateUnsharedPins(w.page, { push: w.push, existing: [] });
    assert.equal(r.failed, 1);
    assert.deepEqual(w.flags.pins.map((p) => p.id), ['a']);
    assert.deepEqual(w.store.gmLocalPins.p1.map((p) => p.id), ['c']);
    assert.ok(!JSON.stringify(w.flags).includes('Trapdoor'));
  }
});

test('a pin whose marker Chronicle already holds is not created again', async () => {
  const { migrateUnsharedPins } = await import('../scripts/local-pins.mjs');
  const w = world({ flagPins: [], kept: [secret] });
  const r = await migrateUnsharedPins(w.page, { push: w.push, existing: [{ id: 'm', foundry_id: pinMarkerKey(secret) }] });
  assert.equal(w.sent.length, 0);
  assert.equal(r.pushed, 0);
  assert.deepEqual(w.store.gmLocalPins, {}, 'the local copy goes once Chronicle holds it');
});

test('only a linked page pushes; the viewer and sync route through the Chronicle marker path', () => {
  const viewer = readFileSync(new URL('../scripts/map-viewer.mjs', import.meta.url), 'utf8');
  assert.match(viewer, /pushPrivatePins\(/);
  const sync = readFileSync(new URL('../scripts/map-sync.mjs', import.meta.url), 'utf8');
  assert.match(sync, /async pushPrivatePins\(mapId\)/);
  assert.match(sync, /migrateUnsharedPins\(page,/);
});
