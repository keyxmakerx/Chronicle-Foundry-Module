/**
 * Draw Steel montages run on the Foundry table, as pure decisions.
 *
 * A montage is a Chronicle test (the Tests block) that the Director starts
 * on a scene. Its running state lives in a scene flag the active GM's client
 * alone writes; players see it and ask through the module socket. Each hero's
 * test is rolled with Draw Steel's own window, and the roll's tier counts as
 * a success or failure by the book's table for the difficulty the Director
 * set. tools/test-montage.mjs pins these rules.
 */

/** Socket message types, under the module channel. */
export const MONTAGE_MSG = Object.freeze({
  PROPOSE: 'montage:propose',
  SKIP: 'montage:skip',
});

/** The flag key on the Scene that holds the running montage. */
export const MONTAGE_FLAG = 'montage';

export const CHARACTERISTICS = Object.freeze(['might', 'agility', 'reason', 'intuition', 'presence']);
export const DIFFICULTIES = Object.freeze(['easy', 'medium', 'hard']);
export const LEVELS = Object.freeze(['easy', 'moderate', 'hard']);
/** How a hero's turn starts: the Director asks, the hero says, or everyone at once. */
export const STARTS = Object.freeze(['ask', 'say', 'all']);
/** How progress shows: road and sandstorm on the map, a bar, or a side panel. */
export const LOOKS = Object.freeze(['road', 'bar', 'panel']);

/** Whether a Chronicle test is a montage. Its kind is words the Director typed, so capitals and spaces don't matter. */
export const isMontage = (test) => String(test?.kind ?? '').trim().toLowerCase() === 'montage';

export const MAX_IDEA = 160;
export const MAX_HEROES = 12;
export const MAX_ROUNDS = 6;
const MAX_LOG = 60;

/**
 * Each tier's result by difficulty (Draw Steel's test outcomes). A critical is
 * always a success with a reward.
 */
const OUTCOMES = {
  easy: ['successConsequence', 'success', 'successReward'],
  medium: ['failure', 'successConsequence', 'success'],
  hard: ['failureConsequence', 'failure', 'success'],
};

/**
 * What a rolled test means for the montage.
 * @param {{product: number, critical?: boolean, difficulty: string}} roll
 * @returns {{outcome: string, ok: boolean}|null} null when the roll can't be read
 */
export function outcomeOf({ product, critical, difficulty }) {
  const row = OUTCOMES[difficulty];
  if (!row) return null;
  if (critical) return { outcome: 'successReward', ok: true };
  const tier = Number(product);
  if (![1, 2, 3].includes(tier)) return null;
  const outcome = row[tier - 1];
  return { outcome, ok: outcome.startsWith('success') };
}

/**
 * The book's limits for a party: easy 5/5, moderate 6/4, hard 7/3 for five
 * heroes, each lowered or raised by one per hero fewer or more, never below 2.
 */
export function bookLimits(level, heroes) {
  const base = { easy: [5, 5], moderate: [6, 4], hard: [7, 3] }[level] ?? [6, 4];
  const shift = Math.max(-10, Math.min(10, Number(heroes) - 5)) || 0;
  return { needed: Math.max(2, base[0] + shift), limit: Math.max(2, base[1] + shift) };
}

/** Victories the book gives for an ending at a level. */
export function victoriesFor(level, kind) {
  if (kind === 'total') return level === 'hard' ? 2 : 1;
  if (kind === 'partial') return level === 'easy' ? 0 : 1;
  return 0;
}

/**
 * How the montage ended, or null while it runs. A filled success limit is a
 * total success; a filled failure limit, or time running out, is a partial
 * success with at least two more successes than failures, else a failure.
 * @param {{succ: number, fail: number, needed: number, limit: number}} s
 * @param {boolean} timeUp - the last round has been played
 */
export function endingOf(s, timeUp = false) {
  if (s.succ >= s.needed) return 'total';
  if (s.fail >= s.limit || timeUp) return s.succ >= s.fail + 2 ? 'partial' : 'failure';
  return null;
}

