/**
 * What the creature sheet says about a creature that is a hero's companion.
 * A companion is recognised the way the map buttons and turn grouping
 * recognise one (scripts/_companions.mjs): a creature page whose Chronicle
 * owner maps to the Foundry user whose assigned character is the hero. The
 * Recoveries line is the Beastheart rule; the Stamina line is shown only where
 * the caller knows the data makes it true, never from the rule alone.
 */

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
 * not a companion with a known hero.
 * @param {{heroName?: string|null, follows?: boolean}} p
 * @returns {{hero: string, follows: boolean, recoveries: true}|null}
 */
export function companionLines({ heroName, follows = false } = {}) {
  const hero = typeof heroName === 'string' ? heroName.trim() : '';
  if (!hero) return null;
  return { hero, follows: follows === true, recoveries: true };
}
