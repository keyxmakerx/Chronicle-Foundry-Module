/**
 * Edge weather's rules: quality, what each weather draws, what players are
 * sent, the roof test, the lightning cap, and that a frame never draws in the
 * clear middle of the view. Runs the vendored sky recipes in node:vm.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CLEAR_INNER, EDGE_MASK, QUALITY, REACH, changeSignal, coveredAt, edgeDistance, edgeMask, edgePlan, effectiveQuality,
  flashLimiter, nextStrike, playersReading, qualityFromPerformance, reachInner, weatherKey, windDrift,
  frostOf, hasWeather, hexRgb, shapesOf, weatherSource,
} from '../scripts/_edge-weather.mjs';
import { boltPath, drawEdge, FROST_S, LIFE_S, lifeDone, lifeProgress, preparePlan } from '../scripts/_edge-weather-draw.mjs';
import { drawShapes, funnelCentre, hash, riftPath } from '../scripts/_edge-weather-shapes.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const VENDOR = join(ROOT, 'vendor/chronicle');

function loadLooks() {
  const win = { console, performance, devicePixelRatio: 1, matchMedia: () => ({ matches: false }), sessionStorage: { getItem: () => null, setItem() {} } };
  win.window = win;
  win.Chronicle = { register() {} };
  win.document = { documentElement: { classList: { contains: () => false } }, createElement: () => ({ getContext: () => null }), addEventListener() {}, hidden: false };
  const ctx = vm.createContext(win);
  for (const f of ['sky_world.js', 'sky_looks.js']) vm.runInContext(readFileSync(join(VENDOR, f), 'utf8'), ctx, { filename: f });
  return win.SkyLooks;
}
const L = loadLooks();
const recipe = (id) => L.resolve(L.spec({ preset_id: id }));

test('the default quality follows Foundry\'s performance mode', () => {
  assert.equal(qualityFromPerformance(0), 'low');
  assert.equal(qualityFromPerformance(1), 'medium');
  assert.equal(qualityFromPerformance(2), 'high');
  assert.equal(qualityFromPerformance(3), 'high');
  assert.equal(qualityFromPerformance(undefined), 'medium');
});

test('Calm motion forces Low, Off motion paints the tint alone, and Off is off', () => {
  const cases = [
    ['auto', 3, 'full', 'high'], ['auto', 0, 'full', 'low'], ['high', 0, 'full', 'high'],
    ['high', 3, 'calm', 'low'], ['medium', 3, 'calm', 'low'], ['low', 3, 'calm', 'low'],
    ['high', 3, 'off', 'still'], ['off', 3, 'full', 'off'], ['off', 3, 'off', 'off'], ['nonsense', 1, 'full', 'medium'],
  ];
  for (const [choice, perf, motion, want] of cases) assert.equal(effectiveQuality(choice, perf, motion), want, `${choice}/${perf}/${motion}`);
});

test('a clear day draws nothing at all', () => {
  for (const q of ['high', 'low', 'still']) assert.equal(edgePlan(recipe('clear'), null, q).empty, true, q);
  assert.equal(edgePlan(null, null, 'high').empty, true);
});

test('rain thins with quality, and Low drops fog banks, motes and lightning', () => {
  const storm = recipe('thunderstorm');
  const count = (p) => p.rain.reduce((n, l) => n + l.n, 0);
  const hi = edgePlan(storm, null, 'high');
  const med = edgePlan(storm, null, 'medium');
  const lo = edgePlan(storm, null, 'low');
  assert.equal(hi.rain.length, 3);
  assert.equal(med.rain.length, 2);
  assert.equal(lo.rain.length, 1);
  assert.ok(Math.abs(count(med) / count(hi) - 0.5) < 0.02, 'medium keeps half the rain');
  assert.ok(Math.abs(count(lo) / count(hi) - 0.25) < 0.02, 'low keeps a quarter');
  assert.ok(hi.flash > 0, 'a thunderstorm flashes on High');
  assert.equal(lo.flash, 0);
  const fog = edgePlan(recipe('fog'), null, 'low');
  assert.equal(fog.fog.length, 0);
  assert.ok(fog.tint, 'fog on Low still tints the edge');
  assert.ok(edgePlan(recipe('fog'), null, 'high').fog.length > 0);
});

test('Off motion keeps only the tint', () => {
  const p = edgePlan(recipe('rain'), null, 'still');
  assert.ok(p.tint);
  assert.equal(p.rain.length + p.fog.length + p.motes.length, 0);
  assert.equal(p.snow, null);
  assert.equal(p.empty, false);
});

test('Chronicle\'s own kinds keep their look: snow falls, ink rain is dark, witchfire glows', () => {
  assert.ok(edgePlan(recipe('blizzard'), null, 'high').snow?.n > 0);
  assert.ok(edgePlan(recipe('hail'), null, 'medium').hail?.n > 0);
  const witch = edgePlan(L.resolve({ id: 'x', like: 'clear', look: { effect: 'witchfire', strength: 0.8 } }), null, 'high');
  assert.ok(witch.motes.some((m) => m.glow), 'witchfire motes glow');
  const ink = edgePlan(L.resolve({ id: 'x', like: 'rain', look: { effect: 'rain-ink', strength: 0.8 } }), null, 'high');
  if (ink.rain.length) assert.notDeepEqual(ink.rain[0].rgb, [214, 228, 242], 'ink rain keeps its own colour');
});

test('a sandstorm\'s banks are sand-coloured, and plain fog stays grey', () => {
  const sand = edgePlan(recipe('sandstorm'), null, 'high');
  assert.ok(sand.fog.length > 0);
  const [r, g, b] = sand.fog[0].rgb;
  assert.ok(r > b + 40 && g > b, `sand banks are warm: ${sand.fog[0].rgb}`);
  assert.deepEqual(edgePlan(recipe('fog'), null, 'high').fog[0].rgb, [215, 220, 226]);
});

test('every built-in weather plans within range', () => {
  for (const id of Object.keys(L.PHYS)) {
    for (const q of ['high', 'medium', 'low', 'still']) {
      const p = edgePlan(recipe(id), { wind: { direction_degrees: 90, speed_kph: 80 } }, q);
      assert.ok(Math.abs(p.drift) <= 0.9, `${id} drift`);
      const total = p.rain.reduce((n, l) => n + l.n, 0) + (p.snow?.n || 0) + (p.hail?.n || 0) + p.motes.reduce((n, m) => n + m.n, 0);
      assert.ok(total <= 2500, `${id} ${q}: ${total} particles`);
      if (p.tint) assert.ok(p.tint.a > 0 && p.tint.a <= 0.5, `${id} tint`);
    }
  }
});

test('wind blows away from where Chronicle says it comes from', () => {
  assert.ok(windDrift({ wind: { direction_degrees: 270, speed_kph: 30 } }) > 0, 'a west wind drifts east');
  assert.ok(windDrift({ wind: { direction_degrees: 90, speed_kph: 30 } }) < 0, 'an east wind drifts west');
  assert.ok(Math.abs(windDrift({ wind: { direction_degrees: 270, speed_kph: 60 } })) > Math.abs(windDrift({ wind: { direction_degrees: 270, speed_kph: 5 } })));
});

test('lightning never flashes more than three times in a second', () => {
  const ok = flashLimiter(3);
  let n = 0;
  for (let t = 0; t < 1000; t += 10) if (ok(t)) n++;
  assert.equal(n, 3);
  assert.equal(ok(1000), true, 'the next second may flash again');
  for (let i = 0; i < 50; i++) {
    const [a, b] = nextStrike(0, i / 49, i / 49);
    assert.ok(a >= 4000, 'strikes at least four seconds apart');
    assert.equal(b - a, 120);
  }
});

test('players are sent only what the edge draws, never the zone, lock or notes', () => {
  const r = playersReading({
    preset_id: 'rain', preset_label: 'Rain', icon: 'cloud-rain', color: '#6b9bd2', zone_id: 'z', zone_name: 'Secret zone',
    locked: true, description: 'The Director\'s note', place: 'Hidden Hollow', temperature_celsius: 4,
    wind: { direction_degrees: 270, speed_kph: 25, direction: 'W' }, precipitation: { type: 'rain', intensity: 0.6 },
  });
  assert.deepEqual(Object.keys(r).sort(), ['color', 'icon', 'precipitation', 'preset_id', 'preset_label', 'wind']);
  assert.deepEqual(r.wind, { direction_degrees: 270, speed_kph: 25 });
  assert.equal(playersReading(null), null);
});

test('a roof hides the weather only on its own floor', () => {
  const box = (x0, y0, x1, y1) => (p) => p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1;
  const roof = { levels: ['ground'], behaviors: [{ type: 'suppressWeather' }], contains: box(0, 0, 100, 100) };
  const anyFloor = { levels: [], behaviors: [{ type: 'suppressWeather' }], contains: box(200, 200, 300, 300) };
  const off = { levels: [], behaviors: [{ type: 'suppressWeather', disabled: true }], contains: () => true };
  const teleport = { levels: [], behaviors: [{ type: 'teleportToken' }], contains: () => true };
  const all = [roof, anyFloor, off, teleport];
  assert.equal(coveredAt(all, { x: 50, y: 50 }, 'ground'), true);
  assert.equal(coveredAt(all, { x: 50, y: 50 }, 'upper'), false, 'the roof region is the ground floor\'s');
  assert.equal(coveredAt(all, { x: 250, y: 250 }, 'upper'), true, 'no levels counts on every floor');
  assert.equal(coveredAt(all, { x: 500, y: 500 }, 'ground'), false);
  assert.equal(coveredAt(all, null, 'ground'), false);
  assert.equal(coveredAt(all, { x: 50, y: 50 }, null), false, 'an unknown floor never hides weather under a floor\'s roof');
  assert.equal(coveredAt([{ levels: [], behaviors: [{ type: 'suppressWeather' }], contains: () => { throw new Error('x'); } }], { x: 1, y: 1 }, null), false);
});

/** A 2D context stand-in that records where shapes start. */
function recorder(w, h) {
  const points = [];
  const g = {
    canvas: { width: w, height: h }, setTransform() {}, clearRect() {}, beginPath() {}, stroke() {}, fill() {}, fillRect() {},
    moveTo(x, y) { points.push([x, y]); }, rect(x, y) { points.push([x, y]); }, lineTo() {}, arc() {}, ellipse() {}, drawImage() {},
    save() {}, restore() {}, translate() {}, rotate() {}, scale() {}, quadraticCurveTo() {}, bezierCurveTo() {},
    createRadialGradient: () => ({ addColorStop() {} }), createLinearGradient: () => ({ addColorStop() {} }),
    set strokeStyle(_v) {}, set fillStyle(_v) {}, set lineWidth(_v) {}, set lineCap(_v) {}, set lineJoin(_v) {}, set globalAlpha(_v) {}, set globalCompositeOperation(_v) {},
  };
  return { g, points };
}

