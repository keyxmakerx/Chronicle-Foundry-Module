/**
 * Riding a mount, as plain rules. Draw Steel: a rider must be smaller than
 * its mount, and they move together. The rider keeps its own token (so it can
 * still be targeted) and remembers where it sits on the mount as a square
 * offset, so following a move never needs the mount's old position.
 */

import { sizeKey, tokenLook } from './_token-size.mjs';
import { layoutItems, occupiedCells, pointToCell, cellToPoint } from './_encounter-roster.mjs';
import { flagRemoval } from './_flag-removal.mjs';

/** Token flag on the rider: `{mount: tokenId, dx, dy, scaleX, scaleY}`; offsets in scene pixels, scales as before mounting. */
export const RIDING_FLAG = 'riding';

/** Write option on a rider moved because its mount moved. */
export const RIDE_FOLLOW_OPTION = 'chronicleRideFollow';

const LETTER_RANK = { T: 0, S: 1, M: 2, L: 3 };

/**
 * A size as one comparable number: 1T < 1S < 1M < 1L < 2 < 3 ...
 * @param {{value?: number, letter?: string}|undefined} size
 * @returns {number|null} null when there is no size
 */
export function sizeRank(size) {
  const key = sizeKey(size);
  if (!key) return null;
  const value = Number.parseInt(key, 10);
  if (value === 1) return LETTER_RANK[key.slice(1)] ?? LETTER_RANK.M;
  return LETTER_RANK.L + (value - 1);
}

/** Squares a token covers, as whole cells. */
function cellsOf(t, grid) {
  const at = pointToCell(t.x + 1, t.y + 1, grid);
  return { i: at.i, j: at.j, w: Math.max(1, Math.ceil(t.width || 1)), h: Math.max(1, Math.ceil(t.height || 1)) };
}

/** Whether two tokens touch or overlap on the grid, diagonals included. */
export function touching(a, b, grid) {
  const p = cellsOf(a, grid);
  const q = cellsOf(b, grid);
  return p.i <= q.i + q.w && q.i <= p.i + p.w && p.j <= q.j + q.h && q.j <= p.j + p.h;
}

/**
 * Whether a rider may climb onto a mount.
 * @param {{id: string, x: number, y: number, width: number, height: number, size: object, riding?: string|null}} rider
 * @param {{id: string, x: number, y: number, width: number, height: number, size: object, riding?: string|null}} mount
 * @param {{size: number, originX: number, originY: number}} grid
 * @param {{sameSize?: boolean}} [rules]  the table's house rules from Chronicle;
 *   sameSize lets a mount carry a rider of its own size. The book's rule is
 *   that a mount must be bigger.
 * @returns {{ok: true}|{ok: false, code: 'same'|'riding'|'mount_riding'|'no_size'|'too_small'|'too_far'}}
 */
export function canRide(rider, mount, grid, rules = {}) {
  if (!rider || !mount || rider.id === mount.id) return { ok: false, code: 'same' };
  if (rider.riding) return { ok: false, code: 'riding' };
  if (mount.riding) return { ok: false, code: 'mount_riding' };
  const r = sizeRank(rider.size);
  const m = sizeRank(mount.size);
  if (r === null || m === null) return { ok: false, code: 'no_size' };
  if (rules.sameSize ? m < r : m <= r) return { ok: false, code: 'too_small' };
  if (!touching(rider, mount, grid)) return { ok: false, code: 'too_far' };
  return { ok: true };
}

/** The two riding rules, as the module's setting stores them. */
export const RIDE_CHOICE = Object.freeze({ BOOK: 'book', SAME: 'same' });

/**
 * The setting's value for Chronicle's `table_rules`. Anything unreadable is
 * the book's rule.
 * @param {object|null|undefined} tableRules
 * @returns {'book'|'same'}
 */
export function rideChoiceOf(tableRules) {
  return tableRules && typeof tableRules === 'object' && tableRules.ride_same_size === true ? RIDE_CHOICE.SAME : RIDE_CHOICE.BOOK;
}

/**
 * Whether a change to the riding setting goes back to Chronicle: only from
 * the active GM, only a real choice, and never the value Chronicle just sent
 * (which would echo it back).
 * @param {{activeGM: boolean, value: unknown, fromChronicle?: string}} at
 */
export function shouldSaveRideRule({ activeGM, value, fromChronicle }) {
  return !!activeGM && (value === RIDE_CHOICE.BOOK || value === RIDE_CHOICE.SAME) && value !== fromChronicle;
}

/**
 * The house rules canRide takes, from the setting's value. Anything but
 * "same" is the book's rule.
 * @param {unknown} choice
 * @returns {{sameSize: boolean}}
 */
export function rideRules(choice) {
  return { sameSize: choice === RIDE_CHOICE.SAME };
}

/** How much smaller the rider's picture is drawn while it sits on its mount. */
export const RIDER_SCALE = 0.6;

/**
 * Where the rider sits once it climbs on: the mount's top-left square, kept
 * as an offset from the mount, its picture drawn smaller so the mount shows
 * round it. The rider's own scale is kept to give back on the way down.
 * @param {{id: string, x: number, y: number}} mount
 * @param {{scaleX?: number, scaleY?: number}} [rider]
 * @returns {{x: number, y: number, scaleX: number, scaleY: number, flag: object}}
 */
export function mountedPlace(mount, rider = {}) {
  const sx = Number(rider.scaleX) || 1;
  const sy = Number(rider.scaleY) || 1;
  return {
    x: mount.x, y: mount.y, scaleX: sx * RIDER_SCALE, scaleY: sy * RIDER_SCALE,
    flag: { mount: mount.id, dx: 0, dy: 0, scaleX: sx, scaleY: sy },
  };
}

