/**
 * Chronicle Sync - numbers Chronicle sent to the GM for review
 *
 * A player's change to a number the game system keeps for the Director
 * (coins, say) is not stored by Chronicle: it answers the key as held with
 * `forReview: true` and files the change in the GM's "Waiting for review"
 * list. Unlike a refused pick, the player's sheet must not keep the new
 * number, or Foundry would show a figure Chronicle does not hold. So the
 * sheet is put back to Chronicle's stored value, the player is told once
 * that the change went to their GM, and when the GM approves, the ordinary
 * sync brings the new value.
 *
 * Pure; see tools/test-sheet-review.mjs.
 */

/**
 * The keys of a fields answer's held list that wait for the GM.
 * @param {Array<{key: string, forReview?: boolean}>} held - from heldKeysOf.
 * @returns {string[]}
 */
export function reviewKeysOf(held) {
  return (held ?? []).filter((h) => h?.forReview === true).map((h) => h.key);
}

/**
 * The page with only the given fields, so building a sheet update from it
 * puts back those numbers and leaves every other field alone.
 * @param {object} entity - a Chronicle page.
 * @param {Iterable<string>} keys
 * @returns {object}
 */
export function entityWithOnly(entity, keys) {
  const want = new Set(keys);
  const fields = entity?.fields_data && typeof entity.fields_data === 'object' ? entity.fields_data : {};
  return { ...entity, fields_data: Object.fromEntries(Object.entries(fields).filter(([k]) => want.has(k))) };
}

/**
 * Tracks which change each actor's player was already told about, so the
 * same change (a debounced push resending the same value) does not repeat the
 * notice, while a new value for the same number is told again.
 */
export class ReviewNotices {
  constructor() {
    /** @type {Map<string, Map<string, string>>} */
    this._told = new Map();
  }

  /**
   * @param {string} actorId
   * @param {string[]} keys - the keys sent for review.
   * @param {Record<string, any>} sent - the values the player set, by key.
   * @returns {string[]} the keys to tell the player about now.
   */
  fresh(actorId, keys, sent) {
    const seen = this._told.get(actorId) ?? new Map();
    const fresh = [];
    for (const key of keys) {
      const sig = JSON.stringify(sent?.[key] ?? null);
      if (seen.get(key) === sig) continue;
      seen.set(key, sig);
      fresh.push(key);
    }
    this._told.set(actorId, seen);
    return fresh;
  }
}