test('a frame never starts a drop in the clear middle of the view', () => {
  globalThis.OffscreenCanvas ??= class { constructor() {} getContext() { return { createRadialGradient: () => ({ addColorStop() {} }), fillRect() {} }; } };
  const W = 1600;
  const H = 900;
  for (const id of ['monsoon', 'blizzard', 'hail', 'thunderstorm', 'sandstorm']) {
    const { g, points } = recorder(W, H);
    const P = preparePlan(edgePlan(recipe(id), null, 'high'), W, H);
    for (const t of [0, 0.7, 3.1, 11]) drawEdge(g, P, t, W, H, 1, 0);
    assert.ok(points.length > 50, `${id} draws`);
    const inside = points.filter(([x, y]) => edgeDistance(x, y, W, H) < CLEAR_INNER - 0.05);
    assert.equal(inside.length, 0, `${id}: ${inside.length} drops in the middle`);
  }
});

test('drops are never started over a token near the edge', () => {
  const W = 1600;
  const H = 900;
  const holes = [[60, 60, 50], [1540, 840, 50]];
  const { g, points } = recorder(W, H);
  const P = preparePlan(edgePlan(recipe('monsoon'), null, 'high'), W, H);
  for (const t of [0, 1.3, 4.4]) drawEdge(g, P, t, W, H, 1, 0, holes);
  const over = points.filter(([x, y]) => holes.some(([hx, hy, r]) => (x - hx) ** 2 + (y - hy) ** 2 < r * r));
  assert.equal(over.length, 0);
});

