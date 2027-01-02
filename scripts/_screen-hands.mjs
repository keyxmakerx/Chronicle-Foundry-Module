/**
 * A raised hand in Chronicle and in Foundry is one hand, as pure decisions.
 *
 * The active GM's client keeps the two the same (screen-hands.mjs). Members
 * are matched to Foundry users by `userMappings` (Chronicle id -> Foundry id).
 * Each side says only what changed and a side told what it already knows does
 * nothing, so the two never answer each other for ever.
 */

/** Chronicle's live message that a hand went up or came down: {userId, up, go}. */
export const HAND_WS = 'hand.changed';
/** A hand the Director just answered with "Go ahead" counts as that for this long. */
const GO_FRESH_MS = 10_000;

const ID = /^[\w-]{1,64}$/;

/**
 * What to do here with a hand Chronicle tells of.
 * @param {{userId?: unknown, up?: unknown, go?: unknown}} said
 * @param {{mappings: Record<string, string>, isHere: (id: string) => boolean, isUp: (id: string) => boolean}} here
 * @returns {{act: 'raise'|'lower'|'show'|'hide', member: string, user: string, go: boolean}|null}
 *   show and hide are for a player who is in Chronicle but not in this world now
 */
export function handFromChronicle(said, { mappings, isHere, isUp }) {
  const member = typeof said?.userId === 'string' && ID.test(said.userId) ? said.userId : '';
  if (!member || typeof said.up !== 'boolean') return null;
  const user = typeof mappings?.[member] === 'string' ? mappings[member] : '';
  const go = !said.up && said.go === true;
  if (!user || !isHere(user)) return { act: said.up ? 'show' : 'hide', member, user, go };
  if (isUp(user) === said.up && !go) return null;
  return { act: said.up ? 'raise' : 'lower', member, user, go };
}

/**
 * What to tell Chronicle after hands moved here. Somebody who left the world
 * did not lower their hand, so nothing is said of them.
 * @param {Set<string>} was - Foundry user ids with a hand up before
 * @param {Set<string>} now
 * @param {{mappings: Record<string, string>, isHere: (id: string) => boolean, wentAt: (id: string) => number, at?: number}} here
 * @returns {{member: string, up: boolean, go: boolean}[]}
 */
export function handsForChronicle(was, now, { mappings, isHere, wentAt, at = Date.now() }) {
  const memberOf = new Map(Object.entries(mappings ?? {}).map(([member, user]) => [user, member]));
  const out = [];
  for (const user of now) if (!was.has(user) && memberOf.has(user)) out.push({ member: memberOf.get(user), up: true, go: false });
  for (const user of was) {
    if (now.has(user) || !memberOf.has(user) || !isHere(user)) continue;
    out.push({ member: memberOf.get(user), up: false, go: at - (wentAt(user) || 0) < GO_FRESH_MS });
  }
  return out;
}

/** Chronicle's list as rows for a player who isn't in this world: name, and the hero's own page id. */
export function cleanHands(body) {
  return (Array.isArray(body?.hands) ? body.hands : []).filter((h) => typeof h?.userId === 'string' && ID.test(h.userId)).map((h) => ({
    member: h.userId, name: String(h.hero || h.name || '').slice(0, 200), heroId: typeof h.heroId === 'string' ? h.heroId : '', at: Date.parse(h.at) || 0,
  }));
}