/**
 * Whose turn it is. A hero who acted this round waits; with "say" heroes go
 * in the montage's order, one at a time; with "ask" it is whoever the
 * Director asked; with "all" everyone still to act.
 */
export function turnIds(s) {
  if (!s || s.ended) return [];
  const waiting = s.heroes.map((h) => h.actorId).filter((id) => !s.acted?.[id]);
  if (s.start === 'ask') return waiting.filter((id) => s.pend?.[id]);
  if (s.start === 'say') return waiting.slice(0, 1);
  return waiting;
}

const clampInt = (v, lo, hi, d) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d;
};

/** One line of plain text, trimmed, no control characters, capped. */
export function cleanText(v, max = MAX_IDEA) {
  if (typeof v !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return v.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

/**
 * A new montage from the Director's start form and the Chronicle test.
 * @param {object} form - {level, start, look, rounds, heroes:[{actorId,name,img}], road}
 * @param {object} test - Chronicle test {id, name, needed, limit, version, results}
 */
export function newMontage(form, test) {
  const heroes = (Array.isArray(form.heroes) ? form.heroes : [])
    .filter((h) => h && typeof h.actorId === 'string')
    .slice(0, MAX_HEROES)
    .map((h) => ({ actorId: h.actorId, name: cleanText(h.name, 80), img: typeof h.img === 'string' ? h.img : '' }));
  const level = LEVELS.includes(form.level) ? form.level : 'moderate';
  const book = bookLimits(level, heroes.length);
  const look = LOOKS.includes(form.look) ? form.look : 'road';
  return {
    v: 1,
    testId: String(test?.id ?? ''),
    name: cleanText(test?.name ?? '', 120),
    level,
    // A test with its own totals keeps them; one without takes the book's.
    needed: Number(test?.needed) > 0 ? clampInt(test.needed, 1, 30, book.needed) : book.needed,
    limit: Number(test?.limit) > 0 ? clampInt(test.limit, 1, 30, book.limit) : book.limit,
    rounds: clampInt(form.rounds, 1, MAX_ROUNDS, 2),
    round: 1,
    start: STARTS.includes(form.start) ? form.start : 'say',
    look: look === 'road' && !validRoad(form.road) ? 'bar' : look,
    heroes,
    acted: {},
    pend: {},
    succ: clampInt(test?.successes, 0, 30, 0),
    fail: clampInt(test?.failures, 0, 30, 0),
    log: [],
    road: validRoad(form.road) ? form.road : null,
    ended: null,
    recorded: false,
    nonce: 0,
  };
}

function validRoad(r) {
  const ok = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y);
  return !!r && ok(r.from) && ok(r.to);
}

const copy = (s) => JSON.parse(JSON.stringify(s));
const isHero = (s, id) => s.heroes.some((h) => h.actorId === id);

/** A hero says what they try ("say" and "all"). */
export function propose(s, actorId, { idea, chr }) {
  if (!isHero(s, actorId) || s.ended || s.start === 'ask' || s.pend[actorId] || s.acted[actorId]) return null;
  if (s.start === 'say' && !turnIds(s).includes(actorId)) return null;
  if (!CHARACTERISTICS.includes(chr)) return null;
  const n = copy(s);
  n.pend[actorId] = { stage: 'propose', chr, idea: cleanText(idea) || '', diff: '' };
  return n;
}

/** The Director asks a hero for a test ("ask"), or sets how hard a proposal is. */
export function setTest(s, actorId, { chr, diff, idea }) {
  if (!isHero(s, actorId) || s.ended || s.acted[actorId] || !DIFFICULTIES.includes(diff)) return null;
  const n = copy(s);
  const prev = n.pend[actorId];
  const c = CHARACTERISTICS.includes(chr) ? chr : prev?.chr;
  if (!c) return null;
  n.nonce += 1;
  n.pend[actorId] = { stage: 'set', chr: c, idea: cleanText(idea ?? prev?.idea ?? ''), diff, key: `${n.round}-${n.nonce}` };
  return n;
}

/** The Director sends a proposal back for another idea. */
export function sendBack(s, actorId) {
  if (!s.pend[actorId]) return null;
  const n = copy(s);
  delete n.pend[actorId];
  return n;
}

function finishTurn(n, actorId, entry) {
  delete n.pend[actorId];
  n.log.push({ ...entry, actorId, round: n.round });
  if (n.log.length > MAX_LOG) n.log = n.log.slice(-MAX_LOG);
  const lastRound = n.round >= n.rounds;
  const allActed = n.heroes.every((h) => n.acted[h.actorId]);
  const end = endingOf(n, allActed && lastRound);
  if (end) {
    n.ended = { kind: end, victories: victoriesFor(n.level, end) };
    n.pend = {};
  } else if (allActed) {
    n.round += 1;
    n.acted = {};
    n.pend = {};
  }
  return n;
}

/**
 * A rolled test lands. The message must carry the key of the hero's set
 * test, so a roll counts once and only for the test it was asked for.
 */
export function landRoll(s, actorId, { key, product, critical, total }) {
  const p = s.pend?.[actorId];
  if (!p || p.stage !== 'set' || p.key !== key || s.ended) return null;
  const o = outcomeOf({ product, critical, difficulty: p.diff });
  if (!o) return null;
  const n = copy(s);
  if (o.ok) n.succ += 1; else n.fail += 1;
  n.acted[actorId] = o.ok ? 'ok' : 'bad';
  return { state: finishTurn(n, actorId, { kind: 'roll', chr: p.chr, diff: p.diff, idea: p.idea, total: Number(total) || 0, outcome: o.outcome, ok: o.ok }), outcome: o };
}

/** A clever idea that just works: a success with no roll. */
export function justWorks(s, actorId) {
  const p = s.pend?.[actorId];
  if (!p || s.ended) return null;
  const n = copy(s);
  n.succ += 1;
  n.acted[actorId] = 'ok';
  return finishTurn(n, actorId, { kind: 'auto', chr: p.chr, idea: p.idea, ok: true, outcome: 'success' });
}

/** A hero helps someone else or does nothing this round. */
export function skipTurn(s, actorId, why) {
  if (!isHero(s, actorId) || s.ended || s.acted[actorId]) return null;
  const n = copy(s);
  n.acted[actorId] = 'skip';
  return finishTurn(n, actorId, { kind: 'skip', why: why === 'help' ? 'help' : 'none' });
}

/**
 * The Chronicle result that matches an ending: the one the filled total
 * offers, else one whose label names it. null leaves the Director to pick.
 */
export function resultFor(results, kind) {
  const list = Array.isArray(results) ? results : [];
  const on = kind === 'total' ? 'successes' : kind === 'failure' ? 'failures' : null;
  const word = { total: /total success|^success/i, partial: /partial/i, failure: /fail/i }[kind];
  return list.find((r) => on && r.on === on)?.id ?? list.find((r) => word?.test(r.label ?? ''))?.id ?? null;
}

/**
 * Points along the road from where the party is to where it is heading: the
 * start and one per success needed, on a gentle bow so it reads as a path.
 */
export function roadPoints(road, needed) {
  if (!validRoad(road)) return [];
  const n = Math.max(1, Math.min(30, needed | 0));
  const { from, to } = road;
  const dx = to.x - from.x, dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const bow = Math.min(len * 0.12, 240);
  const nx = -dy / len, ny = dx / len;
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const b = Math.sin(Math.PI * t) * bow;
    out.push({ x: from.x + dx * t + nx * b, y: from.y + dy * t + ny * b });
  }
  return out;
}

/** The roll a counted step sends to Chronicle. */
export function chronicleRoll(heroName, entry, words) {
  return {
    hero: cleanText(heroName, 80) || '?',
    what: cleanText(`${words.diff} ${words.chr}${entry.idea ? ` · ${entry.idea}` : ''}`, 160),
    total: Math.max(-99, Math.min(99, Number(entry.total) || 0)),
    result: cleanText(words.outcome, 60),
  };
}

/** Whether a socket payload is a montage message worth reading. */
export function isMontageMessage(m) {
  return !!m && typeof m === 'object' && typeof m.type === 'string' && m.type.startsWith('montage:')
    && typeof m.sceneId === 'string' && typeof m.actorId === 'string';
}