test('Low draws a quarter of the pixels at a third of High\'s frame rate', () => {
  assert.equal(QUALITY.low.scale ** 2, 0.25);
  assert.ok(QUALITY.low.fps * 3 <= QUALITY.high.fps);
});

test('each reach keeps a clear middle, Medium being the signed look', () => {
  assert.equal(reachInner('medium'), CLEAR_INNER);
  assert.equal(reachInner('nonsense'), CLEAR_INNER);
  assert.ok(REACH.thin > REACH.medium && REACH.medium > REACH.wide && REACH.wide > 0.3);
  assert.equal(EDGE_MASK, 'radial-gradient(ellipse farthest-side at 50% 50%, transparent 55%, rgba(0,0,0,.45) 78%, #000 100%)');
  assert.match(edgeMask(REACH.wide), /transparent 42%/);
  assert.match(edgeMask(REACH.thin), /transparent 68%/);
});

test('a wider reach draws further in, and still never in its own clear middle', () => {
  const W = 1600;
  const H = 900;
  const P = (inner) => preparePlan(edgePlan(recipe('monsoon'), null, 'high'), W, H, inner);
  const deepest = (inner) => {
    const { g, points } = recorder(W, H);
    for (const t of [0, 0.7, 3.1]) drawEdge(g, P(inner), t, W, H, 1, 0);
    assert.equal(points.filter(([x, y]) => edgeDistance(x, y, W, H) < inner - 0.05).length, 0, `reach ${inner}`);
    return Math.min(...points.map(([x, y]) => edgeDistance(x, y, W, H)));
  };
  assert.ok(deepest(REACH.wide) < deepest(REACH.medium));
  assert.ok(deepest(REACH.medium) < deepest(REACH.thin));
});

