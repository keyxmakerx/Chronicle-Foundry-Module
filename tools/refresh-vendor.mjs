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
  'fx_blades.webp',
  'fx_bleed.webp',
  'fx_bloodmoon.webp',
  'fx_bolts.webp',
  'fx_comet.webp',
  'fx_corona.webp',
  'fx_door.webp',
  'fx_funnel.webp',
  'fx_ghosts.webp',
  'fx_giant.webp',
  'fx_lens.webp',
  'fx_levi.webp',
  'fx_pages.webp',
  'fx_rift.webp',
  'fx_shoal.webp',
  'fx_smoke.webp',
  'fx_volcano.webp',
  'land_city.webp',
  'land_city_autumn.webp',
  'land_city_winter.webp',
  'land_coast.webp',
  'land_coast_autumn.webp',
  'land_coast_winter.webp',
  'land_desert.webp',
  'land_desert_autumn.webp',
  'land_desert_winter.webp',
  'land_forest.webp',
  'land_forest_autumn.webp',
  'land_forest_winter.webp',
  'land_mountains.webp',
  'land_mountains_autumn.webp',
  'land_mountains_winter.webp',
  'land_swamp.webp',
  'land_swamp_autumn.webp',
  'land_swamp_winter.webp',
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
  'paint_char.webp', 'paint_char_s.webp',
  'paint_fog.webp', 'paint_fog_s.webp', 'smoke.webp',
  'storm.webp',
];

/** The filmed cut scenes and their stills (Chronicle's static/js/cut_film/). */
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

