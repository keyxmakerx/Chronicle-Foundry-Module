/**
 * Chronicle Sync - the hero sheet's Minions tab (pure)
 *
 * A Summoner's sheet gets a Minions tab: what is called forth now, as squads,
 * and the portfolio of minions that can be called forth. Every figure comes
 * from Draw Steel's own data; this file only groups and measures it, on plain
 * values, so the sheet and the tests share one answer.
 *
 *  - Portfolio: `hero.system._summonPortfolios[<ability dsid>]`, entries
 *    `{uuid, count, cost, advancementUuid}`; `cost` null is a signature minion
 *    (Call Forth: one for each Essence spent), else `count` minions cost `cost`.
 *  - Squad Stamina: a squad's pool (`staminaValue` of its combatant group) is
 *    the sum of its minions' Stamina; a minion falls each time the pool drops
 *    past a multiple of one minion's Stamina (the system asks for a minion to
 *    be marked fallen at `size - ceil(pool / perMinion)`).
 *  - Range: Summoner's Range is 5 + Reason (the Minions class feature).
 */

import { summonerOfActor } from './_summons.mjs';

/** The dsid of the Summoner class item. */
export const SUMMONER_DSID = 'summoner';

/** Formation features are the class items `<kind>-formation`. */
const FORMATION = /^(?:horde|platoon|elite|leader)-formation$/;

/** The most minions Draw Steel lets one squad hold. */
export const SQUAD_MAX = 8;

/** Summoner's Range: 5 + Reason. Null when Reason is not a number. */
export function summonRange(reason) {
  const n = Number(reason);
  return Number.isFinite(n) ? 5 + n : null;
}

/**
 * Whether the tab is for this hero: the Summoner class, or anything in a
 * Call Forth portfolio (a hero from another source can still hold one).
 * @param {{classDsid?: string|null, portfolio?: unknown[]}} hero
 */
export function isSummoner({ classDsid, portfolio } = {}) {
  return classDsid === SUMMONER_DSID || (Array.isArray(portfolio) && portfolio.length > 0);
}

/**
 * The hero's formation: the name of the formation feature it holds, if any.
 * @param {{dsid?: string, name?: string, type?: string}[]} items  the hero's items
 * @returns {string|null}
 */
export function formationName(items) {
  const hit = (items ?? []).find((i) => i && i.type === 'feature' && FORMATION.test(String(i.dsid ?? '')));
  return hit?.name || null;
}

/**
 * What a portfolio card's tag reads: "1 each" for a signature minion (one per
 * Essence spent), "3 for 2" for a set (cost 3 Essence for 2 minions).
 * @param {{cost: number|null, count: number|null}} entry
 * @param {{each: string, set: string}} words  localized patterns, `{cost}` and `{count}` filled in
 */
export function costLabel(entry, words) {
  const cost = Number(entry?.cost);
  const count = Number(entry?.count);
  if (entry?.cost === null || entry?.cost === undefined || !Number.isFinite(cost) || cost <= 0) return words.each;
  if (!Number.isFinite(count) || count < 1) return String(cost);
  return words.set.replace('{cost}', String(cost)).replace('{count}', String(count));
}

/**
 * The portfolio as cards: signature minions first, then by cost, then name.
 * `info` is what the compendium actor says about each minion (name, picture,
 * role, Stamina), by uuid; a minion it can't be read for is left off.
 * @param {{uuid: string, count: number|null, cost: number|null}[]} entries
 * @param {Map<string, {name: string, img: string, role?: string, stamina?: number|null}>} info
 * @param {{essence: number|null, words: {each: string, set: string}}} ctx
 */
export function portfolioCards(entries, info, { essence, words }) {
  const cards = [];
  for (const e of entries ?? []) {
    const who = info.get(e.uuid);
    if (!who?.name) continue;
    const signature = e.cost === null || e.cost === undefined || !(Number(e.cost) > 0);
    const price = signature ? 1 : Number(e.cost);
    cards.push({
      uuid: e.uuid,
      name: who.name,
      img: who.img ?? '',
      role: who.role ?? '',
      stamina: Number.isFinite(Number(who.stamina)) ? Number(who.stamina) : null,
      signature,
      cost: signature ? null : price,
      label: costLabel(e, words),
      // The most Essence the minion could cost to call forth; the system's own dialog asks the rest.
      affordable: essence === null ? true : essence >= price,
    });
  }
  return cards.sort((a, b) => Number(!a.signature) - Number(!b.signature) || (a.cost ?? 0) - (b.cost ?? 0) || a.name.localeCompare(b.name));
}

/**
 * The segmented Stamina bar of a squad: one segment for each minion, the pool
 * drawn across them from the left. A minion falls each time the pool drops
 * past a segment's edge.
 * @param {{total: number, standing: number, value: number, max: number}} s
 * @returns {{cells: number[], fill: number, perMinion: number, fallen: number, standing: number, poolStanding: number}}
 *   `cells` is how full each segment is, 0..1; `fill` the whole bar's
 */