test('the icon flashes once for a new kind of weather, never for wind or a newly opened scene', () => {
  const rain = weatherKey({ preset_id: 'rain', preset_label: 'Rain', precipitation: { type: 'rain' }, wind: { speed_kph: 10 } });
  const gust = weatherKey({ preset_id: 'rain', preset_label: 'Rain', precipitation: { type: 'rain' }, wind: { speed_kph: 40 } });
  const snow = weatherKey({ preset_id: 'snow', preset_label: 'Snow', precipitation: { type: 'snow' } });
  const on = { flash: true, motion: 'full' };
  assert.equal(weatherKey(null), null);
  assert.equal(rain, gust, 'wind alone is not a change');
  assert.equal(changeSignal(rain, snow, on), 'ring');
  assert.equal(changeSignal(rain, rain, on), null);
  assert.equal(changeSignal(undefined, snow, on), null, 'the first reading on a scene');
  assert.equal(changeSignal(null, snow, on), 'ring', 'weather arriving on a clear-linked scene');
  assert.equal(changeSignal(rain, null, on), null, 'weather going away with the link');
  assert.equal(changeSignal(rain, snow, { flash: false, motion: 'full' }), null);
  assert.equal(changeSignal(rain, snow, { flash: true, motion: 'calm' }), 'dot');
  assert.equal(changeSignal(rain, snow, { flash: true, motion: 'off' }), 'dot');
});

test('a sandstorm blows: streaks, grit and dust walls along the wind, lit in the sand\'s colour', () => {
  const reading = { preset_id: 'sandstorm', wind: { direction_degrees: 270, speed_kph: 50 } };
  const R = recipe('sandstorm');
  const hi = edgePlan(R, reading, 'high');
  const lo = edgePlan(R, reading, 'low');
  assert.equal(hi.sand.length, 3);
  assert.ok(hi.grit.n > 0 && hi.gusts.n > 0);
  assert.ok(lo.sand.length === 1 && !lo.gusts, 'Low keeps one depth of streaks and no dust walls');
  assert.deepEqual(hi.tint.rgb, hexRgb(R.air.find((a) => a.t === 'sand').c), 'the frame takes the sand\'s colour');
  const near = hi.sand[hi.sand.length - 1].rgb;
  const far = hi.sand[0].rgb;
  assert.ok(near.reduce((a, b) => a + b) > far.reduce((a, b) => a + b), 'near streaks are lighter than far ones');
  for (const id of ['rain', 'thunderstorm', 'blizzard', 'fog']) {
    const p = edgePlan(recipe(id), null, 'high');
    assert.ok(!p.sand.length && !p.grit && !p.gusts, `${id} has no blowing sand`);
  }
});

