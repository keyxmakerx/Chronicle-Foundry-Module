/**
 * The weather window's words and small picture (scripts/_weather-window-draw.mjs).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawWindow, ringColour, windWords } from '../scripts/_weather-window-draw.mjs';
import { BADGE_PX, badgeSpot, clampSpot, saysRight, windowPlace, SAY_ROOM } from '../scripts/_weather-window-place.mjs';
import { fanSpot } from '../scripts/_widget-rail.mjs';

function recorder() {
  const calls = { strokes: 0, fills: 0, marks: 0, sweeps: 0 };
  const grad = () => ({ addColorStop() {} });
  const g = {
    setTransform() {}, clearRect() {}, fillRect() {}, beginPath() {}, arc() {}, lineTo() {},
    moveTo() { calls.marks++; }, stroke() { calls.strokes++; }, fill() { calls.fills++; }, quadraticCurveTo() {}, bezierCurveTo() {},
    drawImage() { calls.images = (calls.images || 0) + 1; }, set filter(_v) {}, set globalCompositeOperation(v) { calls.cut = calls.cut || v === 'destination-out'; },
    createRadialGradient: grad, createLinearGradient() { calls.sweeps++; return grad(); },
    set strokeStyle(_v) {}, set fillStyle(_v) {}, set lineWidth(_v) {}, set globalAlpha(_v) {}, set lineCap(_v) {}, set lineJoin(_v) {},
  };
  return { g, calls };
}

const rainPlan = { tint: { rgb: [80, 90, 110], a: 0.3 }, drift: 0.2, wind: { x: 1, y: 0 }, rain: [{ n: 400, v: 900, len: 20, w: 1, a: 0.4, rgb: [200, 210, 230] }], sand: [], snow: null, hail: null, fog: [], motes: [] };

test('wind is named by strength and the point it blows from, and calm air is not named', () => {
  assert.equal(windWords(null), null);
  assert.equal(windWords({ wind: { speed_kph: 3, direction_degrees: 90 } }), null);
  assert.deepEqual(windWords({ wind: { speed_kph: 12, direction_degrees: 0 } }), { strength: 'breeze', from: 'N' });
  assert.deepEqual(windWords({ wind: { speed_kph: 30, direction_degrees: 225 } }), { strength: 'wind', from: 'SW' });
  assert.deepEqual(windWords({ wind: { speed_kph: 55, direction_degrees: 270 } }), { strength: 'gale', from: 'W' });
  assert.deepEqual(windWords({ wind: { speed_kph: 55, direction_degrees: -10 } }), { strength: 'gale', from: 'N' });
  assert.deepEqual(windWords({ wind: { speed_kph: 55 } }), { strength: 'gale', from: null });
});

test('the ring takes the weather\'s own colour, else a lighter tint, never anything unsafe', () => {
  assert.equal(ringColour({ color: '#d9b27a' }, null), '#d9b27a');
  assert.equal(ringColour({ color: 'red;background:url(x)' }, null), '#9fc3ff');
  assert.match(ringColour({}, rainPlan), /^rgb\(\d+,\d+,\d+\)$/);
  assert.equal(ringColour(null, null), '#9fc3ff');
});

test('the window draws the weather in it, and a sky alone when there is none to draw', () => {
  const empty = recorder();
  drawWindow(empty.g, null, 1, 128);
  assert.equal(empty.calls.marks, 0);
  const rain = recorder();
  drawWindow(rain.g, rainPlan, 1, 128);
  assert.ok(rain.calls.marks > 10 && rain.calls.marks <= 40, 'a few dozen drops, not the edge\'s hundreds');
  const snow = recorder();
  drawWindow(snow.g, { ...rainPlan, rain: [], snow: { n: 300 } }, 1, 128);
  assert.ok(snow.calls.fills > 0 && snow.calls.marks > 10);
  const sand = recorder();
  drawWindow(sand.g, { ...rainPlan, rain: [], sand: [{ n: 200, v: 600, len: 60, w: 1.5, a: 0.4, rgb: [217, 178, 122] }] }, 1, 128);
  assert.ok(sand.calls.marks > 10);
});

test('the change sweeps through once and is gone', () => {
  const base = recorder();
  drawWindow(base.g, rainPlan, 1, 128);
  const during = recorder();
  drawWindow(during.g, rainPlan, 1, 128, { sweep: 0.4 });
  const after = recorder();
  drawWindow(after.g, rainPlan, 1, 128, { sweep: 1 });
  assert.equal(during.calls.sweeps, base.calls.sweeps + 1);
  assert.equal(after.calls.sweeps, base.calls.sweeps);
});

const fogPlan = { tint: { rgb: [181, 186, 190], a: 0.27 }, drift: 0, wind: { x: 1, y: 0 }, sand: [], snow: null, hail: null, motes: [],
  rain: [{ n: 53, v: 900, len: 20, w: 1, a: 0.28, rgb: [200, 210, 230] }],
  fog: [{ n: 4, rgb: [215, 220, 226], a: 0.43, r: 230, v: 28, kind: 'fog' }] };

test('fog mists the glass over woods, drops the lone drizzle tick, and cuts a wiped streak when it has a spare canvas', () => {
  const plain = recorder();
  drawWindow(plain.g, fogPlan, 1, 128);
  assert.ok(!plain.calls.strokes || plain.calls.strokes <= 1, 'no drizzle lines, only the drips running down');
  assert.ok(plain.calls.fills >= 6, 'woods, beads and drips are drawn');
  assert.equal(plain.calls.images || 0, 0, 'without a spare canvas the glass is misted whole');
  const spare = recorder();
  const scratch = { width: 0, height: 0, getContext: () => spare.g };
  const withCut = recorder();
  drawWindow(withCut.g, fogPlan, 1, 128, { scratch });
  assert.equal(withCut.calls.images, 1);
  assert.ok(spare.calls.cut, 'the streak is cut out of the mist');
  assert.equal(scratch.width, 128);
});

test('dusty or smoky banks keep their own drawing; only real fog mists the glass', () => {
  const dust = recorder();
  const scratch = { width: 0, height: 0, getContext: () => recorder().g };
  drawWindow(dust.g, { ...fogPlan, fog: [{ ...fogPlan.fog[0], kind: 'air', rgb: [217, 178, 122] }] }, 1, 128, { scratch });
  assert.equal(dust.calls.images || 0, 0);
});

test('a still picture of fog is the same every time, for Calm and Off motion', () => {
  const a = recorder(); const b = recorder();
  drawWindow(a.g, fogPlan, 0, 128); drawWindow(b.g, fogPlan, 0, 128);
  assert.deepEqual(a.calls, b.calls);
});

const VIEW = { width: 1600, height: 900 };
const box = (left, top, w, h) => ({ left, top, width: w, height: h, right: left + w, bottom: top + h });

test('the badge sits on the timepiece rim, on the side its fan of buttons does not use', () => {
  for (const fit of [box(1370, 12, 116, 116), box(20, 700, 116, 116), box(700, 400, 116, 116), box(40, 20, 90, 150)]) {
    const at = badgeSpot(fit, VIEW, 4);
    const cx = at.x + BADGE_PX / 2; const cy = at.y + BADGE_PX / 2;
    const mx = fit.left + fit.width / 2; const my = fit.top + fit.height / 2;
    // on the rim: inside the shape's box, near its edge
    assert.ok(cx > fit.left && cx < fit.right && cy > fit.top && cy < fit.bottom, JSON.stringify({ fit, at }));
    assert.ok(Math.hypot((cx - mx) / (fit.width / 2), (cy - my) / (fit.height / 2)) > 0.7, 'on the rim, not the middle');
    // clear of every fan button (26px, centred on its point)
    const fan = fanSpot(fit, VIEW, 4);
    for (const p of fan.points) {
      const bx = fit.left + fan.x + p.dx; const by = fit.top + fan.y + p.dy;
      assert.ok(Math.hypot(bx - cx, by - cy) > BADGE_PX / 2 + 13, `badge clear of the fan at ${JSON.stringify(fit)}`);
    }
  }
});

test('on a shrunk globe the badge sits just outside it, not over it', () => {
  const fit = box(1500, 20, 44, 44);
  const at = badgeSpot(fit, VIEW, 3);
  const cx = at.x + BADGE_PX / 2; const cy = at.y + BADGE_PX / 2;
  assert.ok(Math.hypot(cx - 1522, cy - 42) > 22, 'centre outside the small globe');
});

test('a saved spot stays on screen when the browser gets smaller, and a broken one is no spot', () => {
  assert.deepEqual(clampSpot({ x: 1500, y: 800 }, { width: 84, height: 64 }, { width: 800, height: 500 }), { x: 716, y: 436 });
  assert.deepEqual(clampSpot({ x: -40, y: -5 }, { width: 84, height: 64 }, VIEW), { x: 0, y: 0 });
  assert.deepEqual(windowPlace(null), { x: null, y: null, mini: false, locked: false });
  assert.deepEqual(windowPlace({ x: 'a', y: 3, mini: 'yes' }), { x: null, y: null, mini: false, locked: false });
  assert.deepEqual(windowPlace({ x: 10, y: 20, mini: true, locked: true }), { x: 10, y: 20, mini: true, locked: true });
});

test('the name speaks up on the left, away from the fan, unless there is no room for it there', () => {
  assert.equal(saysRight(box(900, 8, 84, 64)), false);
  assert.equal(saysRight(box(SAY_ROOM - 1, 8, 84, 64)), true);
});
