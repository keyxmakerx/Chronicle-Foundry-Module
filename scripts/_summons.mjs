/**
 * Chronicle Sync - a summoner's minions in a Draw Steel fight (pure)
 *
 * Draw Steel marks every actor it places for a summoning ability with the
 * flag `summonSource`, the uuid of the ability item ("Actor.<id>.Item.<id>").
 * In the rules, a summoner's minions act during the summoner's turn and never
 * take one of their own, so the Combat tab does not count them as turn units:
 * they ride on their summoner's unit as `minions`. A summons whose summoner is
 * not in the fight keeps its own turn, as before. Everything here works on
 * plain values so the tab, the ribbon and the tests share one answer.
 */

/** Draw Steel's flag scope; the flag is `flags['draw-steel'].summonSource`. */
export const DS_SCOPE = 'draw-steel';

/**
 * The actor a summoning ability belongs to, from the uuid Draw Steel stored.
 * Only an ability item counts: a companion is placed from its hero's own uuid
 * and rides with the hero by the companion rules, not as a minion. A compendium
 * uuid names no actor in the world.
 * @param {unknown} source
 * @returns {string|null}
 */
export function summonerActorId(source) {
  if (typeof source !== 'string' || source.startsWith('Compendium.')) return null;
  const m = /(?:^|\.)Actor\.([A-Za-z0-9]+)\.Item\.[A-Za-z0-9]+$/.exec(source);
  return m ? m[1] : null;
}

/** The summoner's actor id for an actor document (or plain stand-in), if it was summoned. */
export function summonerOfActor(actor) {
  return summonerActorId(actor?.flags?.[DS_SCOPE]?.summonSource);
}

/**
 * Which units are summoned minions, and whose. A unit is minions when every
 * member was summoned by one and the same actor that is itself in the fight.
 * A summoner that is itself a minion hands them up to its own summoner.
 * @param {{id: string, members: {actor?: object|null}[]}[]} units
 * @returns {Map<string, string>} minion unit id -> the id of the unit they ride with
 */
export function minionOwners(units) {
  const holder = new Map();
  for (const u of units) {
    for (const m of u.members ?? []) {
      const id = m.actor?.id;
      if (id && !holder.has(id)) holder.set(id, u.id);
    }
  }
  const direct = new Map();
  for (const u of units) {
    const members = u.members ?? [];
    if (!members.length) continue;
    const who = members.map((m) => summonerOfActor(m.actor));
    if (who.some((x) => !x) || new Set(who).size !== 1) continue;
    const owner = holder.get(who[0]);
    if (owner && owner !== u.id) direct.set(u.id, owner);
  }
  const out = new Map();
  for (const [id, first] of direct) {
    let cur = first;
    for (let hops = 0; direct.has(cur) && hops < 8; hops += 1) cur = direct.get(cur);
    // A loop of summoners has no one to ride with, so each keeps its own turn.
    if (!direct.has(cur) && cur !== id) out.set(id, cur);
  }
  return out;
}

/**
 * One line of the strip for a unit of minions: a squad (a combatant group,
 * its Stamina pooled by the system) or loose minions of one kind.
 * @param {object} unit a turn unit from unitsOf
 * @returns {{id: string, name: string, squad: boolean, total: number, standing: number,
 *   stamina: {value: number, max: number}|null,
 *   members: {id: string, name: string, img: string, tokenId: string, sceneId: string, defeated: boolean, hidden: boolean}[]}}
 */
