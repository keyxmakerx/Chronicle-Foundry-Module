/** What an ability's use comes to, before it is used (scripts/_ability-play.mjs). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { firstBar, ownReasons, playChecks, playRoll, playShape, seenLook, targetReasons } from '../scripts/_ability-play.mjs';

const why = (p) => firstBar(playChecks(p))?.why ?? null;

test('outside a fight, turns and actions are not counted', () => {
  assert.deepEqual(playChecks({ type: 'main', used: ['main'] }), []);
});

test('a used action, somebody else’s turn and a spent trigger are reasons', () => {
  assert.equal(why({ type: 'main', inFight: true, mine: false }), 'NotYourTurn');
  assert.equal(why({ type: 'main', inFight: true, mine: true, used: ['main'] }), 'ActionGone');
  assert.equal(why({ type: 'main', inFight: true, mine: true, used: ['maneuver'] }), null);
  assert.equal(why({ type: 'triggered', inFight: true, triggerUsed: true }), 'TriggerGone');
  assert.equal(why({ type: 'freeTriggered', inFight: true, triggerUsed: true }), null);
  assert.equal(why({ type: 'triggered', inFight: true, mine: false }), null, 'a trigger is for other turns');
});

test('a main action can stand in for a second maneuver or move', () => {
  const [c] = playChecks({ type: 'maneuver', inFight: true, mine: true, used: ['maneuver'] });
  assert.equal(c.ok, true);
  assert.equal(c.data.main, true, 'and the play says it takes the main action');
  assert.equal(why({ type: 'maneuver', inFight: true, mine: true, used: ['maneuver', 'main'] }), 'ActionGone');
});

test('a cost is measured to the lowest the resource may go', () => {
  const pay = (have, min = 0) => why({ type: 'main', pay: { cost: 5, have, min, label: 'Wrath' } });
  assert.equal(pay(5), null);
  assert.equal(pay(4), 'CantPay');
  assert.equal(pay(3, -3), null, 'a Talent may go below zero');
});

test('a pool this person may not know is never shown or judged', () => {
  const [c] = playChecks({ type: 'main', pay: { cost: 2, have: null, min: 0, label: 'Malice' } });
  assert.equal(c.ok, true);
  assert.equal(c.data.have, null);
  assert.equal(c.data.left, null);
});

test('nobody to pick says what stands in the way', () => {
  const t = (...looks) => why({ type: 'main', targets: looks.map((look) => ({ look })) });
  assert.equal(t('pick', 'far'), null);
  assert.equal(t('far', 'blocked'), 'NoLine');
  assert.equal(t('far'), 'TooFar');
  assert.equal(t(), 'NobodyHere');
  assert.equal(why({ type: 'main', targets: null }), null, 'not measured is not a reason');
});

test('conditions that forbid an ability are named', () => {
  const c = firstBar(playChecks({ type: 'freeManeuver', states: ['Dazed'] }));
  assert.equal(c.why, 'StateForbids');
  assert.deepEqual(c.data.states, ['Dazed']);
});

test('the roll names why it has an edge or a bane', () => {
  const own = ownReasons({ statuses: new Set(['weakened', 'prone']), strike: false });
  assert.deepEqual(own.map((r) => r.k), ['Weakened'], 'prone only hurts a strike');
  const reasons = [...own, ...targetReasons({ flanking: true, prone: true, melee: true })];
  const r = playRoll({ bonus: 2, edges: 2, banes: 1, reasons });
  assert.equal(r.net, 1);
  assert.equal(r.dice, '2d10 + 4');
  assert.deepEqual(r.odds, [21, 43, 36]);
  assert.deepEqual(r.more, { edges: 0, banes: 0 });
});

test('an edge no reason covers is counted, and a reason Draw Steel did not count is dropped', () => {
  assert.deepEqual(playRoll({ bonus: 0, edges: 2, reasons: [{ k: 'Flanking', edge: 1 }] }).more, { edges: 1, banes: 0 });
  const wrong = playRoll({ bonus: 0, edges: 0, reasons: [{ k: 'Flanking', edge: 1 }] });
  assert.deepEqual(wrong.reasons, []);
  assert.equal(wrong.net, 0);
});

test('a roll whose bonus is not a plain number shows no odds', () => {
  const r = playRoll({ bonus: null, edges: 1 });
  assert.equal(r.odds, null);
  assert.equal(r.net, 1);
});

test('a wall between two creatures stops a pick, and not knowing does not', () => {
  assert.equal(seenLook('pick', false), 'blocked');
  assert.equal(seenLook('pick', true), 'pick');
  assert.equal(seenLook('pick', null), 'pick');
  assert.equal(seenLook('far', false), 'far');
});

test('an ability is a pick, an area, a use on yourself, or its own words', () => {
  const shape = (d, t) => playShape({ distance: { type: d }, target: { type: t } });
  assert.equal(shape('ranged', 'creature'), 'pick');
  assert.equal(shape('burst', 'enemy'), 'area');
  assert.equal(shape('self', 'self'), 'self');
  assert.equal(shape('ranged', 'special'), 'words');
});
