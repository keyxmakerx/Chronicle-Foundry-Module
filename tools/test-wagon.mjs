/**
 * A wagon hitched to a mount: where it stands, what it catches, and how the
 * shafts are drawn (`scripts/_wagon.mjs`).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { centreOf, heading, hitchDistance, hitchTarget, nearTurn, shaftLines, trailPlace } from '../scripts/_wagon.mjs';

const grid = { size: 100 };
const wagon = (x, y, rotation = 0, extra = {}) => ({ id: 'w', x, y, width: 2, height: 3, rotation, ...extra });
const goat = (x, y, extra = {}) => ({ id: 'g', x, y, width: 2, height: 2, marked: true, ...extra });

test('a hitched wagon faces its mount and trails it at the hitching distance', () => {
  const m = goat(600, 300);
  const at = trailPlace(wagon(100, 250), m, grid);
  const c = centreOf({ ...at, width: 2, height: 3 }, grid);
  const mc = centreOf(m, grid);
  assert.ok(Math.abs(Math.hypot(mc.x - c.x, mc.y - c.y) - hitchDistance(wagon(0, 0), m, grid)) < 1.5);
  assert.ok(Math.abs(nearTurn(0, heading(c, mc)) - at.rotation) < 1, 'front points at the mount');
  assert.ok(c.x < mc.x, 'behind it');
});

test('the mount walking away pulls the wagon round behind it', () => {
  let w = wagon(100, 250);
  let m = goat(600, 300);
  w = { ...w, ...trailPlace(w, m, grid) };
  m = goat(600, 800);
  w = { ...w, ...trailPlace(w, m, grid) };
  const c = centreOf(w, grid);
  assert.ok(c.y < 900 && c.y > 300, 'trails on the way down');
  assert.ok(Math.abs(w.rotation - 180) < 60, 'turned to face downwards');
});

test('turns take the short way round', () => {
  assert.equal(nearTurn(350, 10), 370);
  assert.equal(nearTurn(10, 350), -10);
  assert.equal(nearTurn(0, 90), 90);
});

test('a wagon let go beside a marked mount catches it; an unmarked one, far away or another floor, never', () => {
  const w = wagon(300, 250);
  assert.equal(hitchTarget(w, [goat(600, 300)], grid)?.id, 'g');
  assert.equal(hitchTarget(w, [goat(600, 300, { marked: false })], grid), null);
  assert.equal(hitchTarget(w, [goat(1400, 300)], grid), null);
  assert.equal(hitchTarget(w, [goat(600, 300, { level: 'up' })], grid), null);
  assert.equal(hitchTarget(w, [goat(600, 300, { elevation: 30 })], grid), null);
  assert.equal(hitchTarget(w, [goat(900, 300, { id: 'far' }), goat(600, 300, { id: 'near' })], grid)?.id, 'near', 'the nearest wins');
});

test('two shafts run from the wagon front to one knot on the mount', () => {
  const { shafts, knot } = shaftLines({ x: 0, y: 0 }, 0, { w: 200, h: 300 }, { x: 0, y: -300 }, 100);
  assert.equal(shafts.length, 2);
  for (const [x1, y1, x2, y2] of shafts) {
    assert.ok(y1 < 0 && y1 > -150, 'starts at the wagon front');
    assert.deepEqual([x2, y2], [knot.x, knot.y]);
  }
  assert.ok(Math.abs(knot.y - -205) < 1, 'knot sits on the mount edge nearest the wagon');
  assert.ok(shafts[0][0] !== shafts[1][0], 'one each side');
});

test('dragged together with its mount, a wagon is still at it; pulled away, it is not', async () => {
  const { stillAtMount } = await import('../scripts/_wagon.mjs');
  const m = goat(600, 300);
  const w = { ...wagon(100, 250), ...trailPlace(wagon(100, 250), m, grid) };
  assert.equal(stillAtMount(w, m, grid), true);
  assert.equal(stillAtMount({ ...w, x: w.x + 300, y: w.y + 300 }, goat(900, 600), grid), true, 'both moved the same way');
  assert.equal(stillAtMount({ ...w, x: w.x - 400 }, m, grid), false);
});

test('a path through a closed wall is stopped; an open door or a wall that lets movement pass is not', async () => {
  const { crossesWall } = await import('../scripts/_wagon.mjs');
  const wall = (blocks) => ({ c: [500, 0, 500, 1000], blocks });
  assert.equal(crossesWall({ x: 400, y: 500 }, { x: 600, y: 500 }, [wall(true)]), true);
  assert.equal(crossesWall({ x: 400, y: 500 }, { x: 600, y: 500 }, [wall(false)]), false);
  assert.equal(crossesWall({ x: 400, y: 500 }, { x: 450, y: 900 }, [wall(true)]), false, 'stays on one side');
});

test('following its tracks, the wagon takes a corner where the mount did', async () => {
  const { trackPlace, startTrail } = await import('../scripts/_wagon.mjs');
  const m0 = goat(600, 300);
  let w = { ...wagon(100, 250), ...trailPlace(wagon(100, 250), m0, grid) };
  let trail = startTrail(w, m0, grid);
  // The mount walks right two squares, then down four.
  const m1 = goat(800, 300);
  let at = trackPlace(w, m1, trail, [centreOf(m1, grid)], grid);
  w = { ...w, ...at }; trail = at.trail;
  assert.ok(Math.abs(((w.rotation % 360) + 360) % 360 - 90) < 2, 'still facing right after a straight walk');
  const m2 = goat(800, 700);
  at = trackPlace(w, m2, trail, [centreOf(m2, grid)], grid);
  const c = centreOf({ ...w, ...at }, grid);
  // Corner at (900, 400). The wagon is on the tracks: its centre near the
  // corner, turned partway, and never inside the corner's cut.
  assert.ok(c.x <= 900.5, 'never past the line the mount walked');
  assert.ok(Math.hypot(c.x - 900, c.y - 400) < 160, 'round the bend');
  assert.ok(at.trail.length >= 2 && at.trail.length <= 40);
});

test('riders sit in the bed, smaller as it fills, and past six ride on the count', async () => {
  const { seatOf, seatPlace, inWagon, SEATS_SHOWN } = await import('../scripts/_wagon.mjs');
  assert.equal(SEATS_SHOWN, 6);
  const one = seatOf(0, 1), two = seatOf(0, 2), six = seatOf(0, 6);
  assert.ok(one.d >= two.d && two.d > six.d, 'smaller as more climb in');
  assert.ok(six.d > 0.2, 'six still big enough to click');
  for (let n = 1; n <= 6; n++) {
    for (let i = 0; i < n; i++) {
      const s = seatOf(i, n);
      assert.ok(s.shown && Math.abs(s.x) + s.d / 2 <= 0.3 && Math.abs(s.y) <= 0.45, `seat ${i} of ${n} inside the bed`);
    }
  }
  assert.equal(seatOf(6, 8).shown, false);
  assert.equal(seatOf(7, 8).shown, false);
  // On a wagon facing right, a seat's left-right offset turns into up-down.
  const w = { x: 0, y: 0, width: 2, height: 3, rotation: 90 };
  const at = seatPlace(w, 0, 3, { width: 1, height: 1 }, grid);
  assert.ok(at.shown && at.scale > 0 && at.scale < 1);
  assert.ok(inWagon(w, { x: 100, y: 150 }, grid));
  assert.ok(!inWagon({ ...w, rotation: 0 }, { x: 190, y: 150 }, grid), 'outside the bed');
});
