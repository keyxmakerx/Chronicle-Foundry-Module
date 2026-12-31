#!/usr/bin/env node
/**
 * The effects engine's files (vendor/chronicle/*, engine "effects") are
 * unchanged copies of Chronicle's static/js/fx/, and of the list of which
 * look each named ability plays (static/js/condition_looks/). With CHRONICLE_DIR set,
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
  'paint_char.webp', 'paint_char_s.webp',
  'paint_fog.webp', 'paint_fog_s.webp', 'smoke.webp',
  'storm.webp',
];
// The filmed cut scenes and their stills, kept in vendor/chronicle/cut_film/.
const CUT_FILM = [
  'book.webm',
  'book.webp',
  'deep.webm',
  'deep.webp',
  'demon.webm',
  'demon.webp',
  'doors.webm',
  'doors.webp',
  'fallen.webm',
  'fallen.webp',
  'flesh.webm',
  'flesh.webp',
  'glass.webm',
  'glass.webp',
  'hand.woff2',
  'horror.webm',
  'horror.webp',
  'letter.webm',
  'letter.webp',
  'mimic.webm',
  'mimic.webp',
  'secret.webm',
  'secret.webp',
  'slime.webm',
  'slime.webp',
  'step.webm',
  'step.webp',
  'sun.webm',
  'sun.webp',
  'tear.webm',
  'tear.webp',
  'time.webm',
  'time.webp',
  'treasure.webm',
  'treasure.webp',
  'window.webm',
  'window.webp',
  'wolf.webm',
  'wolf.webp',
];
// The list the Effects tab previews from.
const LOOK_FILES = ['hero_styles.js'];
for (const f of [...FX_FILES, ...LOOK_FILES, ...CUT_TEX.map((t) => `cut_tex/${t}`), ...CUT_FILM.map((t) => `cut_film/${t}`)]) {
  const mine = new URL(`../vendor/chronicle/${f}`, import.meta.url);
  // The films sit beside the scene engine, the list with the looks, everything else in fx/.
  const from = f.startsWith('cut_film/') ? 'static/js' : LOOK_FILES.includes(f) ? 'static/js/condition_looks' : 'static/js/fx';
  const theirs = process.env.CHRONICLE_DIR && join(process.env.CHRONICLE_DIR, from, f);
  test(`the vendored ${f} matches Chronicle's (needs CHRONICLE_DIR)`, { skip: !theirs && 'CHRONICLE_DIR not set' }, () => {
    assert.ok(existsSync(theirs), `Chronicle has no ${from}/${f}; it moved or was renamed, so update tools/refresh-vendor.mjs`);
    assert.ok(readFileSync(theirs).equals(readFileSync(mine)), `vendor/chronicle/${f} differs from Chronicle's; copy it again from ${from}/`);
  });
}

