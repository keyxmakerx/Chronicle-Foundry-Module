#!/usr/bin/env node
/** The one screen's choices: what fills the bar, how edits stick, and where panels open. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  FULLS, LISTS, TEMPLATES, addPiece, askSpot, asideAt, cleanScreen, dialSpots, fitCount, fullColumns, handsUp, hangAt, isHurt, leafAt, mostHurt, moveTo, onBar, removePiece, restOf, rightNow, setFill, setTemplate, sideList, swapTabs,
} from '../scripts/_screen-shell.mjs';

const ALL = [...new Set([...LISTS.gm, 'world', 'hurt', 'quests'])];
const CALM = { fight: false, hurt: false, cards: false, waiting: false };

test('a fresh screen starts on the signed choices', () => {
  const s = cleanScreen(undefined, 'gm');
  assert.deepEqual([s.size, s.fill, s.full, s.look, s.folded], ['bar', 'auto', 'dial', 'quiet', false]);
  assert.deepEqual(s.list, [...LISTS.gm]);
});

test('a broken record never breaks the screen', () => {
  const s = cleanScreen({ size: 'huge', look: 7, bar: ['<b>', 'dice', 'dice', 3], barAt: { x: 'a', y: 2 }, template: 40, back: 'full' }, 'player');
  assert.deepEqual([s.size, s.look, s.bar, s.barAt, s.template, s.back], ['bar', 'quiet', ['dice'], null, 0, 'bar']);
  assert.deepEqual(cleanScreen({ list: [] }, 'gm').list, [], 'an emptied list stays empty');
});

test('the bar fills itself with what matters now', () => {
  const s = cleanScreen({}, 'gm');
  assert.deepEqual(onBar(s, 'gm', CALM, ALL), ['world', 'trackers', 'fight', 'dice']);
  assert.deepEqual(onBar(s, 'gm', { fight: true, hurt: true, cards: true, waiting: true }, ALL),
    ['world', 'trackers', 'hurt', 'rules', 'waiting', 'cards', 'dice']);
  assert.deepEqual(rightNow('player', { fight: true }), ['me', 'abil', 'rules', 'dice']);
});

test('what is not available is never on the bar', () => {
  assert.deepEqual(onBar(cleanScreen({}, 'gm'), 'gm', CALM, ['dice']), ['dice']);
});

test('on a bar that fills itself, added stays and taken off stays off', () => {
  let s = cleanScreen({}, 'gm');
  s = addPiece(s, 'notes', onBar(s, 'gm', CALM, ALL));
  s = removePiece(s, 'dice', onBar(s, 'gm', CALM, ALL));
  assert.deepEqual(onBar(s, 'gm', CALM, ALL), ['world', 'trackers', 'fight', 'notes']);
  assert.equal(s.fill, 'auto');
  s = addPiece(s, 'dice', onBar(s, 'gm', CALM, ALL));
  assert.ok(onBar(s, 'gm', CALM, ALL).includes('dice'));
});

test('changing a template makes the bar the person\'s own, and the template is untouched', () => {
  let s = setTemplate(cleanScreen({}, 'gm'), 'gm', 1);
  assert.equal(s.fill, 'template');
  const shown = onBar(s, 'gm', CALM, ALL);
  s = removePiece(s, 'rules', shown);
  assert.equal(s.fill, 'hand');
  assert.deepEqual(s.bar, shown.filter((x) => x !== 'rules'));
  assert.ok(TEMPLATES.gm[1].ids.includes('rules'));
  s = setTemplate(s, 'gm', 3);
  assert.equal(s.fill, 'hand');
  assert.deepEqual(s.bar, TEMPLATES.gm[3].ids);
});

test('by hand starts from what the bar shows', () => {
  const s = cleanScreen({}, 'gm');
  const shown = onBar(s, 'gm', CALM, ALL);
  assert.deepEqual(setFill(s, 'hand', shown).bar, shown);
  assert.equal(setFill(s, 'nonsense', shown), s);
});

test('dragging puts one thing where another stands', () => {
  assert.deepEqual(moveTo(['a', 'b', 'c'], 'a', 'c'), ['b', 'c', 'a']);
  assert.deepEqual(moveTo(['a', 'b', 'c'], 'c', 'a'), ['c', 'a', 'b']);
  assert.deepEqual(moveTo(['a', 'b'], 'x', 'a'), ['a', 'b']);
});

test('the fight leads the side list while it runs, and every panel stays reachable', () => {
  const s = { ...cleanScreen({}, 'gm'), list: ['party', 'fight', 'notes'] };
  assert.deepEqual(sideList(s, { fight: true, available: ALL }), ['fight', 'party', 'notes']);
  assert.deepEqual(sideList(s, { fight: true, edit: true, available: ALL }), ['party', 'fight', 'notes']);
  assert.deepEqual([...sideList(s, { available: ALL }), ...restOf(s, ALL)].sort(), [...ALL].sort());
});

test('pieces that do not fit are counted, not cut', () => {
  assert.equal(fitCount([100, 100, 100], 300, 50), 3);
  assert.equal(fitCount([100, 100, 100], 280, 50), 2);
  assert.equal(fitCount([100, 100, 100], 40, 50), 0);
});

test('a panel hangs under the bar, above it when the bar sits low, and never leaves the screen', () => {
  const view = { width: 1300, height: 800 };
  const top = hangAt({ bar: { top: 14, height: 46 }, anchor: { left: 1200 }, width: 480, height: 400, view });
  assert.deepEqual([top.up, top.x, top.y], [false, 814, 59]);
  const low = hangAt({ bar: { top: 740, height: 46 }, anchor: { left: 0 }, width: 300, height: 400, view, left: 50 });
  assert.deepEqual([low.up, low.x, low.max], [true, 56, 728]);
});

test('what is asked of a player stands beside the open panel, never over it while there is room', () => {
  const view = { width: 1300, height: 800 };
  const size = { width: 340, height: 120, view };
  assert.deepEqual(asideAt({ panel: { left: 300, top: 60, width: 320 }, ...size }), { x: 628, y: 60 });
  assert.deepEqual(asideAt({ panel: { left: 700, top: 760, width: 500 }, ...size }), { x: 352, y: 672 });
  assert.deepEqual(asideAt({ panel: { left: 200, top: 60, width: 900 }, ...size, left: 50, right: 1250 }), { x: 480, y: 656 });
});

test('an ask on the map keeps clear of the floating turn order', () => {
  const size = { width: 340, height: 120, view: { width: 1300, height: 800 }, right: 980 };
  assert.deepEqual(askSpot({ ribbon: null, ...size }), { x: 632, y: 60 });
  assert.deepEqual(askSpot({ ribbon: { left: 320, right: 960, top: 50, bottom: 170 }, ...size }), { x: 632, y: 178 });
  assert.deepEqual(askSpot({ ribbon: { left: 20, right: 400, top: 50, bottom: 170 }, ...size }), { x: 632, y: 60 });
  assert.deepEqual(askSpot({ ribbon: { left: 320, right: 960, top: 150, bottom: 700 }, ...size }), { x: 632, y: 22 });
});

test('a line folds out over the map, or to the right when the panel stands at the left edge', () => {
  const view = { width: 1300, height: 800 };
  const a = leafAt({ panel: { left: 980, width: 320 }, rowTop: 780, width: 480, height: 500, view, left: 50 });
  assert.deepEqual([a.side, a.x, a.y], ['left', 501, 292]);
  const b = leafAt({ panel: { left: 60, width: 312 }, rowTop: 10, width: 480, height: 500, view, left: 50 });
  assert.deepEqual([b.side, b.x, b.y], ['right', 371, 8]);
});

test('whoever acts stands at the top of the dial', () => {
  const p = dialSpots(8, 3)[3];
  assert.ok(Math.abs(p.x) < 1e-9 && Math.abs(p.y + 1) < 1e-9);
  assert.ok(dialSpots(4).every((q) => q.y < 0.3), 'out of a fight the heroes keep clear of the words below');
  assert.deepEqual(dialSpots(0), []);
});

test('hurt is half Stamina or less, the worst first', () => {
  assert.ok(isHurt({ value: 25, max: 51 }) && !isHurt({ value: 26, max: 51 }) && !isHurt({ value: 0, max: 0 }));
  assert.equal(mostHurt([{ id: 1, stamina: { value: 20, max: 50 } }, { id: 2, stamina: { value: 5, max: 50 } }]).id, 2);
  assert.equal(mostHurt([]), null);
});

test('hands are listed oldest first, once each, and only for players who are here', () => {
  const u = (id, at, x = {}) => ({ id, name: id, active: true, gm: false, at, actorId: `hero-${id}`, ...x });
  const up = handsUp([u('b', 20), u('a', 10), u('gone', 5, { active: false }), u('gm', 1, { gm: true }), u('down', null)], ['hero-a', 'hero-z']);
  assert.deepEqual(up.map((h) => h.key), ['u:a', 'u:b', 'a:hero-z']);
});

test('every full screen holds only what is there and not taken off, and the corner always offers the usual tabs', () => {
  for (const role of ['gm', 'player']) {
    for (const full of FULLS) {
      for (const fight of [false, true]) {
        for (const tab of ['now', 'play', 'world']) {
          const s = cleanScreen({ full, off: ['trackers'] }, role);
          const all = ['fight', 'acting', 'rules', 'cards', 'dice', 'trackers', 'me', 'abil', 'party'];
          const ids = fullColumns(s, role, { fight, tab, available: all }).flat();
          assert.ok(!ids.includes('trackers'));
          assert.ok(ids.every((id) => id === 'swap' || all.includes(id)), `${role} ${full} ${ids}`);
          assert.equal(new Set(ids).size, ids.length);
        }
      }
    }
  }
  assert.deepEqual(swapTabs(['rules', 'dice', 'tables'], 'tables'), ['rules', 'dice', 'tables']);
  assert.deepEqual(swapTabs(['rules', 'dice'], 'gone'), ['rules', 'dice']);
});

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

test('every word the screen asks for exists in English', () => {
  const lang = JSON.parse(read('lang/en.json'));
  const at = (key) => key.split('.').reduce((o, k) => o?.[k], lang);
  for (const [file, base] of [['screen-shell', ''], ['screen-full', ''], ['screen-director', ''], ['screen-hands', 'Hand.'], ['screen-waiting', ''], ['_screen-waiting', '']]) {
    for (const [, key] of read(`scripts/${file}.mjs`).matchAll(/[^\w.]t\('([A-Za-z.]+)'/g)) {
      assert.equal(typeof at(`CHRONICLE.Table.Screen.${base}${key}`), 'string', `${file}: ${key}`);
    }
  }
});

test('every panel the lists, templates and full screens name is one somebody draws', () => {
  const source = ['screen-director', 'screen-waiting', 'screen-player-panels', 'screen-player-turn', 'screen-player-asks', 'screen-cards', 'screen-night', 'roll-ask']
    .map((f) => read(`scripts/${f}.mjs`)).join('\n');
  const drawn = new Set([...source.matchAll(/\bid: '(\w+)'/g), ...source.matchAll(/(?:framePanel|plain|satchelPanel)\('(\w+)'/g)].map((m) => m[1]));
  const named = [...LISTS.gm, ...LISTS.player, ...TEMPLATES.gm.flatMap((x) => x.ids), ...TEMPLATES.player.flatMap((x) => x.ids)];
  for (const id of new Set(named)) assert.ok(drawn.has(id), id);
});

test('the folded pill, being the screen itself, still answers a press and a drag', () => {
  const src = read('scripts/screen-shell.mjs');
  assert.match(src, /closest\('\.scr \[data-act\], \.scr\[data-act\]'\)/);
  assert.match(src, /closest\('\.scr \[data-drag\], \.scr\[data-drag\]'\)/);
});
