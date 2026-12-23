#!/usr/bin/env node
/**
 * Copies every vendored Chronicle file from a Chronicle checkout into
 * vendor/chronicle/ unchanged, then rewrites scripts/_vendor-manifest.mjs
 * with each copy's engine, source path and digest. The module never loads
 * code from the Chronicle server, so these copies are refreshed here, by
 * hand, and the freshness tests in CI say when one is due.
 *
 * Usage: CHRONICLE_DIR=../Chronicle node tools/refresh-vendor.mjs
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import { DICE_ENGINE_SOURCES } from '../scripts/_dice-engine.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const VENDOR = join(ROOT, 'vendor', 'chronicle');
const MANIFEST = join(ROOT, 'scripts', '_vendor-manifest.mjs');

const WIDGETS = 'static/js/widgets/';
const CRAFTING = 'internal/plugins/crafting/static/';
const ROLLS = 'internal/plugins/rolls/static/js/';

/** The realistic sky's pictures (Chronicle's static/js/widgets/sky_tex/). */
const SKY_TEX = [
  'fx_bits.webp',
  'fx_bleed.webp',
  'fx_bloodmoon.webp',
  'fx_bolts.webp',
  'fx_comet.webp',
  'fx_corona.webp',
  'fx_funnel.webp',
  'fx_ghosts.webp',
  'fx_lens.webp',
  'fx_levi.webp',
  'fx_rift.webp',
  'fx_smoke.webp',
  'fx_volcano.webp',
  'land_city.webp',
  'land_coast.webp',
  'land_desert.webp',
  'land_forest.webp',
  'land_mountains.webp',
  'land_swamp.webp',
  'milky.webp',
  'sky_aether.webp',
  'sky_altocu.webp',
  'sky_aurora.webp',
  'sky_blood.webp',
  'sky_cirrus.webp',
  'sky_cumulus.webp',
  'sky_dust.webp',
  'sky_flames.webp',
  'sky_fog.webp',
  'sky_ink.webp',
  'sky_mammatus.webp',
  'sky_nlc.webp',
  'sky_overcast.webp',
  'sky_rain.webp',
  'sky_sand.webp',
  'sky_storm.webp',
  'sky_strato.webp',
];

/** The cut scenes' pictures (Chronicle's static/js/fx/cut_tex/). */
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

/** The filmed cut scenes and their stills (Chronicle's static/js/cut_film/). */
const CUT_FILM = [
  'deep.webm',
  'deep.webp',
  'flesh.webm',
  'flesh.webp',
  'glass.webm',
  'glass.webp',
  'horror.webm',
  'horror.webp',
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
];

/**
 * Every vendored file: its engine, its path in Chronicle and, where it is not
 * the file's bare name, its path in vendor/chronicle/ (the dice engine keeps
 * its folders, since it imports its sets and crits relative to itself).
 * Adding a copy starts here.
 */
