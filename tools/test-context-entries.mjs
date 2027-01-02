/**
 * The module's right-click entries: hooked at init (Foundry builds a
 * directory's menu once, before ready), in the shape each Foundry reads,
 * hidden until sync binds what they do, and added once when both hook names fire.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addEntries, bindContextEntry, CONTEXT_ENTRIES, CONTEXT_HOOKS, menuEntry, rowId, rowOf } from '../scripts/context-entries.mjs';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('entries are hooked at init, not ready', () => {
  const mod = read('scripts/module.mjs');
  const init = mod.slice(mod.indexOf("Hooks.once('init'"), mod.indexOf("Hooks.once('ready'"));
  assert.match(init, /registerContextEntries\(\);/);
  for (const f of ['scripts/scene-weather.mjs', 'scripts/shop-widget.mjs', 'scripts/map-sheet-items.mjs']) {
    assert.doesNotMatch(read(f), /Hooks\.on\('get(Scene|JournalEntry)\w*Context/, `${f} hooks no menu itself`);
  }
  for (const id of ['sceneWeather', 'openShop', 'giveMap']) assert.ok(CONTEXT_ENTRIES.some((e) => e.id === id));
  assert.deepEqual(CONTEXT_HOOKS.Scene, ['getSceneDirectoryEntryContext', 'getSceneContextOptions']);
});

test('v14 gets label, visible and onClick; v12 and v13 get name, condition and callback', () => {
  const def = CONTEXT_ENTRIES.find((e) => e.id === 'giveMap');
  const v14 = menuEntry(def, 14);
  assert.deepEqual(Object.keys(v14).sort(), ['chronicleId', 'icon', 'label', 'onClick', 'visible']);
  const v13 = menuEntry(def, 13);
  assert.deepEqual(Object.keys(v13).sort(), ['callback', 'chronicleId', 'condition', 'icon', 'name']);
  assert.equal(v13.icon, '<i class="fa-solid fa-map"></i>');
});

test('an entry stays hidden until bound, then asks its own rule with the clicked row', async () => {
  globalThis.HTMLElement = class { closest() { return this; } };
  const def = { id: 'probe', doc: 'Scene', label: 'X', icon: 'fa-x' };
  const row = Object.assign(new HTMLElement(), { dataset: { entryId: 's1' } });
  const e = menuEntry(def, 14);
  assert.equal(e.visible(row), false, 'nothing bound yet');
  const ran = [];
  bindContextEntry('probe', { visible: (r) => rowId(r) === 's1', run: (r) => { ran.push(rowId(r)); } });
  assert.equal(e.visible(row), true);
  e.onClick({}, row);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(ran, ['s1']);
  menuEntry(def, 12).callback([{ dataset: { documentId: 's1' } }]);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(ran, ['s1', 's1'], 'a v12 jQuery row works too');
  assert.equal(rowId(rowOf([{ dataset: { documentId: 'j9' } }])), 'j9');
});

test('both hook names firing on one menu add each entry once', () => {
  const options = [];
  addEntries('JournalEntry', options, 13);
  addEntries('JournalEntry', options, 13);
  assert.deepEqual(options.map((o) => o.chronicleId), ['openShop', 'giveMap', 'handLetter']);
  addEntries('Scene', options, 13);
  assert.equal(options.filter((o) => o.chronicleId === 'sceneWeather').length, 1);
});
