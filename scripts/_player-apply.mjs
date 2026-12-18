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

/**
 * What a roll card held when it was made: whose ability, on whom, the tier
 * and each roll's total. Plain data, so the GM's client can keep it.
 * @param {{abilityUuid?: string, targetUuid?: string, tier?: number, rolls?: {total?: number}[]}} part
 */
export function cardPrint(part) {
  return {
    ability: String(part?.abilityUuid ?? ''),
    target: String(part?.targetUuid ?? ''),
    tier: Number(part?.tier) || 0,
    totals: (part?.rolls ?? []).map((r) => Number(r?.total)),
  };
}

/**
 * Does a card still say what it said when it was made? Rolls added since (the
 * system's own "modify damage") may follow, but only an original roll is
 * applied for a player.
 * @param {ReturnType<typeof cardPrint>|undefined} was
 * @param {ReturnType<typeof cardPrint>} now
 * @param {{action: string, index?: number}} ask
 */
export function cardMatches(was, now, ask) {
  if (!was) return false;
  if (was.ability !== now.ability || was.target !== now.target || was.tier !== now.tier) return false;
  if (was.totals.some((v, i) => now.totals[i] !== v)) return false;
  return ask.action !== 'applyDamage' || (Number.isInteger(ask.index) && ask.index < was.totals.length);
}

/**
 * May a player's hit land on this token? The card names its target and can be
 * forged, so the token must stand on the scene the roll was spoken on, be in
 * sight of players, and not be another player's own hero unless the button
 * only gives or puts on what the ability allows.
 * @param {{sceneId?: string, hidden?: boolean, actorUuid?: string}|null} token
 * The scene on the card is the sender's word too, so they must be able to see it.
 * @param {{speakerSceneId?: string, targetUuid?: string, action: string,
 *   otherPlayerOwns: boolean, senderSeesScene: boolean}} ask
 */
export function targetAllowed(token, ask) {
  if (!token || !ask?.speakerSceneId || token.sceneId !== ask.speakerSceneId) return false;
  if (ask.senderSeesScene !== true) return false;
  if (token.hidden) return false;
  if (!token.actorUuid || token.actorUuid !== ask.targetUuid) return false;
  if (ask.otherPlayerOwns && ask.action === 'applyDamage') return false;
  return true;
}

/**
 * How much damage the Director's client applies for a player. Each tier's
 * damage is fixed by the ability, so the figure is the GM's own: exactly that
 * when it has no dice or spent resource in it, otherwise no more than its
 * highest. The card's total only ever lowers it.
 * @param {number} cardTotal
 * @param {{value: number, exact: boolean}} gm
 * @returns {number|null}
 */
export function damageFigure(cardTotal, gm) {
  const value = Number(gm?.value);
  if (!Number.isFinite(value) || value < 0) return null;
  if (gm.exact) return Math.floor(value);
  const card = Number(cardTotal);
  if (!Number.isFinite(card) || card < 0) return 0;
  return Math.floor(Math.min(card, value));
}
