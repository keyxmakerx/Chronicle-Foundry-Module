/**
 * Which creature pages become actors on their own. Every creature page is
 * brought in, as characters are, except a page the GM stopped (deleted its
 * actor and said not to bring it back) and a page that plays a monster
 * Foundry already has. A GM can choose "only when used" instead, which keeps
 * the older behaviour: an actor only when a fight places the page or the DM
 * presses "Add to Foundry". A big first batch is asked about once, so a
 * monster book never fills a world unannounced. Pure; see
 * tools/test-creature-bring-in.mjs.
 */

/** World setting value: every creature page becomes an actor. */
export const BRING_ALL = 'all';
/** World setting value: only a page a fight or "Add to Foundry" uses. */
export const BRING_USED = 'used';

/** More pages than this coming in at once asks the GM first. */
export const ASK_ABOVE = 40;

/**
 * Whether pages come in on their own under this setting value. Anything but
 * "used" counts as all, so a missing or garbled value keeps the default.
 * @param {unknown} mode
 */
export function bringsAll(mode) {
  return mode !== BRING_USED;
}

/**
 * The pages that should have an actor and don't yet.
 * @param {object} p
 * @param {Array<{id?: string}>} p.entities - the creature pages Chronicle listed.
 * @param {(id: string) => boolean} p.hasActor
 * @param {string[]} [p.excluded] - pages the GM stopped.
 * @param {(id: string) => boolean} [p.playsFoundry]
 * @returns {Array<{id: string}>}
 */
export function pagesToBringIn({ entities, hasActor, excluded = [], playsFoundry = () => false }) {
  const stopped = new Set(excluded);
  return (entities || []).filter((e) => e?.id && !stopped.has(e.id) && !playsFoundry(e.id) && !hasActor(e.id));
}

/**
 * Whether to ask before bringing in this many: only above the limit, and
 * only until the GM has answered once.
 * @param {number} count
 * @param {boolean} asked
 */
export function asksFirst(count, asked) {
  return !asked && count > ASK_ABOVE;
}

/**
 * The exclusion list with a page added or taken out, or null when it
 * already says so (nothing to write).
 * @param {{excludedTypes?: unknown[], excludedEntities?: string[]}|null} exclusions
 * @param {string} entityId
 * @param {boolean} stop - true adds the page, false takes it out.
 */
export function withExclusion(exclusions, entityId, stop) {
  const list = Array.isArray(exclusions?.excludedEntities) ? exclusions.excludedEntities : [];
  const has = list.includes(entityId);
  if (!entityId || has === stop) return null;
  return {
    ...(exclusions || {}),
    excludedTypes: Array.isArray(exclusions?.excludedTypes) ? exclusions.excludedTypes : [],
    excludedEntities: stop ? [...list, entityId] : list.filter((id) => id !== entityId),
  };
}

/**
 * The campaign's creature category, matched the way Chronicle tells a
 * creature page (entities' isCreatureType): the system's creature preset by
 * slug, then any category made from a creature preset, then a category whose
 * slug is "creature" or ends in "-monster". A campaign that made its
 * Creatures category before installing the system has only the last.
 * @param {Array<{id?: number, slug?: string, preset_category?: string, enabled?: boolean}>} types
 * @param {string} [presetSlug]
 * @returns {number|null}
 */
export function creatureTypeId(types, presetSlug) {
  const enabled = (Array.isArray(types) ? types : []).filter((t) => t && t.enabled !== false);
  const match = (presetSlug && enabled.find((t) => t.slug === presetSlug))
    || enabled.find((t) => t.preset_category === 'creature')
    || enabled.find((t) => t.slug === 'creature' || String(t.slug ?? '').endsWith('-monster'));
  return match?.id ?? null;
}
