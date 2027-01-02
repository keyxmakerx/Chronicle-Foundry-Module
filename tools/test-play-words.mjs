#!/usr/bin/env node
/**
 * What an ability's play is told in, and who may ask past it: the words come
 * only from the play, and an ask or an answer counts only from the person the
 * socket says sent it.
 *
 * Run: `node --test tools/test-play-words.mjs`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { playChecks, playRoll } from '../scripts/_ability-play.mjs';
import { barWords, cardFace, reasonLines, shortWords, spendWords, testLines } from '../scripts/_play-words.mjs';
import { PLAY_ANSWER, PLAY_ASK, addAsk, dropAsk, readAnswer, readAsk } from '../scripts/_play-asks.mjs';

const WORDS = JSON.parse(readFileSync(new URL('../lang/en.json', import.meta.url), 'utf8')).CHRONICLE.Fight.Play;
/** Fails on a key the language file doesn't have. */
const t = (key, data = {}) => {
  const word = key.split('.').reduce((o, k) => o?.[k], WORDS);
  assert.equal(typeof word, 'string', `no words for ${key}`);
  return word.replace(/\{(\w+)\}/g, (_, k) => { assert.ok(k in data, `${key} wants ${k}`); return data[k]; });
};

const pay = (have, cost, min = 0) => ({ have, cost, min, label: 'Piety' });
const bar = (p) => playChecks({ type: 'main', inFight: true, mine: true, ...p }).find((c) => !c.ok);

test('every reason an ability can be stopped for has words, for the player and the Director', () => {
  const bars = [
    bar({ mine: false }), bar({ used: ['main'] }), bar({ type: 'maneuver', used: ['main', 'maneuver'] }), bar({ type: 'move', used: ['main', 'move'] }),
    bar({ type: 'triggered', triggerUsed: true }), bar({ pay: pay(4, 5) }), bar({ states: ['dazed', 'grabbed'] }), bar({ states: ['other'] }),
    bar({ targets: [{ look: 'far' }] }), bar({ targets: [{ look: 'blocked' }] }), bar({ targets: [] }),
  ];
  for (const b of bars) assert.ok(barWords(b, t).endsWith('.'));
  for (const b of bars.slice(0, -1)) assert.ok(shortWords(b, t));
  assert.equal(barWords(bars[5], t), 'You have 4 Piety and it costs 5.');
  assert.equal(shortWords(bars[5], t), '1 Piety short');
});

test('a hero whose resource may go below zero is short only past that', () => {
  assert.equal(bar({ pay: pay(1, 3, -2) }), undefined);
  assert.equal(bar({ pay: pay(0, 3, -2) }).data.short, 1);
});

test('a free strike off the turn is an opportunity attack and isn’t held to it', () => {
  assert.equal(bar({ mine: false, freeStrike: true }), undefined);
  assert.equal(bar({ mine: true, freeStrike: true, used: ['main'] }).why, 'ActionGone');
});

test('over a creature the card shows the chance of the middle result or better, and why', () => {
  const roll = playRoll({ bonus: 2, edges: 1, reasons: [{ k: 'HighGround', edge: 1 }] });
  const play = { shape: 'pick', roll: playRoll({ bonus: 2 }), checks: [] };
  const f = cardFace({ name: 'Hammer', at: 'River ogre', over: true, row: { look: 'pick', roll }, play, hit: 8, stop: '' }, t);
  assert.equal(f.big, '79%');
  assert.equal(f.hits, 'hits for 8 or more');
  assert.deepEqual(f.lines, ['2d10 + 4', 'Edge: above them']);
  // Before it is over anybody: the dice, and no chance of hitting nobody.
  const away = cardFace({ name: 'Hammer', at: '', row: null, play, hit: 8, stop: '' }, t);
  assert.deepEqual([away.big, away.at, away.lines], ['', '', ['2d10 + 2']]);
});

test('a creature past a wall or out of reach gets the reason and no chance', () => {
  const play = { shape: 'pick', roll: null, checks: [] };
  for (const [look, no] of [['blocked', 'A wall is between'], ['far', 'Too far away']]) {
    const f = cardFace({ name: 'Hammer', at: '', over: true, row: { look }, play, hit: 8, stop: '' }, t);
    assert.deepEqual([f.at, f.no, f.big, f.lines], ['at someone', no, '', []]);
  }
});

test('an unexplained edge or bane is said as a plain count, and every reason has words', () => {
  assert.deepEqual(reasonLines(playRoll({ bonus: 0, edges: 2, banes: 1 }), t), ['2 more edges, from an effect or a bonus', '1 more bane, from an effect or a penalty']);
  for (const k of Object.keys(WORDS.Reason)) assert.ok(reasonLines({ reasons: [{ k, edge: -2 }] }, t)[0].startsWith('Double bane: '));
});

test('what it spends leaves out Malice nobody may know, and a hidden creature’s test has no name', () => {
  const play = (have) => ({ checks: playChecks({ type: 'main', pay: { have, cost: 3, min: 0, label: 'Malice' } }) });
  assert.equal(spendWords(play(6), 'main', t, { own: false }), 'Its main action. Leaves 3 Malice.');
  assert.equal(spendWords(play(null), 'main', t, { own: false }), 'Its main action.');
  const rows = ['a', 'b'].map((id) => ({ id, roll: playRoll({ bonus: 1 }) }));
  assert.deepEqual(testLines({ rows }, (id) => (id === 'a' ? 'Ilse' : ''), t, 1), ['Ilse: 45% for the worst result (2d10 + 1)', 'and 1 more']);
});

const ask = (over = {}) => ({ type: PLAY_ASK, askId: 'a1', item: 'Actor.x.Item.y', why: 'CantPay', ...over });
const known = (sender) => (sender === 'ana' ? { name: 'Ilse', ability: 'Sermon' } : null);

test('an ask counts only from somebody who plays that hero, by the socket’s own sender', () => {
  assert.deepEqual(readAsk(ask(), 'ana', known), { id: 'a1', from: 'ana', item: 'Actor.x.Item.y', why: 'CantPay', name: 'Ilse', ability: 'Sermon' });
  assert.equal(readAsk(ask({ from: 'ana', name: 'Ilse' }), 'bo', known), null);
  for (const bad of [{ why: 'Because' }, { askId: '<b>' }, { item: 4 }, { type: 'x' }]) assert.equal(readAsk(ask(bad), 'ana', known), null);
});

test('asking twice is one line, one player can’t fill the screen, and only the asker takes an ask back', () => {
  let list = [];
  for (let i = 0; i < 6; i += 1) list = addAsk(list, { id: `i${i}`, item: `it${i % 5}`, from: 'ana' });
  assert.deepEqual(list.map((a) => a.id), ['i3', 'i4', 'i5']);
  list = addAsk(list, { id: 'b', item: 'it4', from: 'bo' });
  assert.equal(list.length, 4);
  assert.equal(dropAsk(list, 'b', 'ana').length, 4);
  assert.equal(dropAsk(list, 'b', 'bo').length, 3);
});

test('an answer counts only from a Director, to this person, for the ask that is open', () => {
  const msg = { type: PLAY_ANSWER, askId: 'a1', toUserId: 'ana', yes: true };
  const here = { fromGM: true, userId: 'ana', askId: 'a1' };
  assert.equal(readAnswer(msg, here), true);
  assert.equal(readAnswer({ ...msg, yes: 'true' }, here), false);
  for (const bad of [{ fromGM: false }, { userId: 'bo' }, { askId: 'a2' }, { askId: undefined }]) assert.equal(readAnswer(msg, { ...here, ...bad }), null);
});
