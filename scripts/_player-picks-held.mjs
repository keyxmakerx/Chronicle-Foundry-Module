/**
 * Chronicle Sync - picks Chronicle held from a player's change
 *
 * A player's change reaches Chronicle under the GM's key, so the push names
 * the member it is for (`actingUserId`) and Chronicle judges it as that
 * member. It stores the keys that pass and answers the rest as
 * `held: [{key, reason}]`. A held key is not an error and is never undone in
 * Foundry: the player's item stays, and the GM is told once why Chronicle
 * did not take it. The players behind the change are told too, over the
 * module socket (picks-held-relay.mjs), since their sheet still shows it.
 */

/** Socket message type: the GM's client tells a player Chronicle held their change. */
export const PICKS_HELD_MESSAGE = 'picks-held';
const MAX_NOTICE_TEXT = 600;

/**
 * The Chronicle member a burst of player changes is made for. Only
 * meaningful once every player in the burst is known to own the character,
 * which makes them one member.
 * @param {Iterable<string>|null|undefined} players - Foundry user ids.
 * @param {(userId: string) => string|null} memberFor
 * @returns {string|null} null for a GM-only burst, or when no player is matched.
 */
export function actingMemberOf(players, memberFor) {
  if (!players) return null;
  for (const id of players) {
    const member = memberFor(id);
    if (member) return String(member);
  }
  return null;
}

/**
 * The held keys of a fields answer, cleaned for use. An older Chronicle
 * answers without `held`, which reads as nothing held.
 * @param {any} answer
 * @returns {Array<{key: string, reason: string, forReview?: boolean}>}
 */
export function heldKeysOf(answer) {
  if (!Array.isArray(answer?.held)) return [];
  return answer.held
    .filter((h) => h && typeof h.key === 'string' && h.key)
    .map((h) => ({
      key: h.key,
      reason: typeof h.reason === 'string' ? h.reason : '',
      // Chronicle filed the change for the GM's review (_sheet-review.mjs).
      ...(h.forReview === true ? { forReview: true } : {}),
    }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/**
 * What the GM is told: the reasons, in Chronicle's own plain words.
 * @param {Array<{key: string, reason: string}>} held
 * @returns {string}
 */
export function describeHeld(held) {
  return held.map((h) => h.reason || `"${h.key}" can't be changed here`).join('; ');
}

/**
 * The message the GM's client sends the players behind a held change, or
 * null when there is no one to tell. GMs are left out: they get their own
 * notice.
 * @param {object} p
 * @param {string} p.actorName
 * @param {Array<{key: string, reason: string}>} p.held
 * @param {Iterable<string>|null|undefined} p.players - Foundry user ids.
 * @param {(userId: string) => boolean} p.isGM
 * @returns {{type: string, actor: string, reasons: string, toUserIds: string[]}|null}
 */
export function heldPlayerMessage({ actorName, held, players, isGM }) {
  const toUserIds = [...(players ?? [])].filter((id) => typeof id === 'string' && id && !isGM(id));
  if (!held?.length || !toUserIds.length) return null;
  return {
    type: PICKS_HELD_MESSAGE,
    actor: String(actorName ?? '').slice(0, 200),
    reasons: describeHeld(held).slice(0, MAX_NOTICE_TEXT),
    toUserIds,
  };
}

/**
 * Whether a client should show a held-change message it heard. Every client
 * hears the module socket and a player can emit on it, so only a GM's
 * message addressed to this user counts.
 * @param {any} data
 * @param {boolean} senderIsGM
 * @param {string} myUserId
 * @returns {boolean}
 */
export function acceptsHeldMessage(data, senderIsGM, myUserId) {
  return data?.type === PICKS_HELD_MESSAGE
    && senderIsGM === true
    && Array.isArray(data.toUserIds) && data.toUserIds.includes(myUserId)
    && typeof data.actor === 'string'
    && typeof data.reasons === 'string' && data.reasons.length > 0 && data.reasons.length <= MAX_NOTICE_TEXT;
}

/**
 * Tracks which held answer each actor's GM was already told, so a later push
 * that re-sends the same item (every mapped edit re-sends the item-derived
 * fields) does not repeat the notice, while a different refusal still shows.
 * It also remembers which keys are held, so a full re-push can leave them out.
 */
export class HeldNotices {
  constructor() {
    /** @type {Map<string, string>} */
    this._told = new Map();
    /** @type {Map<string, Set<string>>} */
    this._keys = new Map();
  }

  /**
   * The keys the last answer for this actor held.
   * @param {string} actorId
   * @returns {Set<string>}
   */
  heldKeys(actorId) {
    return new Set(this._keys.get(actorId) ?? []);
  }

  /**
   * @param {string} actorId
   * @param {Array<{key: string, reason: string}>} held
   * @returns {boolean} true when the GM should be told now.
   */
  shouldTell(actorId, held) {
    if (!held.length) {
      this._told.delete(actorId);
      this._keys.delete(actorId);
      return false;
    }
    this._keys.set(actorId, new Set(held.map((h) => h.key)));
    const signature = JSON.stringify(held);
    if (this._told.get(actorId) === signature) return false;
    this._told.set(actorId, signature);
    return true;
  }
}

/**
 * Paces the player's error. Unlike the GM's notice it is not once per
 * answer: a player who dismissed it and tries the same thing again must hear
 * again, and the message is not queued for someone who missed it. It only
 * keeps one burst of pushes from repeating the same error.
 */
export class PlayerHeldPacer {
  /** @param {{gapMs?: number, now?: () => number}} [opts] */
  constructor({ gapMs = 30000, now = () => Date.now() } = {}) {
    this._gapMs = gapMs;
    this._now = now;
    /** @type {Map<string, number>} */
    this._last = new Map();
  }

  /**
   * The players to tell now about this answer for this actor.
   * @param {string} actorId
   * @param {Array<{key: string, reason: string}>} held
   * @param {string[]} userIds
   * @returns {string[]}
   */
  due(actorId, held, userIds) {
    const t = this._now();
    const signature = JSON.stringify(held);
    for (const [k, at] of this._last) if (t - at >= this._gapMs) this._last.delete(k);
    return userIds.filter((id) => {
      const k = JSON.stringify([id, actorId, signature]);
      if (this._last.has(k)) return false;
      this._last.set(k, t);
      return true;
    });
  }
}
