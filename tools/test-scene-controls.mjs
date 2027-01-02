#!/usr/bin/env node
/** Pins the Chronicle scene-control group (scripts/_scene-controls.mjs). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DIRECTOR_GROUP, IDLE_TOOL, PLAYER_GROUP, SYNC_GROUP, addChronicleControls } from '../scripts/_scene-controls.mjs';

const run = { dashboard() {}, dmScreen() {}, satchel() {}, calendar() {}, diceMat() {}, montage() {}, respite() {}, night() {}, storm() {} };
const titles = { dashboard: 'Open Chronicle Sync', dmScreen: 'Open the DM Screen', satchel: 'Open my Satchel', calendar: 'Open the Chronicle calendar', diceMat: 'Open the dice mat', montage: 'Run a montage', respite: 'Take a respite', night: 'End the night', storm: 'Place the storm' };

/** Every group's tool names, keyed by group; a missing group is absent. */
function groups(controls) {
  const out = {};
  if (Array.isArray(controls)) {
    for (const g of controls) out[g.name] = g.tools.map((t) => t.name);
  } else {
    for (const [k, g] of Object.entries(controls)) out[k] = Object.keys(g.tools).filter((n) => n !== IDLE_TOOL);
  }
  return out;
}
/** All tools in one list, in group order: what the older single group held. */
function names(controls) {
  const all = Object.values(groups(controls)).flat();
  return all.length ? all : null;
}

const CASES = [
  ['GM, connected', { isGM: true, notebook: true }, { [SYNC_GROUP]: ['dashboard'], [DIRECTOR_GROUP]: ['dm-screen', 'montage', 'respite', 'night', 'storm', 'calendar', 'dice-mat'] }],
  ['GM, not connected', { isGM: true, notebook: false }, { [SYNC_GROUP]: ['dashboard'], [DIRECTOR_GROUP]: ['dm-screen'] }],
  ['player, connected', { isGM: false, notebook: true }, { [PLAYER_GROUP]: ['satchel', 'calendar', 'dice-mat'] }],
  ['player, not connected', { isGM: false, notebook: false }, {}],
];

for (const [name, opts, want] of CASES) {
  test(`v12 array: ${name}`, () => {
    const controls = [];
    addChronicleControls(controls, { ...opts, run, titles });
    assert.deepEqual(groups(controls), want);
  });
  test(`v13 object: ${name}`, () => {
    const controls = {};
    addChronicleControls(controls, { ...opts, run, titles });
    assert.deepEqual(groups(controls), want);
  });
}

test('a GM gets Chronicle Sync for the connection and Director for running the game, as the signed layout lists them', () => {
  const full = { ...run, syncNow() {}, problems() {}, settings() {}, encounters() {}, tableTools() {}, widgets() {}, findRule() {}, screen() {} };
  const obj = {};
  addChronicleControls(obj, { isGM: true, notebook: true, run: full, titles: { ...titles, syncGroup: 'Chronicle Sync', directorGroup: 'Director' } });
  assert.deepEqual(groups(obj), {
    [SYNC_GROUP]: ['dashboard', 'sync-now', 'problems', 'settings'],
    [DIRECTOR_GROUP]: ['dm-screen', 'encounters', 'montage', 'respite', 'night', 'storm', 'table-tools', 'widgets', 'calendar', 'dice-mat', 'find-rule'],
  });
  assert.equal(obj[SYNC_GROUP].title, 'Chronicle Sync');
  assert.equal(obj[DIRECTOR_GROUP].title, 'Director');
});

test('a player gets one Chronicle group, their screen first, and never a GM group', () => {
  const full = { ...run, syncNow() {}, problems() {}, settings() {}, encounters() {}, tableTools() {}, widgets() {}, findRule() {}, screen() {}, link() {} };
  const obj = {};
  addChronicleControls(obj, { isGM: false, notebook: true, link: true, run: full, titles });
  assert.deepEqual(groups(obj), { [PLAYER_GROUP]: ['screen', 'satchel', 'widgets', 'calendar', 'dice-mat', 'find-rule', 'link'] });
  assert.ok(!(SYNC_GROUP in obj) && !(DIRECTOR_GROUP in obj));
});

test('while the one screen runs, what its panels do has no button; the rest stays', () => {
  const full = { ...run, encounters() {}, tableTools() {}, widgets() {}, findRule() {}, screen() {}, shops() {}, wagon() {} };
  const gm = {};
  addChronicleControls(gm, { isGM: true, notebook: true, oneScreen: true, run: full, titles });
  assert.deepEqual(groups(gm)[DIRECTOR_GROUP], ['dm-screen', 'montage', 'storm', 'wagon', 'widgets', 'calendar', 'shops']);
  const player = {};
  addChronicleControls(player, { isGM: false, notebook: true, oneScreen: true, run: full, titles });
  assert.deepEqual(groups(player)[PLAYER_GROUP], ['screen', 'satchel', 'widgets', 'calendar', 'shops']);
});

