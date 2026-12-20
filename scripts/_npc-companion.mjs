/**
 * What the creature sheet says about a creature that is a hero's companion.
 * A companion is recognised the way the map buttons and turn grouping
 * recognise one (scripts/_companions.mjs): a creature page whose Chronicle
 * owner maps to the Foundry user whose assigned character is the hero. Both
 * lines are Beastheart rules, so a pet or mount of any other hero gets none.
 * The Stamina line also needs the numbers to agree: it is shown only where the
 * data makes it true, never from the rule alone.
 */

import { classGlowSlug } from './_hero-class.mjs';

/**
 * The hero actor id a creature belongs to, or null.
 * @param {object} p
 * @param {boolean} p.creature - the actor came from a creature page
 * @param {string|null} p.owner - the page's Chronicle owner (actor flag)
 * @param {Record<string, string>} p.mappings - Chronicle user id -> Foundry user id
 * @param {Array<{id: string, characterId: string|null}>} p.users
 * @returns {string|null}
 */
export function heroOf({ creature, owner, mappings = {}, users = [] }) {
  if (!creature || !owner) return null;
  const user = users.find((u) => u.id === mappings[owner]);
  return user?.characterId || null;
}

/**
 * The two quiet lines under the Stamina bar, or null for a creature that is
 * not a Beastheart's companion with a known hero.
 * @param {{heroName?: string|null, heroClass?: string|null, max?: number|null, heroMax?: number|null}} p
 * @returns {{hero: string, follows: boolean, recoveries: true}|null}
 */
export function companionLines({ heroName, heroClass, max, heroMax } = {}) {
  const hero = typeof heroName === 'string' ? heroName.trim() : '';
  if (!hero || classGlowSlug(heroClass) !== 'beastheart') return null;
  const follows = Number.isFinite(max) && max > 0 && max === heroMax;
  return { hero, follows, recoveries: true };
}
