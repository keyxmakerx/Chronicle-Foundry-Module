#!/usr/bin/env node
/** The new screen is off until asked for, leaves nothing behind, and gives way when it breaks. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { notes, settings } from './_journal-test-env.mjs';
import { makeLife } from '../scripts/_screen-life.mjs';

const read = (f) => readFileSync(new URL(`../scripts/${f}`, import.meta.url), 'utf8');

/** Hooks that remember who listens. */
function hookBook() {
  const all = new Map();
  let n = 0;
  return {
    on(name, fn) { n += 1; all.set(n, { name, fn }); return n; },
    off(_name, id) { all.delete(id); },
    async fire(name) { for (const h of [...all.values()]) if (h.name === name) await h.fn(); },
    get size() { return all.size; },
  };
}

const tick = () => new Promise((r) => { setTimeout(r, 5); });

const plainSet = globalThis.game.settings.set;
const flags = {};
Object.assign(globalThis.game.user, { getFlag: (_s, k) => flags[k], setFlag: async (_s, k, v) => { flags[k] = v; } });

/** A switch with its own memory, so each test starts from a fresh Foundry. */
async function fresh(on, run) {
  settings.screenOn = on;
  notes.warn.length = 0;
  const hooks = hookBook();
  globalThis.Hooks = hooks;
  globalThis.game.settings.set = async (m, k, v) => { await plainSet(m, k, v); if (k === 'screenOn') await hooks.fire('chronicleScreenChanged'); };
  let loads = 0;
  const mod = await import(`../scripts/screen-switch.mjs?${Math.random()}`);
  await mod.registerScreenSwitch(() => null, async () => { loads += 1; return run; });
  return { mod, hooks, loads: () => loads };
}

/** A stand-in for the new screen that listens to three hooks and can be told to throw. */
function standIn() {
  const seen = { started: 0, stopped: 0, shown: 0, broke: null };
  return {
    seen,
    showScreen() { seen.shown += 1; },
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

test('it is off until a person turns it on', () => {
  const s = read('settings.mjs');
  const at = s.indexOf("'screenOn'");
  assert.match(s.slice(at, s.indexOf('});', at)), /scope: 'client'[\s\S]*default: false/);
});

test('while it is off nothing is loaded and only the switch listens', async () => {
  const run = standIn();
  const { mod, hooks, loads } = await fresh(false, run);
  assert.deepEqual([loads(), run.seen.started, hooks.size], [0, 0, 1]);
  assert.equal(mod.toggleNewScreen(), false, 'the button opens the old screen');
});

test('nothing the module starts with reaches the new screen\'s own files', () => {
  const seen = new Set();
  const walk = (file) => {
    if (seen.has(file) || !existsSync(new URL(`../scripts/${file}`, import.meta.url))) return;
    seen.add(file);
    for (const m of read(file).matchAll(/^(?:import|export)\b[^;]*?from '\.\/([^']+)'/gm)) walk(m[1]);
  };
  walk('module.mjs');
  assert.ok(seen.has('screen-switch.mjs'));
  const late = ['screen-run.mjs', 'screen-shell.mjs', 'screen-hands.mjs', 'screen-director.mjs', 'screen-player.mjs', 'screen-player-asks.mjs',
    'screen-player-turn.mjs', 'screen-player-panels.mjs', 'screen-cards.mjs', 'screen-full.mjs', 'screen-sky.mjs', 'screen-night.mjs', 'roll-ask.mjs', 'worked-out-relay.mjs'];
  assert.deepEqual(late.filter((f) => seen.has(f)), []);
});

test('turning it on shows it at once, and going back leaves nothing listening', async () => {
  const run = standIn();
  const { mod, hooks } = await fresh(false, run);
  await mod.switchScreen(true);
  assert.deepEqual([run.seen.started, run.seen.shown, hooks.size], [1, 1, 4]);
  assert.equal(mod.toggleNewScreen(), true);
  assert.equal(flags.screen, true, 'players see that a raised hand would be seen');
  await mod.switchScreen(false);
  assert.deepEqual([run.seen.stopped, hooks.size, flags.screen], [1, 1, false]);
});

test('opening Foundry with it on leaves it folded if that is how it was left', async () => {
  const run = standIn();
  await fresh(true, run);
  assert.deepEqual([run.seen.started, run.seen.shown], [1, 0]);
});

test('when a part throws, the old screen is back with one line, and it can be tried again', async () => {
  const quiet = console.error;
  console.error = () => {};
  const run = standIn();
  const { mod, hooks } = await fresh(true, run);
  run.seen.broke(new Error('panel'), 'party');
  run.seen.broke(new Error('panel'), 'party');
  await tick();
  assert.deepEqual([settings.screenOn, run.seen.stopped, hooks.size, notes.warn.length], [false, 1, 1, 1]);
  await mod.switchScreen(true);
  assert.equal(run.seen.started, 2);
  console.error = quiet;
});

test('a new screen that cannot even start gives way too', async () => {
  const quiet = console.error;
  console.error = () => {};
  await fresh(true, { startScreen() { throw new Error('no'); } });
  assert.deepEqual([settings.screenOn, notes.warn.length], [false, 1]);
  console.error = quiet;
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

test('the old screen offers the new one in its title row and its window, and the new one the way back', () => {
  const old = read('chronicle-screen.mjs');
  assert.equal(old.match(/t\('TryNew'\)/g).length, 2);
  assert.match(read('screen-shell.mjs'), /t\('Palette\.old'\), \{ act: 'off' \}/);
});
