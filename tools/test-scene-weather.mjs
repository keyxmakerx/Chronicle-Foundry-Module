/**
 * Which weather a scene shows: the party's by default, a pinned place, or
 * none; and players get the party's weather only from a Chronicle that
 * echoes the players' audience.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const settings = new Map();
globalThis.foundry = { applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: (c) => c, DialogV2: class {} } } };
globalThis.game = {
  user: { id: 'gm', isGM: true },
  users: { activeGM: { id: 'gm' } },
  scenes: [],
  settings: { get: (_m, k) => settings.get(k), set: async (_m, k, v) => { settings.set(k, v); } },
};
globalThis.Hooks = { callAll() {}, on() {} };
const { SceneWeather, sceneReading, sourceOf } = await import('../scripts/scene-weather.mjs');

const scene = (id, flags = {}) => ({ id, getFlag: (_s, k) => flags[k] });
const rain = { preset_id: 'rain', preset_label: 'Rain', zone_id: 'secret-zone', description: 'GM notes' };

test('a scene with nothing set follows the party; a pin or off overrides it', () => {
  assert.equal(sourceOf(scene('a')).mode, 'party');
  assert.deepEqual(sourceOf(scene('b', { weatherPlace: 'p1' })), { mode: 'place', place: 'p1' });
  assert.equal(sourceOf(scene('c', { weatherPlace: 'p1', weatherOff: true })).mode, 'off');
});

test('players get the party\'s weather only with the echo, cut to what the edge draws', async () => {
  const sw = new SceneWeather();
  sw._api = { get: async () => ({ ...rain, audience: 'players' }) };
  assert.deepEqual(await sw._readParty(), { r: { preset_id: 'rain', preset_label: 'Rain' } });
  sw._api = { get: async () => ({ ...rain }) };
  assert.deepEqual(await sw._readParty(), { r: null }, 'an older Chronicle answered with the key\'s own view');
  assert.equal(sw.gmReading('any', { mode: 'party' }).preset_id, 'rain', 'the GM still sees it');
  sw._api = { get: async () => ({ audience: 'players' }) };
  assert.deepEqual(await sw._readParty(), { r: null }, 'no weather today');
  sw._api = { get: async () => { throw Object.assign(new Error('gone'), { status: 404 }); }, dropLastErrorLogEntry() { this.dropped = true; } };
  assert.equal(await sw._readParty(), null, 'a failed read keeps the last answer');
  assert.equal(sw._api.dropped, true);
});

test('each client reads the scene\'s own source; off shows nothing', () => {
  settings.set('partyWeather', { r: { preset_id: 'snow' } });
  settings.set('sceneWeather', { b: { place: 'p1', r: { preset_id: 'fog' } }, d: { place: 'old', r: { preset_id: 'hail' } } });
  game.user.isGM = false;
  assert.equal(sceneReading(scene('a'), null).preset_id, 'snow');
  assert.equal(sceneReading(scene('b', { weatherPlace: 'p1' }), null).preset_id, 'fog');
  assert.equal(sceneReading(scene('d', { weatherPlace: 'p2' }), null), null, 'a saved answer for an older pin is not shown');
  assert.equal(sceneReading(scene('c', { weatherOff: true }), null), null);
  game.user.isGM = true;
});
