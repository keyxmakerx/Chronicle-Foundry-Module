/**
 * Chronicle Sync - reads one ability's whole play from the world
 *
 * Answers, for the person at this screen, whether a Draw Steel ability can be
 * used now, who it reaches, what is rolled against each of them and why, and
 * the test its targets make. It only reads; the rules are in `_ability-play.mjs`.
 *
 * What a player may not know is left out here, before anything is counted or
 * drawn. For a player the edges and banes are only those with a reason they
 * can see: an unexplained extra one would itself give a hidden creature away.
 * The roll is still Draw Steel's own, so it can differ from a player's
 * preview. The Director's play counts everything Draw Steel counts.
 */

import { firstBar, ownReasons, playChecks, playRoll, playShape, seenLook, targetReasons } from './_ability-play.mjs';
import { testBase } from './_ability-odds.mjs';

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const has = (actor, status) => !!actor?.statuses?.has?.(status);

/** Whether `source` is who put this status on `affected`; null when it isn't on them, or nobody is named. */
function fromSource(affected, source, status) {
  if (!has(affected, status)) return null;
  const sources = affected.system?.statuses?.[status]?.sources;
  return sources?.has ? sources.has(source?.uuid) : null;
}

/**
 * What is so between the two creatures, from what this person sees.
 * `see` holds every token this person may know of.
 */
function factsFor({ item, caster, target, see }) {
  const me = item.actor;
  const them = target.actor;
  const mode = item.system.rangeMode;
  const strike = !!item.system.keywords?.has?.('strike');
  const beside = (a, b) => !!a.isAdjacentTo?.(b) && a.hasLineOfEffect?.(b) !== false;
  const side = (tk) => tk.document.disposition;
  const sourceSeen = (status) => {
    const sources = [...(me.system?.statuses?.[status]?.sources ?? [])];
    return see.filter((tk) => sources.includes(tk.actor?.uuid));
  };
  const facts = {
    melee: mode === 'melee',
    prone: has(them, 'prone'),
    restrained: has(them, 'restrained'),
    surprised: has(them, 'surprised'),
    youFear: fromSource(me, them, 'frightened') === true,
    fearsYou: fromSource(them, me, 'frightened') === true,
    grabbedByOther: fromSource(me, them, 'grabbed') === false && sourceSeen('grabbed').length > 0,
  };
  if (!caster) return facts;
  facts.flanking = mode === 'melee' && strike && !!caster.canFlank && !!target.canBeFlanked && beside(caster, target)
    && see.some((ally) => ally !== caster && side(ally) === side(caster) && ally.canFlank && beside(ally, target)
      && (ally.actor?.system?.adjacentFlanking || caster.onOppositeSideOrCorner?.(target, ally)));
  facts.highGround = num(caster.document.elevation) - num(target.document.elevation) >= (num(target.document.depth) || 1) && !has(me, 'fly');
  const sides = globalThis.CONST?.TOKEN_DISPOSITIONS ?? {};
  facts.foeBeside = mode === 'ranged' && strike && see.some((foe) => foe !== caster && side(foe) !== side(caster)
    && ![sides.NEUTRAL, sides.SECRET].includes(side(foe)) && !has(foe.actor, globalThis.CONFIG?.specialStatusEffects?.DEFEATED ?? 'dead')
    && beside(foe, caster));
  facts.tauntedByOther = fromSource(me, them, 'taunted') === false
    && sourceSeen('taunted').some((tk) => caster.hasLineOfEffect?.(tk) !== false);
  return facts;
}

/** Edges and banes the reasons add up to. */
function sumOf(reasons) {
  return reasons.reduce((s, r) => (r.edge > 0 ? { ...s, edges: s.edges + r.edge } : { ...s, banes: s.banes - r.edge }), { edges: 0, banes: 0 });
}

/**
 * Draw Steel's own counts against one creature. It counts flanking, height, a
 * foe beside you and a taunt only for a token that is controlled, so for
 * another the reasons stand in for those.
 */