test('v12 tools use onClick; v13 tools use onChange and name an activeTool', () => {
  const arr = [];
  addChronicleControls(arr, { isGM: false, notebook: true, run, titles });
  assert.equal(arr[0].tools.find((t) => t.name === 'satchel').onClick, run.satchel);
  assert.equal(arr[0].layer, 'controls');
  const obj = {};
  addChronicleControls(obj, { isGM: true, notebook: true, run, titles });
  const g = obj[DIRECTOR_GROUP];
  assert.equal(g.activeTool, IDLE_TOOL);
  assert.equal(obj[SYNC_GROUP].activeTool, IDLE_TOOL);
  assert.equal(obj[SYNC_GROUP].tools.dashboard.title, titles.dashboard);
  assert.equal(g.tools['dm-screen'].title, titles.dmScreen);
  assert.ok(!('run' in g.tools.calendar));
  assert.equal(g.tools.calendar.title, titles.calendar);
});

test('without a calendar opener there is no Calendar button', () => {
  const controls = {};
  const { calendar, diceMat, ...noCal } = run;
  addChronicleControls(controls, { isGM: false, notebook: true, run: noCal, titles });
  assert.deepEqual(names(controls), ['satchel']);
});

test("the Satchel button is a player's; the Director group leaves it out, as the signed layout does", () => {
  const player = {};
  addChronicleControls(player, { isGM: false, notebook: true, run, titles });
  assert.equal(typeof player[PLAYER_GROUP].tools.satchel.onChange, 'function');
  assert.equal(player[PLAYER_GROUP].tools.satchel.title, titles.satchel);
  const gm = {};
  addChronicleControls(gm, { isGM: true, notebook: true, run, titles });
  assert.ok(!('satchel' in gm[DIRECTOR_GROUP].tools));
});

test('Encounters and Find a rule need a connected world', () => {
  const full = { ...run, encounters() {}, findRule() {} };
  const gm = {};
  addChronicleControls(gm, { isGM: true, notebook: false, run: full, titles });
  assert.deepEqual(groups(gm)[DIRECTOR_GROUP], ['dm-screen']);
});

test('v13: no real button is the active tool, so none is drawn pressed or dead', () => {
  for (const isGM of [true, false]) {
    const obj = {};
    addChronicleControls(obj, { isGM, notebook: true, run, titles });
    for (const g of Object.values(obj)) {
      const idle = g.tools[g.activeTool];
      assert.equal(g.activeTool, IDLE_TOOL);
      assert.ok(idle && !idle.button && !idle.toggle, 'active tool must be selectable');
      assert.equal(idle.visible, true, 'Foundry must find the active tool');
      for (const [name, tool] of Object.entries(g.tools)) {
        if (name !== IDLE_TOOL) assert.equal(tool.button, true, `${name} is a button`);
      }
    }
  }
});

test('v13: a press runs its tool; group switches only reach the placeholder', () => {
  const calls = [];
  const spy = { dashboard: () => calls.push('dashboard'), dmScreen: () => calls.push('dm-screen'),
    calendar: () => calls.push('calendar'), diceMat: () => calls.push('dice-mat') };
  const obj = {};
  addChronicleControls(obj, { isGM: true, notebook: true, run: spy, titles });
  const tools = { ...obj[SYNC_GROUP].tools, ...obj[DIRECTOR_GROUP].tools };

  for (const name of ['dashboard', 'dm-screen', 'calendar', 'dice-mat']) tools[name].onChange({}, true);
  assert.deepEqual(calls, ['dashboard', 'dm-screen', 'calendar', 'dice-mat']);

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

test('the shop street is on the table tools of the GM and of players, once connected', () => {
  const withShops = { run: { ...run, shops() {} }, titles: { ...titles, shops: 'Open the shop street' } };
  for (const [isGM, group] of [[true, DIRECTOR_GROUP], [false, PLAYER_GROUP]]) {
    const on = {};
    addChronicleControls(on, { isGM, notebook: true, ...withShops });
    assert.equal(on[group].tools.shops.title, 'Open the shop street');
    const off = {};
    addChronicleControls(off, { isGM, notebook: false, ...withShops });
    assert.ok(!off[group]?.tools.shops);
  }
});