export function squadBar({ total, standing, value, max }) {
  const n = Math.max(1, Math.floor(Number(total) || 0));
  const cap = Number(max) > 0 ? Number(max) : 0;
  const per = cap / n;
  const cur = Math.max(0, Math.min(cap, Number(value) || 0));
  const cells = [];
  for (let k = 0; k < n; k += 1) cells.push(per > 0 ? round(Math.max(0, Math.min(1, cur / per - k))) : 0);
  const have = Math.max(0, Math.min(n, Math.floor(Number(standing) || 0)));
  return {
    cells,
    fill: cap > 0 ? round(cur / cap) : 0,
    perMinion: per,
    fallen: n - have,
    // Minions the pool still pays for; fewer than `standing` while a fallen minion is not marked yet.
    poolStanding: per > 0 ? Math.min(n, Math.max(0, Math.ceil(cur / per - 1e-9))) : 0,
    standing: have,
  };
}

const round = (x) => Math.round(x * 10000) / 10000;

/**
 * The squad cards from a summoner's minion rows (`minionRow` from
 * _summons.mjs, already filtered to what this viewer may see).
 * @param {object[]} rows
 * @param {(row: object) => string} [roleOf]
 */
export function squadCards(rows, roleOf = () => '') {
  return (rows ?? []).map((r) => {
    const members = (r.members ?? []).slice(0, SQUAD_MAX);
    const total = r.total ?? members.length;
    const stamina = r.stamina ?? null;
    const bar = squadBar({ total, standing: r.standing, value: stamina?.value ?? 0, max: stamina?.max ?? 0 });
    // Loose minions each have their own Stamina: one segment is one minion's, not a slice of a pool.
    const own = !r.squad && members.length && members.every((m) => m.stamina && Number(m.stamina.max) > 0);
    if (own) bar.cells = members.map((m) => round(Math.max(0, Math.min(1, (Number(m.stamina.value) || 0) / Number(m.stamina.max)))));
    const names = [...new Set((r.members ?? []).map((m) => m.name).filter(Boolean))];
    return {
      id: r.id,
      name: names[0] || r.name || '',
      pooled: !!r.squad,
      total,
      role: roleOf(r) || '',
      faces: members.map((m) => ({ img: m.img, name: m.name, down: !!m.defeated })),
      hasStamina: !!stamina && stamina.max > 0,
      stamina: stamina ? { value: stamina.value, max: stamina.max } : null,
      bar,
      fallen: bar.fallen,
    };
  });
}

/**
 * Outside a fight there are no combat groups: group the hero's own summoned
 * tokens by creature. Each group shows its minions' own Stamina added up.
 * @param {{id: string, actorId: string, name: string, img: string, hidden?: boolean, defeated?: boolean,
 *   stamina?: {value: number, max: number}|null, role?: string}[]} tokens
 * @param {{gm: boolean}} viewer
 * @returns {object[]} rows shaped like `minionRow`, with `role`
 */
export function summonedRows(tokens, { gm }) {
  const byCreature = new Map();
  for (const t of tokens ?? []) {
    if (t.hidden && !gm) continue;
    if (!byCreature.has(t.actorId)) byCreature.set(t.actorId, []);
    byCreature.get(t.actorId).push(t);
  }
  const rows = [];
  for (const [actorId, list] of byCreature) {
    const have = list.map((t) => t.stamina).filter((s) => s && Number.isFinite(Number(s.max)));
    rows.push({
      id: `loose:${actorId}`,
      name: list[0].name,
      squad: false,
      role: list[0].role ?? '',
      total: list.length,
      standing: list.filter((t) => !t.defeated).length,
      stamina: have.length
        ? { value: have.reduce((n, s) => n + (Number(s.value) || 0), 0), max: have.reduce((n, s) => n + Number(s.max), 0) }
        : null,
      members: list.map((t) => ({ id: t.id, name: t.name, img: t.img, defeated: !!t.defeated, hidden: !!t.hidden, stamina: t.stamina ?? null })),
    });
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

/** Tokens whose actor this hero summoned, from plain stand-ins. */
export function isSummonedBy(actor, heroId) {
  return !!heroId && summonerOfActor(actor) === heroId;
}

/**
 * The tab's chips. The minion count has no ceiling shown: Draw Steel stores
 * none (the "up to 8" is in the Minions feature's text only).
 * @param {{formation: string|null, minions: number, range: number|null}} f
 */
export function chipsOf({ formation, minions, range }) {
  const chips = [];
  if (formation) chips.push({ id: 'formation', text: formation });
  chips.push({ id: 'minions', n: minions });
  if (range !== null) chips.push({ id: 'range', n: range });
  chips.push({ id: 'turn' });
  return chips;
}
