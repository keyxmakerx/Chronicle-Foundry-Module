#!/usr/bin/env node
/**
 * The effects engine's files (vendor/chronicle/*, engine "effects") are
 * unchanged copies of Chronicle's static/js/fx/. With CHRONICLE_DIR set,
 * each is compared byte for byte, and a file Chronicle moved fails rather
 * than skips.
 *
 * Run: node --test tools/test-fx-engine.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const FX_FILES = ['core.js', 'score.js', 'bodies.js', 'sound.js', 'stage.js', 'ladder.js', 'cutscene_fx.js'];
// The cut scenes' pictures, kept in vendor/chronicle/cut_tex/.
const CUT_TEX = [
  'eye_round.webp',
  'eye_round_m.png',
  'eye_round_open.webp',
  'eye_round_s.webp',
  'eye_slit.webp',
  'eye_slit_m.png',
  'eye_slit_open.webp',
  'eye_slit_s.webp',
  'fire.webp',
  'fire_bed.webp',
  'fire_m.png',
  'fire_s.webp',
  'iris.webp',
  'milky.webp',
  'smoke.webp',
  'storm.webp',
];
for (const f of [...FX_FILES, ...CUT_TEX.map((t) => `cut_tex/${t}`)]) {
  const mine = new URL(`../vendor/chronicle/${f}`, import.meta.url);
  const theirs = process.env.CHRONICLE_DIR && join(process.env.CHRONICLE_DIR, 'static', 'js', 'fx', ...f.split('/'));
  test(`the vendored ${f} matches Chronicle's (needs CHRONICLE_DIR)`, { skip: !theirs && 'CHRONICLE_DIR not set' }, () => {
    assert.ok(existsSync(theirs), `Chronicle has no static/js/fx/${f}; it moved or was renamed, so update tools/refresh-vendor.mjs`);
    assert.ok(readFileSync(theirs).equals(readFileSync(mine)), `vendor/chronicle/${f} differs from Chronicle's; copy it again from static/js/fx/`);
  });
}

