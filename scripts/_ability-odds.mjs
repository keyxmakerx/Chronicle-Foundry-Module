/**
 * Pure rules for the odds the Chronicle hero sheet shows on an open ability:
 * the chance of each tier of a Draw Steel power roll, worked out from the
 * real dice rather than estimated.
 *
 * Draw Steel's power roll: 2d10 plus a bonus; tier 1 at 11 or less, tier 2 at
 * 12 to 16, tier 3 at 17 or more, and a natural roll at the ability's critical
 * threshold (19 unless the ability lowers it) is always tier 3. Edges and
 * banes are each held to 2, then cancel one for one. One edge left is +2 and
 * one bane -2; two shift the tier up or down instead (a critical never drops).
 */

const MAX_BOON = 2;
const clampBoon = (n) => Math.max(0, Math.min(MAX_BOON, Number.isFinite(n) ? n : 0));

/** The net Draw Steel rolls with: edges and banes each held to 2 first, then cancelled. */
export function rollNet(edges, banes) {
  return clampBoon(edges) - clampBoon(banes);
}

/**
 * The edges and banes to add for a pick on the sheet, so that the totals
 * Draw Steel's window holds stay within its 0 to 2 pickers. A total above 2
 * has no option in the window's drop-down, which would quietly send 0.
 * @param {number} picked  the net picked on the sheet, -2..2
 * @param {{edges?: number, banes?: number}} base  Draw Steel's own edges and banes on the hero
 */
export function extraFor(picked, base) {
  const want = modifiersFor(picked);
  const room = (have) => MAX_BOON - clampBoon(have);
  return {
    edges: Math.min(want.edges, room(base?.edges)),
    banes: Math.min(want.banes, room(base?.banes)),
  };
}

/** The net of edges over banes, held to -2..2 as Draw Steel counts it. */
export function netEdges(edges, banes) {
  const e = Number.isFinite(edges) ? edges : 0;
  const b = Number.isFinite(banes) ? banes : 0;
  return Math.max(-2, Math.min(2, e - b));
}

/** The flat change one leftover edge or bane makes; two shift the tier instead. */
export function flatFor(net) {
  return net === 1 ? 2 : net === -1 ? -2 : 0;
}

/**
 * Whole-number percentages of tier 1, 2 and 3 for 2d10 + bonus at a net.
 * @param {number} bonus  the roll's flat bonus before edges and banes
 * @param {number} net    rollNet(), -2..2
 * @param {number} [crit] the natural roll that is always tier 3
 * @returns {[number, number, number]}
 */
export function tierOdds(bonus, net, crit = 19) {
  const critAt = Number.isFinite(crit) && crit >= 2 ? crit : 19;
  const t = [0, 0, 0];
  const add = bonus + flatFor(net);
  for (let a = 1; a <= 10; a++) {
    for (let b = 1; b <= 10; b++) {
      const nat = a + b;
      const total = nat + add;
      let k = nat >= critAt || total >= 17 ? 2 : total >= 12 ? 1 : 0;
      if (net >= 2) k = Math.min(2, k + 1);
      if (net <= -2 && nat < critAt) k = Math.max(0, k - 1);
      t[k] += 1;
    }
  }
  return t;
}

/**
 * The flat bonus in a resolved power roll formula such as "2d10 + 2",
 * "2d10 + -1" or "2d10 + 2 - 1": the number terms after the 2d10 added up. Null when the
 * formula holds anything else (other dice, words left unresolved), because
 * then the odds can't be worked out and the sheet shows none.
 * @param {unknown} formula
 * @returns {number|null}
 */
export function flatBonus(formula) {
  if (typeof formula !== 'string') return null;
  const s = formula.replace(/\s+/g, '');
  // A negative characteristic resolves to "+ -1", so a term may carry two signs.
  const m = /^2d10((?:[+-][+-]?\d+)*)$/i.exec(s);
  if (!m) return null;
  let sum = 0;
  for (const [, signs, n] of m[1].matchAll(/([+-][+-]?)(\d+)/g)) {
    const negative = (signs.match(/-/g) ?? []).length % 2 === 1;
    sum += negative ? -Number(n) : Number(n);
  }
  return sum;
}

/** The label the Roll button carries: the dice, the bonus with the edge, and a tier shift. */
export function rollLabel(bonus, net) {
  const b = bonus + flatFor(net);
  const sign = b < 0 ? `− ${-b}` : `+ ${b}`;
  const shift = net >= 2 ? 'up' : net <= -2 ? 'down' : null;
  return { dice: `2d10 ${sign}`, shift };
}

/** The edges and banes to hand Draw Steel for a chosen net on the sheet. */
export function modifiersFor(net) {
  const n = netEdges(net, 0);
  return n >= 0 ? { edges: n, banes: 0 } : { edges: 0, banes: -n };
}

/** What a skill that applies adds to a Draw Steel test. */
export const SKILL_BONUS = 2;

/**
 * Draw Steel's own edges and banes on a characteristic test, before the
 * sheet's pick: the characteristic's, the conditions Draw Steel applies to
 * tests (weakened, and restrained on Might and Agility), and the chosen
 * skill's. The roll checks these against Draw Steel's window before it is
 * sent, so a rule this misses shows the window rather than wrong odds.
 * @param {{edges?: number, banes?: number}} chr  the characteristic
 * @param {string} key  the characteristic's key
 * @param {{has?: (s: string) => boolean}} [statuses]
 * @param {{edges?: number, banes?: number}} [skillMods]  the chosen skill's modifiers
 */
export function testBase(chr, key, statuses, skillMods) {
  const has = (s) => !!statuses?.has?.(s);
  let banes = (Number(chr?.banes) || 0) + (Number(skillMods?.banes) || 0);
  if (has('weakened')) banes += 1;
  if (has('restrained') && (key === 'might' || key === 'agility')) banes += 1;
  return { edges: (Number(chr?.edges) || 0) + (Number(skillMods?.edges) || 0), banes };
}
