/**
 * Chronicle Sync - what an ability's use comes to, before it is used (pure)
 *
 * Plain data in and out: whether a Draw Steel ability can be used now and, if
 * not, why; what is rolled against each creature it reaches and why; and the
 * test its targets make.
 *
 * Nothing here stops a use by itself. A check that fails is a reason, and
 * who may go past it (the Director, or a player the Director allows) is
 * `aim.mjs`'s to settle.
 *
 * The edges and banes are Draw Steel's own counts. The reasons are worked out
 * beside them, and any the reasons don't cover are said as a plain count, so
 * the words never claim more or less than what is rolled.
 */

import { rollLabel, rollNet, tierOdds } from './_ability-odds.mjs';

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** The parts of a turn an ability's type uses up. */
const SPENDS = Object.freeze({ main: 'main', maneuver: 'maneuver', move: 'move' });

/**
 * @typedef {object} Check
 * @property {'turn'|'action'|'trigger'|'cost'|'state'|'target'} k
 * @property {boolean} ok
 * @property {string} why   A key for the words, '' when it passes.
 * @property {object} [data]
 */

/**
 * Whether an ability can be used now, most pressing reason first.
 * @param {object} p
 * @param {string} p.type  the ability's own type
 * @param {boolean} [p.inFight]  outside a fight turns and actions don't count
 * @param {boolean} [p.mine]  whether it is this creature's turn
 * @param {string[]} [p.used]  the parts of the turn already used
 * @param {boolean} [p.triggerUsed]  whether its triggered action of the round is gone
 * @param {boolean} [p.freeStrike]  a free strike off the turn is an opportunity attack, so it isn't held to the turn
 * @param {{cost: number, have: number|null, min: number, label: string}|null} [p.pay]  `have` is null when this person may not know it
 * @param {string[]} [p.states]  names of the conditions that forbid it
 * @param {{look: string}[]|null} [p.targets]  null when it picks nobody, or that can't be measured
 * @returns {Check[]}
 */
export function playChecks({ type, inFight = false, mine = false, used = [], triggerUsed = false, freeStrike = false, pay = null, states = [], targets = null }) {
  const out = [];
  const add = (k, ok, why, data) => out.push({ k, ok, why: ok ? '' : why, ...(data ? { data } : {}) });
  const slot = SPENDS[type];
  if (inFight && (slot || type === 'freeManeuver') && (mine || !freeStrike)) {
    if (!mine) add('turn', false, 'NotYourTurn');
    else if (slot) {
      // A main action can be given up for a maneuver or a move.
      const gone = used.includes(slot) && (slot === 'main' || used.includes('main'));
      add('action', !gone, 'ActionGone', { slot, main: !gone && used.includes(slot) });
    }
  }
  if (inFight && type === 'triggered') add('trigger', !triggerUsed, 'TriggerGone');
  if (pay && num(pay.cost) > 0) {
    const known = pay.have !== null && pay.have !== undefined;
    const left = known ? num(pay.have) - num(pay.cost) : null;
    add('cost', !known || left >= num(pay.min), 'CantPay', { cost: num(pay.cost), have: known ? num(pay.have) : null, label: String(pay.label ?? ''), left, short: known ? Math.max(0, num(pay.min) - left) : 0 });
  }
  if (states.length) add('state', false, 'StateForbids', { states: [...states] });
  if (targets) {
    const some = (look) => targets.some((x) => x.look === look);
    add('target', some('pick'), some('blocked') ? 'NoLine' : some('far') ? 'TooFar' : 'NobodyHere');
  }
  return out;
}

/** The first thing standing in the way, or null. */
export function firstBar(checks) {
  return checks.find((c) => !c.ok) ?? null;
}

/**
 * Why an ability's roll has the edges and banes it has before any target.
 * @param {{statuses?: {has: (s: string) => boolean}, strike?: boolean}} p
 */
export function ownReasons({ statuses, strike = false }) {
  const has = (s) => !!statuses?.has?.(s);
  const out = [];
  if (has('weakened')) out.push({ k: 'Weakened', edge: -1 });
  if (has('restrained')) out.push({ k: 'Restrained', edge: -1 });
  if (has('prone') && strike) out.push({ k: 'Prone', edge: -1 });
  return out;
}

/**
 * Why a roll against one creature has the edges and banes it has.
 * @param {object} f  what is so, each true or false
 */
export function targetReasons(f) {
  const out = [];
  const say = (on, k, edge) => { if (on) out.push({ k, edge }); };
  say(f.prone && f.melee, 'TargetProne', 1);
  say(f.restrained, 'TargetRestrained', 1);
  say(f.surprised, 'TargetSurprised', 1);
  say(f.flanking, 'Flanking', 1);
  say(f.highGround, 'HighGround', 1);
  say(f.fearsYou, 'FearsYou', 1);
  say(f.youFear, 'YouFear', -1);
  say(f.grabbedByOther, 'GrabbedByOther', -1);
  say(f.tauntedByOther, 'TauntedByOther', -2);
  say(f.foeBeside, 'FoeBeside', -1);
  return out;
}

/**
 * One roll: its dice, the chance of each result, and the reasons. What Draw
 * Steel counts and the reasons don't cover comes back as `more`.
 * @param {{bonus: number|null, edges?: number, banes?: number, crit?: number, reasons?: {k: string, edge: number}[]}} p
 */
export function playRoll({ bonus, edges = 0, banes = 0, crit = 19, reasons = [] }) {
  const sum = (sign) => reasons.reduce((n, r) => n + (Math.sign(r.edge) === sign ? Math.abs(r.edge) : 0), 0);
  const net = rollNet(edges, banes);
  const more = { edges: Math.max(0, num(edges) - sum(1)), banes: Math.max(0, num(banes) - sum(-1)) };
  // A reason Draw Steel didn't count is not one: the count is what is rolled.
  const fits = sum(1) <= num(edges) && sum(-1) <= num(banes);
  const base = { net, edges: num(edges), banes: num(banes), reasons: fits ? reasons : [], more: fits ? more : { edges: num(edges), banes: num(banes) } };
  if (bonus === null || bonus === undefined) return { ...base, odds: null, dice: null, shift: null };
  return { ...base, odds: tierOdds(bonus, net, crit), ...rollLabel(bonus, net) };
}

/** Whether a creature in reach can also be picked: a wall between them stops it. */
export function seenLook(look, line) {
  return look === 'pick' && line === false ? 'blocked' : look;
}

/**
 * How an ability finds who it affects, for the words on the play.
 * @param {{distance?: {type?: string}, target?: {type?: string, value?: number}}} system
 * @returns {'self'|'area'|'pick'|'words'}
 */
export function playShape(system) {
  const d = system?.distance?.type;
  if (['burst', 'aura', 'cube', 'line', 'wall'].includes(d)) return 'area';
  const t = system?.target?.type;
  if (['melee', 'ranged', 'meleeRanged'].includes(d) && t && t !== 'self' && t !== 'special') return 'pick';
  return d === 'self' || t === 'self' ? 'self' : 'words';
}
