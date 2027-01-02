/**
 * Chronicle Sync - the player's own screen (pure)
 *
 * What a hero can still do this turn, which of their abilities may answer
 * something that just happened, and the one-line words the panels show. Only
 * plain data in and out, so tools/test-screen-player.mjs runs it without
 * Foundry. Nothing here stops a player: a used action is dimmed, never
 * locked, because the table decides and Draw Steel's own window has the last
 * word on a cost.
 */

/** The three things a turn holds, in the order they are shown. */
export const ACTIONS = Object.freeze(['main', 'maneuver', 'move']);

/** Which group an ability's own type belongs to, and whether it uses the group up. */
const GROUP = Object.freeze({
  main: { group: 'main', spends: true },
  maneuver: { group: 'maneuver', spends: true },
  freeManeuver: { group: 'maneuver', spends: false },
  move: { group: 'move', spends: true },
});

const ORDER = Object.freeze({ signature: 0, heroic: 1, '': 2, freeStrike: 3 });

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/**
 * One ability as a row. `short` says the hero holds less than it costs.
 * @param {{id: string, name: string, system?: object}} item
 * @param {{value?: number, min?: number}|null} resource the hero's own resource
 */
export function abilityRow(item, resource = null) {
  const sys = item?.system ?? {};
  const cost = Math.max(0, num(sys.resource));
  const where = GROUP[sys.type] ?? null;
  return {
    id: String(item?.id ?? ''),
    name: String(item?.name ?? ''),
    type: String(sys.type ?? ''),
    group: where?.group ?? null,
    free: where ? !where.spends : sys.type === 'freeTriggered',
    category: String(sys.category ?? ''),
    cost,
    short: cost > 0 && !!resource && num(resource.value) - num(resource.min) < cost,
  };
}

/** Signature abilities first, then heroic ones by cost, free strikes last. */
function byUse(a, b) {
  const rank = (r) => ORDER[r.category] ?? 2;
  return rank(a) - rank(b) || a.cost - b.cost || a.name.localeCompare(b.name);
}

/**
 * The hero's abilities in the turn's three groups.
 * @returns {{main: object[], maneuver: object[], move: object[]}}
 */
export function turnGroups(items, resource = null) {
  const out = { main: [], maneuver: [], move: [] };
  for (const item of items ?? []) {
    if (item?.type !== 'ability') continue;
    const row = abilityRow(item, resource);
    if (row.group) out[row.group].push(row);
  }
  for (const list of Object.values(out)) list.sort(byUse);
  return out;
}

/** Every ability, for the list a player reads between turns. */
export function abilityList(items, resource = null) {
  return (items ?? []).filter((i) => i?.type === 'ability').map((i) => abilityRow(i, resource)).sort(byUse);
}

/** Names one turn of one unit, so what was used is forgotten when the turn is over. */
export function turnStamp({ combatId, round, unitId, left = 0 } = {}) {
  return combatId && unitId ? `${combatId}:${num(round)}:${unitId}:${num(left)}` : '';
}

/** What has been used in the turn `stamp` names; anything kept from another turn is nothing. */
export function usedIn(state, stamp) {
  return stamp && state?.stamp === stamp ? ACTIONS.filter((a) => state.used?.includes(a)) : [];
}

/**
 * The state after an action of this type. A main action may be used as a
 * second maneuver or a second move, so that second one spends the main action.
 * @param {{stamp?: string, used?: string[]}|null} state
 * @param {string} stamp
 * @param {string} type an ability's own type
 */
export function afterUse(state, stamp, type) {
  const used = usedIn(state, stamp);
  const where = GROUP[type];
  if (stamp && where?.spends) {
    if (!used.includes(where.group)) used.push(where.group);
    else if (!used.includes('main')) used.push('main');
  }
  return { stamp, used };
}