/**
 * The rider's picture scale once it is back on foot. Its size now decides,
 * as token sizing would (its size may have changed while it rode); the
 * scale kept at mounting stands in when it has no size, and gives the sign
 * of a mirrored picture.
 * @param {object|null} flag - the riding flag
 * @param {{value?: number, letter?: string}} [size] - the rider's size now
 */
export function footScale(flag, size) {
  const sx = Number(flag?.scaleX) || 1;
  const sy = Number(flag?.scaleY) || 1;
  const key = sizeKey(size);
  if (!key) return { scaleX: sx, scaleY: sy };
  const scale = tokenLook(key).scale;
  return { scaleX: Math.sign(sx) * scale, scaleY: Math.sign(sy) * scale };
}

/**
 * Whether a user may climb a rider onto a mount: a GM always; a player who
 * owns the rider, onto a mount that isn't hidden and is either theirs or
 * friendly to the party.
 */
export function mayMount({ isGM, ownsRider, ownsMount, mountHidden, mountFriendly }) {
  if (isGM === true) return true;
  if (ownsRider !== true) return false;
  // A hidden token is the GM's secret: no button may name it.
  if (mountHidden) return false;
  return mountFriendly === true || ownsMount === true;
}

/** The rider's place after its mount moved to (x, y). */
export function followPlace(mount, flag) {
  return { x: mount.x + (Number(flag?.dx) || 0), y: mount.y + (Number(flag?.dy) || 0) };
}

/**
 * A free square beside the mount to put the rider down on, or null.
 * @param {object} mount - {x, y, width, height}
 * @param {object} rider - {id, width, height}
 * @param {Array<{id: string, x: number, y: number, width: number, height: number}>} tokens - the scene's tokens
 * @param {{size: number, originX: number, originY: number}} grid
 */
export function dismountPlace(mount, rider, tokens, grid) {
  const others = tokens.filter((t) => t.id !== rider.id);
  const m = cellsOf(mount, grid);
  const center = { i: m.i + Math.floor(m.w / 2), j: m.j + Math.floor(m.h / 2) };
  const { placements } = layoutItems(
    [{ key: 'rider', w: rider.width, h: rider.height }], center,
    { occupied: occupiedCells(others, grid), bounds: grid.bounds ?? null, radius: Math.max(m.w, m.h) + 2 },
  );
  return placements.length ? cellToPoint(placements[0].i, placements[0].j, grid) : null;
}

/**
 * What a token change means for riding.
 * @param {{id: string, x: number, y: number, flag: object|null}} doc - the changed token and its riding flag
 * @param {{moved: boolean, follow: boolean}} change - whether x/y changed, and whether it was a follow write
 * @param {Array<{id: string, x: number, y: number, flag: object|null}>} tokens - the scene's tokens, as they are now
 * @returns {{dismount: boolean, riders: string[]}} dismount: the rider walked off; riders: tokens to carry
 */
export function rideReaction(doc, change, tokens) {
  if (!change.moved) return { dismount: false, riders: [] };
  const riders = tokens.filter((t) => t.flag?.mount === doc.id && t.id !== doc.id).map((t) => t.id);
  // A rider moved on its own (dragged, or moved by the GM) has climbed down,
  // unless it is still in its seat: rider and mount dragged together.
  let dismount = !!doc.flag?.mount && !change.follow;
  if (dismount) {
    const mount = tokens.find((t) => t.id === doc.flag.mount);
    const seat = mount ? followPlace(mount, doc.flag) : null;
    if (seat && seat.x === doc.x && seat.y === doc.y) dismount = false;
  }
  return { dismount, riders };
}

/**
 * Actor flag: this creature may carry a rider. Kept on the world actor so it
 * holds on every token of it, and copied from the creature page's `rideable`
 * mark in Chronicle, which is where it lives.
 */
export const RIDEABLE_FLAG = 'rideable';

/** The actor update that makes the flag match the page's mark, or `{}`. */
export function rideableChange(fieldsData, current, scope) {
  const want = fieldsData?.rideable === true;
  if (want === (current === true)) return {};
  return want ? { [`flags.${scope}.${RIDEABLE_FLAG}`]: true } : flagRemoval(scope, RIDEABLE_FLAG);
}

/**
 * The marked mount a dragged token was let go on: the first whose squares hold
 * the rider's centre. Unmarked creatures never catch a rider, so a token
 * dropped near one just stands there.
 * @param {{id: string, x: number, y: number, width: number, height: number}} rider
 * @param {Array<{id: string, x: number, y: number, width: number, height: number, marked: boolean}>} tokens
 * @param {{size: number}} grid
 */
export function dropTarget(rider, tokens, grid) {
  const s = Number(grid?.size) || 100;
  const cx = rider.x + (Number(rider.width) || 1) * s / 2;
  const cy = rider.y + (Number(rider.height) || 1) * s / 2;
  const height = (t) => [Number(t.elevation) || 0, t.level ?? null];
  const [re, rl] = height(rider);
  // Only on the same floor and height: a flyer or a hero upstairs passes over.
  return tokens.find((tk) => tk.marked && tk.id !== rider.id && height(tk)[0] === re && height(tk)[1] === rl
    && cx > tk.x && cx < tk.x + (Number(tk.width) || 1) * s
    && cy > tk.y && cy < tk.y + (Number(tk.height) || 1) * s) ?? null;
}
