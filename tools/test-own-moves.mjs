/** A hero's own moves, how an enemy goes, and showing your hand: what is kept, believed and drawn. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { PARTS, changeOwn, lendsAStrike, madeFor, madeMove, swingLine } from '../scripts/_own-moves.mjs';
import { ENDINGS, MOVE_LENGTH } from '../scripts/_move-fx.mjs';
import { dropped, readEnding, usualEnding } from '../scripts/_endings.mjs';
import { MAX_MARKS, marksAfter, readHand, toggleSquare } from '../scripts/_show-hand.mjs';
import { playMove } from '../scripts/_move-fx-plays.mjs';
import { drawGround } from '../scripts/_ground-fx.mjs';

test('a drawn line is spaced evenly, kept near its target and refused when it is no line', () => {
  const line = swingLine([[-1, 0], [-0.9, 0], [1, 0]]);
  assert.equal(line.length, 24);
  assert.deepEqual([line[0], line[23]], [[-1, 0], [1, 0]]);
  const step = line[1][0] - line[0][0];
  assert.ok(line.every((p, i) => !i || Math.abs(p[0] - line[i - 1][0] - step) < 0.003));
  assert.ok(swingLine([[-99, 0], [99, 0]]).every(([x]) => Math.abs(x) <= 2));
  for (const bad of [null, [], [[0, 0]], [[0, 0], [0.1, 0]], [[0, 0], ['x', 1]], [[0, 0], null], 'line']) assert.equal(swingLine(bad), null);
  assert.deepEqual(swingLine(line), line, 'reading it back changes nothing');
});

test('a built move is only ever made of known parts, and is found by its ability', () => {
  const made = { start: 'stamp', hit: 'drop', after: 'crows', say: '  Not\n today  ' };
  assert.equal(madeMove(made).say, 'Not today');
  assert.equal(madeMove({ ...made, hit: 'nuke' }), null);
  assert.equal(madeMove({ ...made, say: 'x'.repeat(99) }).say.length, 32);
  let flag = changeOwn({}, { ability: 'Brutal Slam', made });
  flag = changeOwn(flag, { swing: [[-1, 0], [1, 0]] });
  assert.equal(madeFor(flag, 'Brutal Slam').hit, 'drop');
  assert.equal(madeFor(flag, 'Other'), null);
  assert.equal(madeFor(flag, 'constructor'), null);
  assert.ok(flag.swing);
  flag = changeOwn(flag, { ability: 'Brutal Slam', made: null });
  assert.equal(madeFor(flag, 'Brutal Slam'), null);
  assert.ok(flag.swing, 'taking a move away leaves the swing');
});

test('only an ability that hands an ally a strike pairs two heroes', () => {
  assert.ok(lendsAStrike('The target can make a free strike.'));
  assert.ok(lendsAStrike('Each target can use a signature ability against the enemy.'));
  assert.equal(lendsAStrike('The target regains Stamina.'), false);
  assert.equal(lendsAStrike('You can make a free strike.'), false);
  assert.equal(lendsAStrike('You make the power roll with an edge.'), false);
});

test('an ending is asked for once someone goes down, and only a real choice is read', () => {
  assert.ok(dropped(4, 0)); assert.ok(dropped(4, -3));
  assert.equal(dropped(0, -3), false); assert.equal(dropped(4, 1), false); assert.equal(dropped(4, NaN), false); assert.equal(dropped(undefined, 0), false);
  assert.equal(usualEnding('ash', 'a'), 'ash');
  assert.ok(ENDINGS.includes(usualEnding('bogus', 'Actor.x')));
  assert.equal(usualEnding(null, 'Actor.x'), usualEnding(null, 'Actor.x'));
  assert.equal(readEnding({ type: 'chronicle.ending', ending: 'explode', actorUuid: 'a' }), null);
  assert.deepEqual(readEnding({ type: 'chronicle.ending', ending: 'ash', actorUuid: 'a' }), { ending: 'ash', actorUuid: 'a' });
});

test('marks outlast the turns before their creature, and go when its own ends', () => {
  assert.deepEqual(marksAfter(false, false), { acted: false, over: false });
  assert.deepEqual(marksAfter(false, true), { acted: true, over: false });
  assert.deepEqual(marksAfter(true, false), { acted: true, over: true });
});

test('a message about marks is cleaned, and squares toggle', () => {
  const ok = { type: 'chronicle.hand', op: 'show', sceneId: 's', tokenId: 't', squares: [{ x: 1.5, y: 2.5 }, { x: 'a', y: 1 }, null] };
  assert.deepEqual(readHand(ok).squares, [{ x: 1.5, y: 2.5 }]);
  assert.equal(readHand({ ...ok, squares: [] }), null);
  assert.equal(readHand({ ...ok, op: 'delete' }), null);
  assert.ok(readHand({ ...ok, squares: Array(900).fill({ x: 1, y: 1 }) }).squares.length <= MAX_MARKS);
  const q = { x: 1, y: 1 };
  assert.deepEqual(toggleSquare(toggleSquare([], q, true), q, true), [q]);
  assert.deepEqual(toggleSquare([q], q, false), []);
});

test('every one of them draws finite numbers at every moment', () => {
  const at = (x, y, r = 0.46) => ({ id: `${x},${y}`, x, y, r });
  const finite = (o, what) => { for (const [k, v] of Object.entries(o)) for (const n of [v].flat(2)) if (typeof n === 'number') assert.ok(Number.isFinite(n), `${what} ${k}`); };
  for (const move of [...ENDINGS, 'land', 'swing', 'together', ...PARTS.start.flatMap((start, i) => [{ start, hit: PARTS.hit[i], after: PARTS.after[i], say: 'x' }])]) {
    const name = typeof move === 'string' ? move : 'made';
    for (let t = 0; t <= MOVE_LENGTH[name]; t += 0.05) {
      const poses = new Map(), d = (o) => finite(o, name);
      playMove(name, t, { a: at(4, 4), bs: [at(5, 4, 0.9)], squad: [], foe: null, friend: at(3, 4), cells: [{ x: 5.5, y: 4.5 }], swing: swingLine([[-1, 0], [1, 0.5]]), made: move, from: at(4, 4), to: at(4, 4), words: 'x', pose: (s) => { if (!poses.has(s.id)) poses.set(s.id, { x: 0, y: 0, z: 0, r: 0, q: 0, s: 1, a: 1, dk: 0, top: 0 }); return poses.get(s.id); }, d, face: (_s, o) => d(o), brush: (pts, w, h, e, o) => d({ pts, w, h, e, ...o }), line: (pts, w, o) => d({ pts, w, ...o }), over: (fn) => fn(), dim: () => {}, ripple: d, type: () => {} });
      for (const p of poses.values()) finite(p, name);
    }
  }
  drawGround({ d: (o) => finite(o, 'told'), brush: (pts) => finite({ pts }, 'told') }, 'told', [{ x: 1.5, y: 1.5 }], 1, 0, 1, 0.4);
});
