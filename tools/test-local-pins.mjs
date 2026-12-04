#!/usr/bin/env node
/**
 * A pin the GM keeps to themselves never goes into the map page's flags,
 * which every player can read (scripts/_local-pins.mjs, scripts/map-viewer.mjs).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { splitPins, mergePins, pinsOfPage, withPagePins, socketPinNote } from '../scripts/_local-pins.mjs';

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
