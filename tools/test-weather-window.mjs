/**
 * The weather window's words and small picture (scripts/_weather-window-draw.mjs).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawWindow, ringColour, windWords } from '../scripts/_weather-window-draw.mjs';

function recorder() {
  const calls = { strokes: 0, fills: 0, marks: 0, sweeps: 0 };
  const grad = () => ({ addColorStop() {} });
  const g = {
    setTransform() {}, clearRect() {}, fillRect() {}, beginPath() {}, arc() {}, lineTo() {},
    moveTo() { calls.marks++; }, stroke() { calls.strokes++; }, fill() { calls.fills++; }, quadraticCurveTo() {},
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