/** Put one action back, or mark it used, by hand. */
export function toggleUsed(state, stamp, action) {
  const used = usedIn(state, stamp);
  if (!ACTIONS.includes(action)) return { stamp, used };
  return { stamp, used: used.includes(action) ? used.filter((a) => a !== action) : [...used, action] };
}

/** Places in the turn order before this unit acts again, or null when it will not. */
export function turnsAway(order, unitId) {
  const list = Array.isArray(order) ? order : [];
  // With nobody acting, counting starts from just before the first turn still to come.
  const acting = list.findIndex((o) => o.when === 'now');
  const now = acting >= 0 ? acting : list.filter((o) => o.when === 'done').length - 1;
  const at = list.findIndex((o, i) => o.id === unitId && i >= now && o.when !== 'done' && o.when !== 'now');
  return at < 0 ? null : at - now;
}

const words = (html) => String(html ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

// How published triggers say who was hurt: the hero, the ability's target, or an ally by name.
const YOU_HURT = /\byou (?:would )?take damage|\b(?:damages|strikes|targets) you\b|\b(?:damage to|strike against) you\b/i;
const TARGET_HURT = /\btarget\b[^.]*\b(?:takes?|receives) [^.]*damage|\btarget is targeted\b|\b(?:damage to|strike against) the target\b/i;
const ALLY_HURT = /\b(?:ally|hero)\b[^.]*\btakes? damage|\b(?:damage to|strike against) (?:an ally|a hero|a creature other than you)\b/i;

/**
 * The triggered abilities worth offering when somebody on the heroes' side is
 * hurt: the trigger has to be about that person being hurt, not about them
 * hurting someone. Its own words are then shown, so the player is the judge.
 * @param {object[]} items the hero's items
 * @param {{self: boolean}} hurt whether it was this hero who was hurt
 * @returns {{id: string, name: string, trigger: string, free: boolean, cost: number}[]}
 */
export function answersTo(items, { self = false } = {}) {
  const out = [];
  for (const item of items ?? []) {
    const type = item?.system?.type;
    if (item?.type !== 'ability' || !['triggered', 'freeTriggered'].includes(type)) continue;
    const trigger = words(item.system.trigger);
    const picks = String(item.system.target?.type ?? '');
    const target = TARGET_HURT.test(trigger) && !picks.startsWith('enemy');
    const fits = self
      ? YOU_HURT.test(trigger) || (target && picks.startsWith('self'))
      : ALLY_HURT.test(trigger) || (target && picks !== 'self');
    if (!fits) continue;
    out.push({ id: String(item.id), name: String(item.name), trigger, free: type === 'freeTriggered', cost: Math.max(0, num(item.system.resource)) });
  }
  return out;
}

/**
 * Glossary rules for a search: the name first, then the words of the rule.
 * With nothing typed, `near` (the rules in play now) are shown.
 * @param {{slug: string, name: string, summary: string, description: string}[]} glossary
 * @param {string} q
 * @param {string[]} [near] slugs
 */
export function findRules(glossary, q, near = [], most = 8) {
  const list = Array.isArray(glossary) ? glossary : [];
  const want = String(q ?? '').trim().toLowerCase();
  if (!want) return near.map((s) => list.find((e) => e.slug === s)).filter(Boolean).slice(0, most);
  const score = (e) => {
    const name = e.name.toLowerCase();
    if (name === want) return 0;
    if (name.startsWith(want)) return 1;
    if (name.includes(want)) return 2;
    return `${e.summary} ${e.description}`.toLowerCase().includes(want) ? 3 : 9;
  };
  return list.map((e) => ({ e, s: score(e) })).filter((x) => x.s < 9)
    .sort((a, b) => a.s - b.s || a.e.name.localeCompare(b.e.name)).slice(0, most).map((x) => x.e);
}

/** Winded: half Stamina or less, while above zero. */
export function winded(stamina) {
  return num(stamina?.value) > 0 && num(stamina?.value) <= Math.floor(num(stamina?.max) / 2);
}
