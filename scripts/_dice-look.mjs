/**
 * The campaign's dice look as every client stores it (world setting
 * `diceLook`), read defensively. No Foundry globals, so
 * tools/test-dice-sync.mjs can pin it off-DOM.
 */

const SET_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

/**
 * The campaign's dice pick as stored for every client: a set and a colour id,
 * each '' for Chronicle's default. Anything malformed reads as the default.
 * @param {*} raw - the world setting's value (JSON text) or an object
 * @returns {{set: string, colour: string}}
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
  return { set: pick(v?.set), colour: pick(v?.colour) };
}

/**
 * The look Chronicle's rolls settings answer with (`diceSet`, `diceColour`),
 * in the stored shape.
 * @param {*} settings - GET /rolls/settings
 */
export function lookFromSettings(settings) {
  return readLook({ set: settings?.diceSet, colour: settings?.diceColour });
}