function countsFor({ item, caster, target, reasons }) {
  const sys = item.system.getTargetModifiers?.(target);
  if (!sys) return sumOf(reasons);
  const placed = reasons.filter((r) => ['Flanking', 'HighGround', 'FoeBeside', 'TauntedByOther'].includes(r.k));
  const extra = caster && !caster.controlled ? sumOf(placed) : { edges: 0, banes: 0 };
  return { edges: num(sys.edges) + extra.edges, banes: num(sys.banes) + extra.banes };
}

/** What using it costs and what there is to pay with. Malice is known to the Director alone. */
function payOf(item, gm) {
  const cost = num(item.system.resource);
  const core = item.actor?.system?.coreResource;
  if (!cost || !core) return null;
  const malice = item.actor.type !== 'hero';
  const have = malice && !gm ? null : core.path.split('.').reduce((o, k) => o?.[k], core.target);
  return { cost, have: have === undefined ? null : have, min: num(core.minimum), label: core.name ?? '' };
}

/** The test one creature makes, with the best of the characteristics it may use. */
function testOf(actor, keys) {
  const all = keys.map((key) => {
    const chr = actor.system?.characteristics?.[key];
    return { key, bonus: num(chr?.value), ...testBase(chr, key, actor.statuses) };
  }).sort((a, b) => b.bonus - a.bonus);
  return all.length ? { key: all[0].key, ...playRoll({ bonus: all[0].bonus, edges: all[0].edges, banes: all[0].banes }) } : null;
}

/**
 * One ability's play, for this person.
 * @param {object} item  a Draw Steel ability on an actor
 * @param {object} env
 * @param {boolean} env.gm
 * @param {object|null} env.caster  the token using it
 * @param {Map<object, string>|null} env.looks  how each creature in sight stands to it (aimRead)
 * @param {object[]} env.tokens  every token on the scene
 * @param {{bonus: number|null, edges: number, banes: number, crit: number}|null} env.figures  its own roll before a target
 * @param {{inFight?: boolean, mine?: boolean, used?: string[], triggerUsed?: boolean}} [env.fight]
 */
export function readPlay(item, { gm, caster, looks, tokens, figures, fight = {} }) {
  const sys = item.system;
  const sees = (tk) => !!tk.actor && (gm || (tk.visible && !tk.document.hidden));
  const see = tokens.filter(sees);
  const own = ownReasons({ statuses: item.actor.statuses, strike: !!sys.keywords?.has?.('strike') });
  const rolls = !!sys.power?.roll?.enabled;
  const rollWith = (counts, reasons) => playRoll({
    bonus: figures?.bonus ?? null, crit: figures?.crit,
    edges: num(figures?.edges) + counts.edges, banes: num(figures?.banes) + counts.banes,
    reasons: [...own, ...reasons],
  });

  const targets = looks ? [...looks].filter(([tk]) => sees(tk)).map(([tk, look]) => {
    const line = !caster || tk === caster ? true : caster.hasLineOfEffect?.(tk) !== false;
    const row = { id: tk.id, look: seenLook(look, line) };
    if (!rolls || row.look !== 'pick') return row;
    const reasons = targetReasons(factsFor({ item, caster, target: tk, see }));
    return { ...row, roll: rollWith(gm ? countsFor({ item, caster, target: tk, reasons }) : sumOf(reasons), reasons) };
  }) : null;

  const keys = [...(sys.power?.roll?.characteristics ?? [])];
  const test = sys.power?.roll?.reactive ? {
    keys,
    // A player reads the chance of the creatures they play and of nobody else.
    rows: see.filter((tk) => (gm || tk.isOwner) && (looks ? looks.get(tk) === 'pick' : sys.validTarget?.(tk.document)))
      .map((tk) => ({ id: tk.id, roll: testOf(tk.actor, keys) })),
  } : null;

  const states = sys.restricted
    ? ['dazed', 'surprised', 'grabbed', 'restrained'].filter((s) => has(item.actor, s)) : [];
  const checks = playChecks({
    type: sys.type, freeStrike: sys.category === 'freeStrike', ...fight, pay: payOf(item, gm), targets,
    states: sys.restricted && !states.length ? ['other'] : states,
  });
  return {
    shape: playShape(sys), checks, bar: firstBar(checks),
    roll: rolls ? rollWith({ edges: 0, banes: 0 }, []) : null,
    targets, test,
  };
}
