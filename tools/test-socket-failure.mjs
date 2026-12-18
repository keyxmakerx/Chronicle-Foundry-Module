/**
 * The live-connection failure report: told once per failing streak, after a
 * few failed opens, naming the first HTTP step that failed or the socket
 * itself; and the out-of-date answers that stay out of the error log.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SocketFailureWatch, FAILS_BEFORE_REPORT, socketFailureStep } from '../scripts/_socket-failure.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('reports once, only after the threshold of failed opens', () => {
  const w = new SocketFailureWatch();
  const calls = [];
  for (let i = 0; i < FAILS_BEFORE_REPORT + 4; i++) calls.push(w.failedBeforeOpen());
  assert.equal(calls.filter(Boolean).length, 1);
  assert.equal(calls.indexOf(true), FAILS_BEFORE_REPORT - 1);
});

test('a successful open says whether a failure had been reported, and restarts the count', () => {
  const w = new SocketFailureWatch(2);
  assert.equal(w.opened(), false);
  w.failedBeforeOpen();
  assert.equal(w.opened(), false, 'one blip was never reported');
  w.failedBeforeOpen();
  assert.equal(w.failedBeforeOpen(), true);
  assert.equal(w.opened(), true);
  assert.equal(w.failedBeforeOpen(), false, 'a new streak counts from zero');
  assert.equal(w.failedBeforeOpen(), true);
});

test('reset forgets a streak without claiming the connection came back', () => {
  const w = new SocketFailureWatch(1);
  assert.equal(w.failedBeforeOpen(), true);
  w.reset();
  assert.equal(w.opened(), false);
});

test('names the first failed step, else the socket itself', () => {
  const ok = [{ icon: 'check', code: 'Reachable' }, { icon: 'check', code: 'AuthOk' }, { icon: 'check', code: 'CampaignOk' }];
  assert.equal(socketFailureStep(ok).code, 'SocketRefused');
  assert.equal(socketFailureStep([{ icon: 'check', code: 'Reachable' }, { icon: 'xmark', code: 'AuthFailed' }]).code, 'AuthFailed');
  assert.equal(socketFailureStep([{ icon: 'xmark', code: 'Unreachable', data: { url: 'x' } }]).data.url, 'x');
  assert.equal(socketFailureStep([...ok, { icon: 'warn', code: 'NoSystems' }]).code, 'SocketRefused', 'a warning is not the failure');
  assert.equal(socketFailureStep(null).code, 'SocketRefused');
});

test('every message the report can show exists', () => {
  const lang = JSON.parse(read('lang/en.json')).CHRONICLE;
  for (const k of ['Notice', 'SocketRefused', 'Back']) assert.equal(typeof lang.SocketFailure[k], 'string', k);
  assert.match(lang.SocketFailure.Notice, /\{reason\}/);
  const codes = ['Missing', 'Cors', 'Unreachable', 'AuthFailed', 'Forbidden', 'CampaignMissing', 'KeyLocked', 'WrongCampaign', 'NotChronicle', 'RateLimited', 'HttpError'];
  for (const c of codes) assert.equal(typeof lang.ConnectionTest[c], 'string', c);
  const src = read('scripts/_connection-test.mjs');
  for (const m of src.matchAll(/icon: 'xmark', code: '(\w+)'/g)) assert.ok(codes.includes(m[1]), `${m[1]} has no test here`);
});

test('the API client wires the watch into the socket open and close', () => {
  const src = read('scripts/api-client.mjs');
  assert.match(src, /this\._socketWatch\.opened\(\)/);
  assert.match(src, /!opened && this\._shouldConnect && this\._socketWatch\.failedBeforeOpen\(\)/);
  assert.match(src, /connect\(\) \{\s*this\._shouldConnect = true;\s*this\._socketWatch\.reset\(\);/);
});

test('an older Chronicle\'s 404s for holds and place weather stay out of the error log', () => {
  const hold = read('scripts/level-up-hold.mjs');
  assert.match(hold, /if \(!id \|\| absent\.has\(id\)\) return false;/, 'a hero answered 404 is not asked again');
  assert.match(hold, /dropLastErrorLogEntry\?\.\(\{ path: call\.path, status: 404 \}\)/);
  const weather = read('scripts/scene-weather.mjs');
  assert.match(weather, /dropLastErrorLogEntry\?\.\(\{ path, status: 404 \}\)/);
  assert.match(weather, /players\[scene\.id\] = \{ place: placeId, r: null \};\s*continue;/, 'no players read after a 404');
});
