#!/usr/bin/env node
/**
 * The hourglass calendar look: the sand's arithmetic, the day an hour falls
 * in, the steps the glass takes to a new hour (one turn per midnight, never
 * a pour backwards across one), today's moments, and the wiring in the
 * calendar that picks the look and falls back when 3D can't draw. The
 * vendored three.js is compared with Chronicle's in test-dice-mat.mjs.
 *
 * Run: node --test tools/test-hourglass.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BULB_VOLUME, L, SAND, absoluteHour, coneZ, daySpan, fraction, hoursPerDay, momentsOf, pilePeak, pileVolume,
  planSteps, rAt, stepMs, topSurface, volNeckTo, MAX_MOMENTS, THREE_FILE,
} from '../scripts/_hourglass.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const near = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

const CAL = { hours_per_day: 24, minutes_per_hour: 60, months: [{ name: 'A', days: 30 }, { name: 'B', days: 30 }] };

test('the glass narrows to its neck and the sand fits in one bulb', () => {
  assert.ok(rAt(0) < rAt(0.5 * L));
  near(rAt(0.7), rAt(-0.7), 1e-12);
  assert.ok(SAND < BULB_VOLUME && SAND > BULB_VOLUME / 2);
});

test('the volume solvers give back the volume asked for', () => {
  for (const v of [0.05, SAND / 2, SAND]) {
    near(volNeckTo(topSurface(v)), v, 2e-3);
    near(pileVolume(pilePeak(v)), v, 2e-3);
  }
  assert.ok(pilePeak(SAND) > pilePeak(SAND / 2), 'more sand, a higher pile');
  assert.ok(coneZ(0, 0.3) < 0, 'the pile slopes down from its peak');
});

test('absolute hours count whole days, so midnight is a multiple of the day', () => {
  const a = absoluteHour(CAL, { year: 0, month: 1, day: 1, hour: 0, minute: 0 });
  assert.equal(a, 0);
  assert.equal(absoluteHour(CAL, { year: 0, month: 2, day: 1, hour: 6, minute: 30 }), 30 * 24 + 6.5);
  assert.equal(absoluteHour(CAL, { year: 1, month: 1, day: 1, hour: 0 }), 60 * 24);
  const odd = { ...CAL, hours_per_day: 20, minutes_per_hour: 100 };
  assert.equal(absoluteHour(odd, { year: 0, month: 1, day: 2, hour: 5, minute: 50 }), 25.5);
  assert.equal(hoursPerDay({}), 24);
  assert.equal(hoursPerDay({ hours_per_day: 0 }), 24);
});

test('a day runs from one midnight to the next', () => {
  assert.deepEqual(daySpan(30.5, 24), [24, 48]);
  assert.deepEqual(daySpan(48, 24), [48, 72]);
  near(fraction(36, [24, 48]), 0.5);
  assert.equal(fraction(99, [24, 48]), 1);
});

test('an hour forward is one pour', () => {
  assert.deepEqual(planSteps(30, 31, 24), { steps: [{ from: 30, to: 31 }], snap: false });
});

test('past midnight the sand runs out, the glass turns, and the new day pours', () => {
  const { steps } = planSteps(46, 50, 24);
  assert.deepEqual(steps, [{ from: 46, to: 48 }, { turn: true, next: [48, 72] }, { from: 48, to: 50 }]);
});

test('a jump of days still turns only once, into the last day', () => {
  const { steps } = planSteps(30, 24 * 5 + 3, 24);
  assert.equal(steps.filter((s) => s.turn).length, 1);
  assert.deepEqual(steps.at(-1), { from: 120, to: 123 });
});

test('landing exactly on midnight turns and pours nothing more', () => {
  assert.deepEqual(planSteps(40, 48, 24).steps, [{ from: 40, to: 48 }, { turn: true, next: [48, 72] }]);
});

test('back within the day the sand rises; back into another day it snaps', () => {
  assert.deepEqual(planSteps(40, 30, 24), { steps: [{ from: 40, to: 30, back: true }], snap: false });
  assert.deepEqual(planSteps(30, 10, 24), { steps: [], snap: true });
});

test('pours are quick for an hour and capped for a day', () => {
  assert.equal(stepMs(1), 960);
  assert.equal(stepMs(100), 2600);
  assert.equal(stepMs(0), 800);
});

test('today\'s timed events become stones; all-day ones and other days do not', () => {
  const view = {
    calendar: CAL,
    date: { year: 0, month: 1, day: 2, hour: 15, minute: 0 },
    events: [
      { year: 0, month: 1, day: 2, start_hour: 7, start_minute: 12, name: 'Left Waterdeep', color: '#7fd0ff' },
      { year: 0, month: 1, day: 2, all_day: true, name: 'Festival' },
      { year: 0, month: 1, day: 3, start_hour: 9, name: 'Tomorrow' },
      { year: 0, month: 1, day: 2, start_hour: 11, start_minute: 30, name: 'Ambush', color: 'red;}' },
      { year: 0, month: 1, day: 2, start_hour: null, name: 'Untimed' },
    ],
  };
  const m = momentsOf(view);
  assert.deepEqual(m.map((x) => x.name), ['Left Waterdeep', 'Ambush']);
  assert.equal(m[0].hour, 24 + 7.2);
  assert.equal(m[0].color, '#7fd0ff');
  assert.match(m[1].color, /^#[0-9a-f]{6}$/, 'a bad colour is replaced, never passed to the scene');
  const many = { ...view, events: Array.from({ length: 20 }, (_, i) => ({ year: 0, month: 1, day: 2, start_hour: i % 24, name: `E${i}` })) };
  assert.equal(momentsOf(many).length, MAX_MOMENTS);
  assert.deepEqual(momentsOf({}), []);
});

test('the look is offered, and a shrunk hourglass becomes the small globe', () => {
  const settings = read('scripts/settings.mjs');
  assert.match(settings, /hourglass: game\.i18n\.localize\('CHRONICLE\.Settings\.CalendarLook\.Hourglass'\)/);
  const lang = JSON.parse(read('lang/en.json'));
  assert.ok(lang.CHRONICLE.Settings.CalendarLook.Hourglass);
  const bar = read('scripts/calendar-bar.mjs');
  assert.match(bar, /function showsGlobe\(place\) \{\s*return !!place\.mini \|\| look\(\) === 'globe';/);
});

test('when 3D cannot draw, the calendar falls back to the globe instead of an empty glass', () => {
  const bar = read('scripts/calendar-bar.mjs');
  assert.match(bar, /hourglassFailed/);
  assert.match(bar, /chosen === 'hourglass' && hourglassFailed \? 'globe' : chosen/);
});

test('the scene draws nothing it was not given: names stay out of the scene, colours are checked', () => {
  const src = read('scripts/hourglass.mjs');
  assert.doesNotMatch(src, /innerHTML/);
  assert.match(src, /momentsOf/);
});

test('three.js is loaded from the module\'s own copy, never from a server', () => {
  const src = read('scripts/hourglass.mjs');
  assert.match(src, /import\(new URL\(`\.\.\/vendor\/chronicle\/\$\{THREE_FILE\}`, import\.meta\.url\)\.href\)/);
  assert.ok(existsSync(join(ROOT, 'vendor', 'chronicle', THREE_FILE)));
});

test('every form of the calendar offers the look menu, and the hourglass opens its day panel', () => {
  const bar = read('scripts/calendar-bar.mjs');
  assert.equal((bar.match(/look: 'ccal-look'/g) || []).length, 2, 'the strip and the hourglass');
  assert.match(read('scripts/sky-clock.mjs'), /look: this\.o\.pickLook \? 'csc-look' : ''/);
  assert.match(bar, /if \(wid\?\.classList\.contains\('ccal-hourglass'\)\) \{ openInfo\(\); return; \}/);
  assert.match(read('scripts/settings.mjs'), /default: 'hourglass'/);
});

test('the hour marks sit where the flat sand surface stands at each eighth of the day', () => {
  // The upper bulb's surface for k eighths poured; each later mark is lower, as the sand falls past them.
  const ys = [1, 2, 3, 4, 5, 6, 7].map((k) => topSurface(SAND * (1 - k / 8)));
  for (let i = 1; i < ys.length; i++) assert.ok(ys[i] < ys[i - 1], 'marks run down the bulb in hour order');
  const src = read('scripts/hourglass.mjs');
  assert.match(src, /const ys = topSurface\(SAND \* \(1 - k \/ 8\)\);/);
  assert.match(src, /this\.topY = ys; this\.placeMarks\(\); this\.o\.onLevel\?\.\(\);/);
});

test('the time shows only on hover, hung off the sand line, with no browser tooltip', () => {
  const bar = read('scripts/calendar-bar.mjs');
  assert.match(bar, /open\.removeAttribute\('title'\);/);
  assert.match(bar, /const at = glass\.levelPx\?\.\(side\);/);
  assert.doesNotMatch(bar, /function hourglassTools[\s\S]{0,400}ccal-grip/, 'no grip row under the glass any more');
  const css = read('styles/chronicle-sync.css');
  assert.match(css, /\.ccal-hourglass:hover \.ccal-hg-tag, #chronicle-calendar-bar\.ccal-hourglass:focus-within \.ccal-hg-tag \{ opacity: 1; \}/);
});

test('only a GM who may change the time moves it with the wheel, one hour a notch', () => {
  const bar = read('scripts/calendar-bar.mjs');
  assert.match(bar, /if \(!v\?\.gm \|\| v\.readOnly \|\| !source\) return;/);
  assert.match(bar, /source\.step\('hour', ev\.deltaY > 0 \? 1 : -1\)/);
  assert.match(bar, /if \(stepping \|\| now - wheelAt < WHEEL_MS \|\| !ev\.deltaY\) return;/, 'one step at a time, throttled');
  assert.match(bar, /\.finally\(\(\) => \{ stepping = false; renderCalendarBar\(\); \}\)/);
  assert.match(bar, /canvas\.addEventListener\('wheel', onGlassWheel, \{ passive: false \}\);/);
});

test('the painted frame ships with the module and turns with the glass', () => {
  assert.ok(existsSync(join(ROOT, 'assets/hourglass/frame.webp')));
  assert.ok(existsSync(join(ROOT, 'assets/hourglass/frame-front.webp')), 'the layer that passes in front of the glass');
  const bar = read('scripts/calendar-bar.mjs');
  assert.match(bar, /<img class="ccal-hg-frame ccal-hg-back"[^>]*><canvas[^>]*><\/canvas><img class="ccal-hg-frame ccal-hg-front"/, 'back layer, glass, front layer');
  assert.match(bar, /new URL\('\.\.\/assets\/hourglass\/frame\.webp', import\.meta\.url\)/);
  assert.match(bar, /f\.style\.rotate = `\$\{-a\}rad`; continue;/);
  assert.match(bar, /const over = frameAngle > Math\.PI \/ 2 && a === 0;/, 'once over, the frame fades upright');
  assert.match(read('scripts/hourglass.mjs'), /this\.o\.onAngle\?\.\(ang\)/);
});

test('the fan stays out while the look menu it opened is open', () => {
  const bar = read('scripts/calendar-bar.mjs');
  assert.match(bar, /lookHost = anchor\.closest\('\.cs-rail-host'\);\s*lookHost\?\.classList\.add\('cs-rail-on'\);/);
  assert.match(bar, /function closeLookMenu\(\) \{\s*if \(!lookMenu\) return;\s*lookHost\?\.classList\.remove\('cs-rail-on'\);/);
});

test('a moment takes its kind\'s colour, and a called-off one says so', () => {
  const date = { year: 1, month: 1, day: 1 };
  const [m] = momentsOf({ calendar: CAL, date, events: [{ ...date, start_hour: 2, name: 'x', kind_color: '#abcdef', status: 'called_off' }] });
  assert.equal(m.color, '#abcdef');
  assert.equal(m.off, true);
});
