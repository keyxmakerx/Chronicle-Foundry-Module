#!/usr/bin/env node
/** Everyone has the one screen, no stored choice changes that, and the older pieces stand in only when it breaks. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { notes, settings } from './_journal-test-env.mjs';
import { makeLife } from '../scripts/_screen-life.mjs';

const read = (f) => readFileSync(new URL(`../scripts/${f}`, import.meta.url), 'utf8');
const en = JSON.parse(readFileSync(new URL('../lang/en.json', import.meta.url), 'utf8')).CHRONICLE;

/** Hooks that remember who listens and what was called. */
function hookBook() {
  const all = new Map();
  const called = [];
  let n = 0;
  return {
    called,
    on(name, fn) { n += 1; all.set(n, { name, fn }); return n; },
    off(_name, id) { all.delete(id); },
    callAll(name) { called.push(name); for (const h of [...all.values()]) if (h.name === name) h.fn(); },
    get size() { return all.size; },
  };
}

const tick = () => new Promise((r) => { setTimeout(r, 5); });
const PIECES = ['chronicleScreenChanged', 'chronicleTurnRibbonChanged', 'chronicleTrackerRibbonChanged'];

let flags = {};
Object.assign(globalThis.game.user, { getFlag: (_s, k) => flags[k], setFlag: async (_s, k, v) => { flags[k] = v; } });

/** Foundry as it is after a reload, with `stored` as this person's old choice. */
async function reload(run, { stored } = {}) {
  if (stored === undefined) delete settings.screenOn; else settings.screenOn = stored;
  flags = {};
  for (const k of Object.keys(notes)) notes[k].length = 0;
  const hooks = hookBook();
  globalThis.Hooks = hooks;
  const mod = await import(`../scripts/screen-switch.mjs?${Math.random()}`);
  const before = mod.screenLive();
  await mod.registerScreenSwitch(() => null, async () => run);
  return { mod, hooks, before };
}

/** Run something that is meant to log an error, and count the lines. */
async function loud(fn) {
  const was = console.error;
  let lines = 0;
  console.error = () => { lines += 1; };
  try { await fn(); } finally { console.error = was; }
  return lines;
}

/** A stand-in for the screen that listens to three hooks and can be told to throw. */
function standIn() {
  const seen = { started: 0, stopped: 0, broke: null };
  return {
    seen,
    toggleScreen() { seen.toggled = true; },
    startScreen(_api, broke) {
      const life = makeLife(globalThis.Hooks);
      seen.started += 1;
      seen.broke = broke;
      for (const h of ['a', 'b', 'c']) life.hook(h, () => {});
      life.atEnd(() => { seen.stopped += 1; });
      return life.end;
    },
  };
}

test('everyone has it, whatever they chose before, and the choice is left as it was', async () => {
  for (const isGM of [true, false]) {
    globalThis.game.user.isGM = isGM;
    for (const stored of [undefined, false, true]) {
      const run = standIn();
      const { mod, before } = await reload(run, { stored });
      assert.equal(before, true, 'the older pieces are not wanted while it loads');
      assert.deepEqual([run.seen.started, mod.screenLive(), mod.toggleNewScreen()], [1, true, true]);
      assert.equal(settings.screenOn, stored);
      assert.equal(flags.screen, isGM ? true : undefined, 'players see that a raised hand would be seen');
    }
  }
  globalThis.game.user.isGM = true;
});

