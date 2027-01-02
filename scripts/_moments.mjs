/**
 * What the table's three moments share (the respite, the held letter and the
 * night's picture), as pure helpers. tools/test-moments.mjs pins them.
 */

import { cleanText } from './_montage.mjs';

/** The part of the day an hour falls in, for a calendar with any day length. */
export function dayPart(hour, hoursPerDay = 24) {
  const len = Number(hoursPerDay) > 0 ? Number(hoursPerDay) : 24;
  const h = Number(hour);
  if (!Number.isFinite(h) || h < 0 || h >= len) return '';
  const at = (h / len) * 24;
  if (at < 5) return 'BeforeDawn';
  if (at < 12) return 'Morning';
  if (at < 17) return 'Afternoon';
  if (at < 21) return 'Evening';
  return 'Night';
}

/** A setting's JSON string as a state of this version, or null. */
export function readState(raw, version = 1) {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const s = JSON.parse(raw);
    return s && typeof s === 'object' && s.v === version ? s : null;
  } catch {
    return null;
  }
}

/** Text typed in a box as clean lines, no more than `max`. */
export function cleanLines(text, max, length) {
  return String(text ?? '').split(/\r?\n/).map((l) => cleanText(l, length)).filter(Boolean).slice(0, max);
}

/**
 * Who answers for a hero: the players it is assigned to when there are any,
 * else its owners. Without this, a party where everyone owns every hero
 * would make every player the holder of one hero's letter.
 * @param {{id: string, isGM: boolean, character?: {id: string}|null}} user
 * @param {string} actorId
 * @param {object[]} users every user in the world
 * @param {(user: object) => boolean} owns
 */
export function answersFor(user, actorId, users, owns) {
  if (!user || user.isGM || !actorId || !owns(user)) return false;
  const assigned = users.filter((u) => !u.isGM && u.character?.id === actorId && owns(u));
  return assigned.length ? assigned.some((u) => u.id === user.id) : true;
}
