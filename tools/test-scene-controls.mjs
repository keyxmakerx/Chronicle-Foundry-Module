#!/usr/bin/env node
/** Pins the Chronicle scene-control group (scripts/_scene-controls.mjs). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { IDLE_TOOL, addChronicleControls } from '../scripts/_scene-controls.mjs';

const run = { dashboard() {}, dmScreen() {}, satchel() {}, calendar() {}, diceMat() {}, montage() {} };
const titles = { dashboard: 'Open Chronicle Sync', dmScreen: 'Open the DM Screen', satchel: 'Open my Satchel', calendar: 'Open the Chronicle calendar', diceMat: 'Open the dice mat', montage: 'Run a montage' };

function names(controls) {
  if (Array.isArray(controls)) {
    const g = controls.find((c) => c.name === 'chronicle-sync');
    return g ? g.tools.map((t) => t.name) : null;
  }
  const g = controls['chronicle-sync'];
  return g ? Object.keys(g.tools).filter((n) => n !== IDLE_TOOL) : null;
}

const CASES = [
  ['GM, connected', { isGM: true, notebook: true }, ['dashboard', 'dm-screen', 'montage', 'satchel', 'calendar', 'dice-mat']],
  ['GM, not connected', { isGM: true, notebook: false }, ['dashboard', 'dm-screen']],
  ['player, connected', { isGM: false, notebook: true }, ['satchel', 'calendar', 'dice-mat']],
  ['player, not connected', { isGM: false, notebook: false }, null],
];

for (const [name, opts, want] of CASES) {
  test(`v12 array: ${name}`, () => {
    const controls = [];
    addChronicleControls(controls, { ...opts, run, titles });
    assert.deepEqual(names(controls), want);
  });
  test(`v13 object: ${name}`, () => {
    const controls = {};
    addChronicleControls(controls, { ...opts, run, titles });
    assert.deepEqual(names(controls), want);
  });
}

test('v12 tools use onClick; v13 tools use onChange and name an activeTool', () => {
  const arr = [];
  addChronicleControls(arr, { isGM: false, notebook: true, run, titles });
  assert.equal(arr[0].tools[0].onClick, run.satchel);
  assert.equal(arr[0].layer, 'controls');
  const obj = {};
  addChronicleControls(obj, { isGM: true, notebook: true, run, titles });
  const g = obj['chronicle-sync'];
  assert.equal(g.activeTool, IDLE_TOOL);
  assert.equal(g.tools.satchel.title, titles.satchel);
  assert.equal(g.tools.dashboard.title, titles.dashboard);
  assert.equal(g.tools['dm-screen'].title, titles.dmScreen);
  assert.ok(!('run' in g.tools.satchel));
  assert.equal(g.tools.calendar.title, titles.calendar);
});

test('without a calendar opener there is no Calendar button', () => {
  const controls = {};
  const { calendar, diceMat, ...noCal } = run;
  addChronicleControls(controls, { isGM: false, notebook: true, run: noCal, titles });
  assert.deepEqual(names(controls), ['satchel']);
});

test('the Satchel button is for players and the GM alike', () => {
  for (const isGM of [false, true]) {
    const obj = {};
    addChronicleControls(obj, { isGM, notebook: true, run, titles });
    assert.equal(typeof obj['chronicle-sync'].tools.satchel.onChange, 'function');
    assert.equal(obj['chronicle-sync'].tools.satchel.title, titles.satchel);
  }
});

test('v13: no real button is the active tool, so none is drawn pressed or dead', () => {
  for (const isGM of [true, false]) {
    const obj = {};
    addChronicleControls(obj, { isGM, notebook: true, run, titles });
    const g = obj['chronicle-sync'];
    const idle = g.tools[g.activeTool];
    assert.equal(g.activeTool, IDLE_TOOL);
    assert.ok(idle && !idle.button && !idle.toggle, 'active tool must be selectable');
    assert.equal(idle.visible, true, 'Foundry must find the active tool');
    for (const [name, tool] of Object.entries(g.tools)) {
      if (name !== IDLE_TOOL) assert.equal(tool.button, true, `${name} is a button`);
    }
  }
});

test('v13: a press runs its tool; group switches only reach the placeholder', () => {
  const calls = [];
  const spy = { dashboard: () => calls.push('dashboard'), dmScreen: () => calls.push('dm-screen'),
    satchel: () => calls.push('satchel'), calendar: () => calls.push('calendar') };
  const obj = {};
  addChronicleControls(obj, { isGM: true, notebook: true, run: spy, titles });
  const tools = obj['chronicle-sync'].tools;

  for (const name of ['dashboard', 'dm-screen', 'satchel', 'calendar']) tools[name].onChange({}, true);
  assert.deepEqual(calls, ['dashboard', 'dm-screen', 'satchel', 'calendar']);

  // Foundry calls the active tool on group switches and re-renders.
  calls.length = 0;
  tools[IDLE_TOOL].onChange({}, true);
  tools[IDLE_TOOL].onChange({}, false);
  tools.dashboard.onChange({}, false);
  assert.deepEqual(calls, []);
});

test('the placeholder button is hidden by the module stylesheet', async () => {
  const { readFile } = await import('node:fs/promises');
  const css = await readFile(new URL('../styles/chronicle-sync.css', import.meta.url), 'utf8');
  assert.ok(css.includes(`[data-tool="${IDLE_TOOL}"]`));
});

test('an unlinked player of a connected world gets Link to Chronicle; a GM never does', () => {
  const withLink = { ...run, link() {} };
  const allTitles = { ...titles, link: 'Link to Chronicle' };
  const player = {};
  addChronicleControls(player, { isGM: false, notebook: true, link: true, run: withLink, titles: allTitles });
  assert.deepEqual(names(player), ['satchel', 'calendar', 'dice-mat', 'link']);
  const gm = {};
  addChronicleControls(gm, { isGM: true, notebook: true, link: true, run: withLink, titles: allTitles });
  assert.ok(!names(gm).includes('link'));
  const offline = [];
  addChronicleControls(offline, { isGM: false, notebook: false, link: true, run: withLink, titles: allTitles });
  assert.equal(names(offline), null);
});

test('the Dice mat button is for connected worlds only', () => {
  const controls = {};
  addChronicleControls(controls, { isGM: true, notebook: false, run, titles });
  assert.ok(!names(controls).includes('dice-mat'));
});
