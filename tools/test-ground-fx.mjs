/** Ground that stays: which abilities leave any, the squares it covers, and that every kind draws. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { GROUNDS, MAX_PIECES, drawGround, groundFor, squaresIn } from '../scripts/_ground-fx.mjs';

test('an area that lasts leaves ground by its name, then its damage', () => {
  const stays = 'The area is difficult terrain until the end of the encounter.';
  assert.equal(groundFor({ name: 'Acid Spew', text: stays }), 'acid');
  assert.equal(groundFor({ name: 'Web', text: stays }), 'thorns');
  assert.equal(groundFor({ name: 'Swamp Gas', text: stays }), 'fog');
  assert.equal(groundFor({ name: 'Lay Waste', text: stays, damageTypes: ['fire'] }), 'fire');
  assert.equal(groundFor({ name: 'Erupt', text: `The ground splits open. ${stays}` }), 'rubble');
});

test('an area that only strikes, or whose words name no ground, leaves nothing', () => {
  assert.equal(groundFor({ name: 'Inhale', damageTypes: ['corruption'], text: 'It can fly until the end of the encounter.' }), null);
  assert.equal(groundFor({ name: 'Kill Zone', text: 'The area is difficult terrain until the start of its next turn.' }), null);
  assert.equal(groundFor({ name: 'Fireball', text: 'Each enemy in the area burns.', damageTypes: ['fire'] }), null);
  assert.equal(groundFor(), null);
});

test('squares are those whose middle is inside, in larger pieces when there are many', () => {
  assert.deepEqual(squaresIn({ x: 100, y: 100, width: 200, height: 100 }, 100, () => true), [{ x: 1.5, y: 1.5 }, { x: 2.5, y: 1.5 }]);
  assert.equal(squaresIn({ x: 0, y: 0, width: 200, height: 100 }, 100, (p) => p.x < 100).length, 1);
  const big = squaresIn({ x: 0, y: 0, width: 1100, height: 1100 }, 100, () => true);
  assert.ok(big.length <= MAX_PIECES);
  assert.equal(big.reduce((n, q) => n + (q.n ?? 1) ** 2, 0), 121, 'every square is still covered once');
  assert.ok(squaresIn({ x: 0, y: 0, width: 3000, height: 3000 }, 100, () => true).length <= MAX_PIECES);
  assert.deepEqual(squaresIn({ x: NaN, y: 0, width: 1, height: 1 }, 100, () => true), []);
});

test('every kind draws finite numbers from its first moment to its last', () => {
  for (const kind of GROUNDS) {
    let drawn = 0;
    const K = { d: (o) => { drawn++; for (const [k, v] of Object.entries(o)) for (const n of [v].flat()) if (typeof n === 'number') assert.ok(Number.isFinite(n), `${kind} ${k}`); } };
    for (const [age, gone, t] of [[0.2, 0, 0], [3, 0, 3], [9, 0.5, 9], [9, 1, 9]]) drawGround(K, kind, [{ x: 1.5, y: 1.5 }, { x: 2.5, y: 1.5 }], age, gone, t);
    assert.ok(drawn > 0, kind);
  }
});
