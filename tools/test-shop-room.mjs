#!/usr/bin/env node
/**
 * The shop room window runs Chronicle's own shop_room widget, vendored under
 * vendor/chronicle/, against a stand-in for Chronicle's page globals. These
 * pin the stand-in's answers, the check on a "show this shop" socket message
 * (players draw only what passes it), the widget contract the stand-in relies
 * on, and that the vendored drawing engine still runs.
 *
 * With CHRONICLE_DIR pointing at a Chronicle checkout, the vendored files are
 * also compared byte for byte with Chronicle's, so a Chronicle change to the
 * room shows up here as a failure until the copy is refreshed.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import vm from 'node:vm';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const VENDOR = join(REPO_ROOT, 'vendor', 'chronicle');
const {
  createChronicleShim, createLiveRooms, describeSale, MAX_ROOM_REPLY_CHARS, roomPictureId, sanitizeShopBuyReply, sanitizeShopBuyRequest,
  sanitizeShopRoomMessage, shopEndpoints, SHOP_ROOM_FILES, SHOP_ROOM_MESSAGE,
} = await import('../scripts/_shop-room-data.mjs');

const { MAX_STREET_CHARS } = await import('../scripts/_shop-street-data.mjs');
const { SOURCES, targetOf } = await import('./refresh-vendor.mjs');

const API_URL = 'https://chronicle.example.com';
const CAMP = '11111111-2222-3333-4444-555555555555';
const SHOP = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

test('endpoints are the Chronicle shop page paths, so a generated room matches', () => {
  const ep = shopEndpoints(CAMP, SHOP);
  assert.equal(ep.room, `/campaigns/${CAMP}/armory/shops/${SHOP}/room`);
  assert.equal(ep.relations, `/campaigns/${CAMP}/entities/${SHOP}/relations`);
  // The widget derives its buying calls from the room endpoint.
  assert.equal(ep.buyers, ep.room.replace(/\/room$/, '/buyers'));
  assert.equal(ep.buy, ep.room.replace(/\/room$/, '/buy'));
});

test('shim answers the widget from the window data and refuses writes', async () => {
  const shim = createChronicleShim();
  const goods = [{ id: 7, relationType: 'sells', metadata: { price: 5 } }];
  shim.setShop(CAMP, SHOP, { layout: { v: 1 }, goods });
  const ep = shopEndpoints(CAMP, SHOP);

  const room = await shim.apiFetch(ep.room);
  assert.equal(room.ok, true);
  assert.deepEqual(await room.json(), { layout: { v: 1 } });
  assert.deepEqual(await (await shim.apiFetch(ep.relations)).json(), goods);

  const put = await shim.apiFetch(ep.room, { method: 'PUT', body: {} });
  assert.equal(put.ok, false);
  assert.equal(put.status, 405);
  assert.equal((await shim.apiFetch('/campaigns/x/armory/shops/y/room')).status, 404);

  shim.setShop(CAMP, SHOP, { goods: [] });
  assert.deepEqual(await (await shim.apiFetch(ep.room)).json(), { layout: null }, 'no saved room is null');

  shim.register('shop_room', { init() {} });
  assert.ok(shim.widgets.get('shop_room'));
});

test('shim hands buying to the window and serves fresh stock after a sale', async () => {
  const shim = createChronicleShim();
  const ep = shopEndpoints(CAMP, SHOP);
  shim.setShop(CAMP, SHOP, { goods: [{ id: 1 }] });
  assert.equal((await shim.apiFetch(ep.buyers)).status, 404, 'no buying without a handler, so no basket');

  const calls = [];
  shim.setShop(CAMP, SHOP, { goods: [{ id: 1 }] }, async (kind, body) => {
    calls.push([kind, body]);
    if (kind === 'buyers') return { status: 200, body: { canBuyNow: true, buyers: [] } };
    return { status: 200, body: { status: 'bought', spent: 3 }, goods: [{ id: 1, metadata: { stock: 0 } }] };
  });
  assert.deepEqual(await (await shim.apiFetch(ep.buyers)).json(), { canBuyNow: true, buyers: [] });
  const basket = { buyerEntityId: 'c1', items: [{ relationId: 1, quantity: 1 }] };
  const bought = await shim.apiFetch(ep.buy, { method: 'POST', body: basket });
  assert.equal(bought.ok, true);
  assert.deepEqual(calls, [['buyers', undefined], ['buy', basket]]);
  assert.deepEqual(await (await shim.apiFetch(ep.relations)).json(), [{ id: 1, metadata: { stock: 0 } }]);
  assert.equal((await shim.apiFetch(ep.buy)).ok, false, 'buy is POST only');

  shim.setShop(CAMP, SHOP, { goods: [] }, async () => ({ status: 409, body: { message: 'Buying opens when the GM opens downtime.' } }));
  const refused = await shim.apiFetch(ep.buy, { method: 'POST', body: basket });
  assert.equal(refused.ok, false);
  assert.equal((await refused.json()).message, 'Buying opens when the GM opens downtime.');
});

const JWK = { kty: 'EC', crv: 'P-256', x: 'xx', y: 'yy' };
const buyReq = (over = {}) => ({
  type: SHOP_ROOM_MESSAGE, action: 'buy', requestId: 'r1', shopId: SHOP, userId: 'p1', publicKey: JWK,
  body: { buyerEntityId: 'char-1', items: [{ relationId: '7', quantity: 2 }] }, ...over,
});

test('buy request: keeps only shop, character and goods with quantities', () => {
  const r = sanitizeShopBuyRequest(buyReq({ body: { buyerEntityId: 'char-1', items: [{ relationId: '7', quantity: 2, price: 0 }], actingUserId: 'gm' } }));
  assert.deepEqual(r, { action: 'buy', requestId: 'r1', shopId: SHOP, publicKey: JWK, body: { buyerEntityId: 'char-1', items: [{ relationId: 7, quantity: 2 }] } },
    'no price and no acting member travel from a player');
  assert.deepEqual(sanitizeShopBuyRequest(buyReq({ action: 'buyers', body: undefined })), { action: 'buyers', requestId: 'r1', shopId: SHOP, publicKey: JWK });
  assert.deepEqual(sanitizeShopBuyRequest(buyReq({ action: 'open', body: { anything: 1 } })), { action: 'open', requestId: 'r1', shopId: SHOP, publicKey: JWK },
    'a journal open carries nothing but the shop');
});

test('buy request: rejects malformed requests', () => {
  const items = (it) => buyReq({ body: { buyerEntityId: 'char-1', items: it } });
  const bad = [
    null, buyReq({ type: 'x' }), buyReq({ publicKey: undefined }), buyReq({ publicKey: { ...JWK, d: 'private' } }), buyReq({ action: 'refund' }), buyReq({ requestId: '' }), buyReq({ shopId: '../x' }),
    buyReq({ body: null }), buyReq({ body: { buyerEntityId: 'a b', items: [{ relationId: 1, quantity: 1 }] } }),
    items([]), items(Array.from({ length: 51 }, (_, i) => ({ relationId: i + 1, quantity: 1 }))),
    items([{ relationId: 0, quantity: 1 }]), items([{ relationId: 1.5, quantity: 1 }]),
    items([{ relationId: 1, quantity: 0 }]), items([{ relationId: 1, quantity: 100 }]), items(['x']),
  ];
  for (const m of bad) assert.equal(sanitizeShopBuyRequest(m), null, JSON.stringify(m)?.slice(0, 80));
});

test('buy reply (decrypted): passes a good answer, rejects a malformed one', () => {
  const ok = { type: SHOP_ROOM_MESSAGE, action: 'reply', requestId: 'r1', toUserId: 'p1', status: 200, body: { status: 'bought' }, goods: [{ id: 1 }, 'x'] };
  assert.deepEqual(sanitizeShopBuyReply(ok), { requestId: 'r1', toUserId: 'p1', status: 200, body: { status: 'bought' }, goods: [{ id: 1 }] });
  assert.equal(sanitizeShopBuyReply({ ...ok, goods: undefined }).goods, undefined);
  for (const over of [{ action: 'show' }, { requestId: '' }, { status: 99 }, { status: 'ok' }, { body: [] }, { body: null },
    { body: { x: 'y'.repeat(70 * 1024) } }, { goods: 'all' }]) {
    assert.equal(sanitizeShopBuyReply({ ...ok, ...over }), null, JSON.stringify(over).slice(0, 60));
  }
});

test('buy reply: a room answer may be larger, but only up to the street cap', () => {
  const ok = { type: SHOP_ROOM_MESSAGE, action: 'reply', requestId: 'r1', toUserId: 'p1', status: 200 };
  const room = { ...ok, body: { layout: { x: 'y'.repeat(200 * 1024) } } };
  assert.equal(sanitizeShopBuyReply(room), null, 'a buying answer keeps the small cap');
  assert.ok(sanitizeShopBuyReply(room, MAX_ROOM_REPLY_CHARS), 'a room answer fits the room cap');
  const huge = { ...ok, body: { x: 'y'.repeat(MAX_STREET_CHARS) } };
  assert.equal(sanitizeShopBuyReply(huge, Infinity), null, 'no caller can lift the last cap');
});

const SALE_STRINGS = JSON.parse(readFileSync(new URL('../lang/en.json', import.meta.url), 'utf8')).CHRONICLE.ShopRoom;
const format = (key, data) => SALE_STRINGS[key].replace(/\{(\w+)\}/g, (_, k) => data[k]);
const SALE_GOODS = [{ id: 7, targetEntityName: 'Rope' }, { id: 8, metadata: { custom_name: 'Lantern' } }];
const SALE_ITEMS = [{ relationId: 7, quantity: 2 }, { relationId: '8', quantity: 1 }];

test('sale line names the buyer, the goods and the cost', () => {
  const result = { status: 'bought', spent: 12, currency: 'gp', moneyLeft: 30 };
  assert.equal(describeSale({ who: 'Sam', character: 'Brin', shop: 'The Anvil', items: SALE_ITEMS, goods: SALE_GOODS, result, moneyKey: 'gp', format }),
    'Brin (Sam) bought 2× Rope, 1× Lantern at The Anvil for 12 gp. Brin has 30 gp left.');
  assert.equal(describeSale({ who: 'Brin', character: 'Brin', shop: 'S', items: [{ relationId: 9, quantity: 1 }], goods: SALE_GOODS, result: {}, format }),
    'Brin bought 1× item at S.');
});

test('sale line labels the money left from the sheet, not the listing coin', () => {
  const sale = (result, moneyKey) => describeSale({ who: 'Brin', character: 'Brin', shop: 'S', items: [{ relationId: 7, quantity: 1 }], goods: SALE_GOODS, result, moneyKey, format });
  const cases = [
    ['5e gp sheet, listing in silver', { status: 'bought', spent: 5, currency: 'sp', moneyLeft: 29.5 }, 'gp', 'Brin bought 1× Rope at S for 5 sp. Brin has 29.5 gp left.'],
    ['purse text wins', { status: 'bought', spent: 5, currency: 'sp', moneyLeft: 9.73, purseLeft: '9 gp 7 sp 3 cp' }, 'gp', 'Brin bought 1× Rope at S for 5 sp. Brin has 9 gp 7 sp 3 cp left.'],
    ['change is shown', { status: 'bought', spent: 5, currency: 'sp', moneyLeft: 9.73, purseLeft: '9 gp 7 sp 3 cp', change: '7 sp 3 cp' }, 'gp', 'Brin bought 1× Rope at S for 5 sp. Brin has 9 gp 7 sp 3 cp left. Change: 7 sp 3 cp.'],
    ['single non-gp field uses the charged coin', { status: 'bought', spent: 5, currency: 'sp', moneyLeft: 20 }, 'silver', 'Brin bought 1× Rope at S for 5 sp. Brin has 20 sp left.'],
    ['Draw Steel Wealth is not spent', { status: 'bought', moneyLeft: 3 }, 'wealth', 'Brin bought 1× Rope at S. Brin\'s Wealth stays at 3.'],
  ];
  for (const [name, result, moneyKey, want] of cases) assert.equal(sale(result, moneyKey), want, name);
});

const show = (over = {}) => ({
  type: SHOP_ROOM_MESSAGE, action: 'show', campaignId: CAMP, shopId: SHOP, name: 'The Gilded Anvil',
  image: `${API_URL}/media/abc`, layout: { v: 1 }, goods: [{ id: 1 }], userId: 'gm', ...over,
});

test('sanitize: a good show message passes', () => {
  const m = sanitizeShopRoomMessage(show(), API_URL);
  assert.equal(m.action, 'show');
  assert.equal(m.name, 'The Gilded Anvil');
  assert.equal(m.image, `${API_URL}/media/abc`);
  assert.deepEqual(m.goods, [{ id: 1 }]);
});

test('sanitize: hide needs only a shop id', () => {
  assert.deepEqual(sanitizeShopRoomMessage({ type: SHOP_ROOM_MESSAGE, action: 'hide', shopId: SHOP }, API_URL), { action: 'hide', shopId: SHOP });
});

test('sanitize: rejects malformed messages', () => {
  const bad = [
    null,
    'x',
    show({ type: 'map-viewer' }),
    show({ action: 'open' }),
    show({ shopId: '../etc' }),
    show({ campaignId: '' }),
    show({ layout: [1, 2] }),
    show({ layout: 'room' }),
    show({ layout: { big: 'x'.repeat(200 * 1024) } }),
    show({ goods: 'all' }),
    show({ goods: Array.from({ length: 501 }, (_, i) => ({ id: i })) }),
  ];
  for (const m of bad) assert.equal(sanitizeShopRoomMessage(m, API_URL), null, JSON.stringify(m)?.slice(0, 80));
});

test('sanitize: drops a picture from another host and non-object goods, caps the name', () => {
  const m = sanitizeShopRoomMessage(show({ image: 'https://evil.example.net/x.png', goods: [{ id: 1 }, 'x', null, [2]], name: 'n'.repeat(500) }), API_URL);
  assert.equal(m.image, '');
  assert.deepEqual(m.goods, [{ id: 1 }]);
  assert.equal(m.name.length, 200);
  assert.equal(sanitizeShopRoomMessage(show({ image: 'javascript:alert(1)' }), API_URL).image, '');
  assert.equal(sanitizeShopRoomMessage(show({ name: '' }), API_URL).name, 'Shop');
  assert.equal(sanitizeShopRoomMessage(show({ layout: null }), API_URL).layout, null);
});

const PIC = '0123abcd-0000-4000-8000-00000000beef';
const picLayout = { counter: { theme: { picture: { id: PIC.toUpperCase(), on: 'wall', fit: 'fill' } } } };

test('the owner\'s picture id comes from the saved counter theme, or nothing', () => {
  assert.equal(roomPictureId(picLayout), PIC);
  for (const l of [null, {}, { counter: {} }, { counter: { theme: { picture: { id: '../x' } } } }, { counter: { theme: { picture: 'x' } } }]) {
    assert.equal(roomPictureId(l), '', JSON.stringify(l));
  }
});

test('sanitize: keeps the GM\'s signed picture only for the layout\'s own picture on the Chronicle host', () => {
  const url = `${API_URL}/media/${PIC}?expires=1&sig=x`;
  assert.deepEqual(sanitizeShopRoomMessage(show({ layout: picLayout, picture: { id: PIC, url } }), API_URL).picture, { id: PIC, url });
  const dropped = [
    show({ layout: picLayout, picture: { id: PIC, url: `https://evil.example.net/media/${PIC}` } }),
    show({ layout: picLayout, picture: { id: PIC, url: 'javascript:alert(1)' } }),
    show({ layout: picLayout, picture: { id: '0123abcd-0000-4000-8000-00000000dead', url } }),
    show({ layout: { v: 1 }, picture: { id: PIC, url } }),
    show({ layout: picLayout, picture: 'x' }),
  ];
  for (const m of dropped) assert.equal(sanitizeShopRoomMessage(m, API_URL).picture, undefined, JSON.stringify(m.picture));
});

test('live rooms: an open room hears its own shop only, and stops when it says so', () => {
  const live = createLiveRooms();
  let a = 0, b = 0;
  assert.equal(live.notify(SHOP), false, 'no open room: the window redraws instead');
  const stopA = live.listen(CAMP, SHOP, () => { a++; });
  live.listen(CAMP, 'other-shop', () => { b++; });
  assert.equal(live.notify(SHOP), true);
  assert.deepEqual([a, b], [1, 0]);
  stopA();
  stopA();
  assert.equal(live.notify(SHOP), false);
  assert.equal(a, 1);
  assert.equal(typeof live.listen(CAMP, SHOP, null), 'function', 'a bad listener still gets a stop function');
  live.listen(CAMP, SHOP, () => { throw new Error('boom'); });
  const warn = console.warn; console.warn = () => {};
  try { assert.equal(live.notify(SHOP), true, 'one room failing never stops the others'); } finally { console.warn = warn; }
});

test('vendored widget reads the host hooks this module sets', () => {
  const room = readFileSync(join(VENDOR, 'shop_room.js'), 'utf8');
  const counter = readFileSync(join(VENDOR, 'shop_room_counter.js'), 'utf8');
  assert.match(room, /var host = window\.ShopRoom && window\.ShopRoom\.live;/);
  assert.match(room, /host\(cid, sid, onChange\)/);
  assert.match(counter, /window\.ShopRoomCounter && window\.ShopRoomCounter\.pictureSrc/);
  assert.match(counter, /typeof f === 'function' \? f\(id\)/);
});

// These live in Foundry application classes with no runtime here, so the
// lines that carry each rule are pinned in the source.
test('players get only the picture Chronicle cleared for them, on every way in', () => {
  const win = readFileSync(join(REPO_ROOT, 'scripts', 'shop-room-window.mjs'), 'utf8');
  const widget = readFileSync(join(REPO_ROOT, 'scripts', 'shop-widget.mjs'), 'utf8');
  // The table's link is the players audience; the GM's own link stays on this screen.
  assert.match(win, /pictures\.playersLink\(picId\)\]\);[\s\S]*?if \(forPlayers\) out\.picture = /);
  assert.match(win, /const seen = this\._api \? this\._ownPicture : this\._room\.picture;/);
  assert.doesNotMatch(win, /msg\.picture = this\._ownPicture/);
  // The journal door and Open shop answer carries it too.
  assert.match(widget, /const \{ layout, goods, image, picture \} = room\._room;[\s\S]*?if \(picture\) body\.picture = picture;/);
  // Show renews the link before sending, since links expire.
  assert.match(win, /if \(this\._shown\) await this\._freshenPicture\(\)[\s\S]*?this\._emit\(this\._shown \? 'show' : 'hide'\);/);
});

test('a show without a picture clears the one the room had, and the redraw key counts it', () => {
  const win = readFileSync(join(REPO_ROOT, 'scripts', 'shop-room-window.mjs'), 'utf8');
  assert.match(win, /else if \(this\._pictureId\) pictureUrls\.delete\(this\._pictureId\);\s*this\._pictureId = seen\?\.id \|\| '';/);
  assert.match(win, /JSON\.stringify\(\[[^\]]*this\._name, this\._pictureId, !!this\._room\.outside\]\)/);
});

test('a refused buy brings the shelves as they are now', () => {
  const win = readFileSync(join(REPO_ROOT, 'scripts', 'shop-room-window.mjs'), 'utf8');
  assert.match(win, /if \(kind === 'buy' && reply\.status >= 400 && reply\.status < 500\) \{\s*const goods = await this\._rereadGoods\(\);/);
  // The player's window takes them whatever the status.
  assert.match(win, /if \(kind === 'buy' && reply\.goods && this\._room\) this\._room\.goods = reply\.goods;/);
});

test('Chronicle\'s shop change message refreshes that shop\'s window', () => {
  const widget = readFileSync(join(REPO_ROOT, 'scripts', 'shop-widget.mjs'), 'utf8');
  const client = readFileSync(join(REPO_ROOT, 'scripts', 'api-client.mjs'), 'utf8');
  assert.match(widget, /msg\.type === 'shop\.changed'[\s\S]*?this\._openWindows\.get\(msg\.resourceId\)\?\.refresh\(\)/);
  assert.match(client, /'shop\.',/);
});

test('vendored widget keeps the contract the shim relies on', () => {
  const src = readFileSync(join(VENDOR, 'shop_room.js'), 'utf8');
  assert.match(src, /Chronicle\.register\('shop_room'/);
  assert.match(src, /Chronicle\.apiFetch\(ds\.roomEndpoint\)/);
  assert.match(src, /Chronicle\.apiFetch\(ds\.relationsEndpoint\)/);
  assert.match(src, /ds\.roomEndpoint \|\| ''\)\.split\('\/shops\/'\)/, 'room seed comes from the room endpoint');
  for (const key of ['shopName', 'shopImage', 'canArrange', 'campaignUrl']) assert.ok(src.includes(`ds.${key}`), key);
  // Buying calls are derived from the room endpoint and go through apiFetch.
  assert.match(src, /\(ds\.roomEndpoint \|\| ''\)\.replace\(\/\\\/room\$\/, '\/buyers'\)/);
  assert.match(src, /\(ds\.roomEndpoint \|\| ''\)\.replace\(\/\\\/room\$\/, '\/buy'\)/);
  assert.match(src, /Chronicle\.apiFetch\(buyersEndpoint\)/);
  assert.match(src, /Chronicle\.apiFetch\(buyEndpoint, \{ method: 'POST', body: \{ buyerEntityId: payer, items: items \}/);
  // Saving goes through apiFetch with PUT, which the shim refuses.
  assert.match(src, /Chronicle\.apiFetch\(ds\.roomEndpoint, \{ method: 'PUT'/);
});

test('vendored drawing engine runs and draws a room', () => {
  const sandbox = {};
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(join(VENDOR, 'shop_room_icons.js'), 'utf8'), sandbox);
  vm.runInContext(readFileSync(join(VENDOR, 'shop_room.js'), 'utf8'), sandbox);
  const SR = sandbox.ShopRoom;
  assert.ok(SR && typeof SR.createRoom === 'function');
  const S = { roomType: 'general', pal: 'oak', setting: 'room', fx: 'full', size: 'm', full: 'normal', deco: 'some', keep: true,
    seeds: { room: 1, goods: 1, deco: 1 }, pieces: [], ov: {}, portrait: null, lines: [], mode: 'shop', its: [], key: SR.keyOf(`${SHOP}/room`), name: 'Shop', dark: false };
  const room = SR.createRoom(S);
  room.generate();
  S.its = SR.shopItems([{ id: 1, targetEntityId: 'i', targetEntityName: 'Rope', metadata: { price: 1 } }], {}, room.MAT, sandbox.ShopRoomIcons);
  const out = room.draw();
  assert.match(out.svg, /^<defs>/);
  // A <use> whose symbol the drawing never defines renders as nothing.
  const used = new Set([...out.svg.matchAll(/href="#(i-[a-z0-9-]+)"/g)].map((m) => m[1]));
  const defined = new Set([...out.svg.matchAll(/<symbol id="(i-[a-z0-9-]+)"/g)].map((m) => m[1]));
  assert.ok(used.size > 0, 'the room draws icons');
  for (const u of used) assert.ok(defined.has(u), `${u} has no symbol`);
});

const PACKS = ['shop_room_parts_strange.js', 'shop_room_parts_trades.js', 'shop_room_parts_places.js', 'shop_room_parts_buildings.js'];

test('the parts packs load straight after the counter, in order, and are all vendored', () => {
  const at = SHOP_ROOM_FILES.indexOf('shop_room_counter.js');
  assert.ok(at >= 0);
  assert.deepEqual(SHOP_ROOM_FILES.slice(at + 1, at + 1 + PACKS.length), PACKS);
  for (const f of SHOP_ROOM_FILES) assert.ok(existsSync(join(VENDOR, f)), `${f} is not in vendor/chronicle/`);
});

// Runs the counter room's files in a sandbox with a stand-in page, and draws a room
// saved with the given starter. Returns the room's SVG and the counter's own tables.
function drawCounterRoom(files, starterName, saved) {
  const el = () => ({
    style: {}, classList: { add() {}, remove() {}, toggle() {} }, innerHTML: '', isConnected: true, hidden: false,
    setAttribute() {}, getAttribute() { return null; }, appendChild(c) { return c; }, insertBefore(c) { return c; },
    querySelector: () => el(), querySelectorAll: () => [], addEventListener() {}, removeEventListener() {}, remove() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1200, height: 700, right: 1200, bottom: 700 }),
    get firstChild() { return el(); }, set textContent(v) {},
  });
  let svg = '';
  const doc = {
    documentElement: { getAttribute: () => null }, head: el(), getElementById: () => null, createElement: el,
    // The room sets the scene's markup on the one <svg> it makes; no layer has a box to bake here.
    createElementNS: () => { const e = el(); Object.defineProperty(e, 'innerHTML', { set(v) { svg = v; }, get() { return svg; } }); return e; },
    addEventListener() {}, removeEventListener() {},
  };
  const sandbox = { document: doc, setTimeout: () => 0, clearTimeout() {}, requestAnimationFrame: () => 0, cancelAnimationFrame() {} };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  for (const f of files) vm.runInContext(readFileSync(join(VENDOR, f), 'utf8'), sandbox, { filename: f });
  const C = sandbox.ShopRoomCounter;
  const starter = saved || C.starters.find((s) => s.name === starterName);
  if (!starter) return { C, starter: null, svg: '' };
  C.render(el(), { its: [], basket: {}, icons: {}, name: 'Shop', roomType: 'general', counter: starter }, { canAdd: () => true });
  return { C, starter, svg };
}

test('a room saved with a pack part (The Taproom) draws with that part in the shop room window', () => {
  const win = drawCounterRoom(SHOP_ROOM_FILES.filter((f) => /^shop_room_(icons|counter|parts_.*)\.js$/.test(f)), 'The Taproom');
  assert.ok(win.starter, 'the packs add The Taproom');
  // The saved parts survive normalising instead of falling back to the plain counter's.
  assert.equal(JSON.stringify(win.C.normalise(win.starter).skeleton), JSON.stringify({ shape: 'taproom', opening: 'hearth', display: 'casks', counter: 'bar' }));
  assert.ok(win.svg.length > 1000, 'the room draws');
  // The same room without the packs falls back part by part, so it draws differently.
  const bare = drawCounterRoom(['shop_room_icons.js', 'shop_room_counter.js'], 'The Taproom');
  assert.equal(bare.starter, null, 'the plain counter has no Taproom');
  const plain = drawCounterRoom(['shop_room_icons.js', 'shop_room_counter.js'], '', win.starter).svg;
  assert.ok(plain.length > 1000, 'the same saved room still draws without the packs');
  assert.notEqual(win.svg, plain);
});

test('every starter room the packs add keeps its own parts', () => {
  const { C } = drawCounterRoom(SHOP_ROOM_FILES.filter((f) => /^shop_room_(icons|counter|parts_.*)\.js$/.test(f)), 'The Taproom');
  const bare = drawCounterRoom(['shop_room_icons.js', 'shop_room_counter.js'], 'none').C;
  const own = new Set(bare.starters.map((s) => s.name));
  const added = C.starters.filter((s) => !own.has(s.name));
  assert.equal(added.length, 27);
  for (const s of added) assert.equal(JSON.stringify(C.normalise(s).skeleton), JSON.stringify(s.skeleton), `${s.name} fell back to the counter's parts`);
});

test('the shop window has no frame, like the calendar window', () => {
  const src = readFileSync(join(REPO_ROOT, 'scripts', 'shop-room-window.mjs'), 'utf8');
  const css = readFileSync(join(REPO_ROOT, 'styles', 'chronicle-sync.css'), 'utf8');
  assert.match(src, /'chronicle-shop-room-window', 'cs-borderless'/);
  assert.match(readFileSync(join(REPO_ROOT, 'scripts', 'shop-street-window.mjs'), 'utf8'), /'chronicle-shop-street-window', 'cs-borderless'/);
  assert.match(css, /:is\(\.chronicle-shop-room-window, \.chronicle-shop-street-window\)\.cs-borderless \{ border: 0;/);
  assert.match(css, /:is\(\.chronicle-shop-room-window, \.chronicle-shop-street-window\) \.window-content \{\s*padding: 0;\s*border: 0;/);
  // The painted scene's own frame goes too, over the widget's unlayered styles.
  assert.match(css, /\.chronicle-shop-outside \.ss-stage \{ border: 0 !important;/);
  // The door's text colours go through the widget's variables, or its unlayered styles win.
  assert.match(css, /\.shr \.shr-front \{[^}]*--color-text-primary: #efe7da;/);
});

const chronicleDir = process.env.CHRONICLE_DIR;
// Only an unset CHRONICLE_DIR skips: a source Chronicle moved or renamed
// must fail, or the copy would stop being checked without anyone noticing.
test('vendored files match Chronicle (needs CHRONICLE_DIR)', { skip: !chronicleDir && 'CHRONICLE_DIR not set' }, () => {
  // Every shop file: the room, the painted buildings, the street and their pictures.
  for (const entry of SOURCES.filter(([engine]) => engine === 'shop')) {
    const [, source] = entry;
    const there = join(resolve(chronicleDir), source);
    assert.ok(existsSync(there), `Chronicle has no ${source}; it moved or was renamed, so update tools/refresh-vendor.mjs`);
    assert.ok(readFileSync(join(VENDOR, targetOf(entry))).equals(readFileSync(there)),
      `vendor/chronicle/${targetOf(entry)} differs from Chronicle's; copy it again from ${source}`);
  }
});

test('a buying answer opens only with the asking request\'s key', async () => {
  const { generateRequestKeys, encryptReply, decryptReply } = await import('../scripts/_stash-crypto.mjs');
  const mine = await generateRequestKeys();
  const other = await generateRequestKeys();
  const req = sanitizeShopBuyRequest({ type: SHOP_ROOM_MESSAGE, action: 'buyers', requestId: 'r9', shopId: SHOP, publicKey: mine.publicJwk });
  assert.ok(req, 'a real public key passes the request check');
  const envelope = await encryptReply(req.publicKey, { status: 200, body: { buyers: [{ id: 'c1', money: 50 }] } });
  assert.ok(!JSON.stringify(envelope).includes('money'), 'the answer is not readable on the wire');
  const inner = await decryptReply(mine.privateKey, envelope);
  const reply = sanitizeShopBuyReply({ ...inner, type: SHOP_ROOM_MESSAGE, action: 'reply', requestId: 'r9', toUserId: 'p1' });
  assert.equal(reply.body.buyers[0].money, 50);
  await assert.rejects(decryptReply(other.privateKey, envelope));
});

test('a room message counts only when Foundry names a GM as its sender', () => {
  const win = readFileSync(join(REPO_ROOT, 'scripts', 'shop-room-window.mjs'), 'utf8');
  const body = win.slice(win.indexOf('export function registerShopRoomSocket'));
  assert.match(body, /if \(!game\.users\.get\(senderId\)\?\.isGM\) return;/);
  assert.doesNotMatch(body.slice(0, 1200), /message\??\.(?:senderId|userId|sender)/);
});
