#!/usr/bin/env node
/**
 * Page trackers as Table tools and the Satchel draw them: the board's
 * grouping, each shape's value, ring and bar, who sees it, what a player is
 * never given, and that every word from Chronicle is escaped.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SEGMENT_CAP, boardModel, cleanTracker, playerBoard, trackerCount, trackerHtml, trackerModel, unwrapBoard, whoLabel,
} from '../scripts/_tracker-view.mjs';

const clock = { id: 't1', kindId: 'k1', name: 'The Drowned Bell', shape: 'clock', visibility: 'everyone', value: 4, min: 0, max: 6, steps: [], bands: [], now: 'The bell rings at low tide.', logCount: 3, canChange: true };
const count = { id: 't2', kindId: 'k2', name: 'Harbor Watch suspicion', shape: 'count', visibility: 'everyone', value: 3, min: 0, max: 6, steps: [], now: 'Watched.' };
const hunger = { id: 't3', kindId: 'k3', name: 'Vampiric hunger', shape: 'count', visibility: 'directors', value: 6, min: 0, max: 8, now: 'Restless.' };
const steps = {
  id: 't4', name: 'Siege', shape: 'steps', visibility: 'players', value: 1, min: null, max: null,
  steps: [{ name: 'Scouting', text: 'a' }, { name: 'Camped', text: 'b' }, { name: 'Storming', text: 'c' }], now: 'Camped outside.',
  players: [{ userId: 'u1' }, { userId: 'u2' }],
};
const board = (...trackers) => ({ data: [{ page: { id: 'p1', name: 'The Drowned Bell' }, trackers }], total: 1 });

test('the board unwraps from {data} or a bare array, and a bad body is empty', () => {
  assert.equal(unwrapBoard(board(clock)).length, 1);
  assert.equal(unwrapBoard([{ page: {}, trackers: [] }]).length, 1);
  assert.deepEqual(unwrapBoard(null), []);
  assert.deepEqual(unwrapBoard({ data: 'x' }), []);
});

test('a clock reads "4 of 6" with a ring of six lit to four', () => {
  const m = trackerModel(cleanTracker(clock));
  assert.equal(m.value, '4 of 6');
  assert.deepEqual(m.ring, [true, true, true, true, false, false]);
  assert.equal(m.bar, null);
  assert.equal(m.now, 'The bell rings at low tide.');
});

test('a clock is clamped to its segments and a huge one has no ring', () => {
  assert.equal(trackerModel(cleanTracker({ ...clock, value: 9 })).value, '6 of 6');
  assert.equal(trackerModel(cleanTracker({ ...clock, value: -2 })).value, '0 of 6');
  const big = trackerModel(cleanTracker({ ...clock, max: SEGMENT_CAP + 1, value: 3 }));
  assert.equal(big.ring, null);
  assert.equal(big.value, `3 of ${SEGMENT_CAP + 1}`);
});

test('a bounded count is a segmented bar, a wide one a plain fill, an open one only a number', () => {
  assert.deepEqual(trackerModel(cleanTracker(count)).bar.segments, [true, true, true, false, false, false]);
  assert.equal(trackerModel(cleanTracker(count)).value, '3');
  const wide = trackerModel(cleanTracker({ ...count, min: 0, max: 100, value: 25 }));
  assert.deepEqual(wide.bar, { percent: 25 });
  assert.equal(trackerModel(cleanTracker({ ...count, min: null, max: null })).bar, null);
  assert.equal(trackerModel(cleanTracker({ ...count, min: 0, max: null })).bar, null);
  assert.deepEqual(trackerModel(cleanTracker({ ...count, value: 99 })).bar.segments, [true, true, true, true, true, true]);
  // The lower bound counts from the bottom: -2 of -5..5 lights three.
  assert.equal(trackerModel(cleanTracker({ ...count, min: -5, max: 5, value: -2 })).bar.segments.filter(Boolean).length, 3);
});

test('steps show a chip each, the current one marked, and the value is its index', () => {
  const m = trackerModel(cleanTracker(steps));
  assert.deepEqual(m.steps.map((s) => [s.name, s.on, s.current]), [['Scouting', true, false], ['Camped', true, true], ['Storming', false, false]]);
  assert.equal(m.value, '2 of 3');
  assert.equal(trackerModel(cleanTracker({ ...steps, value: 40 })).steps[2].current, true);
  assert.equal(trackerModel(cleanTracker({ ...steps, steps: [] })).value, '');
});

test('who sees a tracker is worded, with a count for chosen players', () => {
  assert.deepEqual(whoLabel(cleanTracker(clock)), { key: 'Everyone' });
  assert.deepEqual(whoLabel(cleanTracker(hunger)), { key: 'Directors' });
  assert.deepEqual(whoLabel(cleanTracker(steps)), { key: 'PlayersN', data: { n: 2 } });
  assert.deepEqual(whoLabel(cleanTracker({ ...steps, players: undefined })), { key: 'Players' });
  // An unknown visibility reads as the narrowest.
  assert.equal(cleanTracker({ ...clock, visibility: 'public' }).visibility, 'directors');
  assert.equal(trackerModel(cleanTracker(hunger)).dm, true);
  assert.equal(trackerModel(cleanTracker(clock)).dm, false);
  // Set to be seen, but the page's layout keeps it: the GM reads why.
  const kept = cleanTracker({ ...clock, layoutKeeps: true });
  assert.deepEqual(whoLabel(kept), { key: 'LayoutKeeps' });
  assert.equal(trackerModel(kept).dm, true);
});

test('the GM view keeps every tracker, grouped by page; empty groups and nameless trackers drop', () => {
  const body = { data: [
    { page: { id: 'p1', name: 'The Drowned Bell' }, trackers: [clock, count, hunger] },
    { page: { id: 'p2', name: 'Empty' }, trackers: [] },
    { page: { id: 'p3', name: 'Junk' }, trackers: [{ name: '  ' }, null, 4] },
  ] };
  const groups = boardModel(body);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].trackers.map((t) => t.name), ['The Drowned Bell', 'Harbor Watch suspicion', 'Vampiric hunger']);
  assert.equal(groups[0].pageId, 'p1');
  assert.equal(trackerCount(groups), 3);
});

test('a player view never holds a Director-only tracker, whatever the answer says', () => {
  const groups = boardModel(board(clock, hunger, steps), { viewer: 'player' });
  assert.deepEqual(groups[0].trackers.map((t) => t.name), ['The Drowned Bell', 'Siege']);
  assert.equal(boardModel(board(hunger), { viewer: 'player' }).length, 0);
});

test('what travels to a player is rebuilt from the drawn fields only', () => {
  const sent = playerBoard(board({ ...clock, canChange: true, log: [{ note: 'secret' }], players: [{ userId: 'u9', name: 'Bo' }] }, hunger, steps));
  assert.equal(sent.data.length, 1);
  assert.deepEqual(sent.data[0].trackers.map((t) => t.name), ['The Drowned Bell', 'Siege']);
  const json = JSON.stringify(sent);
  for (const leak of ['canChange', 'log', 'secret', 'players":[', 'u9', 'Vampiric', 'logCount', 'bands']) assert.ok(!json.includes(leak), leak);
  // And it still draws.
  assert.equal(boardModel(sent, { viewer: 'player' })[0].trackers[0].value, '4 of 6');
});

test('the card escapes every Chronicle word and links only http(s)', () => {
  const evil = cleanTracker({ ...count, name: '<img src=x onerror=alert(1)>', now: '"><script>x</script>' });
  const html = trackerHtml(trackerModel(evil), { who: '<b>who</b>', change: 'Change <it>' }, 'https://chronicle.example/campaigns/1/entities/p1');
  assert.ok(!/<img|<script|<b>who/.test(html));
  assert.match(html, /&lt;img src=x/);
  assert.match(html, /href="https:\/\/chronicle\.example\/campaigns\/1\/entities\/p1"/);
  assert.ok(!trackerHtml(trackerModel(evil), { who: 'x', change: 'Change' }, 'javascript:alert(1)').includes('href='));
  assert.ok(!trackerHtml(trackerModel(evil), { who: 'x', change: 'Change' }).includes('href='));
  assert.ok(!trackerHtml(trackerModel(evil), { who: 'x' }, 'https://chronicle.example/').includes('href='));
});

test('the card draws the ring, the bar, the chips, and the Director-only edge', () => {
  const w = { who: 'Everyone sees this' };
  const ring = trackerHtml(trackerModel(cleanTracker(clock)), w);
  assert.equal((ring.match(/<path /g) || []).length, 6);
  assert.equal((ring.match(/cs-trk-on/g) || []).length, 4);
  assert.match(ring, /4 of 6/);
  const bar = trackerHtml(trackerModel(cleanTracker(count)), w);
  assert.equal((bar.match(/<i class/g) || []).length, 6);
  const chips = trackerHtml(trackerModel(cleanTracker(steps)), w);
  assert.match(chips, /aria-current="step"/);
  assert.match(trackerHtml(trackerModel(cleanTracker(hunger)), w), /class="cs-trk is-dm"/);
  assert.doesNotMatch(bar, /is-dm/);
  // One segment is a whole circle, not an empty wedge.
  assert.match(trackerHtml(trackerModel(cleanTracker({ ...clock, max: 1, value: 1 })), w), /<path d="M18 3A15 15/);
});

test('a card with a pin label gets a pin button that says whether it is pinned', () => {
  const m = trackerModel(cleanTracker(clock));
  const off = trackerHtml(m, { who: 'x', pin: 'Keep on my ribbon' });
  assert.match(off, /data-trk-pin="t1" aria-pressed="false"/);
  assert.match(trackerHtml(m, { who: 'x', pin: 'Keep', pinned: true }), /aria-pressed="true"/);
  assert.doesNotMatch(trackerHtml(m, { who: 'x' }), /data-trk-pin/);
});
