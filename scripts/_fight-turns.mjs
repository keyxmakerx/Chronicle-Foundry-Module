/**
 * Chronicle Sync - who goes when in a Draw Steel fight (pure)
 *
 * Draw Steel has no initiative order: the side that wins the roll picks one
 * of its own to act, then the other side picks, and so on. When one side has
 * nobody left, the other finishes in any order. A creature may get several
 * turns (solos), so a turn is counted, not a creature. The players choose who
 * goes on the heroes' pick and the Director on theirs; the Director can still
 * start anyone. These helpers work on plain values so the Combat tab, the
 * turn ribbon and the tests share one answer.
 *
 * An entry is {id, side: 'heroes'|'foes', left, max}: `left` is the turns it
 * still has this round (the Draw Steel system keeps this in the combatant's
 * initiative), `max` its turns per round. The fight record is
 * {first, order: {heroes, foes}, hands, taken, extra, armed, practice}: `extra`
 * holds the turns taken out of order (Go next, set ahead), which are not picks.
 * The record is readable by players, so it holds nothing the Director keeps
 * to themselves (a practice fight's snapshot is kept on the GM's side).
 */

export const SIDES = ['heroes', 'foes'];

/** The other side. */
export function otherSide(side) {
  return side === 'heroes' ? 'foes' : 'heroes';
}

/**
 * Which side an actor fights on. Heroes and anything friendly that a player
 * owns stand with the heroes; everything else is the Director's.
 * @param {{type?: string, friendly?: boolean, playerOwned?: boolean}} a
 */
export function sideOf(a) {
  if (a?.type === 'hero') return 'heroes';
  return a?.friendly && a?.playerOwned ? 'heroes' : 'foes';
}

/** A fight record with every field present, whatever was stored. */
export function normalFight(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x) : []);
  const order = r.order && typeof r.order === 'object' ? r.order : {};
  const armed = r.armed && typeof r.armed.id === 'string' && typeof r.armed.after === 'string'
    ? { id: r.armed.id, after: r.armed.after } : null;
  return {
    first: SIDES.includes(r.first) ? r.first : null,
    order: { heroes: list(order.heroes), foes: list(order.foes) },
    hands: list(r.hands),
    taken: list(r.taken),
    extra: list(r.extra),
    armed,
    practice: !!r.practice,
  };
}

/** Turns taken so far this round, across both sides. */
export function turnsTaken(entries) {
  return entries.reduce((n, e) => n + Math.max(0, (e.max ?? 1) - Math.max(0, e.left ?? 0)), 0);
}

/** Does a side still have a turn this round? */
export function sideHasTurns(entries, side) {
  return entries.some((e) => e.side === side && (e.left ?? 0) > 0);
}

/** The round is over when nobody has a turn left. */
export function roundOver(entries) {
  return !entries.some((e) => (e.left ?? 0) > 0);
}

/**
 * Whose pick it is now: sides alternate from the side that went first, and
 * a side with nobody left hands every remaining pick to the other.
 * @returns {'heroes'|'foes'|null} null before the first side is known or when the round is over.
 */
export function pickSide(entries, fight) {
  const f = normalFight(fight);
  if (!f.first || roundOver(entries)) return null;
  const picks = turnsTaken(entries) - f.extra.length;
  const side = picks % 2 === 0 ? f.first : otherSide(f.first);
  return sideHasTurns(entries, side) ? side : otherSide(side);
}

/**
 * One side's queue: the agreed order first, then anyone not in it, by the
 * order given. Raised hands jump ahead, in the order they went up.
 */
export function sideQueue(entries, fight, side) {
  const f = normalFight(fight);
  const ready = entries.filter((e) => e.side === side && (e.left ?? 0) > 0);
  const ids = ready.map((e) => e.id);
  const ordered = [...f.order[side].filter((id) => ids.includes(id)), ...ids.filter((id) => !f.order[side].includes(id))];
  const hands = f.hands.filter((id) => ordered.includes(id));
  return [...hands, ...ordered.filter((id) => !hands.includes(id))];
}

/** Who the side whose pick it is would send next, or null. */
export function nextUp(entries, fight) {
  const side = pickSide(entries, fight);
  if (!side) return null;
  return sideQueue(entries, fight, side)[0] ?? null;
}

/**
 * The rest of the round as it stands: picks alternate as the rules say and
 * each side's queue is taken in turn. Solos appear once per turn they have.
 * @returns {string[]} ids, the next one first.
 */
export function upcoming(entries, fight) {
  const f = normalFight(fight);
  if (!f.first) return [];
  const left = new Map(entries.map((e) => [e.id, Math.max(0, e.left ?? 0)]));
  const queues = {
    heroes: sideQueue(entries, f, 'heroes'),
    foes: sideQueue(entries, f, 'foes'),
  };
  const sim = entries.map((e) => ({ ...e }));
  const out = [];
  for (let guard = 0; guard < 200; guard += 1) {
    const side = pickSide(sim, f);
    if (!side) break;
    const q = queues[side];
    const id = q.find((x) => left.get(x) > 0);
    if (!id) break;
    out.push(id);
    left.set(id, left.get(id) - 1);
    const e = sim.find((x) => x.id === id);
    e.left -= 1;
    // A creature with turns to spare goes to the back of its side's queue.
    queues[side] = [...q.filter((x) => x !== id), id];
  }
  return out;
}