test('stopped weather lets what is in the air finish and starts nothing new, then is done', () => {
  const W = 1600;
  const H = 900;
  const P = preparePlan(edgePlan(recipe('monsoon'), null, 'high'), W, H);
  const drops = (t, life) => { const { g, points } = recorder(W, H); drawEdge(g, P, t, W, H, 1, 0, [], life); return points.length; };
  const steady = drops(10, null);
  const stop = { on: false, at: 10 };
  assert.equal(drops(10, stop), steady, 'nothing vanishes the moment it stops');
  assert.ok(drops(10.6, stop) < steady * 0.7, 'drops land and none replace them');
  assert.ok(drops(10 + LIFE_S, stop) < steady * 0.1, 'the rain has fallen out of view');
  assert.equal(lifeDone(stop, 10 + LIFE_S), false);
  assert.equal(lifeDone(stop, 10 + LIFE_S + 0.25), true);
  assert.equal(lifeDone({ on: true, at: 10 }, 99), false, 'starting weather never ends itself');
  assert.equal(lifeDone(null, 99), false);
  const start = { on: true, at: 10 };
  assert.ok(drops(10.05, start) < steady * 0.15, 'new rain starts from the edge it falls from');
  assert.ok(drops(10 + LIFE_S, start) > steady * 0.8, 'and is in full by the end');
});

test('snow thins as it goes, and the change runs over LIFE_S', () => {
  assert.equal(lifeProgress(null, 5), 1);
  assert.equal(lifeProgress({ on: false, at: 5 }, 5), 0);
  assert.ok(Math.abs(lifeProgress({ on: false, at: 5 }, 5 + LIFE_S / 2) - 0.5) < 1e-9);
  assert.equal(lifeProgress({ on: true, at: 5 }, 50), 1);
  const W = 1600;
  const H = 900;
  const P = preparePlan(edgePlan(recipe('blizzard'), null, 'high'), W, H);
  const alphas = (t, life) => {
    const seen = [];
    const { g } = recorder(W, H);
    Object.defineProperty(g, 'fillStyle', { set(v) { const m = /rgba\(255,255,255,([\d.]+)\)/.exec(v); if (m) seen.push(+m[1]); } });
    drawEdge(g, P, t, W, H, 1, 0, [], life);
    return seen[0] ?? 0;
  };
  const steady = alphas(10, null);
  assert.ok(alphas(10 + LIFE_S / 2, { on: false, at: 10 }) < steady * 0.6, 'flakes fade as the snow stops');
  assert.equal(alphas(10 + LIFE_S, { on: false, at: 10 }), 0, 'and are gone at the end');
});

test('sand streaks fade out as a sandstorm stops, so slow ones never vanish at the end', () => {
  const W = 1920;
  const H = 1080;
  const reading = { preset_id: 'sandstorm', wind: { direction_degrees: 270, speed_kph: 10 } };
  const P = preparePlan(edgePlan(recipe('sandstorm'), reading, 'high'), W, H);
  const streakAlpha = (t, life) => {
    const seen = [];
    const { g } = recorder(W, H);
    Object.defineProperty(g, 'strokeStyle', { set(v) { const m = /,([\d.e-]+)\)$/.exec(v); if (m) seen.push(+m[1]); } });
    drawEdge(g, P, t, W, H, 1, 0, [], life);
    return Math.max(...seen);
  };
  const stop = { on: false, at: 10 };
  assert.ok(streakAlpha(10, stop) > 0.3);
  assert.ok(streakAlpha(10 + LIFE_S, stop) < 0.01, 'nothing left to cut off when the layer finishes');
});

test('a kind\'s extras from Chronicle: lightning flashes and darker light deepens the frame', () => {
  const plain = { preset_id: 'dust-bowl', preset_label: 'Dust bowl', icon: 'fa-wind' };
  const R = recipe('sandstorm');
  const base = edgePlan(R, plain, 'high');
  const lit = edgePlan(R, { ...plain, extras: { lightning: true } }, 'high');
  const dark = edgePlan(R, { ...plain, extras: { dark: true } }, 'high');
  assert.equal(base.flash, 0);
  assert.ok(lit.flash >= 0.75, 'lightning strikes');
  assert.equal(edgePlan(R, { ...plain, extras: { lightning: true } }, 'low').flash, 0, 'Low never flashes');
  assert.ok(dark.tint.a > base.tint.a && dark.tint.rgb[0] < base.tint.rgb[0], 'darker and deeper');
  assert.ok(edgePlan(R, { ...plain, extras: { dark: true } }, 'still').tint.a > edgePlan(R, plain, 'still').tint.a, 'Off motion keeps the darker frame');
  assert.deepEqual(playersReading({ ...plain, extras: { lightning: true, dark: 'yes', secret: 1 } }).extras, { lightning: true });
  assert.equal(playersReading({ ...plain, extras: { dark: false } }).extras, undefined);
});

