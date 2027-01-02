/**
 * Pure rules for throwing Chronicle's own 3D dice in Foundry
 * (scripts/chronicle-dice.mjs): which vendored files make up the engine,
 * the same-origin URLs it loads from, the dice a chat message's rolls carry,
 * whose look and which crits they are thrown with. No Foundry globals here,
 * so tools/test-chronicle-dice.mjs can pin every rule off-DOM.
 */

/** Chronicle's dice sets kept in their own files (static/js/dice/sets/). */
export const DICE_SET_FILES = Object.freeze([
  'agate', 'amber', 'arcana', 'bone', 'botanical', 'cage', 'clockwork', 'cloisonne', 'damascus',
  'dichroic', 'gem', 'gothic', 'heartlight', 'kintsugi', 'leather', 'liquidcore', 'machined', 'moonstone',
  'nebula', 'neon', 'oak', 'obsidian', 'opal', 'relic', 'runestone', 'rutile', 'scale',
  'singularity', 'spellglass', 'stones', 'vampire',
]);

/**
 * Chronicle's crit effects (static/js/dice/crits/). kit holds what the painted ones share; fx3d and
 * stage3d what the 3D ones share, which twenties, ones, feybloom, blackhole, vampcrits, eyes and wardcrits
 * register for their key files. bat is the bat the vampire set and its crits share; wardkit the signs, rings
 * and tiles the Warded set (key runestone), its throw and its crits share.
 */
export const DICE_CRIT_FILES = Object.freeze([
  'anvil', 'armillary', 'bat', 'blackhole', 'bleeding', 'bloodcrown', 'bloodeyes', 'bodies', 'brokentable',
  'candles', 'chains', 'coffin', 'constellation', 'dragoneye', 'duel', 'eyes', 'feybloom', 'fx3d', 'geode',
  'godlight', 'goldhoard', 'gorgon', 'halo', 'hawking', 'holeout', 'kit', 'maelstrom', 'misfire',
  'nightcloak', 'ones', 'pit', 'rift', 'rot', 'runeheart', 'seal', 'silk', 'stage3d', 'thunder', 'twenties',
  'vampcrits', 'void', 'voidhunger', 'wardbreak', 'wardcrits', 'wardkit', 'whitehole', 'wilt', 'wyrm',
]);

/** The painted pictures the crits lay on the table (static/js/dice/tex/grim/). */
export const DICE_CRIT_PICTURES = Object.freeze(['cracks', 'eye', 'pit', 'rays', 'rot', 'seal', 'smoke']);

/** The pictures the 3D crits build with (static/js/dice/tex/fx3d/). */
export const DICE_CRIT_3D_PICTURES = Object.freeze([
  'bark', 'batskin', 'batskin_h', 'blossoms', 'burst_crack', 'feather', 'flame', 'leaves', 'mist', 'petal', 'starring', 'tentacle', 'void',
]);

/** The painted slabs the stones, and the blood in Spellglass, are drawn from (static/js/dice/tex/stone/). */
export const DICE_STONE_PICTURES = Object.freeze([
  'abalone', 'blood', 'bloodstone', 'copper', 'eye', 'feather', 'ice', 'lapis', 'lava', 'malachite',
  'marble', 'meteor', 'moth', 'nero', 'opal', 'ossuary', 'ship', 'skull', 'tree',
]);

/** Where the engine's folder sits inside vendor/chronicle/, as in Chronicle's static/js/. */
export const ENGINE_DIR = 'dice';

/**
 * Every vendored file of the dice engine, by its path in vendor/chronicle/
 * and in Chronicle. The engine imports its sets and crits relative to
 * itself, so they keep Chronicle's folder layout.
 */
