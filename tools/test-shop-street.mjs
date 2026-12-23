#!/usr/bin/env node
/**
 * Chronicle's painted shops in Foundry: the check on a street before it is
 * drawn, what players are sent of a shop the GM shows, the calendar's hour
 * for the scene behind, and that every picture the vendored painters can ask
 * for is in vendor/chronicle/shop_art/.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import {
  outsideForPlayers, sanitizeStreet, shopSky, streetEndpoint, withPageLinks, SHOP_STREET_FILES,
} from '../scripts/_shop-street-data.mjs';
import { createChronicleShim } from '../scripts/_shop-room-data.mjs';
import { SHOP_ART } from './refresh-vendor.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const VENDOR = join(ROOT, 'vendor', 'chronicle');
const vendored = (f) => readFileSync(join(VENDOR, f), 'utf8');

const STREET = {
  open: true,
  truncated: false,
  shops: [
    { id: 's1', name: 'The Gilded Anvil', url: '/campaigns/c/entities/s1', townId: 't1', townName: 'Hollowdeep', front: { style: 'timber' } },
    { id: 'd1', name: 'Night Pedlar', url: '/x', townId: 't1', townName: 'Hollowdeep', front: { dealer: { figure: 'pedlar', when: 'night', by: 's1' } } },
  ],
  looks: { t1: { place: 'city', weather: 'rain', hour: 'dusk', follow: false }, t9: { place: 'far' } },
};

test('a street keeps only what the widget draws', () => {
  const v = sanitizeStreet(STREET);
  assert.deepEqual(v.shops.map((s) => s.id), ['s1', 'd1']);
  assert.ok(v.shops.every((s) => s.url === ''), 'an address comes from this client, never from the message');
  assert.deepEqual(Object.keys(v.looks), ['t1'], 'only the listed towns');
  assert.equal(sanitizeStreet(null), null);
  assert.equal(sanitizeStreet({ shops: 'no' }), null);
  assert.equal(sanitizeStreet({ shops: [] }), null);
  assert.deepEqual(sanitizeStreet({ shops: [] }, { allowEmpty: true }).shops, []);
});

test('a street with bad parts loses them and nothing else', () => {
  const v = sanitizeStreet({
    shops: [
      { id: '"><b>', name: 'No id' },
      { id: 'a', name: 'A', front: { words: 'x'.repeat(20000) } },
      { id: 'b', name: 'B', front: { dealer: { figure: '../x', when: 5, by: '<i>' } }, townId: '__proto__' },
      'junk',
    ],
    looks: { '': { place: 'city"', weather: 'rain', follow: true } },
  });
  assert.deepEqual(v.shops.map((s) => s.id), ['a', 'b']);
  assert.deepEqual(v.shops[0].front, {});
  assert.deepEqual(v.shops[1].front.dealer, { figure: 'pedlar', when: 'always' });
  assert.deepEqual(v.looks, { '': { follow: true, weather: 'rain' } });
  const many = sanitizeStreet({ shops: Array.from({ length: 600 }, (_, i) => ({ id: `s${i}`, name: 'S' })) });
  assert.equal(many.truncated, true, 'a cut list says so');
});

test('players are sent the shown shop\'s building and scene, and no town, neighbour or address', () => {
  const gm = sanitizeStreet(STREET);
  const out = outsideForPlayers(gm, 's1');
  assert.deepEqual(out.shops, [{ id: 's1', name: 'The Gilded Anvil', townId: '', townName: '', url: '', front: { style: 'timber' } }]);
  assert.deepEqual(out.looks, { '': { place: 'city', weather: 'rain', hour: 'dusk', follow: false } });
  assert.ok(!JSON.stringify(out).includes('Hollowdeep') && !JSON.stringify(out).includes('t1') && !JSON.stringify(out).includes('d1'));
  assert.deepEqual(outsideForPlayers(gm, 'd1').shops[0].front.dealer, { figure: 'pedlar', when: 'night' }, 'not the shop they stand beside');
  assert.equal(outsideForPlayers(gm, 'nope'), null);
  assert.equal(outsideForPlayers(null, 's1'), null);
});

test('a shop\'s page opens on Chronicle, and only over http', () => {
  const v = sanitizeStreet(STREET);
  assert.equal(withPageLinks(v, 'https://c.example.com/', 'camp').shops[0].url, 'https://c.example.com/campaigns/camp/entities/s1');
  assert.equal(withPageLinks(v, 'javascript:alert(1)', 'camp').shops[0].url, '');
});

test('the stand-in answers the address the widget asks for', async () => {
  const shim = createChronicleShim();
  assert.equal(shim.escapeHtml('<b>'), '&lt;b&gt;', 'the painters escape through it');
  shim.setStreet('c', 's1', { shops: [1] });
  shim.setStreet('c', '', { shops: [2] });
  assert.deepEqual(await (await shim.apiFetch(streetEndpoint('c', 's1'))).json(), { shops: [1] });
  assert.deepEqual(await (await shim.apiFetch(streetEndpoint('c'))).json(), { shops: [2] });
  assert.match(vendored('shop_street.js'), /base \+ '\/street' \+ \(one \? '\?shop=' \+ encodeURIComponent\(one\)/);
});

test('the hour comes from the sun of the module\'s own calendar', () => {
  const world = (alt) => ({ D2R: Math.PI / 180, hour24: () => 12, makeSkym: () => ({ sun: () => ({ alt: alt * Math.PI / 180 }) }) });
  const looks = { spec: (w) => ({ like: w.preset_id }) };
  const cal = { current_year: 3, current_month: 2, current_day: 1, weather: { preset_id: 'rain' } };
  assert.deepEqual(shopSky(cal, world(30), looks), { like: 'rain', hour: 'day', day: '3-2-1' });
  assert.equal(shopSky(cal, world(0), looks).hour, 'dusk');
  assert.equal(shopSky(cal, world(-30), looks).hour, 'night');
  assert.equal(shopSky({ ...cal, weather: null }, world(30), looks).like, '');
  assert.equal(shopSky(null, world(30), looks), null);
  assert.equal(shopSky(cal, undefined, looks), null);
});

test('the vendored painters keep the places this module sets its own pictures and calendar', () => {
  assert.match(vendored('shop_front_painted.js'), /ShopFrontPainted\.base \+/);
  assert.match(vendored('shop_room_live.js'), /return window\.ShopRoomLive\.base/);
  assert.match(vendored('shop_room_counter.js'), /ShopRoomCounter\.artBase \+/);
  assert.match(vendored('shop_street.js'), /ChronicleShopStreet\.skySource/);
  for (const f of ['shop_street.js', 'shop_street.css', 'shop_room_long.js']) {
    const fixed = vendored(f).match(/url\(\/static|'\/static\/img(?!\/shop\/front\/'\))/);
    assert.equal(fixed, null, `${f} asks this server for one of Chronicle's own addresses`);
  }
});

test('every painted shop picture is vendored, and every painter with it', () => {
  for (const [dir, names] of Object.entries(SHOP_ART)) {
    const there = readdirSync(join(VENDOR, 'shop_art', dir)).filter((f) => f.endsWith('.webp')).sort();
    assert.deepEqual(there, [...names].sort());
  }
  for (const f of SHOP_STREET_FILES) assert.ok(existsSync(join(VENDOR, f)), f);
});

test('with CHRONICLE_DIR, no painted shop picture of Chronicle\'s is left behind (needs CHRONICLE_DIR)', { skip: !process.env.CHRONICLE_DIR && 'CHRONICLE_DIR not set' }, () => {
  for (const [dir, names] of Object.entries(SHOP_ART)) {
    const src = join(resolve(process.env.CHRONICLE_DIR), 'static/img/shop', dir);
    assert.deepEqual(readdirSync(src).filter((f) => f.endsWith('.webp')).sort(), [...names].sort(), `static/img/shop/${dir}`);
  }
});