export function minionRow(unit) {
  const members = (unit.members ?? []).map((m) => ({
    id: m.id,
    name: m.name ?? m.actor?.name ?? '',
    img: m.img ?? m.actor?.img ?? '',
    tokenId: m.tokenId ?? m.token?.id ?? '',
    sceneId: m.sceneId ?? m.token?.parent?.id ?? '',
    defeated: !!m.defeated,
    hidden: !!m.hidden,
  }));
  const sys = unit.kind === 'group' ? unit.doc?.system : null;
  const pooled = unit.doc?.type === 'squad' && Number.isFinite(Number(sys?.staminaMax)) && sys?.staminaValue != null;
  let stamina = null;
  if (pooled) {
    stamina = { value: Number(sys.staminaValue) || 0, max: Number(sys.staminaMax) };
  } else {
    // No pooled figure: the minions' own Stamina added up, if the system gives it.
    const own = (unit.members ?? []).map((m) => m.actor?.system?.stamina)
      .filter((s) => s && Number.isFinite(Number(s.max)));
    if (own.length) stamina = { value: own.reduce((n, s) => n + (Number(s.value) || 0), 0), max: own.reduce((n, s) => n + Number(s.max), 0) };
  }
  return {
    id: unit.id,
    name: (unit.kind === 'group' ? unit.doc?.name : '') || unit.lead?.name || members[0]?.name || '',
    squad: pooled,
    total: members.length,
    standing: members.filter((m) => !m.defeated).length,
    stamina,
    members,
  };
}

/**
 * Take the minions out of the list of units: the rest are the turn units, and
 * each gets `minions` (rows, empty when it has none). Minions are never turn
 * units, so they are never in turn entries or pick order, and they stand on
 * their summoner's side because they ride on its unit.
 * @param {object[]} units
 * @param {(unit: object) => object} [rowOf]
 */
export function splitMinions(units, rowOf = minionRow) {
  const owners = minionOwners(units);
  const turns = units.filter((u) => !owners.has(u.id));
  for (const u of turns) u.minions = [];
  for (const u of units) {
    const owner = owners.get(u.id);
    if (owner) turns.find((x) => x.id === owner).minions.push(rowOf(u));
  }
  return turns;
}

/**
 * The rows as one viewer may see them: a hidden minion is not shown to
 * players, a squad with nobody left standing is left off.
 * @returns {{id: string, name: string, squad: boolean, total: number, standing: number, stamina: object|null,
 *   members: object[]}[]}
 */
export function visibleMinions(rows, gm) {
  return (rows ?? []).map((r) => {
    const members = r.members.filter((m) => gm || !m.hidden);
    return { ...r, members, total: members.length, standing: members.filter((m) => !m.defeated).length };
  }).filter((r) => r.standing > 0);
}

/** How many minions stand across the rows (after `visibleMinions`). */
export function minionCount(rows) {
  return rows.reduce((n, r) => n + r.standing, 0);
}

/**
 * Is the strip open? A person's click holds only until the summoner's next
 * turn starts (`stamp` changes then); until then, or without a click, it is
 * open while the summoner is acting or one of its minions is pointed at.
 * @param {{acting: boolean, pin?: {open: boolean, stamp: string}|null, stamp: string, peek?: boolean}} s
 */
export function stripOpen({ acting, pin, stamp, peek = false }) {
  return pin && pin.stamp === stamp ? !!pin.open : !!acting || !!peek;
}

/** What changes when the summoner's next turn starts: the round and how many turns they have taken in it. */
export function stripStamp(round, taken, unitId) {
  return `${round}:${(taken ?? []).filter((id) => id === unitId).length}`;
}

/**
 * Tokens left on a scene by summoners that were in the fight (the minions,
 * and anything else they summoned), for the question asked when it ends.
 * @param {{id: string, name: string, actor?: object|null}[]} tokens
 * @param {Iterable<string>} fightActorIds actors that had a combatant in the fight
 * @returns {{id: string, name: string}[]}
 */
export function summonedTokens(tokens, fightActorIds) {
  const ids = new Set(fightActorIds);
  return tokens.filter((t) => {
    const summoner = summonerOfActor(t.actor);
    return summoner && ids.has(summoner) && t.actor?.id !== summoner;
  }).map((t) => ({ id: t.id, name: t.name ?? t.actor?.name ?? '' }));
}
