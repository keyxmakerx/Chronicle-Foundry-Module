#!/usr/bin/env node
/**
 * The Combat tab's markup: names from documents are escaped, only a hero's
 * owner sees their numbers and − and +, the band follows whose pick it is,
 * and the Director alone sees Malice and the round controls.
 *
 * Run: `node --test tools/test-fight-view.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { bandHtml, liveHtml, sheetLine, staminaBar } from '../scripts/_fight-view.mjs';

const t = (key, data) => (data ? `${key}:${JSON.stringify(data)}` : key);
const sheet = { res: 3, resLabel: 'Piety', surges: 1, rec: 8, recMax: 8, vic: 2 };
const hero = (over = {}) => ({
  id: 'c1', name: 'Tyne', img: 'tyne.webp', mine: true, hand: false, state: 'ready', canGo: true, canOverride: false,
  stamina: { value: 18, max: 18 }, sheet: { ...sheet }, effects: [], ...over,
});
const view = (over = {}) => ({
  gm: false, title: 'Stalkers', round: 1, pick: 'heroes', next: 'c1', roundOver: false, acting: null,
  heroes: [hero()], foes: [{ id: 'g1', name: 'Group A', hidden: false, state: 'ready', canGo: false, canOverride: false, members: [{ name: 'Stalker 1', value: 15, max: 15 }] }],
  goNext: [], notes: [], tokens: 4, malice: 5, ...over,
});

test('names from documents are escaped', () => {
  const html = liveHtml(view({ title: '<b>x</b>', heroes: [hero({ name: '<img src=x onerror=alert(1)>' })] }), t);
  assert.ok(!html.includes('<img src=x'));
  assert.ok(html.includes('&lt;b&gt;x&lt;/b&gt;'));
});

test("a hero's owner gets − and + on the resource and surges", () => {
  assert.equal((sheetLine(hero(), t).match(/data-fight="adjust"/g) ?? []).length, 4);
  assert.equal((sheetLine(hero({ mine: false }), t).match(/data-fight="adjust"/g) ?? []).length, 0);
  assert.ok(sheetLine(hero(), t).includes('Piety'));
});

test('a bar half full or less is winded', () => {
  assert.ok(staminaBar(9, 18).includes('is-winded'));
  assert.ok(!staminaBar(10, 18).includes('is-winded'));
  assert.ok(!staminaBar(0, 18).includes('is-winded'));
});

test("on the heroes' pick a player sees their side choose and can raise a hand", () => {
  const html = bandHtml(view(), t);
  assert.ok(html.includes('YourSideChooses'));
  assert.ok(html.includes('data-fight="hand"'));
  assert.ok(html.includes('data-fight="start"'));
  assert.ok(!html.includes('Malice'));
});

test('the Director sees Malice; players never do', () => {
  assert.ok(bandHtml(view({ gm: true }), t).includes('Malice'));
  assert.ok(!liveHtml(view(), t).includes('Malice'));
});

test('while someone acts, only their owner can end the turn', () => {
  assert.ok(bandHtml(view({ acting: { id: 'c1', name: 'Tyne', mine: true, canEnd: true } }), t).includes('data-fight="end"'));
  assert.ok(!bandHtml(view({ acting: { id: 'c1', name: 'Tyne', mine: false, canEnd: false } }), t).includes('data-fight="end"'));
});

test('when the round is over the Director starts the next one', () => {
  assert.ok(bandHtml(view({ gm: true, roundOver: true }), t).includes('data-fight="round"'));
  assert.ok(!bandHtml(view({ roundOver: true }), t).includes('data-fight="round"'));
});

test("players don't see the Director's Stamina numbers", () => {
  assert.ok(!liveHtml(view(), t).includes('15</b>/15'));
  assert.ok(liveHtml(view({ gm: true }), t).includes('15</b>/15'));
});

test('hero cards the viewer may move are draggable', () => {
  assert.ok(liveHtml(view(), t).includes('draggable="true"'));
  assert.ok(!liveHtml(view({ heroes: [hero({ mine: false })] }), t).includes('draggable="true"'));
});

test('the Director sees what Malice the next round brings', () => {
  const html = bandHtml(view({ gm: true, malice: 4, maliceNext: 6 }), (k, d) => (k === 'MaliceNext' ? `Malice ${d.n}, +${d.next} next round` : k));
  assert.ok(html.includes('Malice 4, +6 next round'));
});

test("a hero's effects show as circles in the tab, with a hover line and the rule for explain", () => {
  const effects = [{ id: 'e1', status: 'slowed', name: 'Slowed', img: 'snail.svg', end: 'save', by: 'Stalker 1', colour: '#4aa3c9' }];
  const html = liveHtml(view({ heroes: [hero({ effects })] }), t);
  assert.ok(html.includes('cs-fxdot end-save'));
  assert.ok(html.includes('data-status-id="slowed"'));
  assert.ok(html.includes('Effects.By'));
});

test('Malice features sit in the band on every pick for the Director, never for players', () => {
  const features = [{ title: 'Goblins', items: [{ name: 'Spit', cost: '2 M', dim: false, lines: ['It bites'] }, { name: 'Roar', cost: '9 M', dim: true, lines: ['Loud'] }] }];
  for (const pick of ['heroes', 'foes', 'director']) {
    const gm = bandHtml(view({ gm: true, pick, maliceFeatures: features }), t);
    assert.ok(gm.includes('<details') && gm.includes('MaliceMoreOne') && !gm.includes('Roar'), pick);
    const player = bandHtml(view({ gm: false, pick, maliceFeatures: features }), t);
    assert.ok(!player.includes('Spit') && !player.includes('cs-fmalice'), pick);
  }
});