export const DICE_ENGINE_SOURCES = Object.freeze([
  ['dice.js', 'static/js/dice.js'],
  ['dice_tray_stage.js', 'internal/plugins/rolls/static/js/dice_tray_stage.js'],
  ['cannon-es.js', 'static/vendor/cannon-es.js'],
  [`${ENGINE_DIR}/engine.js`, 'static/js/dice/engine.js'],
  // The gem set's settings (prongs and the like), which sets/gem.js imports.
  [`${ENGINE_DIR}/settings.js`, 'static/js/dice/settings.js'],
  ...DICE_SET_FILES.map((f) => [`${ENGINE_DIR}/sets/${f}.js`, `static/js/dice/sets/${f}.js`]),
  ...DICE_CRIT_FILES.map((f) => [`${ENGINE_DIR}/crits/${f}.js`, `static/js/dice/crits/${f}.js`]),
  ...DICE_CRIT_PICTURES.map((f) => [`${ENGINE_DIR}/tex/grim/${f}.webp`, `static/js/dice/tex/grim/${f}.webp`]),
  ...DICE_CRIT_3D_PICTURES.map((f) => [`${ENGINE_DIR}/tex/fx3d/${f}.webp`, `static/js/dice/tex/fx3d/${f}.webp`]),
  ...DICE_STONE_PICTURES.map((f) => [`${ENGINE_DIR}/tex/stone/${f}.webp`, `static/js/dice/tex/stone/${f}.webp`]),
]);

/** The id of the element dice.js reads its library and engine paths from. */
export const SRC_ELEMENT_ID = 'chronicle-dice-src';

/**
 * The URLs the engine loads from, under the module's vendor folder. `base`
 * is the folder's path from the site root (Foundry's route prefix
 * included), so every import stays same-origin and names the engine by one
 * URL, which dice.js and the tray stage must share.
 * @param {string} base - e.g. "/modules/chronicle-sync/vendor/chronicle"
 */
export function engineUrls(base) {
  const b = String(base || '').replace(/\/+$/, '');
  return {
    engine: `${b}/${ENGINE_DIR}/engine.js`,
    libs: { three: `${b}/three-dice.min.js`, cannon: `${b}/cannon-es.js` },
  };
}

/** The ways a player can have dice shown in Foundry: Chronicle's, or none. */
export const DICE_MODES = Object.freeze(['chronicle', 'off']);

/** What a client starts with, whatever other dice modules are installed. */
export function defaultMode() {
  return 'chronicle';
}

/** A stored mode, or the default when it is anything else (a retired 'dice-so-nice' included). */
export function cleanMode(v, fallback = 'chronicle') {
  return DICE_MODES.includes(v) ? v : fallback;
}

/** The die sizes Chronicle's engine throws. */
const SIDES = [4, 6, 8, 10, 12, 20];

const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
const MAX_GROUPS = 10;
const MAX_DICE = 30;

/**
 * A dice look from anywhere (a roll's `rollerDice`, a stored pick): set,
 * colour and the two crit effects, each a plain id or empty. Anything else
 * is dropped, so a bad value means the engine's default, never a bad import.
 */
export function cleanLook(v) {
  const pick = (s) => (typeof s === 'string' && NAME.test(s) ? s : '');
  return { set: pick(v?.set), colour: pick(v?.colour), succ: pick(v?.succ ?? v?.critSucc), fail: pick(v?.fail ?? v?.critFail) };
}

/** Whether a look names anything at all. */
export function hasLook(l) {
  return !!(l && (l.set || l.colour || l.succ || l.fail));
}

/**
 * The dice of a chat message's rolls (plain Roll data, as `roll.toJSON()`
 * gives), one group per die term, in Chronicle's shape: `{ sides, value,
 * counts }`, where counts marks a die that is kept (advantage's higher
 * die). A d100 is thrown as its tens and units dice, as Chronicle does.
 * Terms Chronicle has no die for are left out; null when nothing is left.
 * With `crits` (one verdict per die result, in order, as chronicleThrowFlag
 * gives), each die carries its own, so a die left out never shifts the rest;
 * without, dice carry none and dice.js applies its rule. With `picks` (looks
 * by roll index), a roll's dice carry that roll's own crit effects.
 * @param {object[]} rolls
 * @param {string[]} [crits]
 * @param {object} [picks]
 */