test('a bolt forks down one side of the open view, the same for both flashes of a strike', () => {
  const a = boltPath(1234, 1500, 900, 70);
  assert.deepEqual(a, boltPath(1234, 1500, 900, 70));
  assert.ok(a.length >= 3, 'a main stroke and branches');
  for (const seed of [1, 77, 4242, 99991, 123456]) {
    const [main] = boltPath(seed, 1500, 900, 70);
    const x0 = main.pts[0][0];
    assert.ok((x0 > 70 && x0 < 70 + 0.25 * 1430) || (x0 < 1500 && x0 > 1500 - 0.25 * 1430), `starts in a side band: ${x0}`);
    assert.ok(main.pts.at(-1)[1] < 900 * 0.75, 'and stays in the top part of the view');
  }
});

test('lightning marked on a clear-looking kind still strikes', () => {
  const r = { preset_id: 'dry-sky', preset_label: 'Dry sky', icon: 'fa-sun', extras: { lightning: true } };
  const p = edgePlan(recipe('clear'), r, 'high');
  assert.equal(p.empty, false);
  assert.ok(p.flash >= 0.75);
});

test('sand never slants: every grit stream ends level with where it began', () => {
  const W = 1600;
  const H = 900;
  const reading = { preset_id: 'sandstorm', wind: { direction_degrees: 250, speed_kph: 50 } };
  const P = preparePlan(edgePlan(recipe('sandstorm'), reading, 'high'), W, H);
  const ends = [];
  let at = null;
  const { g } = recorder(W, H);
  g.moveTo = (x, y) => { at = [x, y]; };
  g.quadraticCurveTo = (_cx, _cy, x, y) => ends.push([at, [x, y]]);
  drawEdge(g, P, 3, W, H, 1, 0);
  assert.ok(ends.length > 50);
  for (const [[x0, y0], [x1, y1]] of ends) assert.ok(Math.abs(y1 - y0) < 1e-9 || Math.abs(x1 - x0) < 1e-9, 'level along the wind');
});

test('cold weather lays frost on the frame; warm and wet weather never does', () => {
  for (const id of ['hard-frost', 'blizzard', 'ice-storm', 'bitter-cold']) assert.ok(edgePlan(recipe(id), null, 'high').frost?.n > 0, `${id} frosts`);
  for (const id of ['monsoon', 'sandstorm', 'thunderstorm', 'clear']) assert.equal(edgePlan(recipe(id), null, 'high').frost, null, `${id} has no frost`);
  assert.equal(edgePlan(recipe('hard-frost'), null, 'low').frost, null, 'Low leaves frost out, as it does fog');
  assert.equal(edgePlan(recipe('hard-frost'), null, 'high').empty, false, 'a still, frosty day is not empty');
  assert.ok(frostOf(recipe('hard-frost')) > frostOf(recipe('flurries')), 'hard frost is heavier than a few flurries');
  assert.equal(frostOf(null), 0);
});

test('frost creeps in over FROST_S and thaws as the cold goes', () => {
  globalThis.OffscreenCanvas ??= class { constructor() {} getContext() { return { createRadialGradient: () => ({ addColorStop() {} }), fillRect() {} }; } };
  const W = 1600;
  const H = 900;
  const P = preparePlan(edgePlan(recipe('hard-frost'), null, 'high'), W, H);
  const cover = (t, life) => {
    let a = 0;
    let sum = 0;
    const { g } = recorder(W, H);
    Object.defineProperty(g, 'globalAlpha', { set(v) { a = v; } });
    g.drawImage = (_i, _x, _y, w) => { sum += a * w; };
    drawEdge(g, P, t, W, H, 1, 0, [], life);
    return sum;
  };
  const steady = cover(30, null);
  assert.ok(steady > 0, 'frost draws');
  const start = { on: true, at: 10 };
  assert.ok(cover(10.5, start) < steady * 0.1, 'it starts as a trace');
  assert.ok(cover(10 + FROST_S / 2, start) < steady * 0.8, 'and is still growing halfway');
  assert.ok(Math.abs(cover(10 + FROST_S, start) - steady) < 1e-6, 'and is full after FROST_S');
  const stop = { on: false, at: 10 };
  assert.ok(cover(10 + LIFE_S / 2, stop) < steady * 0.6, 'it thaws when the cold stops');
  assert.ok(cover(10 + LIFE_S, stop) < 1e-6, 'and is gone at the end');
});

