/**
 * The level-up hold from Foundry's side, as pure decisions. Chronicle holds
 * one hero's level-up for one side at a time (PUT renews, POST takes, DELETE
 * releases). Only the GM's client holds the API key, so a player's client
 * asks the active GM over the module socket and the GM's client calls
 * Chronicle as the member mapped to the socket's sender.
 */

/** Socket message type under the module channel. */
export const HOLD_MESSAGE = 'levelupHold';

/** What a relayed request may ask. */
export const HOLD_ACTIONS = Object.freeze(['take', 'renew', 'release', 'status']);

/** Renewal interval; Chronicle lets a hold lapse two minutes after the last one. */
export const HEARTBEAT_MS = 30000;

const ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * A relayed request rebuilt from known fields only: no member, side or
 * takeover from the payload ever reaches Chronicle.
 * @param {any} msg
 * @returns {{requestId: string, action: string, characterId: string}|null}
 */
export function sanitizeHoldRequest(msg) {
  if (!msg || typeof msg !== 'object') return null;
  const { requestId, action, characterId } = msg;
  if (typeof requestId !== 'string' || !ID.test(requestId)) return null;
  if (!HOLD_ACTIONS.includes(action)) return null;
  if (typeof characterId !== 'string' || !ID.test(characterId)) return null;
  return { requestId, action, characterId };
}

/**
 * The Chronicle call for a request. `actingUserId` is the member a player's
 * request is made for; the GM's own call names none and may take over.
 * @param {{action: string, characterId: string, takeover?: boolean}} req
 * @param {string|null} actingUserId
 * @param {boolean} [isGM]
 * @returns {{method: string, path: string, body: object|null}}
 */
export function planHoldCall(req, actingUserId, isGM = false) {
  const path = `/entities/${encodeURIComponent(req.characterId)}/levelup-hold`;
  const acting = actingUserId ? { actingUserId } : {};
  switch (req.action) {
    case 'status':
      return { method: 'GET', path: actingUserId ? `${path}?actingUserId=${encodeURIComponent(actingUserId)}` : path, body: null };
    case 'release':
      return { method: 'DELETE', path, body: { ...acting } };
    case 'renew':
    case 'take': {
      const body = { ...acting, side: 'foundry' };
      if (isGM && req.takeover === true) body.takeover = true;
      return { method: req.action === 'renew' ? 'PUT' : 'POST', path, body };
    }
    default:
      throw new Error(`unknown hold action: ${req.action}`);
  }
}

/**
 * What an answer means for the side asking.
 * - mine: this side holds it now
 * - free: nobody holds it
 * - other: someone else holds it
 * - refused: this person may not level this hero
 * - absent: this Chronicle has no hold; carry on without one
 * - unreachable: no answer; do not start a level-up blind
 * @param {{status: number, body: any}|null} res
 * @returns {'mine'|'free'|'other'|'refused'|'absent'|'unreachable'}
 */
export function holdOutcome(res) {
  const status = res?.status;
  if (!Number.isInteger(status)) return 'unreachable';
  if (status === 409) return 'other';
  if (status === 403) return 'refused';
  if (status === 404) return 'absent';
  if (status >= 200 && status < 300) return res.body?.held === true ? (res.body.mine ? 'mine' : 'other') : 'free';
  return 'unreachable';
}