/** The painted shops' pictures (Chronicle's static/img/shop/), kept in shop_art/ with their folders. */
export const SHOP_ART = {
  '': [
    'chest.webp',
    'drake.webp',
    'eye.webp',
    'f_bits.webp',
    'f_bolts.webp',
    'f_ghosts.webp',
    'f_levi.webp',
    'f_volcano.webp',
    'jelly.webp',
    'l_city.webp',
    'l_coast.webp',
    'l_desert.webp',
    'l_forest.webp',
    'l_market.webp',
    'l_mountains.webp',
    'l_swamp.webp',
    'milky.webp',
    'mimic.webp',
    'pl_clock.webp',
    'pl_far.webp',
    'pl_fey.webp',
    'pl_sea.webp',
    's_aether.webp',
    's_aurora.webp',
    's_cumulus.webp',
    's_dust.webp',
    's_flames.webp',
    's_fog.webp',
    's_ink.webp',
    's_overcast.webp',
    's_storm.webp',
    'tent0.webp',
    'tent1.webp',
    'tent2.webp',
    'tent3.webp',
  ],
  'front/': [
    'd_coat.webp',
    'd_goblin.webp',
    'd_pedlar.webp',
    'g_arms.webp',
    'g_arms_m.webp',
    'g_armsdoor.webp',
    'g_armsdoor_m.webp',
    'g_bottles.webp',
    'g_bottles_m.webp',
    'g_bread.webp',
    'g_bread_m.webp',
    'g_curios.webp',
    'g_curios_m.webp',
    'g_doorblue.webp',
    'g_doorblue_m.webp',
    'g_doorgreen.webp',
    'g_doorgreen_m.webp',
    'g_doorplain.webp',
    'g_doorplain_m.webp',
    'g_forge.webp',
    'g_forge_m.webp',
    'g_maps.webp',
    'g_maps_m.webp',
    'g_tools.webp',
    'g_tools_m.webp',
    'r_battle.webp',
    'r_battle_m.webp',
    'r_gable.webp',
    'r_gable_m.webp',
    'r_slate.webp',
    'r_slate_m.webp',
    'r_step.webp',
    'r_step_m.webp',
    'r_turret.webp',
    'r_turret_m.webp',
    'road.webp',
    'u_bars.webp',
    'u_bars_m.webp',
    'u_ochre.webp',
    'u_ochre_m.webp',
    'u_round.webp',
    'u_round_m.webp',
    'u_slit.webp',
    'u_slit_m.webp',
    'u_timber.webp',
    'u_timber_m.webp',
    'u_timberlow.webp',
    'u_timberlow_m.webp',
    'u_white.webp',
    'u_white_m.webp',
    'w_brick.webp',
    'w_brick_m.webp',
    'w_plaster.webp',
    'w_plaster_m.webp',
    'w_stone.webp',
    'w_stone_m.webp',
    'x_awning.webp',
    'x_awning_m.webp',
    'x_chimney.webp',
    'x_chimney_m.webp',
    'x_sign.webp',
    'x_sign_m.webp',
  ],
  'room/': [
    'f_boards.webp',
    'f_earth.webp',
    'f_flags.webp',
    'g_amulet.webp',
    'g_apples.webp',
    'g_axe.webp',
    'g_bandage.webp',
    'g_bell.webp',
    'g_book.webp',
    'g_books.webp',
    'g_bow.webp',
    'g_bread.webp',
    'g_broom.webp',
    'g_cheese.webp',
    'g_chest.webp',
    'g_cloth.webp',
    'g_compass.webp',
    'g_crown.webp',
    'g_dagger.webp',
    'g_fish.webp',
    'g_gem.webp',
    'g_hammer.webp',
    'g_herbs.webp',
    'g_hourglass.webp',
    'g_jar.webp',
    'g_jug.webp',
    'g_lantern.webp',
    'g_mask.webp',
    'g_potion.webp',
    'g_ring.webp',
    'g_rope.webp',
    'g_sack.webp',
    'g_scroll.webp',
    'g_shield.webp',
    'g_skull.webp',
    'g_sword.webp',
    'g_tankard.webp',
    'g_vest.webp',
    'g_vial.webp',
    'g_wand.webp',
    'l_candles.webp',
    'l_lamp.webp',
    'l_lantern.webp',
    'o_anvil.webp',
    'o_ball.webp',
    'o_barrel.webp',
    'o_bell.webp',
    'o_board.webp',
    'o_bucket.webp',
    'o_bunches.webp',
    'o_canes.webp',
    'o_carpet.webp',
    'o_casket.webp',
    'o_fern.webp',
    'o_jars.webp',
    'o_ladder.webp',
    'o_orrery.webp',
    'o_sack.webp',
    'o_scales.webp',
    'o_still.webp',
    'o_stool.webp',
    'o_tome.webp',
    'o_trunks.webp',
    'p_awning.webp',
    'p_beam.webp',
    'p_bench.webp',
    'p_board.webp',
    'p_bookcase.webp',
    'p_cabinet.webp',
    'p_cask0.webp',
    'p_cask1.webp',
    'p_cask2.webp',
    'p_ccurved.webp',
    'p_counter.webp',
    'p_crates.webp',
    'p_cstall.webp',
    'p_cupboard.webp',
    'p_curtain.webp',
    'p_door.webp',
    'p_drawers.webp',
    'p_forge.webp',
    'p_frame.webp',
    'p_nook.webp',
    'p_plinth.webp',
    'p_post.webp',
    'p_rack.webp',
    'p_rug.webp',
    'p_shelf.webp',
    'p_stand.webp',
    'p_stove.webp',
    'p_table.webp',
    'p_upright.webp',
    'p_wagon.webp',
    'p_window.webp',
    'w_brick.webp',
    'w_plaster.webp',
    'w_stone.webp',
    'w_timber.webp',
  ],
};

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
    'shop_room_parts_strange.js', 'shop_room_parts_trades.js',
    // The long painted rooms, the painted buildings and the shop street.
    'shop_room_long.js', 'shop_room_live.js', 'shop_facades.js', 'shop_storefront_architecture.js',
    'shop_storefront.js', 'shop_front_painted.js', 'shop_street.js'].map((f) => ['shop', WIDGETS + f]),
  ['shop', 'static/css/shop_street.css'],
  ...Object.entries(SHOP_ART).flatMap(([dir, names]) => names.map((f) => ['shop', `static/img/shop/${dir}${f}`, `shop_art/${dir}${f}`])),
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
  // A talk with an NPC: Chronicle's drawing of both sides, its hover card and its stylesheet.
  ['talks', `${WIDGETS}npc_talk_view.js`],
  ['talks', 'static/js/hovercard.js'],
  ['talks', 'static/css/npc_talk.css'],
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
