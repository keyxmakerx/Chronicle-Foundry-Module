import test from 'node:test';
import assert from 'node:assert/strict';
import { ASK_MS, answersIn, asksIn, cleanAsk, heroesToRoll, waits } from '../scripts/_roll-ask.mjs';

const raw = { key: 'k1', test: 'intuition', skill: 'alertness', question: '  Who hears\n the bell? ', heroes: ['a', 'b', 'a', 7] };
const may = () => true;
const roll = (actorId, total, at, more = {}) => ({ flags: { rollAnswer: { key: 'k1', actorId } }, actorId, total, tier: 2, at, mayRoll: may, ...more });

test('an ask is rebuilt from its flag, and nonsense is no ask', () => {
  assert.deepEqual(cleanAsk(raw), { key: 'k1', test: 'intuition', skill: 'alertness', question: 'Who hears the bell?', heroes: ['a', 'b'], closed: false });
  for (const bad of [null, {}, { ...raw, test: 'luck' }, { ...raw, heroes: [] }, { ...raw, key: '<b>' }]) assert.equal(cleanAsk(bad), null);
});

test('only a GM asks', () => {
  const list = asksIn([{ id: 'm1', flags: { rollAsk: raw }, fromGM: false, at: 1 }, { id: 'm2', flags: { rollAsk: raw }, fromGM: true, at: 2 }]);
  assert.deepEqual(list.map((a) => a.messageId), ['m2']);
});

test('the first roll counts, from somebody who may roll for that hero, as that hero', () => {
  const ask = cleanAsk(raw);
  const got = answersIn(ask, [roll('a', 19, 20), roll('a', 9, 10), roll('b', 12, 5, { mayRoll: () => false }), roll('b', 15, 6, { actorId: 'z' }), roll('c', 15, 6)]);
  assert.deepEqual([...got], [['a', { total: 9, tier: 2, seen: true }]]);
});

test('a player answers for their own character before the heroes they merely own', () => {
  const ask = cleanAsk(raw);
  assert.deepEqual(heroesToRoll(ask, { mine: 'b', owned: ['a', 'b'], taken: [] }), ['b', 'a']);
  assert.deepEqual(heroesToRoll(ask, { mine: 'b', owned: ['a', 'b'], taken: ['a'] }), ['b'], 'a hero somebody at the table plays is theirs to roll');
  assert.deepEqual(heroesToRoll(ask, { mine: 'z', owned: ['a', 'b'], taken: ['a'] }), ['b']);
  assert.deepEqual(heroesToRoll(ask, { mine: null, owned: [], taken: [] }), []);
});

test('an ask goes once answered, closed or old', () => {
  const ask = { ...cleanAsk(raw), at: 1000 };
  assert.equal(waits(ask, 'a', new Map(), 2000), true);
  assert.equal(waits(ask, 'a', new Map([['a', {}]]), 2000), false);
  assert.equal(waits({ ...ask, closed: true }, 'a', new Map(), 2000), false);
  assert.equal(waits(ask, 'a', new Map(), 1000 + ASK_MS), false);
});
