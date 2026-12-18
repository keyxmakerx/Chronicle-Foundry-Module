/**
 * Chronicle Sync - a player applying their own hit (pure)
 *
 * The Draw Steel system greys out a roll's Apply buttons for anyone who does
 * not own the target, so a hero's player can never apply a hit to a monster.
 * The module lets them ask the Director's connection instead; these helpers
 * shape and check that ask, and name each button once so it is applied once.
 */

/** The Apply buttons a player may ask the Director to press for them. */
export const APPLY_ACTIONS = new Set(['applyDamage', 'applyEffect', 'gainResource']);

const ID = /^[A-Za-z0-9]{1,64}$/;

/** One button's name on its message: the same press twice is the same key. */
export function applyKey({ partId, action, index, effectId }) {
  if (action === 'applyDamage') return `${partId}.${action}.${Number(index) || 0}`;
  if (action === 'applyEffect') return `${partId}.${action}.${effectId}`;
  return `${partId}.${action}`;
}

/**
 * Is an ask well formed? Ids are plain ids, the action is one of the three,
 * a damage index is a small whole number, and an effect names its effect.
 * Who may ask is judged by the Director's client against the documents.
 */
export function validApplyAsk(a) {
  if (!a || typeof a !== 'object') return false;
  if (!ID.test(String(a.messageId ?? '')) || !ID.test(String(a.partId ?? ''))) return false;
  if (!APPLY_ACTIONS.has(a.action)) return false;
  if (a.action === 'applyDamage') return Number.isInteger(a.index) && a.index >= 0 && a.index < 16;
  if (a.action === 'applyEffect') return typeof a.uuid === 'string' && a.uuid.length < 300 && ID.test(String(a.effectId ?? ''));
  return typeof a.uuid === 'string' && a.uuid.length < 300;
}

/** Has this button already been applied, by the record on the message? */
export function alreadyApplied(record, key) {
  return Array.isArray(record) && record.includes(key);
}
