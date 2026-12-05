/**
 * Owner-only character fields (Draw Steel's backstory) are for the GM and the
 * hero's player. Whatever is written onto an actor is readable by every user
 * who can observe it, so such a field is copied only while nobody else can.
 * Pure: `tools/test-owner-only-guard.mjs`.
 */

/**
 * Whether any user other than the GMs and the hero's owner has Limited access
 * or better. Fails closed: ownership that can't be read, a user that isn't
 * known, or an owner that isn't known all count as "others can see".
 * @param {{default?: number, [userId: string]: number}|null|undefined} ownership
 * @param {{users: {get: (id: string) => ({isGM?: boolean}|undefined)}, ownerIds: Set<string>, levels: {LIMITED: number}}} ctx
 *   ownerIds: the Foundry users that are the hero's owner
 * @returns {boolean}
 */
export function othersCanObserve(ownership, { users, ownerIds, levels }) {
  if (!ownership || typeof ownership !== 'object') return true;
  if ((ownership.default ?? 0) >= levels.LIMITED) return true;
  for (const [id, level] of Object.entries(ownership)) {
    if (id === 'default' || !(level >= levels.LIMITED)) continue;
    const user = users.get(id);
    if (user?.isGM === true) continue;
    if (ownerIds.has(id)) continue;
    return true;
  }
  return false;
}

/**
 * The non-GM users who own a document, counting a default level of Owner
 * ("All Players: Owner"), where nobody is listed by id.
 * @param {{default?: number, [userId: string]: number}|null|undefined} ownership
 * @param {Array<{id: string, isGM?: boolean}>} users - every user of the world
 * @param {number} ownerLevel - CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER
 * @returns {Set<string>}
 */
export function playerOwnerIds(ownership, users, ownerLevel) {
  const own = ownership && typeof ownership === 'object' ? ownership : {};
  return new Set((users ?? [])
    .filter((u) => u?.id && u.isGM !== true && (own[u.id] ?? own.default ?? 0) >= ownerLevel)
    .map((u) => u.id));
}

/**
 * The keys of the mapped fields only the GM and the page's player may see.
 * @param {Array<{key?: string, owner_only?: boolean, foundry_path?: string}>} fields
 * @returns {Set<string>}
 */
export function ownerOnlyFieldKeys(fields) {
  return new Set((fields ?? []).filter((f) => f?.owner_only && f.key && f.foundry_path).map((f) => f.key));
}

/**
 * A copy of `obj` without `keys`; null stays null.
 * @param {object|null} obj
 * @param {Set<string>} keys
 * @returns {object|null}
 */
export function withoutKeys(obj, keys) {
  if (!obj || !keys?.size) return obj;
  return Object.fromEntries(Object.entries(obj).filter(([k]) => !keys.has(k)));
}
