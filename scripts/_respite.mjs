/**
 * The respite round the fire, as pure decisions.
 *
 * Its running state is one world setting the active GM's client alone writes,
 * and every client can read it, so it holds only what everyone may see: who
 * is there, what each hero does with the day, and the words the Director puts
 * out at dawn. tools/test-respite.mjs pins these rules.
 */

import { cleanText } from './_montage.mjs';
import { cleanLines } from './_moments.mjs';

/** The one thing a player asks for, under the module channel. */
export const RESPITE_PICK = 'respite:pick';

/** The fire in the desert camp, or the same fire over the dimmed map. */
export const LOOKS = Object.freeze(['camp', 'map']);
export const KINDS = Object.freeze(['project', 'offer', 'own', 'rest']);
export const MAX_OFFERS = 4;
export const MAX_WORDS = 120;
export const MAX_LINE = 240;

/**
 * A new respite from the Director's form and Chronicle's preview.
 * @param {{look?: string, activities?: boolean, offers?: string, when?: string}} form
 * @param {{id: string, name: string}[]} heroes Chronicle's party
 * @param {(entityId: string) => {id: string, img: string}|null} actorFor
 */
export function newRespite(form, heroes, actorFor) {
  const activities = form.activities === true;
  return {
    v: 1,
    phase: 'fire',
    look: LOOKS.includes(form.look) ? form.look : 'camp',
    when: cleanText(form.when ?? '', 80),
    activities,
    offers: activities ? cleanLines(form.offers, MAX_OFFERS, MAX_WORDS) : [],
    heroes: (Array.isArray(heroes) ? heroes : []).filter((h) => h && typeof h.id === 'string' && h.id)
      .map((h) => {
        const a = actorFor(h.id);
        return { id: h.id, name: cleanText(h.name, 80), actorId: a?.id ?? '', img: typeof a?.img === 'string' ? a.img : '' };
      }),
    picks: {},
  };
}

/**
 * A hero's choice for the day, or null when it can't stand: no such hero, the
 * day already over, an offer the Director didn't make, or nothing said.
 */
export function pick(s, heroId, { kind, offer, words } = {}) {
  if (s?.phase !== 'fire' || !s.activities || !KINDS.includes(kind)) return null;
  if (!s.heroes.some((h) => h.id === heroId)) return null;
  let text = '';
  if (kind === 'offer') {
    text = Number.isInteger(offer) ? s.offers[offer] ?? '' : '';
    if (!text) return null;
  } else if (kind !== 'rest') {
    text = cleanText(words, MAX_WORDS);
    if (!text) return null;
  }
  return { ...s, picks: { ...s.picks, [heroId]: { kind, words: text } } };
}

/** How many heroes have chosen, for the Director's button. */
export const chosen = (s) => s.heroes.filter((h) => s.picks[h.id]).length;

/** Morning: what each hero got done and the Director's line. */
export function dawn(s, { when, line, done, rest }) {
  if (s?.phase !== 'fire') return null;
  const words = {};
  for (const h of s.heroes) words[h.id] = cleanText(done?.[h.id] ?? '', MAX_WORDS);
  return { ...s, taking: false, phase: 'dawn', when: cleanText(when ?? '', 80), line: cleanText(line ?? '', MAX_LINE), done: words, rest };
}

/**
 * What the rest gave the party, from Chronicle's own words for each hero
 * ("Stamina 12→34", "Recoveries full", "3 Victories → XP 17"). Numbers stay
 * out unless every hero shares them, so nobody's sheet is read aloud.
 * @param {{changes?: string[]}[]} heroes the heroes who rested
 * @returns {{full: string[], bank: {n: number, from: string, into: string}|null}}
 */
export function restGave(heroes) {
  const full = [];
  const banks = [];
  for (const h of heroes ?? []) {
    for (const c of h?.changes ?? []) {
      const bank = /^(\d+) (.+) → (.+) \d+$/.exec(c);
      if (bank) { banks.push({ n: Number(bank[1]), from: bank[2], into: bank[3] }); continue; }
      const label = (/^(.+) \d+→\d+$/.exec(c) ?? /^(.+) full$/.exec(c))?.[1];
      if (label && !full.includes(label)) full.push(label);
    }
  }
  if (!banks.length) return { full, bank: null };
  const same = banks.length === heroes.length && banks.every((b) => b.n === banks[0].n);
  return { full, bank: { ...banks[0], n: same ? banks[0].n : 0 } };
}

/**
 * Marks the rest as sent, before it is, or answers null when there is no
 * longer a fire to end. While the mark stands nobody can say whether the rest
 * was taken, so taking it again asks first.
 */
export const taking = (s, on) => (s?.phase === 'fire' ? { ...s, taking: on } : null);

/** Whether an answer proves Chronicle changed nothing: a refusal does, but a server or proxy error doesn't. */
export const surelyNotTaken = (status) => status >= 400 && status < 500;

/** Whether a stored respite can be drawn. */
export const usable = (s) => !!s && Array.isArray(s.heroes) && Array.isArray(s.offers) && !!s.picks && typeof s.picks === 'object';

/** The projects in one hero's Crafting view that this respite moves on. */
export function openProjects(view, heroId, max = 3) {
  return (Array.isArray(view?.projects) ? view.projects : [])
    .filter((p) => p?.characterId === heroId && p.status === 'active' && typeof p.name === 'string' && p.name)
    .slice(0, max)
    .map((p) => ({ name: cleanText(p.name, 80), points: Number(p.points) || 0, goal: Number(p.goal) || 0 }));
}