export const SOURCES = [
  ['cutscenes', 'static/js/cutscene_engine.js'],
  ...['core', 'score', 'bodies', 'sound', 'stage', 'ladder', 'cutscene_fx'].map((f) => ['effects', `static/js/fx/${f}.js`]),
  // Which look each named ability plays, as the Effects tab previews it.
  ['effects', 'static/js/condition_looks/hero_styles.js'],
  // The cut scenes' pictures, kept in cut_tex/ beside cutscene_fx.js, which looks for them there.
  ...CUT_TEX.map((f) => ['effects', `static/js/fx/cut_tex/${f}`, `cut_tex/${f}`]),
  // The filmed scenes, kept in cut_film/ beside cutscene_engine.js, which looks for them there.
  ...CUT_FILM.map((f) => ['effects', `static/js/cut_film/${f}`, `cut_film/${f}`]),
  ['sky', `${WIDGETS}gl_shared.js`],
  ...['shop_room.js', 'shop_room_counter.js', 'shop_room_icons.js', 'shop_room_keeper.js',
    'shop_room_paper.js', 'shop_room_parts_buildings.js', 'shop_room_parts_places.js',
    'shop_room_parts_strange.js', 'shop_room_parts_trades.js'].map((f) => ['shop', WIDGETS + f]),
  ...['sky_2d.js', 'sky_events.js', 'sky_gl.js', 'sky_looks.js', 'sky_moon.js', 'sky_pane.js',
    'sky_real.js', 'sky_shaders.js', 'sky_world.js'].map((f) => ['sky', WIDGETS + f]),
  // The realistic sky's pictures, kept in sky_tex/ beside sky_real.js, which looks for them there.
  ...SKY_TEX.map((f) => ['sky', `${WIDGETS}sky_tex/${f}`, `sky_tex/${f}`]),
  ...['crafting_lib.js', 'crafting_tray.js', 'crafting_turns.js', 'crafting_block.js'].map((f) => ['crafting', `${CRAFTING}js/${f}`]),
  ...['crafting.css', 'spoils.css'].map((f) => ['crafting', `${CRAFTING}css/${f}`]),
  ...['dice_tray_art.js', 'dice_tray_core.js'].map((f) => ['dice', ROLLS + f]),
  // three.js, for the hourglass calendar; it is the dice's copy, so it reports under dice.
  ['dice', 'static/vendor/three-dice.min.js'],
  // The map pin finishes the viewer draws Chronicle's pins with.
  ['maps', 'internal/plugins/maps/static/js/map_pin_looks.js'],
  // Chronicle's thrown 3D dice: the engine, its sets and crits, and the mat's 3D stage.
  ...DICE_ENGINE_SOURCES.map(([target, source]) => ['dice', source, target]),
  // Card decks on the table: Chronicle's card markup, its moves and its stylesheet.
  ...['deck_card_markup.js', 'deck_cards.js'].map((f) => ['decks', `internal/plugins/decks/static/js/${f}`]),
  ['decks', 'static/css/decks_card.css'],
];

/** A copy's path in vendor/chronicle/. */
export const targetOf = ([, source, target]) => target || basename(source);

/** Every file under a folder, as paths relative to it with forward slashes. */
export function listFiles(dir, prefix = '') {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? listFiles(join(dir, e.name), `${prefix}${e.name}/`) : [`${prefix}${e.name}`]);
}

/** First 12 hex characters of the bytes' sha256; Chronicle reports the same. */
export const digestOf = (bytes) => createHash('sha256').update(bytes).digest('hex').slice(0, 12);

/** The manifest module's source text, one line per copy. */
export function manifestSource(entries) {
  const lines = entries.map(({ file, engine, source, digest }) =>
    `  ${JSON.stringify(file)}: { engine: ${JSON.stringify(engine)}, source: ${JSON.stringify(source)}, digest: ${JSON.stringify(digest)} },`);
  return [
    '/**',
    ' * What is in vendor/chronicle/: each copy\'s engine, its path in Chronicle and',
    ' * the first 12 hex characters of its sha256. Written by',
    ' * tools/refresh-vendor.mjs, never by hand; tools/test-vendor-manifest.mjs',
    ' * checks it against the files.',
    ' */',
    'export const VENDOR_MANIFEST = Object.freeze({',
    ...lines,
    '});',
    '',
  ].join('\n');
}

function main() {
  const dir = process.env.CHRONICLE_DIR;
  if (!dir) {
    console.error('Set CHRONICLE_DIR to a Chronicle checkout.');
    process.exit(2);
  }
  const chronicle = resolve(dir);
  const missing = SOURCES.filter(([, src]) => !existsSync(join(chronicle, src)));
  if (missing.length) {
    console.error(`Not found in ${chronicle}:\n${missing.map(([, s]) => `  ${s}`).join('\n')}`);
    process.exit(1);
  }
  const entries = SOURCES.map((src) => {
    const [engine, source] = src;
    const bytes = readFileSync(join(chronicle, source));
    const file = targetOf(src);
    const target = join(VENDOR, file);
    mkdirSync(dirname(target), { recursive: true });
    const changed = !existsSync(target) || !readFileSync(target).equals(bytes);
    if (changed) writeFileSync(target, bytes);
    console.log(`${changed ? 'updated  ' : 'unchanged'} ${file}`);
    return { file, engine, source, digest: digestOf(bytes) };
  });
  writeFileSync(MANIFEST, manifestSource(entries));
  const known = new Set(entries.map((e) => e.file));
  const extra = listFiles(VENDOR).filter((f) => !known.has(f));
  if (extra.length) console.warn(`Not from Chronicle, left as is: ${extra.join(', ')}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
