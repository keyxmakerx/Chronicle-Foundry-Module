#!/usr/bin/env node
/**
 * Pins the widget control rail: the side it comes out of (scripts/_widget-rail.mjs)
 * and the wiring that puts one lock, shrink and × on every widget on the table.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FAN_REACH, fanSpot } from '../scripts/_widget-rail.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const VP = { width: 1280, height: 720 };
const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
const onScreen = (b, f) => f.points.every((p) => {
  const x = b.left + f.x + p.dx; const y = b.top + f.y + p.dy;
  return x >= 13 && y >= 13 && x <= VP.width - 13 && y <= VP.height - 13;
});

test('a long widget keeps its right end while there is room, even with more room on the left', () => {
  const f = fanSpot(box(900, 10, 300, 26), VP, 3);
  assert.ok(f.points[0].dx > 0);
});

test('a long widget at the top fans off its open end, from right to down', () => {
  const b = box(470, 10, 190, 26);
  const f = fanSpot(b, VP, 3);
  assert.deepEqual([f.x, f.y], [177, 13], 'the right end cap');
  const r = 13 + FAN_REACH;
  assert.deepEqual(f.points, [{ dx: r, dy: 0 }, { dx: 25, dy: 25 }, { dx: 0, dy: r }]);
  assert.ok(onScreen(b, f));
});

test('against the right edge the fan comes off the left end instead', () => {
  const b = box(1100, 10, 178, 26);
  const f = fanSpot(b, VP, 3);
  assert.equal(f.x, 13);
  assert.ok(f.points[0].dx < 0, 'first button points left');
  assert.ok(onScreen(b, f));
});

test('a widget low on the screen fans upward', () => {
  const b = box(330, 640, 300, 42);
  const f = fanSpot(b, VP, 3);
  assert.ok(f.points[2].dy < 0);
  assert.ok(onScreen(b, f));
});

test('a round widget fans round its middle toward the open corner', () => {
  const globe = box(1150, 16, 104, 104);
  const g = fanSpot(globe, VP, 3);
  assert.deepEqual([g.x, g.y], [52, 52]);
  assert.ok(g.points[0].dx < 0 && g.points[2].dy > 0, 'left, then down');
  assert.ok(onScreen(globe, g));
  const jot = box(1230, 670, 38, 38);
  const j = fanSpot(jot, VP, 2);
  assert.ok(j.points[0].dx < 0 && j.points[1].dy < 0, 'left, then up');
  assert.ok(onScreen(jot, j));
});

test('every widget on the table draws the shared rail, with a lock and a ×', () => {
  for (const file of ['scripts/calendar-bar.mjs', 'scripts/sky-clock.mjs', 'scripts/tracker-ribbon.mjs', 'scripts/player-notebook.mjs']) {
    const src = read(file);
    assert.match(src, /railHtml\(/, `${file} draws the rail`);
    assert.match(src, /armRail\(/, `${file} arms the rail`);
  }
  const rail = read('scripts/widget-rail.mjs');
  assert.match(rail, /fa-lock/);
  assert.match(rail, /fa-xmark/);
  assert.match(rail, /role="toolbar"/);
});

test('the drawer no longer floats loose × marks over the table', () => {
  assert.doesNotMatch(read('scripts/widget-drawer.mjs'), /cs-wd-x|followBadges/);
  assert.doesNotMatch(read('styles/play-tools.css'), /\.cs-wd-x/);
});

test('the fan shows on hover, keyboard focus and a tap, and Calm or Off take its travel away', () => {
  const css = read('styles/play-tools.css');
  assert.match(css, /\.cs-rail-host:hover > \.cs-rail \.cs-rail-btn,\s*\.cs-rail-host:focus-within > \.cs-rail \.cs-rail-btn,\s*\.cs-rail-host\.cs-rail-on > \.cs-rail \.cs-rail-btn/);
  assert.match(css, /html\[data-cs-motion="calm"\] \.cs-rail-host > \.cs-rail \.cs-rail-btn \{ transform: translate\(var\(--cs-fan-x/);
  assert.match(css, /html\[data-cs-motion="off"\]/);
  assert.match(read('scripts/widget-rail.mjs'), /pointerType === 'mouse'/, 'a touch tap shows the fan');
});

test('a long widget with four buttons spreads them so none overlap', () => {
  const f = fanSpot(box(470, 10, 190, 26), VP, 4);
  for (let n = 1; n < f.points.length; n++) {
    const a = f.points[n - 1]; const b = f.points[n];
    assert.ok(Math.hypot(a.dx - b.dx, a.dy - b.dy) >= 26, `buttons ${n - 1} and ${n} overlap`);
  }
});

test('a tall widget gets an oval fan that hugs its sides, not a circle as wide as it is tall', () => {
  const glass = box(600, 100, 70, 140);
  const s = fanSpot(glass, VP, 4);
  assert.equal(Math.abs(s.points[0].dx), 35 + FAN_REACH, 'the first button sits just past the side');
  assert.equal(Math.abs(s.points[3].dy), 70 + FAN_REACH, 'the last sits just past the end');
  assert.ok(onScreen(glass, s));
});

test('a widget can mark the shape its fan hugs, inside a larger element', () => {
  const src = read('scripts/widget-rail.mjs');
  assert.match(src, /host\.querySelector\('\[data-rail-fit\]'\)/);
  assert.match(src, /const x = fit\.left - box\.left \+ spot\.x;/);
  assert.match(read('scripts/calendar-bar.mjs'), /<img class="ccal-hg-frame ccal-hg-back" data-rail-fit /);
});
