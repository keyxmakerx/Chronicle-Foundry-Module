/**
 * The campaign's dice look as every client stores it (world setting
 * `diceLook`), read defensively. No Foundry globals, so
 * tools/test-dice-sync.mjs can pin it off-DOM.
 */

const SET_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** Crits Chronicle plays only on their own set. */
const SET_ONLY = { bloodcrown: 'vampire', coffin: 'vampire', nightcloak: 'vampire' };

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
    if (crit && (SET_ONLY[crit] ?? look.set) === look.set) look[k] = crit;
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
