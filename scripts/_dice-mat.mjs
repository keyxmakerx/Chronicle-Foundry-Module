/**
 * The Dice mat panel as pure decisions: Chronicle's shared mat shows only
 * public rolls, each under its roller's name tag.
 *
 * Chronicle's socket reaches the GM's client only, and sends that key's owner
 * gm, blind and stub rolls too, so every roll is judged here before it is
 * drawn or handed on. Players get a rebuilt copy over the module socket; the
 * sender is the id the socket layer gives the listener, never a field, and
 * the receiver judges the roll again and decides for itself whose it is.
 * tools/test-dice-mat.mjs pins these.
 */

/** Chronicle's tray files under vendor/chronicle/, in load order: the art comes first. */
export const MAT_FILES = ['dice_tray_art.js', 'dice_tray_core.js'];

/** Module-socket message type. */
export const MAT_MESSAGE = 'dice-mat';

export const MAT_LEVELS = ['simple', 'flat', 'detailed'];
// Paper and the style kit lead because they follow the page; the crafted finishes come from the art.
export const MAT_FINISHES = ['paper', 'kit'];
/** The groups Chronicle's Mat picker puts the art's surfaces in, in its order. */
export const MAT_SETS = ['tabletop', 'storybook', 'otherworld'];

const SIDES = [4, 6, 8, 10, 12, 20];
const MAX_DICE = 10;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const SET_RE = /^[a-z0-9-]{0,24}$/;
const COLOUR_RE = /^#[0-9a-fA-F]{6}$/;
const NAME_MAX = 60;
const FORMULA_MAX = 80;

/**
 * The finishes to offer, `{value, label}`; a null label is the module's own
 * string. The names of the crafted ones are read from the vendored art, so a
 * finish added there shows up by itself.
 * @param {object} [art] - Chronicle.diceTrayArt, once loaded
 */
export function finishChoices(art) {
  return [
    ...MAT_FINISHES.map((value) => ({ value, label: null })),
    ...Object.entries(art?.FINISHES ?? {}).map(([value, f]) => ({ value, label: String(f?.label || value) })),
  ];
}

/** The mats to offer, `{value, label, set}`; `paper` is the plain mat and always there. */
export function surfaceChoices(art) {
  return [
    { value: 'paper', label: null, set: null },
    ...Object.entries(art?.SURFACES ?? {}).map(([value, s]) => ({
      value, label: String(s?.label || value), set: MAT_SETS.includes(s?.set) ? s.set : null,
    })),
  ];
}

/** Mats as a picker lists them: the ungrouped ones, then each set that has any. */
export function groupChoices(list) {
  return [null, ...MAT_SETS]
    .map((set) => ({ set, items: list.filter((c) => (c.set ?? null) === set) }))
    .filter((g) => g.items.length);
}

/**
 * A person's choices, each falling back to its default when bad. A finish or
 * mat the art doesn't know is Paper.
 */
export function cleanChoices(raw, art) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const known = (list, v) => (list.some((c) => c.value === v) ? v : 'paper');
  return {
    level: MAT_LEVELS.includes(r.level) ? r.level : 'detailed',
    finish: known(finishChoices(art), r.finish),
    surface: known(surfaceChoices(art), r.surface),
    others: r.others !== false,
  };
}

/**
 * The level the mat is drawn at. With "No 3D dice" chosen for thrown dice,
 * Detailed draws as Flat paper: the 3D dice are what Detailed adds, and a
 * tray with no 3D stage draws the flat mat anyway.
 * @param {string} level - the person's Detail choice
 * @param {string} diceMode - their Thrown dice choice
 */
export function matLevel(level, diceMode) {
  return diceMode === 'off' && level === 'detailed' ? 'flat' : level;
}

function validDice(dice) {
  if (!Array.isArray(dice)) return [];
  const out = [];
  for (const d of dice) {
    if (d && SIDES.includes(d.sides) && Number.isInteger(d.value) && d.value >= 1 && d.value <= d.sides) {
      out.push({ sides: d.sides, value: d.value });
    }
  }
  return out.slice(0, MAX_DICE);
}

/** Whether a roll may be drawn on a shared mat: public, not a stub, with at least one whole die. */
export function isMatRoll(payload) {
  return !!payload && typeof payload === 'object'
    && typeof payload.id === 'string' && ID_RE.test(payload.id)
    && payload.mode === 'public' && !payload.hidden
    && validDice(payload.dice).length > 0;
}

const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/**
 * The roll rebuilt field by field, so nothing else in a payload travels on.
 * `mine` is left false; the client that draws it decides.
 * @returns {object|null} null when the roll may not be drawn
 */