export function groupsFromRolls(rolls, crits, picks) {
  const groups = [];
  let n = 0;
  let k = 0;
  const critOf = (i) => {
    if (!Array.isArray(crits)) return {};
    const c = crits[i];
    return { crit: c === 'succ' || c === 'fail' ? c : 'none' };
  };
  for (const [ri, roll] of (Array.isArray(rolls) ? rolls : []).entries()) {
    const own = cleanLook(picks?.[ri]);
    const fx = { ...(own.succ && { succ: own.succ }), ...(own.fail && { fail: own.fail }) };
    for (const term of Array.isArray(roll?.terms) ? roll.terms : []) {
      if (groups.length >= MAX_GROUPS) break;
      const faces = Number(term?.faces);
      const results = Array.isArray(term?.results) ? term.results : [];
      const at = k;
      k += results.length;
      if (!results.length || (!SIDES.includes(faces) && faces !== 100)) continue;
      const dice = [];
      for (const [j, r] of results.entries()) {
        const c = { ...critOf(at + j), ...fx };
        const v = Number(r?.result);
        if (n >= MAX_DICE || !Number.isInteger(v) || v < 1 || v > faces) continue;
        const counts = r.active !== false && !r.discarded;
        if (faces === 100) {
          // 100 shows as 00 on the tens die and 0 on the units die.
          const tens = v === 100 ? 0 : Math.floor(v / 10) * 10;
          const units = v % 10 === 0 ? 10 : v % 10;
          dice.push({ sides: 10, tens: true, value: tens, counts, ...c }, { sides: 10, value: units, counts, ...c });
          n += 2;
        } else {
          dice.push({ sides: faces, value: v, counts, ...c });
          n++;
        }
      }
      if (dice.length) groups.push({ label: '', dice });
    }
  }
  return groups.length ? groups : null;
}

/**
 * Which of a message's rolls play a crit effect. `verdicts` is one per die
 * result, as for groupsFromRolls; without it, a kept d20's natural 20 or 1.
 * @returns {number[]} roll indexes
 */
export function critRolls(rolls, verdicts) {
  const out = [];
  let k = 0;
  for (const [ri, roll] of (Array.isArray(rolls) ? rolls : []).entries()) {
    let crit = false;
    for (const term of Array.isArray(roll?.terms) ? roll.terms : []) {
      for (const r of Array.isArray(term?.results) ? term.results : []) {
        const v = Array.isArray(verdicts)
          ? verdicts[k]
          : Number(term.faces) === 20 && r.active !== false && !r.discarded && (r.result === 20 || r.result === 1) && 'succ';
        crit ||= v === 'succ' || v === 'fail';
        k++;
      }
    }
    if (crit) out.push(ri);
  }
  return out;
}

/** The table look dice.js takes (`opts.table`) from a cleaned look, crits off when asked. */
export function tableFor(look, { crits = true } = {}) {
  const l = cleanLook(look);
  const t = {};
  for (const k of ['set', 'colour', 'succ', 'fail']) if (l[k]) t[k] = l[k];
  if (!crits) t.crits = false;
  return t;
}

/**
 * The stored map of each Foundry user's Chronicle dice, with one user's
 * look set, or null when nothing changed. Learned from the rolls they make
 * in Chronicle, so their Foundry rolls are thrown in the same dice.
 * @param {*} raw - the stored map (object or JSON)
 * @param {string} userId - a Foundry user id
 * @param {*} look - their rollerDice
 */
export function rememberLook(raw, userId, look) {
  const map = readLooks(raw);
  const l = cleanLook(look);
  if (!/^[A-Za-z0-9]{1,32}$/.test(String(userId || '')) || !hasLook(l)) return null;
  if (JSON.stringify(map[userId]) === JSON.stringify(l)) return null;
  return { ...map, [userId]: l };
}

/** The stored map of looks, cleaned; bad entries are dropped. */
export function readLooks(raw) {
  let v = raw;
  if (typeof v === 'string') {
    try { v = JSON.parse(v); } catch { v = null; }
  }
  const out = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const [id, l] of Object.entries(v).slice(0, 200)) {
    if (/^[A-Za-z0-9]{1,32}$/.test(id)) out[id] = cleanLook(l);
  }
  return out;
}