test('a scene follows the party unless the GM pinned a place or turned it off', () => {
  assert.deepEqual(weatherSource(undefined, undefined), { mode: 'party' });
  assert.deepEqual(weatherSource('', false), { mode: 'party' });
  assert.deepEqual(weatherSource('page-1', undefined), { mode: 'place', place: 'page-1' });
  assert.deepEqual(weatherSource('page-1', true), { mode: 'off' }, 'off wins over a stale pin');
  assert.equal(hasWeather({}), false, 'Chronicle answers {} when there is no weather');
  assert.equal(hasWeather({ audience: 'players' }), false);
  assert.equal(hasWeather({ preset_id: 'rain' }), true);
});

const WONDERS = { 'storm-giant': 'giant', 'held-rain': 'heldrain', 'blade-rain': 'blades', cloudfall: 'cloudfall', 'drowned-sky': 'drowned', 'page-storm': 'pages' };

test('weathers whose main feature is a shape get it on the map; sky-only shapes stay off', () => {
  const kinds = (id, q = 'high') => edgePlan(recipe(id), null, q).shapes.map((s) => s.kind);
  for (const id of ['tornado', 'waterspout', 'dust-devil']) assert.deepEqual(kinds(id), ['funnel'], id);
  assert.deepEqual(kinds('leviathans'), ['leviathan']);
  assert.deepEqual(kinds('sky-rift'), ['rift']);
  assert.deepEqual(kinds('eruption'), ['eruption']);
  assert.deepEqual(kinds('meteor-shower'), ['meteors']);
  for (const [id, kind] of Object.entries(WONDERS)) assert.deepEqual(kinds(id), [kind], id);
  for (const id of ['luminous-sky', 'fey-lights']) assert.deepEqual(kinds(id), ['aurora'], id);
  for (const id of ['rainbow', 'sun-halo', 'lenticular', 'bitter-cold', 'rain', 'clear']) assert.deepEqual(kinds(id), [], id);
  assert.deepEqual(kinds('tornado', 'still'), [], 'Off motion paints the tint alone');
  assert.equal(edgePlan(recipe('tornado'), null, 'low').shapes[0].lite, true, 'Low keeps the funnel with fewer pieces');
  assert.equal(edgePlan(recipe('leviathans'), null, 'high').empty, false);
  assert.deepEqual(shapesOf(null), []);
  // The waterspout is drawn as its own picture (spray, rings), never as a tornado.
  const spout = (id) => edgePlan(recipe(id), null, 'high').shapes.find((x) => x.kind === 'funnel');
  assert.equal(spout('waterspout').water, true, 'waterspout is drawn over water');
  assert.equal(spout('tornado').water, false, 'tornado keeps the dark funnel');
  assert.equal(spout('dust-devil').water, false, 'dust devil keeps the dark funnel');
  assert.deepEqual(shapesOf({ funnel: { c: 'not a colour' }, shapes: [{ s: 'rift' }] }), [], 'bad colours draw nothing');
  // Every built-in weather's recipe: any shape the map can show is planned.
  for (const id of Object.keys(L.PRESET_EFFECT)) {
    const R = recipe(id);
    const want = (R.funnel ? 1 : 0) + R.shapes.filter((x) => ['leviathan', 'rift', 'eruption', ...Object.values(WONDERS)].includes(x.s)).length + R.fire.length + R.aurora.length;
    assert.equal(edgePlan(R, null, 'high').shapes.length, want, id);
  }
});

test('shapes draw without error, keep off the sidebar, and are gone when the weather is', () => {
  globalThis.OffscreenCanvas ??= class { constructor() {} getContext() { return { createRadialGradient: () => ({ addColorStop() {} }), fillRect() {} }; } };
  const W = 1600;
  const H = 900;
  const ids = ['tornado', 'waterspout', 'dust-devil', 'leviathans', 'sky-rift', 'eruption', 'meteor-shower', 'luminous-sky', ...Object.keys(WONDERS)];
  for (const id of ids) {
    const P = preparePlan(edgePlan(recipe(id), null, 'high'), W, H);
    let calls = 0;
    const { g } = recorder(W, H);
    g.fill = () => { calls++; };
    g.fillRect = () => { calls++; };
    g.stroke = () => { calls++; };
    g.drawImage = () => { calls++; };
    for (const t of [0.4, 3.3, 9.1, 30]) drawShapes(g, P.shapes, t, W, H, 1, null);
    assert.ok(calls > 0, `${id} draws`);
    calls = 0;
    drawShapes(g, P.shapes, 9.1, W, H, 0, null);
    assert.equal(calls, 0, `${id} draws nothing once gone`);
  }
  for (const seed of [7919, 15838, 23757]) {
    for (const [x] of riftPath(seed, W, H)) assert.ok(x < W * 0.7, 'a rift sits clear of the sidebar');
  }
  assert.equal(hash(5, 9), hash(5, 9), 'a moment draws the same twice');
});