export function matView(payload) {
  if (!isMatRoll(payload)) return null;
  const rd = payload.rollerDice && typeof payload.rollerDice === 'object' ? payload.rollerDice : {};
  const view = {
    id: payload.id,
    mode: 'public',
    hidden: false,
    mine: false,
    rollerId: typeof payload.rollerId === 'string' && ID_RE.test(payload.rollerId) ? payload.rollerId : '',
    rollerName: text(payload.rollerName, NAME_MAX),
    formula: text(payload.formula, FORMULA_MAX),
    dice: validDice(payload.dice),
    modifier: Number.isSafeInteger(payload.modifier) && Math.abs(payload.modifier) <= 10000 ? payload.modifier : 0,
    rollerDice: {
      set: typeof rd.set === 'string' && SET_RE.test(rd.set) ? rd.set : '',
      colour: typeof rd.colour === 'string' && COLOUR_RE.test(rd.colour) ? rd.colour : '',
    },
  };
  if (Number.isSafeInteger(payload.total) && Math.abs(payload.total) <= 100000) view.total = payload.total;
  return view;
}

/**
 * The socket envelope for players. `rollerFoundryId` is the Foundry user the
 * roller is matched to, or null; it lets that user's own client mark the roll
 * as theirs.
 */
export function matMessage(payload, rollerFoundryId = null) {
  const roll = matView(payload);
  if (!roll) return null;
  return { type: MAT_MESSAGE, roll, rollerFoundryId: typeof rollerFoundryId === 'string' ? rollerFoundryId : null };
}

/**
 * A roll from the module socket, judged again on receipt: only from a GM,
 * only a public roll, and `mine` set here from this client's own user id.
 * @returns {object|null}
 */
export function readMatMessage(data, { senderIsGM, selfId }) {
  if (!senderIsGM || !data || typeof data !== 'object' || data.type !== MAT_MESSAGE) return null;
  const view = matView(data.roll);
  if (!view) return null;
  view.mine = typeof selfId === 'string' && selfId !== '' && data.rollerFoundryId === selfId;
  return view;
}

/** The roller's own dice holder, drawn at their seat on the mat. */
export const MAT_SHAPES = ['tower', 'bowl'];

/** A shape read from a setting or another user's flag; anything else is a tower. */
export function cleanShape(v) {
  return MAT_SHAPES.includes(v) ? v : 'tower';
}

/** The dice a pool may hold on the mat: the faces the mat draws. */
export const MAT_POOL_SIDES = SIDES;

// The vendored core gives each roller a side of the mat and a tag colour from
// these; the seats copy them so a tower stands where its owner's dice land.
// tools/test-dice-mat.mjs pins them against vendor/chronicle/dice_tray_core.js.
const NEAR = Math.PI / 2;
const OTHERS = [Math.PI, -Math.PI / 2, 0];
const TAGS = ['#4f46e5', '#0f766e', '#92400e', '#a16207', '#9d174d', '#166534', '#9a3412', '#1d4ed8'];
// The mat's half sizes and border in the core's world units.
const HW = 4.6;
const HD = 3;
const EDGE = 0.75;

function hash(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** Who a roll belongs to, as the core keys it. */
export function seatKey(view) {
  return view.mine ? 'me' : (view.rollerId || `n:${view.rollerName || ''}`);
}

/** The roller's tag colour, as the core picks it. */
export function seatColor(key) {
  return key === 'me' ? TAGS[0] : TAGS[1 + (hash(key) % (TAGS.length - 1))];
}

/**
 * The seats round the mat. `take` gives a roll's roller a side the same way,
 * and in the same order, as the core, so it must see every roll the core
 * draws, once each. Each side holds its latest roller.
 */
export function createSeats() {
  const sides = new Map();
  const seen = new Set();
  const bySide = new Map();
  let next = 0;
  return {
    take(view, extra = {}) {
      if (!view?.id || seen.has(view.id)) return null;
      seen.add(view.id);
      const key = seatKey(view);
      if (key !== 'me' && !sides.has(key)) sides.set(key, OTHERS[next++ % OTHERS.length]);
      const side = key === 'me' ? NEAR : sides.get(key);
      const seat = { key, side, color: seatColor(key), ...extra };
      if (key !== 'me') bySide.set(side, seat);
      return seat;
    },
    others() { return [...bySide.values()]; },
  };
}

/**
 * Where a seat's tower stands: on the mat's border at the middle of its edge, as
 * percentages of the mat, turned so its opening faces the middle of the mat.
 */
export function seatSpot(side) {
  const round = (n) => Math.round(n * 100) / 100;
  return {
    left: round(50 + (Math.cos(side) * (HW + 0.1)) / ((HW + EDGE) * 1.02) * 50),
    top: round(50 + (Math.sin(side) * (HD + 0.1)) / ((HD + EDGE) * 1.02) * 50),
    turn: round(((side - NEAR) * 180) / Math.PI),
  };
}
