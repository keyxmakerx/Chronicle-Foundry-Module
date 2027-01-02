#!/usr/bin/env node
/**
 * The Sky Clock (scripts/sky-clock.mjs) draws the calendar as a globe with
 * Chronicle's own sky inside. These pin its pure decisions (_sky-clock.mjs):
 * corners and the cradle, the calendar and weather handed to the sky, what
 * falls in front of the figure and the marks each weather leaves on its
 * stone, the frame rate, and where the figure's light comes from. They also run the vendored sky code on a calendar built here,
 * and, with CHRONICLE_DIR set, check the vendored copies match Chronicle's.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import vm from 'node:vm';
import * as SC from '../scripts/_sky-clock.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const VENDOR = join(REPO_ROOT, 'vendor', 'chronicle');
const SKY_FILES = ['sky_world.js', 'sky_looks.js', 'sky_moon.js', 'sky_events.js', 'sky_2d.js', 'sky_shaders.js', 'gl_shared.js', 'sky_real.js', 'sky_gl.js', 'sky_pane.js'];
// The realistic sky's pictures, kept in vendor/chronicle/sky_tex/.
const SKY_TEX = ['fx_bits.webp', 'fx_blades.webp', 'fx_bleed.webp', 'fx_bloodmoon.webp', 'fx_bolts.webp', 'fx_comet.webp', 'fx_corona.webp', 'fx_door.webp', 'fx_funnel.webp', 'fx_ghosts.webp', 'fx_giant.webp', 'fx_lens.webp', 'fx_levi.webp', 'fx_pages.webp', 'fx_rift.webp', 'fx_shoal.webp', 'fx_smoke.webp', 'fx_volcano.webp', 'land_city.webp', 'land_city_autumn.webp', 'land_city_winter.webp', 'land_coast.webp', 'land_coast_autumn.webp', 'land_coast_winter.webp', 'land_desert.webp', 'land_desert_autumn.webp', 'land_desert_winter.webp', 'land_forest.webp', 'land_forest_autumn.webp', 'land_forest_winter.webp', 'land_mountains.webp', 'land_mountains_autumn.webp', 'land_mountains_winter.webp', 'land_swamp.webp', 'land_swamp_autumn.webp', 'land_swamp_winter.webp', 'milky.webp', 'sky_aether.webp', 'sky_altocu.webp', 'sky_aurora.webp', 'sky_blood.webp', 'sky_cirrus.webp', 'sky_cumulus.webp', 'sky_dust.webp', 'sky_flames.webp', 'sky_fog.webp', 'sky_ink.webp', 'sky_mammatus.webp', 'sky_nlc.webp', 'sky_overcast.webp', 'sky_rain.webp', 'sky_sand.webp', 'sky_storm.webp', 'sky_strato.webp'];
const free = { left: 50, top: 0, right: 1000, bottom: 800 };

test('corners sit inside the free screen, clear of the sidebar and tool bar', () => {
  const s = SC.cornerSpots(free, SC.GLOBE);
  assert.deepEqual(s.tl, { x: 62, y: 12 });
  assert.deepEqual(s.tr, { x: 1000 - 116 - 12, y: 12 });
  assert.deepEqual(s.br, { x: 1000 - 116 - 12, y: 800 - 116 - 12 });
  assert.deepEqual(s.bl, { x: 62, y: 800 - 116 - 12 });
});

test('a dropped globe settles in the nearest corner', () => {
  assert.equal(SC.nearestCorner({ x: 900, y: 40 }, free, SC.GLOBE), 'tr');
  assert.equal(SC.nearestCorner({ x: 100, y: 700 }, free, SC.GLOBE), 'bl');
  assert.equal(SC.nearestCorner({ x: 700, y: 500 }, free, SC.GLOBE), 'br');
  assert.equal(SC.nearestCorner({ x: 200, y: 200 }, free, SC.GLOBE), 'tl');
});

test('a saved corner is checked, and arrow keys move to the corner that way', () => {
  assert.equal(SC.cornerOf('bl'), 'bl');
  assert.equal(SC.cornerOf('middle'), 'tr');
  assert.equal(SC.cornerOf(undefined), 'tr');
  assert.equal(SC.cornerByKey('tr', 'ArrowDown'), 'br');
  assert.equal(SC.cornerByKey('br', 'ArrowLeft'), 'bl');
  assert.equal(SC.cornerByKey('bl', 'ArrowUp'), 'tl');
  assert.equal(SC.cornerByKey('tl', 'Enter'), null);
});

test('a corner moves clear of a panel across it, not one beside it', () => {
  const players = { left: 50, top: 650, right: 250, bottom: 800 };
  const hotbar = { left: 400, top: 740, right: 700, bottom: 800 };
  assert.deepEqual(SC.clearOf({ x: 62, y: 672 }, SC.GLOBE, [players, hotbar], 'bl'), { x: 62, y: 650 - 116 - 12 });
  assert.deepEqual(SC.clearOf({ x: 872, y: 672 }, SC.GLOBE, [players, hotbar], 'br'), { x: 872, y: 672 });
  const nav = { left: 0, top: 0, right: 600, bottom: 40 };
  assert.deepEqual(SC.clearOf({ x: 62, y: 12 }, SC.GLOBE, [nav], 'tl'), { x: 62, y: 52 });
});

test('the cradle holds the globe from above in a bottom corner, and makes room at the sides', () => {
  const spots = SC.cornerSpots(free, SC.GLOBE);
  const tl = SC.cradleLayout('tl', spots.tl, free);
  assert.equal(tl.up, false);
  assert.ok(tl.nudge > 0, 'moves right, away from the left edge');
  assert.equal(spots.tl.x + tl.nudge - SC.CRADLE_SPARE, free.left + 6);
  const br = SC.cradleLayout('br', spots.br, free);
  assert.equal(br.up, true);
  assert.ok(br.nudge < 0, 'moves left, away from the sidebar');
  assert.equal(spots.br.x + SC.GLOBE + SC.CRADLE_SPARE + br.nudge, free.right - 6);
  assert.equal(SC.cradleLayout('tr', { x: 500, y: 12 }, free).nudge, 0, 'room enough, no nudge');
});

const view = {
  calendar: { mode: 'fantasy', hours_per_day: 24, minutes_per_hour: 60, months: [{ name: 'Harvestmoon', days: 30 }], moons: [{ id: 1, name: 'Selûne', cycle_days: 30 }], hemisphere: 'south' },
  date: { year: 1247, month: 1, day: 14, hour: 17, minute: 30 },
  weather: { label: 'Snow', icon: 'snow', preset_id: 'snow' },
  dayWeather: [],
  events: [
    { id: 'a', year: 1247, month: 1, day: 14, sky: { type: 'blood', moons: [1] } },
    { id: 'b', year: 1247, month: 1, day: 14, payload: '{"type":"eclipse","moons":[1]}' },
    { id: 'c', year: 1247, month: 1, day: 14 },
    { id: 'd', year: 1247, month: 1, day: 15, sky: { type: 'harvest', moons: [1] } },
  ],
};

test('the sky gets the calendar at the view\'s date, with the GM\'s moons or the players\' own', () => {
  const cal = SC.skyCalendar(view);
  assert.equal(cal.current_year, 1247);
  assert.equal(cal.current_day, 14);
  assert.equal(cal.current_hour, 17);
  assert.equal(cal.current_minute, 30);
  assert.equal(cal.hemisphere, 'south');
  assert.deepEqual(cal.moons.map((m) => m.id), [1]);
  assert.deepEqual(SC.skyCalendar({ ...view, skyMoons: [] }).moons, [], 'a players\' view draws only the moons it was sent');
  assert.equal(SC.skyCalendar({ ...view, calendar: { months: [] } }), null);
  assert.equal(SC.skyCalendar(null), null);
});

test('the calendar\'s kind of sun reaches the sky', () => {
  const sun = { kind: 'red' };
  assert.deepEqual(SC.skyCalendar({ ...view, calendar: { ...view.calendar, sun } }).sun, sun);
  assert.equal(SC.skyCalendar(view).sun, undefined, 'no sun on the calendar means the ordinary one');
});

test('the land\'s seasons and a sky the Director is showing reach the sky', () => {
  const sky_seasons = [{ season: 'winter', start_month: 1, start_day: 1, end_month: 2, end_day: 28 }];
  const sky_now = { label: 'Blood moon', event: 'blood', moons: [1], hour: 22, ends_at: '2099-01-01T00:00:00Z' };
  const cal = SC.skyCalendar({ ...view, calendar: { ...view.calendar, sky_seasons, sky_now } });
  assert.deepEqual([cal.sky_seasons, cal.sky_now], [sky_seasons, sky_now]);
  assert.equal(SC.skyCalendar(view).sky_now, undefined);
});

test('the day\'s own weather reading wins over the current weather', () => {
  assert.equal(SC.skyWeather(view).preset_label, 'Snow');
  const day = { year: 1247, month: 1, day: 14, icon: 'rain', preset_id: 'drizzle', label: 'Drizzle' };
  assert.deepEqual(SC.skyWeather({ ...view, dayWeather: [{ ...day, day: 13, icon: 'fog' }, day] }), { preset_id: 'drizzle', preset_label: 'Drizzle', icon: 'rain', precipitation: undefined, wind: undefined, look: undefined });
  assert.equal(SC.skyWeather({ ...view, weather: null }), null);
});

test('only today\'s moon nights reach the sky, as the payload its code parses', () => {
  const ev = SC.skyEvents(view);
  assert.deepEqual(ev.map((e) => e.id), ['a', 'b']);
  assert.deepEqual(JSON.parse(ev[0].payload), { type: 'blood', moons: [1] });
});

test('the sky code\'s own rule for today\'s events wins when given (a comet whose days run over today)', () => {
  const comet = { id: 'c', year: 1247, month: 1, day: 2, end_year: 1247, end_month: 1, end_day: 20, payload: '{"type":"comet"}' };
  const seen = [];
  const ev = SC.skyEvents({ ...view, events: [...view.events, comet] }, (all) => { seen.push(all.length); return all.filter((e) => e.id === 'c'); });
  assert.deepEqual(ev.map((e) => e.id), ['c']);
  assert.equal(seen[0], view.events.length + 1, 'the rule sees every event');
});

test('what falls in front of the figure follows the weather', () => {
  assert.equal(SC.frontWeather({ icon: 'snow' }), 'snow');
  assert.equal(SC.frontWeather({ icon: 'cloud', precipitation: { type: 'snow' } }), 'snow');
  assert.equal(SC.frontWeather({ preset_id: 'blizzard' }), 'snow');
  assert.equal(SC.frontWeather({ icon: 'storm' }), 'storm');
  assert.equal(SC.frontWeather({ preset_id: 'thunderstorm', icon: 'cloud-rain' }), 'storm');
  assert.equal(SC.frontWeather({ icon: 'cloud-rain' }), 'rain');
  assert.equal(SC.frontWeather({ icon: 'fog' }), 'fog');
  assert.equal(SC.frontWeather({ icon: 'cloud' }), 'clear');
  assert.equal(SC.frontWeather(null), 'clear');
});

test('the frame rate: nothing when hidden, still or resting; most while something moves', () => {
  const base = { hidden: false, mini: false, still: false, resting: false, moving: false, falling: false, skyPace: 1 };
  assert.equal(SC.framesPerSecond(base), SC.FPS.idle);
  assert.equal(SC.framesPerSecond({ ...base, falling: true }), SC.FPS.falling);
  assert.equal(SC.framesPerSecond({ ...base, skyPace: 2 }), SC.FPS.falling);
  assert.equal(SC.framesPerSecond({ ...base, moving: true }), SC.FPS.moving);
  assert.equal(SC.framesPerSecond({ ...base, hidden: true, moving: true }), 0);
  assert.equal(SC.framesPerSecond({ ...base, still: true, moving: true }), 0);
  assert.equal(SC.framesPerSecond({ ...base, resting: true }), 0);
  assert.equal(SC.framesPerSecond({ ...base, mini: true }), 0, 'the small globe is a still picture');
  assert.equal(SC.framesPerSecond({ ...base, mini: true, moving: true }), SC.FPS.moving, 'until a day change finishes');
});

test('the figure is lit by the sun by day and the brightest moon by night', () => {
  const sun = SC.figureLight({ W: 100, H: 100, altEff: 30, sp: { x: 20, y: 30 }, wx: { light: 1 }, moons: [] });
  assert.deepEqual(sun, { x: 0.2, y: 0.3, k: 1, warm: true });
  const night = SC.figureLight({
    W: 100, H: 100, altEff: -30, sp: { x: 0, y: 0 },
    moons: [{ up: true, x: 70, y: 20, m: { alt: 0.5, lit: 0.2 }, mo: {} }, { up: true, x: 40, y: 10, m: { alt: 0.4, lit: 1 }, mo: {} }],
  });
  assert.equal(night.x, 0.4);
  assert.equal(night.warm, false);
  assert.ok(Math.abs(night.k - 0.55) < 1e-9);
  assert.equal(SC.figureLight(null).warm, false);
});

test('the vendored sky runs on the calendar the globe builds', () => {
  const win = {
    console, performance, devicePixelRatio: 1, matchMedia: () => ({ matches: false }),
    sessionStorage: { getItem: () => null, setItem() {} },
  };
  win.window = win;
  win.Chronicle = { register() {} };
  win.document = { documentElement: { classList: { contains: () => false } }, createElement: () => ({ getContext: () => null }), addEventListener() {}, hidden: false };
  const ctx = vm.createContext(win);
  for (const f of SKY_FILES) vm.runInContext(readFileSync(join(VENDOR, f), 'utf8'), ctx, { filename: f });
  const S = win.SkyPane.Scene;
  for (const k of ['state', 'paint', 'pace', 'seed']) assert.equal(typeof S[k], 'function', `Scene.${k}`);
  const cal = SC.skyCalendar(view);
  const st = S.state({ calendar: cal, todayEvents: SC.skyEvents(view), dayWeather: cal.weather, skym: win.SkyWorld.makeSkym(cal), landSeed: S.seed('x'), width: 110, height: 110, reduced: false }, 1, 0.05);
  assert.equal(st.weatherLabel, 'Snow');
  assert.equal(st.moons.length, 1);
  for (const k of ['zen', 'hor', 'h3']) assert.equal(st.P[k].length, 3, `palette ${k}`);
  const light = SC.figureLight(st);
  assert.ok(light.k > 0 && light.k <= 1);
});

function loadLooks() {
  const win = { console, performance, devicePixelRatio: 1, matchMedia: () => ({ matches: false }), sessionStorage: { getItem: () => null, setItem() {} } };
  win.window = win;
  win.Chronicle = { register() {} };
  win.document = { documentElement: { classList: { contains: () => false } }, createElement: () => ({ getContext: () => null }), addEventListener() {}, hidden: false };
  const ctx = vm.createContext(win);
  for (const f of ['sky_world.js', 'sky_looks.js']) vm.runInContext(readFileSync(join(VENDOR, f), 'utf8'), ctx, { filename: f });
  return win.SkyLooks;
}

// Weather that stays in the sky and never touches the ground.
const DRY_SKIES = ['clear', 'partly-cloudy', 'cloudy', 'overcast', 'sunbeams', 'red-sky', 'night-clouds', 'butterfly-days', 'dry-lightning',
  'mammatus-sky', 'lenticular', 'leviathans'];

test('every weather Chronicle\'s sky draws marks the stone in range, and none is left when it clears', () => {
  const L = loadLooks();
  const ids = Object.keys(L.PHYS);
  assert.ok(ids.length >= 40, 'the sky\'s built-in weathers');
  const marked = (S) => Object.entries(S).some(([, v]) => (typeof v === 'number' ? v > 0.02 : !!v));
  for (const id of ids) {
    const S = SC.stoneWeather(L.resolve(L.spec({ preset_id: id })));
    for (const [k, v] of Object.entries(S)) {
      if (typeof v === 'number') assert.ok(v >= 0 && v <= 1, `${id}.${k} = ${v}`);
      else if (v && v.k != null) assert.ok(v.k >= 0 && v.k <= 1 && v.c.every((c) => c >= 0 && c <= 255), `${id}.${k}`);
    }
    if (!DRY_SKIES.includes(id)) assert.ok(marked(S), `${id} leaves no mark on the stone`);
  }
  assert.equal(marked(SC.stoneWeather(L.resolve(L.spec({ preset_id: 'clear' })))), false, 'clear stone is dry');
  // A campaign's own weather draws like the built-in its icon and precipitation are closest to.
  const own = SC.stoneWeather(L.resolve(L.spec({ preset_id: 'my-drizzle', icon: 'cloud-rain', precipitation: { type: 'rain', intensity: 0.4 } })));
  assert.ok(own.wet > 0.5);
});

test('each kind of weather leaves its own mark', () => {
  const L = loadLooks();
  const of = (id) => SC.stoneWeather(L.resolve(L.spec({ preset_id: id })));
  assert.ok(of('rain').wet > 0.7 && of('rain').snow === 0);
  assert.ok(of('snow').snow > 0.8 && of('snow').wet === 0);
  assert.ok(of('blizzard').rime > 0);
  assert.ok(of('hail').hail > 0.9);
  assert.ok(of('ice-storm').rime > 0.8);
  assert.ok(of('fog').dew > 0.5);
  assert.deepEqual(of('sandstorm').dust.c, [184, 137, 74]);
  assert.equal(of('sandstorm').dew, 0, 'dust leaves the stone dry');
  assert.equal(of('heat-wave').heat, 1);
  assert.equal(of('heat-wave').dew, 0);
  assert.ok(of('wildfire-smoke').soot > 0.5);
  assert.equal(of('autumn-leaves').litter.kind, 'leaf');
  assert.equal(of('sakura-bloom').litter.kind, 'petal');
  assert.equal(of('featherfall').litter.kind, 'leaf', 'a feather lies like a leaf');
  assert.equal(of('thistledown').litter.kind, 'petal', 'down lies like a petal');
  assert.ok(of('hard-frost').rime > 0.7 && of('bitter-cold').rime > 0.5 && of('freezing-rain').rime > 0.8, 'frost rimes the stone');
  assert.ok(of('firestorm').soot > 0.7 && of('smog').soot > 0.4);
  assert.equal(of('firestorm').dew, 0, 'fire leaves the stone dry');
  assert.equal(of('dry-lightning').wet, 0, 'a storm with no rain leaves it dry');
  assert.ok(of('st-elmos-fire').glow, 'St Elmo\'s fire plays over the stone');
  assert.ok(of('eruption').dust && of('eruption').soot > 0.3, 'an eruption leaves ash and soot');
  assert.ok(of('sea-spray').wet > 0.3 && !of('sea-spray').dust, 'spray wets the stone and is not grit');
  assert.ok(of('drowned-sky').wet > 0.8 && of('held-rain').wet > 0.3 && of('storm-giant').wet > 0.4 && of('cloudfall').wet > 0.2, 'water that is no rain wets it too');
  assert.ok(of('blade-rain').glow.c[2] > of('blade-rain').glow.c[0], 'blades leave their blue light in the cracks');
  assert.equal(of('page-storm').litter.kind, 'petal', 'pages come to rest on it');
  assert.ok(of('pollen-haze').dust.c[0] > of('pollen-haze').dust.c[2], 'pollen dusts it yellow');
  for (const id of ['firefly-dusk', 'fey-lights', 'wisp-lights', 'dreamfog', 'sky-rift', 'star-rain', 'glimmersnow', 'witchfire', 'brimstone']) {
    assert.ok(of(id).glow && of(id).glow.c.length === 3, id + ' glows out of the cracks');
  }
  const acid = of('acid-rain').drip;
  assert.ok(acid[1] > acid[0] && acid[1] > acid[2], 'acid rain runs green');
  const blood = of('blood-rain').drip;
  assert.ok(blood[0] > blood[1] && blood[0] > blood[2], 'blood rain runs red');
  assert.ok(of('luminous-sky').glow.k > 0.5);
  assert.ok(of('divine-light').glow);
  assert.ok(of('nullfront').grey > 0.5);
  assert.equal(SC.frontOf(L.resolve(L.spec({ preset_id: 'hail' }))).hail > 0.9, true);
  assert.deepEqual(SC.frontOf(L.resolve(L.spec({ preset_id: 'acid-rain' }))).tint, [126, 224, 90]);
});

test('without Chronicle\'s sky, the plain weathers still mark the stone', () => {
  assert.ok(SC.stoneWeather(SC.plainRecipe('rain')).wet > 0.7);
  assert.ok(SC.stoneWeather(SC.plainRecipe('snow')).snow > 0.9);
  assert.ok(SC.stoneWeather(SC.plainRecipe('fog')).dew > 0.5);
  assert.equal(SC.frontOf(SC.plainRecipe('storm')).storm, 1);
  assert.equal(SC.stoneWeather(SC.plainRecipe('clear')).wet, 0);
  assert.equal(SC.stoneWeather(null).snow, 0);
});

test('a change of weather rolls across the stone', () => {
  const a = SC.stoneWeather(SC.plainRecipe('snow'));
  const b = { ...SC.stoneWeather(SC.plainRecipe('rain')), dust: { c: [1, 2, 3], k: 1 } };
  const half = SC.mixWeather(a, b, 0.5);
  assert.ok(Math.abs(half.snow - a.snow / 2) < 1e-9);
  assert.ok(Math.abs(half.wet - b.wet / 2) < 1e-9);
  assert.equal(half.dust.k, 0.5, 'a mark arriving comes in by degrees');
  assert.equal(SC.mixWeather(a, b, 0), a);
  assert.equal(SC.mixWeather(a, b, 1), b);
  assert.equal(SC.mixWeather(b, a, 1).dust, null, 'and is gone once the change is through');
});

test('rain lands on the glass round its rim, more as it rains harder, none when dry', () => {
  assert.equal(SC.glassDrops(0, 5).length, 0);
  assert.equal(SC.glassDrops(0.1, 5).length, 0, 'mist and spray leave the glass dry');
  const light = SC.glassDrops(0.5, 5).length; const heavy = SC.glassDrops(2, 5).length;
  assert.ok(light > 0 && heavy > light && heavy <= SC.GLASS_DROPS);
  for (let t = 0; t < 40; t += 0.37) {
    for (const d of SC.glassDrops(1.4, t)) {
      const off = Math.hypot(d.x - 0.5, d.y - 0.5);
      assert.ok(off > 0.3 && off < 0.5, 'a drop keeps to the rim, off the day figure and on the glass');
      assert.ok(d.a >= 0 && d.a <= 1 && d.r > 0 && d.r < 0.03);
    }
  }
  assert.deepEqual(SC.glassDrops(1, 3), SC.glassDrops(1, 3), 'the same moment draws the same drops');
});

const chronicle = process.env.CHRONICLE_DIR && join(process.env.CHRONICLE_DIR, 'static', 'js', 'widgets');
// Only an unset CHRONICLE_DIR skips: a source Chronicle moved or renamed
// must fail, or the copy would stop being checked without anyone noticing.
test('vendored sky files match Chronicle (needs CHRONICLE_DIR)', { skip: !chronicle && 'CHRONICLE_DIR not set' }, () => {
  for (const f of [...SKY_FILES, ...SKY_TEX.map((t) => `sky_tex/${t}`)]) {
    assert.ok(existsSync(join(chronicle, f)),
      `Chronicle has no static/js/widgets/${f}; it moved or was renamed, so update tools/refresh-vendor.mjs`);
    assert.ok(readFileSync(join(chronicle, f)).equals(readFileSync(join(VENDOR, f))),
      `vendor/chronicle/${f} differs from Chronicle's; copy it again from static/js/widgets/`);
  }
});

test('a dropped globe stays where it was let go, pulled back on screen', () => {
  const free = { left: 50, top: 0, right: 980, bottom: 720 };
  assert.deepEqual(SC.freeSpot({ x: 351, y: 262 }, free, 116), { x: 351, y: 262 });
  const off = SC.freeSpot({ x: 5000, y: -40 }, free, 116);
  assert.ok(off.x + 116 <= free.right && off.y >= free.top, JSON.stringify(off));
  assert.equal(SC.freeSpot(null, free, 116), null, 'no saved spot: the corner');
  assert.equal(SC.freeSpot({ x: null, y: null }, free, 116), null, 'cleared by the arrow keys: the corner');
});
