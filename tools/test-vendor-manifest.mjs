#!/usr/bin/env node
/**
 * scripts/_vendor-manifest.mjs is the module's record of what it vendored
 * from Chronicle; the version check compares it with Chronicle's own list.
 * It must describe the bytes actually in vendor/chronicle/, cover every
 * file there, and name the same files the freshness tests compare with
 * Chronicle, so a copy can't be added without a byte-for-byte check. With
 * CHRONICLE_DIR set, a source Chronicle moved or renamed fails those tests
 * rather than skipping them. Needs no Chronicle checkout.
 *
 * Run: node --test tools/test-vendor-manifest.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VENDOR_MANIFEST } from '../scripts/_vendor-manifest.mjs';
import { MAT_FILES } from '../scripts/_dice-mat.mjs';
import { THREE_FILE } from '../scripts/_hourglass.mjs';
import { SOURCES, digestOf, listFiles, manifestSource, targetOf } from './refresh-vendor.mjs';
import { DICE_ENGINE_SOURCES } from '../scripts/_dice-engine.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const VENDOR = join(ROOT, 'vendor', 'chronicle');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

test('every digest is the sha256 of the vendored bytes', () => {
  for (const [file, { digest }] of Object.entries(VENDOR_MANIFEST)) {
    assert.match(digest, /^[0-9a-f]{12}$/, file);
    assert.equal(digest, digestOf(readFileSync(join(VENDOR, file))),
      `${file} changed without the manifest; run tools/refresh-vendor.mjs`);
  }
});

test('the manifest and vendor/chronicle/ list the same files', () => {
  assert.deepEqual(Object.keys(VENDOR_MANIFEST).sort(), listFiles(VENDOR).sort());
});

test('the manifest is what the refresh tool writes', () => {
  const entries = SOURCES.map((src) => {
    const [engine, source] = src;
    const file = targetOf(src);
    return { file, engine, source, digest: VENDOR_MANIFEST[file]?.digest };
  });
  assert.equal(read('scripts/_vendor-manifest.mjs'), manifestSource(entries));
});

// The freshness tests are read as text: importing one would run its tests.
// Each pairs a copy with the Chronicle path it is compared against.
function freshnessPairs() {
  const pairs = new Map();
  const cut = read('tools/test-cutscene-relay.mjs');
  const fxTest = read('tools/test-fx-engine.mjs');
  assert.match(cut, /'static', 'js', 'cutscene_engine\.js'/);
  pairs.set('cutscene_engine.js', 'static/js/cutscene_engine.js');
  const fx = fxTest.match(/const FX_FILES = \[([^\]]*)\]/);
  assert.ok(fx, 'test-fx-engine.mjs keeps its FX_FILES list');
  for (const [, f] of fx[1].matchAll(/'([\w.]+)'/g)) pairs.set(f, `static/js/fx/${f}`);
  const looks = fxTest.match(/const LOOK_FILES = \[([^\]]*)\]/);
  assert.ok(looks, 'test-fx-engine.mjs keeps its LOOK_FILES list');
  for (const [, f] of looks[1].matchAll(/'([\w.]+)'/g)) pairs.set(f, `static/js/condition_looks/${f}`);
  const cutTex = fxTest.match(/const CUT_TEX = \[([^\]]*)\]/);
  assert.ok(cutTex, 'test-fx-engine.mjs keeps its CUT_TEX list');
  for (const [, f] of cutTex[1].matchAll(/'([\w.]+)'/g)) pairs.set(`cut_tex/${f}`, `static/js/fx/cut_tex/${f}`);
  const cutFilm = fxTest.match(/const CUT_FILM = \[([^\]]*)\]/);
  assert.ok(cutFilm, 'test-fx-engine.mjs keeps its CUT_FILM list');
  for (const [, f] of cutFilm[1].matchAll(/'([\w.]+)'/g)) pairs.set(`cut_film/${f}`, `static/js/cut_film/${f}`);
  assert.match(read('tools/test-shop-room.mjs'), /SOURCES\.filter\(\(\[engine\]\) => engine === 'shop'\)/, 'test-shop-room.mjs compares every shop file');
  for (const src of SOURCES.filter(([engine]) => engine === 'shop')) pairs.set(targetOf(src), src[1]);
  const sky = read('tools/test-sky-clock.mjs').match(/const SKY_FILES = \[([^\]]*)\]/);
  assert.ok(sky, 'test-sky-clock.mjs keeps its SKY_FILES list');
  for (const [, f] of sky[1].matchAll(/'([\w.]+)'/g)) pairs.set(f, `static/js/widgets/${f}`);
  const skyTex = read('tools/test-sky-clock.mjs').match(/const SKY_TEX = \[([^\]]*)\]/);
  assert.ok(skyTex, 'test-sky-clock.mjs keeps its SKY_TEX list');
  for (const [, f] of skyTex[1].matchAll(/'([\w.]+)'/g)) pairs.set(`sky_tex/${f}`, `static/js/widgets/sky_tex/${f}`);
  const craft = read('tools/test-craft-relay.mjs');
  const craftPairs = [...craft.matchAll(/\['([\w.]+\.(?:js|css))', '(js|css)'\]/g)];
  assert.ok(craftPairs.length, 'test-craft-relay.mjs keeps its file list');
  for (const [, f, from] of craftPairs) pairs.set(f, `internal/plugins/crafting/static/${from}/${f}`);
  const dice = read('tools/test-dice-mat.mjs');
  assert.match(dice, /'internal', 'plugins', 'rolls', 'static', 'js'/);
  for (const f of MAT_FILES) pairs.set(f, `internal/plugins/rolls/static/js/${f}`);
  assert.match(dice, /'static', 'vendor', THREE_FILE/);
  pairs.set(THREE_FILE, `static/vendor/${THREE_FILE}`);
  assert.match(dice, /DICE_ENGINE_SOURCES/, 'test-dice-mat.mjs compares the dice engine');
  for (const [file, source] of DICE_ENGINE_SOURCES) pairs.set(file, source);
  assert.match(read('tools/test-pin-finish.mjs'), /'internal', 'plugins', 'maps', 'static', 'js', 'map_pin_looks\.js'/);
  pairs.set('map_pin_looks.js', 'internal/plugins/maps/static/js/map_pin_looks.js');
  const decks = read('tools/test-card-hand.mjs').match(/const DECK_FILES = \[([^\]]*)\]/);
  assert.ok(decks, 'test-card-hand.mjs keeps its DECK_FILES list');
  for (const [, src] of decks[1].matchAll(/'([\w./]+)'/g)) pairs.set(src.split('/').pop(), src);
  const talks = read('tools/test-npc-talk-relay.mjs').match(/const TALK_FILES = \[([^\]]*)\]/);
  assert.ok(talks, 'test-npc-talk-relay.mjs keeps its TALK_FILES list');
  for (const [, src] of talks[1].matchAll(/'([\w./]+)'/g)) pairs.set(src.split('/').pop(), src);
  return pairs;
}

test('the freshness tests compare exactly the manifest\'s files, from the same sources', () => {
  const pairs = freshnessPairs();
  assert.deepEqual([...pairs.keys()].sort(), Object.keys(VENDOR_MANIFEST).sort());
  for (const [file, source] of pairs) assert.equal(VENDOR_MANIFEST[file].source, source, file);
});

test('engines are the nine the version check names', () => {
  const engines = new Set(Object.values(VENDOR_MANIFEST).map((e) => e.engine));
  assert.deepEqual([...engines].sort(), ['crafting', 'cutscenes', 'decks', 'dice', 'effects', 'maps', 'shop', 'sky', 'talks']);
});

const FRESHNESS_TESTS = {
  cutscenes: 'tools/test-cutscene-relay.mjs',
  effects: 'tools/test-fx-engine.mjs',
  shop: 'tools/test-shop-room.mjs',
  sky: 'tools/test-sky-clock.mjs',
  crafting: 'tools/test-craft-relay.mjs',
  dice: 'tools/test-dice-mat.mjs',
  maps: 'tools/test-pin-finish.mjs',
  decks: 'tools/test-card-hand.mjs',
  talks: 'tools/test-npc-talk-relay.mjs',
};

// True when the Chronicle comparison itself was skipped. Node 20 also
// reports every test the name pattern filtered out as skipped, so the
// total skip count can't tell.
function comparisonSkipped(out) {
  return /^\s*ok \d+ - [^\n]*needs CHRONICLE_DIR[^\n]*# SKIP/m.test(out);
}

// Runs only the Chronicle comparison of one freshness test. The parent
// runner's context is dropped so the child reports on its own.
function runFreshness(file, chronicleDir) {
  const env = { ...process.env, CHRONICLE_DIR: chronicleDir };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, ['--test', '--test-name-pattern=needs CHRONICLE_DIR', file], { cwd: ROOT, env, encoding: 'utf8' });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

test('with CHRONICLE_DIR set, a source Chronicle moved fails its freshness test and names it', () => {
  const fake = mkdtempSync(join(tmpdir(), 'fake-chronicle-'));
  try {
    for (const [file, { source }] of Object.entries(VENDOR_MANIFEST)) {
      mkdirSync(join(fake, dirname(source)), { recursive: true });
      copyFileSync(join(VENDOR, file), join(fake, source));
    }
    for (const [engine, testFile] of Object.entries(FRESHNESS_TESTS)) {
      const all = runFreshness(testFile, fake);
      assert.equal(all.code, 0, `${testFile} passes against a Chronicle with every source:\n${all.out}`);
      assert.match(all.out, /# pass [1-9]/, `${testFile} ran its comparison`);
      const [, { source }] = Object.entries(VENDOR_MANIFEST).filter(([, e]) => e.engine === engine).at(-1);
      rmSync(join(fake, source));
      const moved = runFreshness(testFile, fake);
      assert.notEqual(moved.code, 0, `${testFile} fails when Chronicle has no ${source}`);
      assert.ok(moved.out.includes(source), `${testFile} names ${source}:\n${moved.out}`);
      assert.ok(!comparisonSkipped(moved.out), `${testFile} does not skip:\n${moved.out}`);
    }
    // A whole folder gone (Chronicle moved the widgets) must fail, never skip.
    const empty = mkdtempSync(join(tmpdir(), 'empty-chronicle-'));
    try {
      for (const testFile of Object.values(FRESHNESS_TESTS)) {
        const gone = runFreshness(testFile, empty);
        assert.notEqual(gone.code, 0, `${testFile} fails against a Chronicle without the folder`);
        assert.match(gone.out, /Chronicle has no [\w/]+\.(?:js|css)/, `${testFile} names the missing path:\n${gone.out}`);
        assert.ok(!comparisonSkipped(gone.out), `${testFile} does not skip:\n${gone.out}`);
      }
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  } finally {
    rmSync(fake, { recursive: true, force: true });
  }
});

test('every test that reads a Chronicle checkout says so in the words CI looks for', () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  const quiet = readdirSync(dir).filter((f) => /^test-.*\.mjs$/.test(f) && f !== 'test-vendor-manifest.mjs').filter((f) => {
    const src = readFileSync(join(dir, f), 'utf8');
    return src.includes('process.env.CHRONICLE_DIR') && !src.includes('needs CHRONICLE_DIR');
  });
  assert.deepEqual(quiet, []);
});
