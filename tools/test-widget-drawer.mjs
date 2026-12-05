#!/usr/bin/env node
/**
 * Pins the widgets drawer: the pure rules (scripts/_widget-drawer.mjs) for
 * spots, default layouts and what a player arranged themselves, and the
 * wiring that makes the drawer reachable, keeps every string localized and
 * keeps defaults off the GM's own table.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  WIDGETS, cleanLayout, cornerFor, hasSpot, layoutFrom, pickDefault, placePatch, planDefaults, toFraction, widgetInView,
} from '../scripts/_widget-drawer.mjs';
import { IDLE_TOOL, addChronicleControls } from '../scripts/_scene-controls.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const VP = { width: 1000, height: 500 };

test('the drawer holds the calendar, the ribbon and the jot tab, each with its own setting', () => {
  assert.deepEqual(WIDGETS.map((w) => w.key), ['calendar', 'ribbon', 'jot']);
  const settings = read('scripts/settings.mjs');
  for (const w of WIDGETS) {
    assert.match(settings, new RegExp(`register\\(MODULE_ID, '${w.setting}'`), w.setting);
    assert.match(settings, new RegExp(`register\\(MODULE_ID, '${w.place}'`), w.place);
  }
});

test('cleanLayout keeps known widgets with a boolean on, clamps spots, drops the rest', () => {
  assert.equal(cleanLayout(null), null);
  assert.equal(cleanLayout({}), null);
  assert.equal(cleanLayout({ widgets: { dragon: { on: true } } }), null);
  assert.deepEqual(cleanLayout({ widgets: {
    calendar: { on: true, fx: 0.25, fy: 2 },
    ribbon: { on: 'yes' },
    jot: { on: false, fx: 'x', fy: -1 },
  } }), { widgets: { calendar: { on: true, fx: 0.25, fy: 1 }, jot: { on: false, fx: null, fy: 0 } } });
});

test('a running fight uses the fight layout when one is saved, else the scene\'s', () => {
  const scene = { widgets: { calendar: { on: true, fx: 0.1, fy: 0.1 } } };
  const fight = { widgets: { ribbon: { on: true, fx: 0.5, fy: 0.9 } } };
  assert.deepEqual(Object.keys(pickDefault({ scene, fight, inCombat: false }).widgets), ['calendar']);
  assert.deepEqual(Object.keys(pickDefault({ scene, fight, inCombat: true }).widgets), ['ribbon']);
  assert.deepEqual(Object.keys(pickDefault({ scene, fight: {}, inCombat: true }).widgets), ['calendar']);
  assert.equal(pickDefault({}), null);
});

test('spots are fractions of the screen, so another screen size lands in the same part of the table', () => {
  assert.deepEqual(toFraction({ x: 250, y: 400 }, VP), { fx: 0.25, fy: 0.8 });
  assert.deepEqual(toFraction({ x: 1, y: 1 }, { width: 0, height: 0 }), { fx: null, fy: null });
  assert.deepEqual(placePatch('ribbon', { fx: 0.25, fy: 0.8 }, { width: 2000, height: 1000 }), { x: 500, y: 800, mini: false });
});

test('the calendar keeps the strip\'s spot and the nearest Sky Clock corner', () => {
  assert.deepEqual(placePatch('calendar', { fx: 0.1, fy: 0.9 }, VP), { x: 100, y: 450, corner: 'bl', mini: false });
  assert.equal(cornerFor(0.9, 0.1), 'tr');
  assert.equal(cornerFor(0.2, 0.2), 'tl');
  assert.equal(cornerFor(0.7, 0.6), 'br');
});

test('the jot tab is placed through its own placement record', () => {
  assert.deepEqual(placePatch('jot', { fx: 0.5, fy: 0.5 }, VP), { part: 'tab', pos: { left: 500, top: 250 } });
});

test('no point means no move: the widget keeps its own spot', () => {
  assert.equal(placePatch('ribbon', { fx: null, fy: null }, VP), null);
  assert.equal(placePatch('unknown', { fx: 0.5, fy: 0.5 }, VP), null);
});

test('a default never touches a widget the player arranged or moved', () => {
  const layout = cleanLayout({ widgets: {
    calendar: { on: true, fx: 0.1, fy: 0.1 },
    ribbon: { on: false },
    jot: { on: true, fx: 0.9, fy: 0.5 },
  } });
  assert.deepEqual(planDefaults(layout).map((s) => s.key), ['calendar', 'ribbon', 'jot']);
  assert.deepEqual(planDefaults(layout, { own: { calendar: true } }).map((s) => s.key), ['ribbon', 'jot']);
  assert.deepEqual(planDefaults(layout, { moved: { jot: true } }).map((s) => s.key), ['calendar', 'ribbon']);
  assert.deepEqual(planDefaults(layout, { own: { calendar: true, ribbon: true, jot: true } }), []);
  assert.deepEqual(planDefaults(null), []);
  assert.deepEqual(planDefaults(layout)[1], { key: 'ribbon', on: false, fx: null, fy: null });
});

test('the GM\'s table becomes a layout: on or off, and where each sits now', () => {
  const got = layoutFrom({
    calendar: { on: true, rect: { left: 500, top: 0 } },
    ribbon: { on: false, rect: null },
  }, VP);
  assert.deepEqual(got, { widgets: { calendar: { on: true, fx: 0.5, fy: 0 }, ribbon: { on: false, fx: null, fy: null } } });
  assert.deepEqual(cleanLayout(got), got);
});

test('the Widgets tool is offered to every connected user, only when wired', () => {
  const run = { dashboard() {}, dmScreen() {}, satchel() {}, widgets() {} };
  const titles = { dashboard: 'a', dmScreen: 'b', satchel: 'c', widgets: 'Widgets drawer' };
  const names = (c) => Object.keys(c['chronicle-sync']?.tools ?? {}).filter((n) => n !== IDLE_TOOL);
  for (const isGM of [true, false]) {
    const c = {};
    addChronicleControls(c, { isGM, notebook: true, run, titles });
    assert.ok(names(c).includes('widgets'), `isGM=${isGM}`);
  }
  const off = {};
  addChronicleControls(off, { isGM: true, notebook: false, run, titles });
  assert.ok(!names(off).includes('widgets'));
  const module = read('scripts/module.mjs');
  assert.match(module, /widgets: \(\) => \{ toggleDrawer\(\); \}/);
  assert.match(module, /registerWidgetDrawer\(\);/);
});

test('defaults are only ever applied on a player\'s client, and only the GM sees the save buttons', () => {
  const src = read('scripts/widget-drawer.mjs');
  assert.match(src, /async function applyDefaults\(ended = null\) \{\n {2}if \(game\.user\.isGM\) return;/);
  assert.match(src, /function gmHtml\(\) \{\n {2}if \(!game\.user\.isGM\) return '';/);
});

test('Escape closes the drawer, never while typing', () => {
  const src = read('scripts/widget-drawer.mjs');
  assert.match(src, /function onKey\(ev\) \{[\s\S]*?closest\?\.\('input, textarea, select, \[contenteditable/);
});

test('every Widgets string the drawer uses exists in lang/en.json', () => {
  const lang = JSON.parse(read('lang/en.json')).CHRONICLE;
  const src = read('scripts/widget-drawer.mjs');
  const keys = new Set([...src.matchAll(/\bt\('([A-Za-z.]+)'/g)].map((m) => m[1]));
  for (const tpl of src.matchAll(/\bt\(`([A-Za-z]+)\.\$\{w\.key\}`/g)) {
    for (const w of WIDGETS) keys.add(`${tpl[1]}.${w.key}`);
  }
  assert.ok(keys.has('Name.jot') && keys.has('Sub.jot'));
  for (const k of ['scene', 'fight', 'clear', 'clear-fight']) keys.add(`Saved.${k}`);
  for (const k of keys) {
    const v = k.split('.').reduce((o, p) => o?.[p], lang.Widgets);
    assert.equal(typeof v, 'string', `CHRONICLE.Widgets.${k}`);
  }
  assert.equal(typeof lang.SceneControl.Widgets, 'string');
});

test('the drawer\'s styles use the module\'s colour tokens only', () => {
  const css = read('styles/play-tools.css');
  const rules = css.slice(css.indexOf('/* The widgets drawer'));
  assert.ok(rules.length > 100);
  assert.doesNotMatch(rules, /#[0-9a-fA-F]{3,8}\b(?![\w-]*\s*\{)|rgba?\(/);
});

test('a spot the player saved before any default counts as theirs', () => {
  assert.equal(hasSpot('ribbon', { x: 10, y: 20 }), true);
  assert.equal(hasSpot('calendar', { mini: true }), false);
  assert.equal(hasSpot('calendar', {}), false);
  assert.equal(hasSpot('jot', { tab: { left: 4, top: 5 }, panel: null }), true);
  assert.equal(hasSpot('jot', { tab: null, panel: { left: 1, top: 1 } }), false);
  assert.equal(hasSpot('ribbon', null), false);
});

test('the drawer drags with the pointer, never HTML5 drag and drop, so Foundry\'s own drops are untouched', () => {
  const src = read('scripts/widget-drawer.mjs');
  assert.doesNotMatch(src, /draggable="true"|dataTransfer|'dragover'|'drop'/);
  assert.match(src, /drawer\.addEventListener\('pointerdown', onPointerDown\)/);
  assert.match(src, /drawer\.addEventListener\('pointercancel', onPointerCancel\)/);
  // A press on a button (Put away, Save, the close X) stays a click.
  assert.match(src, /function onPointerDown\(ev\) \{\n {2}if \(ev\.button !== 0 \|\| ev\.target\.closest\('button'\)\) return;/);
  // No tile redraw mid-drag: it would drop the pointer capture.
  assert.match(src, /function redraw\(\) \{[\s\S]{0,200}if \(!drawer \|\| drag\) return;/);
  // The drawer itself moves by its header and remembers where.
  assert.match(src, /s\.pos = \{ left: Math\.round\(r\.left\), top: Math\.round\(r\.top\) \}/);
  assert.match(src, /placeDrawer\(drawerState\(\)\.pos\)/);
});

test('each × follows its widget every frame while the drawer is open, and stops when it closes', () => {
  const src = read('scripts/widget-drawer.mjs');
  assert.match(src, /followFrame = requestAnimationFrame\(followBadges\)/);
  assert.match(src, /if \(followFrame\) \{ cancelAnimationFrame\(followFrame\); followFrame = 0; \}/);
});

test('a fight layout is undone when the fight ends, and the ending fight is not counted as running', () => {
  const src = read('scripts/widget-drawer.mjs');
  assert.match(src, /Hooks\.on\('deleteCombat', \(combat\) => applyDefaults\(combat\)\)/);
  assert.match(src, /if \(!fight && s\.before\)/);
  assert.match(src, /combat !== ended/);
});

test('putting the jot tab away stops its notes frame', () => {
  const src = read('scripts/player-notebook.mjs');
  assert.match(src, /jotHost\?\.destroy\(\);\n {4}jotHost = null;/);
});

test('the jot notes are a small icon, and their drag follows the pointer without easing', () => {
  const src = read('scripts/player-notebook.mjs');
  assert.doesNotMatch(src, /tab\.append\(icon, `/);
  assert.match(src, /tab\.setAttribute\('aria-label', t\('JotsTitle'\)\)/);
  assert.match(src, /if \(!frame\) frame = requestAnimationFrame\(paint\)/);
  const css = read('styles/chronicle-sync.css');
  assert.match(css, /body\.chronicle-jot-dragging \.chronicle-jot-tab,\nbody\.chronicle-jot-dragging \.chronicle-jot-panel \{\n {2}transition: none !important;/);
});

test('a widget hidden behind a window hides its × instead of leaving it on that window', () => {
  const el = (name, kids = []) => ({ name, contains: (n) => kids.includes(n), classList: { contains: (c) => c === name } });
  const icon = el('icon');
  const tab = el('tab', [icon]);
  const panel = el('panel');
  const mark = el('cs-wd-x');
  const isMark = (n) => n.classList.contains('cs-wd-x');
  assert.equal(widgetInView([tab], tab, isMark), true);
  assert.equal(widgetInView([icon, tab], tab, isMark), true, 'its own icon is not cover');
  assert.equal(widgetInView([mark, tab], tab, isMark), true, 'a × mark is not cover');
  assert.equal(widgetInView([panel, tab], tab, isMark), false, 'a window on top is');
  assert.equal(widgetInView([], tab, isMark), false, 'off screen');
  assert.match(read('scripts/widget-drawer.mjs'), /elementsFromPoint[\s\S]{0,200}widgetInView\(/);
});
