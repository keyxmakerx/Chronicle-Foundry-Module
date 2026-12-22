#!/usr/bin/env node
/**
 * `_map-drawings.mjs` draws every kind of Chronicle map drawing for the
 * viewer, `_map-pin-card.mjs` lays out a pin's card, and MapSync gives the
 * player copy's placed pictures a file in the world.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const { drawingSheets, isDrawingForViewer, wrapText, arrowHead, gridMarkup } = await import('../scripts/_map-drawings.mjs');
const { pinCardHtml, linkedMapPage } = await import('../scripts/_map-pin-card.mjs');
const { resolveMapLook, sanitizeLook } = await import('../scripts/_map-look.mjs');
const { playerSafeMapItems } = await import('../scripts/_map-flag-filter.mjs');

const P = (x, y) => ({ x, y });
const two = [P(10, 20), P(30, 60)];
const draw = (d, opts = {}) => {
  const s = drawingSheets([d], { width: 2000, height: 1000, ...opts });
  return s.under + s.highlights + s.over;
};

/** One drawing of every kind Chronicle stores, with what proves it was drawn. */
const KINDS = {
  freehand: [{ points: two }, /<polyline points="200,200 600,600"/],
  rectangle: [{ points: two }, /<rect x="200" y="200" width="400" height="400"/],
  ellipse: [{ points: two }, /<circle cx="200" cy="200"/],
  polygon: [{ points: [...two, P(50, 20)] }, /<polygon points=/],
  text: [{ points: [P(10, 10)], text_content: 'Old mill' }, />Old mill<\/text>/],
  shadow: [{ points: two, fill_alpha: 0.85 }, /class="cs-shadow"/],
  image: [{ points: two, image_id: 'x', picture_src: 'worlds/w/a.png' }, /<image href="worlds\/w\/a\.png"/],
  arrow: [{ points: two }, /class="cs-arrow-head"/],
  highlight: [{ points: two }, /stroke="#facc15" stroke-width="18" stroke-opacity="0\.35"/],
  step: [{ points: [P(10, 10)], text_content: '3' }, /class="cs-step-number"[^>]*>3</],
  callout: [{ points: [P(50, 50)], text_content: 'Here' }, /class="cs-bubble"/],
  room: [{ points: two, text_content: 'Hall' }, /cs-shp-room[\s\S]*>Hall</],
  area: [{ points: two }, /cs-shp-area"[^>]*stroke-dasharray="6 4"/],
  water: [{ points: two }, /cs-shp-water/],
  wall: [{ points: two, text_content: 'never shown' }, /cs-shp-wall/],
  danger: [{ points: two }, /cs-shp-danger"[^>]*stroke-dasharray="6 4"/],
  road: [{ points: two, text_content: 'Way' }, /cs-road-road[\s\S]*>Way</],
  trail: [{ points: two }, /cs-road-trail"[^>]*stroke-dasharray="7 5"/],
  river_route: [{ points: two }, /cs-road-river_route/],
  sea_lane: [{ points: two }, /cs-road-sea_lane"[^>]*stroke-dasharray="2 7"/],
};
const opts = { isGM: true, pictureSrc: (d) => d.picture_src, shadowLabel: 'Players see a moving shadow here' };

test('the list here is Chronicle\'s list', (t) => {
  const file = `${process.env.CHRONICLE_DIR || '../Chronicle'}/internal/plugins/maps/`;
  if (!existsSync(`${file}drawing_service.go`)) return t.skip('no Chronicle checkout');
  const service = readFileSync(`${file}drawing_service.go`, 'utf8');
  const block = service.slice(service.indexOf('var validDrawingTypes'), service.indexOf('var validLayerTypes'));
  const consts = ['drawing_annotation.go', 'drawing_road.go'].map((f) => readFileSync(file + f, 'utf8')).join('\n');
  const names = [...block.matchAll(/^\s*(?:"(\w+)"|(DrawingType\w+)):/gm)]
    .map((m) => m[1] || consts.match(new RegExp(`${m[2]} = "(\\w+)"`))[1]);
  assert.deepEqual(names.sort(), Object.keys(KINDS).sort());
});

test('every kind Chronicle stores is drawn', () => {
  for (const [type, [d, want]] of Object.entries(KINDS)) {
    assert.match(draw({ drawing_type: type, ...d }, opts), want, type);
  }
});

test('a wall has no name', () => {
  assert.doesNotMatch(draw({ drawing_type: 'wall', ...KINDS.wall[0] }), /never shown/);
});

test('an ellipse is a circle measured in the map\'s own units', () => {
  // 30% of a 2000 wide map is 600; straight down, 30% of 1000 is 300.
  assert.match(draw({ drawing_type: 'ellipse', points: [P(50, 50), P(80, 50)] }), /r="600"/);
  assert.match(draw({ drawing_type: 'ellipse', points: [P(50, 50), P(50, 80)] }), /r="300"/);
});

test('line widths and type keep their screen size', () => {
  assert.match(draw({ drawing_type: 'rectangle', points: two, stroke_width: 3 }, { unit: 4 }), /stroke-width="12"/);
  assert.match(draw({ drawing_type: 'text', points: two, text_content: 'a', font_size: 20 }, { unit: 2 }), /font-size="40"/);
});

test('bad data is left out, never drawn wrong', () => {
  for (const [type, [d]] of Object.entries(KINDS)) {
    for (const points of [null, [], 'nope', [P('1', 2), P(3, 4)], [P(NaN, 1), P(1, 1)], [null, null]]) {
      assert.equal(draw({ drawing_type: type, ...d, points }, opts), '', `${type} ${JSON.stringify(points)}`);
    }
  }
  assert.equal(draw({ drawing_type: 'step', points: [P(1, 1)], text_content: '<9>' }), '');
  assert.equal(draw({ drawing_type: 'image', points: two }), '');
  assert.equal(draw(null), '');
  assert.equal(draw({ drawing_type: 'constructor', points: [] }), '');
});

test('text and colours from Chronicle cannot break out of the markup', () => {
  const evil = '"><img src=x onerror=alert(1)>';
  for (const [type, [d]] of Object.entries(KINDS)) {
    const out = draw({
      drawing_type: type, ...d, stroke_color: evil, fill_color: evil, font_size: evil, stroke_width: evil,
      text_content: type === 'step' ? '2' : evil, picture_src: evil,
    }, opts);
    assert.doesNotMatch(out, /<img|onerror=alert\(1\)>/, type);
  }
});

test('a player never gets a shadow, a GM-only or a hidden drawing drawn', () => {
  for (const d of [
    { drawing_type: 'shadow', points: two },
    { drawing_type: 'room', points: two, visibility: 'dm_only' },
    { drawing_type: 'room', points: two, is_hidden: true },
  ]) {
    assert.equal(isDrawingForViewer(d, false), false);
    assert.equal(draw(d, { shadowLabel: 'x' }), '');
    assert.equal(isDrawingForViewer(d, true), true);
  }
  const every = Object.entries(KINDS).map(([type, [d]], i) => ({ id: `d${i}`, drawing_type: type, ...d }));
  const kept = playerSafeMapItems([], every.map((d) => (d.drawing_type === 'shadow' ? { ...d, points: [P(90, 90), P(95, 95)] } : d)),
    { gmLayerIds: new Set() }).drawings.map((d) => d.drawing_type);
  assert.deepEqual(kept.sort(), Object.keys(KINDS).filter((k) => k !== 'shadow').sort(), 'the player copy holds all but the shadow');
});

test('highlighter strokes and pictures go on their own sheets; names and labels sit on top', () => {
  const s = drawingSheets([
    { drawing_type: 'step', points: two, text_content: '1' },
    { drawing_type: 'highlight', points: two },
    { drawing_type: 'road', points: two },
    { drawing_type: 'image', points: two, sort_order: 2, picture_src: 'b.png' },
    { drawing_type: 'image', points: two, sort_order: 1, picture_src: 'a.png' },
  ], { width: 100, height: 100, pictureSrc: (d) => d.picture_src, grid: { type: 'square', size: 100 } });
  assert.ok(s.under.indexOf('a.png') < s.under.indexOf('b.png'));
  assert.match(s.highlights, /polyline/);
  assert.ok(s.over.indexOf('cs-road') < s.over.indexOf('cs-step'));
});

test('a placed picture keeps its crop, turn and see-through', () => {
  const out = draw({ drawing_type: 'image', points: [P(0, 0), P(50, 50)], crop: { l: 10, r: 0, t: 0, b: 60 }, rotation: 90, fill_alpha: 0.05, picture_src: 'a.png' }, opts);
  assert.match(out, /opacity="0\.2" transform="rotate\(45 500 250\)"/);
  assert.match(out, /x="100" y="0" width="900" height="275" viewBox="10 0 90 55"/);
});

test('grid: square and hex as Chronicle draws them, none when unset or pinned to a picture', () => {
  assert.match(gridMarkup({ type: 'square', size: 300, strength: 40 }, 1000, 1000, 1), /M0 0V1000M300 0V1000.*stroke-opacity="0\.4"/);
  assert.match(gridMarkup({ type: 'hex' }, 1000, 1000, 1), /d="M0 -25L/);
  assert.equal(gridMarkup(null, 1000, 1000, 1), '');
  const pic = { drawing_type: 'image', points: two };
  assert.doesNotMatch(drawingSheets([pic], { width: 1000, height: 1000, grid: { type: 'hex' } }).over, /cs-grid/);
  assert.match(drawingSheets([], { width: 1000, height: 1000, grid: { type: 'hex' } }).over, /cs-grid/);
});

test('arrow heads shrink on a short line; bubble text wraps', () => {
  assert.equal(arrowHead(P(0, 0), P(100, 0), 2).length, 12);
  assert.equal(arrowHead(P(0, 0), P(5, 0), 2).length, 4);
  assert.deepEqual(wrapText('aaaa bbbb\ncc', 5, 1, (t) => t.length), ['aaaa', 'bbbb', 'cc']);
  assert.deepEqual(wrapText('abcdefgh', 3, 1, (t) => t.length), ['abc', 'def', 'gh']);
});

test('a map\'s renamed kinds and grid come through the look, checked', () => {
  const look = resolveMapLook({
    kinds: { city: { label: 'Holds', color: '#123456' }, town: { color: 'url(x)' }, castle: { label: 'no' } },
    grid: { type: 'square', size: 9999 },
  });
  assert.deepEqual(look.kinds, { city: { label: 'Holds', color: '#123456' } });
  assert.deepEqual(look.grid, { type: 'square', size: 300, strength: 30 });
  assert.deepEqual(sanitizeLook(look), look);
  assert.equal('kinds' in resolveMapLook(null), false);
  assert.equal('grid' in resolveMapLook({ grid: { type: 'none' } }), false);
});

test('pin card: escaped, and only what this viewer was given', () => {
  const base = { kind: 'City', color: '#123456', hiddenLabel: 'Hidden from players', closeLabel: 'Close' };
  const html = pinCardHtml({ name: '<b>', description: '<script>', visibility: 'everyone' }, base);
  assert.doesNotMatch(html, /<b>|<script>|Hidden from players|data-card="(map|edit|page)"/);
  const gm = pinCardHtml({ name: 'a', visibility: 'dm_only' }, { ...base, editLabel: 'Edit', mapLabel: 'Open Keep', pageName: 'Mill' });
  assert.match(gm, /Hidden from players[\s\S]*data-card="page"[\s\S]*data-card="map"[\s\S]*data-card="edit"/);
});

test('a pin opens another map only when its page is here and the person can see it', () => {
  const page = (mapId, see) => ({ mapId, testUserPermission: () => see });
  const journals = [{ pages: [page('m1', false)] }, { pages: [page('m2', true)] }];
  const find = (id) => linkedMapPage(journals, id, {}, (p) => p.mapId);
  assert.equal(find('m2'), journals[1].pages[0]);
  assert.equal(find('m1'), null);
  assert.equal(find('m3'), null);
  assert.equal(find(null), null);
});

/* The player copy's placed pictures. */
const settings = {};
globalThis.foundry = globalThis.foundry || {
  applications: {
    api: { ApplicationV2: class {}, HandlebarsApplicationMixin: (b) => b },
  },
};
globalThis.CONST = globalThis.CONST || {
  DOCUMENT_OWNERSHIP_LEVELS: { NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3 },
};
globalThis.Hooks = globalThis.Hooks || { on: () => {}, once: () => {}, off: () => {}, callAll: () => {} };
globalThis.ui = globalThis.ui || {
  notifications: { info: () => {}, warn: () => {}, error: () => {} },
};
globalThis.game = globalThis.game || {
  settings: {
    get: (_mod, key) => settings[key],
    set: (_mod, key, val) => { settings[key] = val; },
    register: () => {},
    registerMenu: () => {},
  },
  i18n: { localize: (k) => k, format: (k) => k },
  modules: { get: () => null },
  user: { id: 'gm1', isGM: true },
  journal: { contents: [] },
};

const { MapSync } = await import('../scripts/map-sync.mjs');

test('a picture gets a world file only from Chronicle\'s players list, on a map players can open', async () => {
  const ms = new MapSync();
  const copied = [];
  ms._storeMapImage = async (id) => { copied.push(id); return `worlds/w/chronicle-media/${id}.png`; };
  const d = { id: 'd', drawing_type: 'image', image_id: 'pic', picture_url: 'https://signed', points: two };
  let seen = true;
  ms._playersCanSee = () => seen;

  const [kept] = await ms._withPictureCopies({}, [d], [d]);
  assert.equal(kept.picture_src, 'worlds/w/chronicle-media/pic.png');
  assert.equal('picture_url' in kept, false);

  for (const list of [null, undefined]) {
    const [own] = await ms._withPictureCopies({}, [d], list);
    assert.deepEqual(Object.keys(own).sort(), ['drawing_type', 'id', 'points']);
  }
  seen = false;
  const [hidden] = await ms._withPictureCopies({}, [d], [d]);
  assert.equal('picture_src' in hidden, false);
  assert.deepEqual(copied, ['pic']);
});

test('a placed picture taken from players has its world file blanked, unless something else shows it', async () => {
  const ms = new MapSync();
  const pic = (n) => `worlds/w/chronicle-media/0000000${n}-0000-4000-8000-000000000000.png`;
  const retired = [];
  ms._pictures = { retire: async (p) => { retired.push(p); return 'id'; } };
  const asked = [];
  ms._syncManager = { pictureInUse: (id) => { asked.push(id); return id.startsWith('00000002'); } };
  const list = (...ns) => ns.map((n) => ({ drawing_type: 'image', picture_src: pic(n) }));
  await ms._retirePlacedPictures([...list(1, 1, 2, 3), { drawing_type: 'image', picture_src: 'https://x.example/a.png' }], list(3));
  assert.deepEqual(retired, [pic(1)]);
  assert.deepEqual(asked.map((id) => id.slice(0, 8)), ['00000001', '00000002']);
  ms._syncManager = {};
  await ms._retirePlacedPictures(list(1), []);
  assert.equal(retired.length, 1, 'a world that cannot be read keeps the file');
});

test('sharing a map asks for its pictures only when players lack one', () => {
  const ms = new MapSync();
  let seen = true;
  ms._playersCanSee = () => seen;
  const page = (d) => ({ getFlag: () => d });
  assert.equal(ms._lacksPictures(page([{ drawing_type: 'image' }])), true);
  assert.equal(ms._lacksPictures(page([{ drawing_type: 'image', picture_src: 'a.png' }, { drawing_type: 'circle' }])), false);
  assert.equal(ms._lacksPictures(page(null)), false);
  seen = false;
  assert.equal(ms._lacksPictures(page([{ drawing_type: 'image' }])), false);
});
