/** Pure rules for how an enemy goes when a hero drops it. Tested by tools/test-endings.mjs. */

import { ENDINGS } from './_move-fx.mjs';

export const ENDING_MSG = 'chronicle.ending';
/** How long the hero's player has to choose, and how long everyone else waits to be told. */
export const CHOOSE_MS = 6000;
export const WAIT_MS = 8000;

/** Whether this Stamina change is what dropped someone. */
export function dropped(before, after) {
  return Number(before) > 0 && Number(after) <= 0;
}

/** The ending nobody had to choose: the hero's usual one, else the same one for everybody. */
export function usualEnding(own, seed) {
  if (ENDINGS.includes(own)) return own;
  const n = [...String(seed ?? '')].reduce((s, c) => (s * 31 + c.charCodeAt(0)) >>> 0, 7);
  return ENDINGS[n % ENDINGS.length];
}

/** A player's choice as it arrives, or null. */
export function readEnding(data) {
  if (data?.type !== ENDING_MSG || !ENDINGS.includes(data.ending) || typeof data.actorUuid !== 'string') return null;
  return { ending: data.ending, actorUuid: data.actorUuid };
}