test('no code reads the old choice, and it is kept but not shown', () => {
  const files = ['module.mjs', 'screen-switch.mjs', 'screen-run.mjs', 'screen-shell.mjs', 'screen-hands.mjs', 'chronicle-screen.mjs', 'turn-ribbon.mjs', 'tracker-ribbon.mjs'];
  for (const f of files) assert.doesNotMatch(read(f), /etSetting\('screenOn'/, f);
  assert.match(read('settings.mjs'), /register\(MODULE_ID, 'screenOn', \{[^}]*config: false/);
  assert.equal(en.Settings.ScreenOn, undefined);
});

test('nothing offers the older screen, or the one screen as something to try', () => {
  for (const f of ['chronicle-screen.mjs', 'screen-shell.mjs']) assert.doesNotMatch(read(f), /switchScreen|TryNew|Palette\.old/, f);
  assert.deepEqual([en.Screen.TryNew, en.Table.Screen.Palette.old, en.Table.Screen.Switch], [undefined, undefined, undefined]);
});

test('nothing the module starts with reaches the screen\'s own files', () => {
  const seen = new Set();
  const walk = (file) => {
    if (seen.has(file) || !existsSync(new URL(`../scripts/${file}`, import.meta.url))) return;
    seen.add(file);
    for (const m of read(file).matchAll(/^(?:import|export)\b[^;]*?from '\.\/([^']+)'/gm)) walk(m[1]);
  };
  walk('module.mjs');
  assert.ok(seen.has('screen-switch.mjs'));
  const late = ['screen-run.mjs', 'screen-shell.mjs', 'screen-hands.mjs', 'screen-director.mjs', 'screen-player.mjs', 'screen-player-asks.mjs',
    'screen-player-turn.mjs', 'screen-player-panels.mjs', 'screen-cards.mjs', 'screen-full.mjs', 'screen-sky.mjs', 'screen-night.mjs', 'roll-ask.mjs', 'worked-out-relay.mjs', 'screen-frame.mjs',
    // The older pieces whose work it does.
    'dm-screen.mjs', 'dm-cards.mjs'];
  assert.deepEqual(late.filter((f) => seen.has(f)), []);
});

test('when a part throws, the older pieces are back without a word, until the next reload', async () => {
  const run = standIn();
  const { mod, hooks } = await reload(run);
  let told = null;
  hooks.on('chronicleScreenChanged', () => { told = mod.screenLive(); });
  const lines = await loud(async () => {
    run.seen.broke(new Error('panel'), 'party');
    run.seen.broke(new Error('panel'), 'party');
    await tick();
  });
  assert.deepEqual([mod.screenLive(), mod.toggleNewScreen(), run.seen.stopped, hooks.size, lines], [false, false, 1, 1, 1]);
  assert.equal(told, false, 'who is told can already ask');
  assert.deepEqual(hooks.called, PIECES);
  assert.deepEqual([notes.warn.length, notes.error.length, notes.info.length], [0, 0, 0]);
  assert.deepEqual([settings.screenOn, flags.screen], [undefined, false], 'nothing is stored, so a reload tries again');
  const again = standIn();
  const next = await reload(again);
  assert.deepEqual([again.seen.started, next.mod.screenLive()], [1, true]);
});

test('a screen that cannot even start gives way too', async () => {
  let mod;
  let hooks;
  const lines = await loud(async () => { ({ mod, hooks } = await reload({ startScreen() { throw new Error('no'); } })); });
  assert.deepEqual([mod.screenLive(), lines, notes.warn.length], [false, 1, 0]);
  assert.deepEqual(hooks.called, PIECES);
});

test('one part that will not stop does not keep the rest running', () => {
  const hooks = hookBook();
  const life = makeLife(hooks);
  life.hook('a', () => {});
  life.atEnd(() => { throw new Error('stuck'); });
  life.end();
  assert.equal(hooks.size, 0);
});

test('every part registers through the life it is handed', () => {
  for (const f of ['screen-shell.mjs', 'screen-hands.mjs', 'worked-out-relay.mjs']) assert.doesNotMatch(read(f), /\bHooks\.on\(/, f);
  for (const [f, fn] of [['screen-player-asks.mjs', 'registerPlayerAskStrip'], ['screen-player-turn.mjs', 'registerPlayerTurn'], ['roll-ask.mjs', 'registerRollAsks']]) {
    const body = read(f).split(`export function ${fn}(life)`)[1];
    assert.ok(body && !/\bHooks\.on\(/.test(body), f);
  }
});

test('each older piece asks whether the one screen runs, and comes back when it stops', () => {
  const has = (f, re) => assert.match(readFileSync(new URL(`../scripts/${f}`, import.meta.url), 'utf8'), re, f);
  has('dice-tray.mjs', /function wanted\(\) \{[^}]*if \(screenLive\(\)\) return false;/);
  has('dice-tray.mjs', /Hooks\.on\(SCREEN_HOOK, \(\) => placeButtons\(\)\);/);
  has('widget-drawer.mjs', /\(key === 'ribbon' \|\| key === 'turns'\) && screenLive\(\)\) return false;/);
  has('widget-drawer.mjs', /of \[SCREEN_HOOK, /);
  has('module.mjs', /oneScreen: screenLive\(\),/);
  has('module.mjs', /Hooks\.on\(SCREEN_HOOK, \(\) => ui\.controls\?\.render\?\.\(\{ reset: true \}\)\);/);
  has('tracker-ribbon.mjs', /if \(screenLive\(\)\) \{ openScreenTab\(\{ section: game\.user\.isGM \? 'trackers' : 'trk' \}\); return; \}/);
  const settings = readFileSync(new URL('../scripts/settings.mjs', import.meta.url), 'utf8');
  assert.match(settings, /register\(MODULE_ID, 'turnRibbon', \{[^}]*config: false/);
  has('dice-tray.mjs', /config: false/);
});

test('each panel that took over from a page or a window is on the screen and named', () => {
  const lang = JSON.parse(readFileSync(new URL('../lang/en.json', import.meta.url), 'utf8')).CHRONICLE.Table.Screen;
  const gm = readFileSync(new URL('../scripts/screen-director.mjs', import.meta.url), 'utf8');
  const player = readFileSync(new URL('../scripts/screen-player-panels.mjs', import.meta.url), 'utf8');
  for (const id of ['growth', 'benches', 'adventures', 'worldturn', 'mysteries', 'homebrew']) {
    assert.ok(gm.includes(`framePanel('${id}'`), id);
    assert.ok(lang.Panel[id], id);
  }
  assert.ok(player.includes("framePanel('tonight'") && lang.Panel.tonight);
  assert.match(gm, /new EncountersPane\(getApi\)/, 'the planned fight is there during the fight too');
  for (const k of ['Plans', 'InChronicle']) assert.ok(lang.Fight[k], k);
});

test('a practice fight starts, shows and ends from the Fight panel', () => {
  const gm = readFileSync(new URL('../scripts/screen-director.mjs', import.meta.url), 'utf8');
  const tab = readFileSync(new URL('../scripts/fight-tab.mjs', import.meta.url), 'utf8');
  assert.match(gm, /setup = mountFightSetup\(el\.firstElementChild, getApi\)/);
  const setup = tab.slice(tab.indexOf('export function mountFightSetup'));
  assert.match(setup, /root\.addEventListener\('click', click\)/, 'the Combat tab\'s own buttons work there');
  assert.match(tab, /data-f="practice"|'practice'/);
  assert.match(gm, /model\.v\.practice \? game\.i18n\.localize\('CHRONICLE\.Fight\.EndPractice'\)/);
  const lang = JSON.parse(readFileSync(new URL('../lang/en.json', import.meta.url), 'utf8')).CHRONICLE;
  assert.ok(lang.Fight.EndPractice && lang.Fight.PracticeSub && lang.Table.Screen.Fight.Practice);
  assert.match(lang.Table.Screen.Fight.Off, /practice/);
});
