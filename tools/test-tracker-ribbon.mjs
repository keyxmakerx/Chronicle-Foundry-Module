#!/usr/bin/env node
/**
 * The tracker ribbon's rules: which trackers become chips and what a chip
 * says, pins, the "+N" overflow, the quick-roll box's keys and filtering,
 * the "/" shortcut's guard, and that the ribbon's words exist in en.json.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { boardModel } from '../scripts/_tracker-view.mjs';
import {
  CHIP_LIMIT, chipLimit, chipModel, cleanPins, defaultSpot, highlightParts, isTypingTarget, moveSelection,
  quickRollKey, quickRollRows, selectChips, shouldOpenQuickRoll, togglePin,
} from '../scripts/_tracker-ribbon.mjs';

const en = JSON.parse(readFileSync(new URL('../lang/en.json', import.meta.url), 'utf8'));
const lookup = (key) => key.split('.').reduce((o, p) => o?.[p], en);

const raw = (o) => ({ shape: 'count', visibility: 'everyone', value: 1, min: 0, max: 6, steps: [], now: '', ...o });
const board = (...trackers) => ({ data: [{ page: { id: 'p', name: 'Page' }, trackers }] });
const groups = (...t) => boardModel(board(...t), { viewer: 'gm' });

test('a clock chip reads 4/6 beside its ring; resting on it shows its words', () => {
  const [g] = groups(raw({ id: 'a', name: 'Bell', shape: 'clock', value: 4, max: 6, now: 'Rings at low tide.' }));
  const c = chipModel(g.trackers[0]);
  assert.equal(c.short, '4/6');
  assert.equal(c.ring.length, 6);
  assert.equal(c.title, 'Bell — Rings at low tide.');
});

test('a count chip shows its value and steps show the current step name', () => {
  const [g] = groups(
    raw({ id: 'c', name: 'Watch', value: 3 }),
    raw({ id: 's', name: 'Siege', shape: 'steps', value: 1, min: null, max: null, steps: [{ name: 'Scouting' }, { name: 'Camped' }] }),
  );
  assert.equal(chipModel(g.trackers[0]).short, '3');
  assert.equal(chipModel(g.trackers[1]).short, 'Camped');
  assert.equal(chipModel(g.trackers[0]).title, 'Watch');
});

test('a Director-only tracker is a dm chip, and a player board never has one', () => {
  const t = raw({ id: 'h', name: 'Hunger', visibility: 'directors' });
  assert.equal(chipModel(groups(t)[0].trackers[0]).dm, true);
  assert.equal(boardModel(board(t), { viewer: 'player' }).length, 0);
});

test('with no pins every tracker shows, up to the limit, and the rest fold into +N', () => {
  const all = groups(...Array.from({ length: 8 }, (_, i) => raw({ id: `t${i}`, name: `T${i}` })));
  const r = selectChips(all, { limit: 5 });
  assert.equal(r.chips.length, 5);
  assert.equal(r.more, 3);
  assert.equal(r.total, 8);
  assert.equal(selectChips(all).chips.length, CHIP_LIMIT);
});

test('pins narrow the ribbon to the pinned trackers, in board order', () => {
  const all = groups(raw({ id: 'a', name: 'A' }), raw({ id: 'b', name: 'B' }), raw({ id: 'c', name: 'C' }));
  const r = selectChips(all, { pins: ['c', 'a'] });
  assert.deepEqual(r.chips.map((c) => c.id), ['a', 'c']);
  assert.equal(r.more, 0);
});

test('pins that match nothing are ignored so the ribbon is never quietly empty', () => {
  const all = groups(raw({ id: 'a', name: 'A' }));
  assert.deepEqual(selectChips(all, { pins: ['gone'] }).chips.map((c) => c.id), ['a']);
});

test('pins are cleaned and toggled', () => {
  assert.deepEqual(cleanPins(['a', 'a', '', 5, 'b']), ['a', 'b']);
  assert.deepEqual(cleanPins('x'), []);
  assert.deepEqual(togglePin(['a'], 'b'), ['a', 'b']);
  assert.deepEqual(togglePin(['a', 'b'], 'a'), ['b']);
  assert.deepEqual(togglePin(['a'], ''), ['a']);
});

test('the number of chips follows the screen width, between one and the limit', () => {
  assert.equal(chipLimit(200), 1);
  assert.equal(chipLimit(10000), CHIP_LIMIT);
  assert.ok(chipLimit(800) > 1 && chipLimit(800) < CHIP_LIMIT);
  assert.equal(chipLimit(NaN), 1);
});

test('the default spot is centred above the hotbar, or above the bottom when there is none', () => {
  const box = { width: 400, height: 40 };
  const view = { width: 1440, height: 900 };
  assert.deepEqual(defaultSpot(box, view, 820), { x: 520, y: 772 });
  assert.deepEqual(defaultSpot(box, view, null), { x: 520, y: 782 });
});

test('quick roll keys: arrows wrap, Enter rolls for all, Shift+Enter for the GM, Escape closes', () => {
  assert.deepEqual(quickRollKey({ key: 'ArrowDown' }, { count: 3, index: 2 }), { type: 'move', index: 0 });
  assert.deepEqual(quickRollKey({ key: 'ArrowUp' }, { count: 3, index: 0 }), { type: 'move', index: 2 });
  assert.deepEqual(quickRollKey({ key: 'Enter' }, { count: 3, index: 1 }), { type: 'roll', forMe: false });
  assert.deepEqual(quickRollKey({ key: 'Enter', shiftKey: true }, { count: 3, index: 1 }), { type: 'roll', forMe: true });
  assert.deepEqual(quickRollKey({ key: 'Escape' }, { count: 0, index: 0 }), { type: 'close' });
});

test('quick roll ignores keys with no rows, text keys, and an IME in progress', () => {
  assert.equal(quickRollKey({ key: 'Enter' }, { count: 0, index: 0 }), null);
  assert.equal(quickRollKey({ key: 'ArrowDown' }, { count: 0, index: 0 }), null);
  assert.equal(quickRollKey({ key: 'a' }, { count: 3, index: 0 }), null);
  assert.equal(quickRollKey({ key: 'Enter', isComposing: true }, { count: 3, index: 0 }), null);
  assert.equal(moveSelection(0, 'ArrowUp', 0), 0);
});

test('quick roll rows match every typed word, starts-with first, and stay short', () => {
  const rows = [
    { id: '1', name: 'Harbor rumour mill' }, { id: '2', name: 'Salt Coast rumours' },
    { id: '3', name: 'Wandering at night' }, { id: '4', name: 'Rumours of war' },
  ];
  assert.deepEqual(quickRollRows(rows, 'rum').map((r) => r.id), ['4', '1', '2']);
  assert.deepEqual(quickRollRows(rows, 'coast rum').map((r) => r.id), ['2']);
  assert.deepEqual(quickRollRows(rows, '  ').map((r) => r.id), ['1', '2', '3', '4']);
  assert.deepEqual(quickRollRows(rows, 'zzz'), []);
  assert.equal(quickRollRows(Array.from({ length: 30 }, (_, i) => ({ id: `${i}`, name: `T${i}` })), '').length, 8);
});

test('the typed words are marked in the name as text parts, never as markup', () => {
  assert.deepEqual(highlightParts('Salt Coast rumours', 'rum'), [{ text: 'Salt Coast ', hit: false }, { text: 'rum', hit: true }, { text: 'ours', hit: false }]);
  assert.deepEqual(highlightParts('<b>x</b>', ''), [{ text: '<b>x</b>', hit: false }]);
  assert.deepEqual(highlightParts('', 'a'), []);
});

test('typing targets: inputs, textareas, selects and contenteditable', () => {
  assert.equal(isTypingTarget({ tagName: 'INPUT' }), true);
  assert.equal(isTypingTarget({ tagName: 'textarea' }), true);
  assert.equal(isTypingTarget({ tagName: 'SELECT' }), true);
  assert.equal(isTypingTarget({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(isTypingTarget({ tagName: 'DIV' }), false);
  assert.equal(isTypingTarget({ tagName: 'BODY' }), false);
  assert.equal(isTypingTarget(null), false);
});

test('"/" opens quick roll only for a GM, with the ribbon shown, outside a text field', () => {
  const ok = { shown: true, gm: true, open: false, target: { tagName: 'BODY' } };
  assert.equal(shouldOpenQuickRoll({ key: '/' }, ok), true);
  assert.equal(shouldOpenQuickRoll({ key: '/' }, { ...ok, shown: false }), false);
  assert.equal(shouldOpenQuickRoll({ key: '/' }, { ...ok, gm: false }), false);
  assert.equal(shouldOpenQuickRoll({ key: '/' }, { ...ok, open: true }), false);
  assert.equal(shouldOpenQuickRoll({ key: '/' }, { ...ok, target: { tagName: 'INPUT' } }), false);
  assert.equal(shouldOpenQuickRoll({ key: '/' }, { ...ok, target: { tagName: 'DIV', isContentEditable: true } }), false);
  assert.equal(shouldOpenQuickRoll({ key: 'a' }, ok), false);
  assert.equal(shouldOpenQuickRoll({ key: '/', ctrlKey: true }, ok), false);
  assert.equal(shouldOpenQuickRoll({ key: '/', isComposing: true }, ok), false);
});

test('every word the ribbon, its settings and its keys use is in en.json', () => {
  const source = ['tracker-ribbon.mjs', 'tracker-quick-roll.mjs'].map((f) => readFileSync(new URL(`../scripts/${f}`, import.meta.url), 'utf8')).join('\n');
  const keys = [...source.matchAll(/\bt\('([A-Za-z.]+)'/g)].map((m) => m[1]);
  assert.ok(keys.length > 15);
  for (const k of new Set(keys)) assert.equal(typeof lookup(`CHRONICLE.TrackerRibbon.${k}`), 'string', k);
  for (const k of ['Settings.TrackerRibbon.Name', 'Settings.TrackerRibbon.Hint', 'Keybindings.ToggleTrackerRibbon.Name', 'Keybindings.QuickRoll.Hint', 'Trackers.PinToRibbon']) {
    assert.equal(typeof lookup(`CHRONICLE.${k}`), 'string', k);
  }
});

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('the ribbon is off by default, per person, and its spot and pins are client settings', () => {
  const src = read('scripts/settings.mjs');
  for (const key of ['trackerRibbon', 'trackerRibbonPlace', 'trackerRibbonPins']) {
    const block = src.match(new RegExp(`register\\(MODULE_ID, '${key}', \\{([\\s\\S]*?)\\n {2}\\}\\);`))[1];
    assert.match(block, /scope: 'client'/, key);
  }
  assert.match(src.match(/register\(MODULE_ID, 'trackerRibbon', \{([\s\S]*?)\n {2}\}\);/)[1], /default: false/);
});

test('the die, the asks chip and quick roll are drawn only for a GM, and a player reads through the relay', () => {
  const src = read('scripts/tracker-ribbon.mjs');
  assert.match(src, /const extras = gm\s*\?/);
  assert.match(src, /const asks = gm \?/);
  assert.match(src, /if \(!game\.user\.isGM \|\| !\(wid \|\| screenEl\(\)\)\) return false;/);
  assert.match(read('scripts/trackers-store.mjs'), /viewer === 'player'[\s\S]*askTrackers\(\)/);
  assert.match(read('scripts/_tracker-view.mjs'), /viewer === 'gm' \|\| t\.visibility !== 'directors'/);
});

test('the ribbon opens with the module\'s peek and quick roll with its grow, both skipped at motion Off', () => {
  assert.match(read('scripts/tracker-ribbon.mjs'), /currentMotion\(\) !== 'off'[\s\S]*'cs-peek'/);
  assert.match(read('scripts/tracker-quick-roll.mjs'), /currentMotion\(\) !== 'off'[\s\S]*'cs-grow'/);
});

test('quick roll shares the Tables tab\'s roll, and a roll is never a document write', () => {
  const q = read('scripts/tracker-quick-roll.mjs');
  assert.match(q, /import \{ rollTable, warnRollFailed \} from '\.\/dm-tables\.mjs'/);
  assert.doesNotMatch(q + read('scripts/tracker-ribbon.mjs'), /ChatMessage\.create|\.createEmbedded|Actor\.create|JournalEntry\.create/);
});

// A stand-in page, just enough to press, drag and click the ribbon's pill.
async function ribbonOnAPage() {
  const spots = { trackerRibbon: true, trackerRibbonPlace: { x: 10, y: 10, mini: true }, trackerRibbonPins: [] };
  const on = () => {
    const held = {};
    return {
      held,
      addEventListener: (n, f) => { (held[n] ??= new Set()).add(f); },
      removeEventListener: (n, f) => { held[n]?.delete(f); },
      fire: (n, ev) => { for (const f of [...(held[n] ?? [])]) f(ev); },
    };
  };
  const captured = [];
  const made = { ...on(), captured };
  Object.assign(made, {
    style: { setProperty() {} }, dataset: {}, isConnected: true, offsetLeft: 90, offsetTop: 90,
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {}, remove() {}, contains: () => false, matches: () => false,
    querySelector: () => null, querySelectorAll: () => [],
    setPointerCapture: (id) => captured.push(id),
    getBoundingClientRect: () => ({ left: 10, top: 10, right: 46, bottom: 46, width: 36, height: 36 }),
  });
  const page = { ...on(), innerWidth: 1000, innerHeight: 800 };
  Object.assign(globalThis, {
    window: page,
    document: { ...on(), createElement: () => made, body: { appendChild() {} }, getElementById: () => null, activeElement: null },
    foundry: {
      utils: {},
      applications: { api: { ApplicationV2: class {}, DialogV2: class {}, HandlebarsApplicationMixin: (x) => x }, sidebar: {} },
    },
    Hooks: { on() {}, once() {}, callAll() {} },
    game: {
      user: { isGM: true, id: 'u' }, users: [], i18n: { localize: (k) => k, format: (k) => k },
      settings: { get: (_m, k) => spots[k], set: async (_m, k, v) => { spots[k] = v; } },
    },
  });
  // The ribbon is out only when the one screen could not run.
  const { registerScreenSwitch } = await import('../scripts/screen-switch.mjs');
  const { error } = console;
  console.error = () => {};
  await registerScreenSwitch(() => null, async () => { throw new Error('no screen'); });
  console.error = error;
  const { registerTrackerRibbon } = await import('../scripts/tracker-ribbon.mjs');
  registerTrackerRibbon(() => ({ get: async () => board(raw({ id: 'a', name: 'Bell' })) }));
  await new Promise((r) => { setTimeout(r, 20); });
  return { page, made, captured, spots };
}

test('a shrunk ribbon opens again on a click, and a drag still moves it', async () => {
  const { page, made, captured, spots } = await ribbonOnAPage();
  const pill = { dataset: { rib: 'grow' }, closest: (s) => (/cs-rib-pill|data-rib\]/.test(s) ? pill : null) };
  const at = (x, y) => ({ target: pill, button: 0, pointerId: 7, clientX: x, clientY: y, type: 'pointerup', stopPropagation() {} });

  made.fire('pointerdown', at(20, 20));
  page.fire('pointermove', at(40, 60));
  page.fire('pointerup', at(40, 60));
  assert.deepEqual(captured, [7], 'a real drag holds the pointer');
  assert.equal(spots.trackerRibbonPlace.x, 90);
  assert.equal(spots.trackerRibbonPlace.mini, true);

  // The swallow that eats the click ending a drag lapses on its own.
  await new Promise((r) => { setTimeout(r, 5); });
  // Holding the pointer on a plain press sends the click to the ribbon, not the pill.
  made.fire('pointerdown', at(20, 20));
  page.fire('pointermove', at(21, 21));
  page.fire('pointerup', at(21, 21));
  assert.deepEqual(captured, [7], 'a plain click never holds the pointer');
  assert.equal(page.held.pointermove.size, 0, 'nothing keeps following the pointer');
  made.fire('click', at(21, 21));
  assert.equal(spots.trackerRibbonPlace.mini, false);
});
