/**
 * The Director's "everyone roll this", as pure decisions.
 *
 * An ask is a chat message a GM whispers to the heroes' players, carrying the
 * test in a flag; an answer is the roll's own chat message, tagged with the
 * ask's key. Nothing else is kept, so both survive a reload. Foundry hides a
 * whisper from everyone else, but its text may still reach their browsers, so
 * the question is no place for a secret and the panel says so. An ask counts only from a GM, and a roll only
 * from somebody who may roll for that hero, the first one they make.
 * `tools/test-roll-ask.mjs` pins these.
 */

export const TESTS = Object.freeze(['might', 'agility', 'reason', 'intuition', 'presence']);
/** An ask nobody closed stops hanging from the screens after this long. */
export const ASK_MS = 3 * 60 * 60 * 1000;
export const QUESTION_MAX = 120;

const text = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const isId = (v) => typeof v === 'string' && /^[A-Za-z0-9]{1,64}$/.test(v);

/** An ask as its flag holds it, or null when it is not one. */
export function cleanAsk(raw) {
  if (!raw || typeof raw !== 'object' || !isId(raw.key) || !TESTS.includes(raw.test) || !Array.isArray(raw.heroes)) return null;
  const heroes = [...new Set(raw.heroes.filter(isId))].slice(0, 40);
  if (!heroes.length) return null;
  return { key: raw.key, test: raw.test, skill: text(raw.skill, 60), question: text(raw.question, QUESTION_MAX), heroes, closed: raw.closed === true };
}

/**
 * The asks among these messages, newest first.
 * @param {{flags: object, fromGM: boolean, at: number}[]} messages
 */
export function asksIn(messages) {
  const out = [];
  for (const m of messages ?? []) {
    const ask = m?.fromGM ? cleanAsk(m.flags?.rollAsk) : null;
    if (ask) out.push({ ...ask, at: Number(m.at) || 0, messageId: m.id });
  }
  return out.sort((a, b) => b.at - a.at);
}

/**
 * Each hero's first roll for an ask.
 * @param {object} ask
 * @param {{id: string, flags: object, at: number, actorId: string, mayRoll: (actorId: string) => boolean, total: number, tier: number, seen: boolean}[]} messages
 * @returns {Map<string, {total: number, tier: number, seen: boolean}>}
 */
export function answersIn(ask, messages) {
  const out = new Map();
  for (const m of [...(messages ?? [])].sort((a, b) => a.at - b.at)) {
    const tag = m.flags?.rollAnswer;
    if (!tag || tag.key !== ask.key || !ask.heroes.includes(tag.actorId) || out.has(tag.actorId)) continue;
    // A roll counts for the hero it was rolled as, by somebody who may roll for them.
    if (m.actorId !== tag.actorId || !m.mayRoll?.(tag.actorId) || !Number.isFinite(m.total)) continue;
    out.set(tag.actorId, { total: m.total, tier: m.tier, seen: m.seen !== false });
  }
  return out;
}

/**
 * The heroes of an ask this player answers for: their own character first,
 * then any hero they own that no other player at the table plays.
 * @param {object} ask
 * @param {{mine: string|null, owned: string[], taken: string[]}} who
 */
export function heroesToRoll(ask, { mine, owned, taken }) {
  const main = mine && ask.heroes.includes(mine) ? [mine] : [];
  return [...main, ...ask.heroes.filter((id) => id !== mine && owned.includes(id) && !taken.includes(id))];
}

/** Whether an ask still waits for this hero. */
export function waits(ask, actorId, answers, now) {
  return !ask.closed && now - ask.at < ASK_MS && !answers.has(actorId);
}
