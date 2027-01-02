/**
 * The campaign's dice look as every client stores it (world setting
 * `diceLook`), read defensively. No Foundry globals, so
 * tools/test-dice-sync.mjs can pin it off-DOM.
 */

const SET_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const USER_ID = /^[A-Za-z0-9-]{1,64}$/;

/**
 * The campaign's dice pick as stored for every client: a set and a colour id,
 * each '' for Chronicle's default, and its crit effects when it names them.
 * Anything malformed reads as the default.
 * @param {*} raw - the world setting's value (JSON text) or an object
 * @returns {{set: string, colour: string, succ?: string, fail?: string}}
 */
export function readLook(raw) {
  let v = raw;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      v = null;
    }
  }
  const pick = (s) => (typeof s === 'string' && SET_ID.test(s) ? s : '');
  const look = { set: pick(v?.set), colour: pick(v?.colour) };
  for (const k of ['succ', 'fail']) {
    const crit = pick(v?.[k]);
    if (crit) look[k] = crit;
  }
  return look;
}

/**
 * The look Chronicle's rolls settings answer with (`diceSet`, `diceColour`,
 * and `critSucc`, `critFail` when sent), in the stored shape.
 * @param {*} settings - GET /rolls/settings
 */
export function lookFromSettings(settings) {
  return readLook({
    set: settings?.diceSet, colour: settings?.diceColour, succ: settings?.critSucc, fail: settings?.critFail,
  });
}

/**
 * The members' own looks from `GET /rolls/dice` (a bare array or `{data}`),
 * by Chronicle user id, or null when the answer is neither.
 * @param {*} answer
 * @returns {Object<string, object>|null}
 */
export function memberLooksFrom(answer) {
  const rows = Array.isArray(answer) ? answer : answer?.data;
  if (!Array.isArray(rows)) return null;
  const out = {};
  for (const r of rows) {
    if (typeof r?.userId !== 'string' || !USER_ID.test(r.userId)) continue;
    out[r.userId] = readLook({ set: r.set, colour: r.colour, succ: r.critSucc, fail: r.critFail });
  }
  return out;
}

/**
 * The own look of the member a Foundry user is linked to. Null when that
 * member picked none, or the user is linked to nobody: the campaign's applies.
 * Undefined when Chronicle never listed members' looks (stored value empty).
 * @param {string} raw - the stored member looks (JSON), '' when unknown
 * @param {string} rawMappings - `userMappings` (Chronicle id to Foundry id), JSON
 * @param {string} foundryUserId
 */
export function memberLookFor(raw, rawMappings, foundryUserId) {
  const parse = (v) => {
    try { return JSON.parse(v); } catch { return null; }
  };
  const looks = parse(raw);
  if (!looks || typeof looks !== 'object') return undefined;
  const id = Object.entries(parse(rawMappings) ?? {})
    .find(([member, user]) => user === foundryUserId && Object.hasOwn(looks, member))?.[0];
  return id ? looks[id] : null;
}