/** The order with one id moved before another (or to the end when `before` is null). */
export function moveInOrder(order, id, before) {
  const rest = order.filter((x) => x !== id);
  const at = before ? rest.indexOf(before) : -1;
  if (at < 0) return [...rest, id];
  return [...rest.slice(0, at), id, ...rest.slice(at)];
}

/** Raise or lower a hand: raising goes to the back of the line, lowering leaves it. */
export function toggleHand(hands, id) {
  return hands.includes(id) ? hands.filter((x) => x !== id) : [...hands, id];
}

/**
 * An ability lets its owner go out of turn when it triggers on someone
 * ending a turn ("Another hero ends their turn"). Draw Steel only allows
 * going out of order at a turn's end, so that is the only trigger counted.
 * @param {{type?: string, trigger?: string}} ability
 */
export function interjects(ability) {
  if (!['triggered', 'freeTriggered'].includes(ability?.type)) return false;
  return /\bends? (?:their|its|his|her|a|the) turn\b/i.test(String(ability?.trigger ?? ''));
}

/**
 * After `endedId` ends a turn: a hero set to go after them, if one was, and
 * whether they can still go (a turn left, and on the heroes' side).
 * @returns {string|null}
 */
export function armedNow(entries, fight, endedId) {
  const f = normalFight(fight);
  if (!f.armed || f.armed.after !== endedId) return null;
  const e = entries.find((x) => x.id === f.armed.id);
  return e && (e.left ?? 0) > 0 ? e.id : null;
}

/**
 * The record after a turn starts: the hand comes down and the turn is
 * logged; a turn taken out of order is logged as one, so it is not a pick.
 */
export function afterStart(fight, id, { outOfTurn = false } = {}) {
  const f = normalFight(fight);
  return {
    ...f,
    hands: f.hands.filter((x) => x !== id),
    taken: [...f.taken, id],
    extra: outOfTurn ? [...f.extra, id] : f.extra,
    armed: f.armed && f.armed.id === id ? null : f.armed,
  };
}

/** The record for a new round: hands, the log and anything set ahead clear. */
export function newRound(fight) {
  const f = normalFight(fight);
  return { ...f, hands: [], taken: [], extra: [], armed: null };
}

/**
 * The round as the turn ribbon shows it: the turns already taken, the one
 * being taken now, then the rest as the rules would run them.
 * @returns {{id: string, when: 'done'|'now'|'next'|'later'}[]}
 */
export function ribbonOrder(entries, fight, actingId = null) {
  const f = normalFight(fight);
  const ids = new Set(entries.map((e) => e.id));
  const taken = f.taken.filter((id) => ids.has(id));
  if (actingId && taken[taken.length - 1] === actingId) taken.pop();
  const rest = upcoming(entries, f);
  return [
    ...taken.map((id) => ({ id, when: 'done' })),
    ...(actingId ? [{ id: actingId, when: 'now' }] : []),
    ...rest.map((id, i) => ({ id, when: i === 0 ? 'next' : 'later' })),
  ];
}

/**
 * The entry a unit counts as. Hidden units have not joined yet; a unit whose
 * every member is down keeps the turns it already took (they were picks) but
 * has none left.
 * @param {{id: string, side: string, left: number, max: number, hidden?: boolean, down?: boolean}} u
 * @returns {{id: string, side: string, left: number, max: number}|null}
 */
export function entryOf(u) {
  if (!u || u.hidden) return null;
  const left = Math.max(0, u.left ?? 0);
  const max = Math.max(left, u.max ?? 1);
  return u.down ? { id: u.id, side: u.side, left: 0, max: max - left } : { id: u.id, side: u.side, left, max };
}

/**
 * May a player start this unit now? Their own hero, with a turn left, while
 * nobody is acting: on the heroes' pick as a pick, or straight after a turn
 * ends when an ability lets them (out of turn). The GM is not asked here.
 * @param {{owns: boolean, side: string, left: number, someoneActing: boolean, pick: string|null, canGoNext: boolean}} s
 * @returns {'pick'|'out'|false}
 */
export function playerMayStart(s) {
  if (!s?.owns || s.side !== 'heroes' || !(s.left > 0) || s.someoneActing) return false;
  if (s.pick === 'heroes') return 'pick';
  return s.canGoNext ? 'out' : false;
}

/**
 * Whether a started turn is out of order. A player's turn is what the rules
 * made it; only the Director may say a turn they start is out of order.
 */
export function outOfTurnFor(allowed, isGM, askedOut) {
  if (isGM) return allowed === 'out' || !!askedOut;
  return allowed === 'out';
}

/**
 * May this hero be set to go straight after another? Their own hero, with an
 * ability that allows it, after a different hero who still has a turn.
 * @param {{owns: boolean, side: string, hasAbility: boolean, id: string}} unit
 * @param {{id: string, side: string, left: number}|null} after
 */
export function mayArm(unit, after) {
  if (!unit?.owns || unit.side !== 'heroes' || !unit.hasAbility) return false;
  return !!after && after.id !== unit.id && after.side === 'heroes' && after.left > 0;
}