test('a funnel\'s eye stays in the edge band at every reach, clear of the sidebar, over its whole wander', () => {
  const W = 1920;
  const H = 1080;
  for (const id of ['tornado', 'waterspout', 'dust-devil', 'custom-a', 'custom-b']) {
    const plan = edgePlan(recipe(id.startsWith('custom') ? 'tornado' : id), { preset_id: id }, 'high');
    const [s] = preparePlan(plan, W, H).shapes;
    for (let t = 0; t < 150; t += 2.5) {
      const [x, y] = funnelCentre(s, t, W, H);
      assert.ok(edgeDistance(x, y, W, H) > REACH.thin + 0.12, `${id} at ${t}s: eye too near the clear middle`);
      assert.ok(x > 0 && x < W * 0.6 && y > 0 && y < H, `${id} at ${t}s: eye off the open view`);
    }
  }
  const sides = new Set(['tornado', 'waterspout', 'dust-devil', 'sky-rift', 'eruption'].map((id) => preparePlan(edgePlan(recipe(id), { preset_id: id }, 'high'), W, H).shapes[0].seed));
  assert.equal(sides.size, 5, 'each weather seeds its own place');
});

test('funnels, the rift and the aurora draw their painted pictures once loaded, and in code until then', () => {
  const W = 1600;
  const H = 900;
  for (const [id, name] of [['tornado', 'vortex'], ['waterspout', 'vortex'], ['dust-devil', 'vortex'], ['sky-rift', 'rift'], ['luminous-sky', 'aurora']]) {
    for (const quality of ['high', 'low']) {
      const P = preparePlan(edgePlan(recipe(id), null, quality), W, H);
      const asked = [];
      const pic = { width: 1024, height: 512 };
      const art = (n, rgb) => { asked.push(n); assert.equal(rgb.length, 3, 'tinted one colour'); return pic; };
      const drawn = [];
      const { g } = recorder(W, H);
      g.drawImage = (img) => { drawn.push(img); };
      drawShapes(g, P.shapes, 4.2, W, H, 1, null, art);
      assert.ok(asked.includes(name), `${id} (${quality}) asks for ${name}`);
      assert.ok(drawn.includes(pic), `${id} (${quality}) draws the picture`);
      drawn.length = 0;
      drawShapes(g, P.shapes, 4.2, W, H, 0, null, art);
      assert.equal(drawn.length, 0, `${id} draws no picture once gone`);
    }
  }
});

test('the painted pictures ship with the module, one per name the shapes ask for', async () => {
  const { existsSync } = await import('node:fs');
  const src = readFileSync(join(ROOT, 'scripts/_edge-weather-draw.mjs'), 'utf8');
  const names = [...src.match(/SHAPE_ART = \{([^}]*)\}/)[1].matchAll(/'([a-z-]+)'/g)].map((m) => m[1]);
  assert.deepEqual(names.sort(), ['aurora', 'rift', 'vortex']);
  for (const n of names) assert.ok(existsSync(join(ROOT, `assets/weather/${n}.webp`)), `assets/weather/${n}.webp`);
});

test('a funnel along the bottom keeps clear of the players list in the bottom-left corner', () => {
  const W = 1920;
  const H = 1080;
  let bottoms = 0;
  for (let salt = 0; salt < 60; salt++) {
    const s = { seed: 7919 + salt * 101 };
    for (let t = 0; t < 150; t += 5) {
      const [x, y] = funnelCentre(s, t, W, H);
      if (y > H * 0.5) bottoms++;
      assert.ok(!(x < W * 0.2 && y > H * 0.75), `seed ${s.seed} at ${t}s sits under the players list`);
    }
  }
  assert.ok(bottoms > 0, 'some funnels run along the bottom');
});
