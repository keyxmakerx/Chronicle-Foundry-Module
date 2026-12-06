/**
 * Chronicle Sync - a Draw Steel creature's token sized from its size (pure).
 *
 * Draw Steel's own update sets the prototype token to the size number square
 * by square when the size changes, so 1T, 1S, 1M and 1L all get a one-square
 * token at full scale and a Tiny hero looks as big as a human. Here a size-1
 * creature keeps its one square and its picture is scaled inside it; size 2
 * and up fill that many squares at full scale. The scales are a look, not a
 * rule: Draw Steel says how many squares a creature fills, not how big its
 * picture is drawn.
 *
 * A token someone resized by hand keeps its size until the creature's size
 * changes: the flag records what was last applied (or found hand-set), and
 * only a different size key, or a token still as Draw Steel left it, is sized.
 *
 * Pure: `tools/test-token-size.mjs`.
 */

/** Actor flag: `{ key, width, height, scale }`, the look last applied or found. */
export const TOKEN_SIZE_FLAG = 'tokenSize';

/** Picture scale inside one square, per size-1 letter. */
export const SIZE_SCALE = Object.freeze({ T: 0.5, S: 0.75, M: 1, L: 1 });

const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.001;

/**
 * The size as one key: '1T', '1S', '1M', '1L', or the square count for 2 and
 * up. '' when the creature has no usable size.
 * @param {{value?: number, letter?: string}|undefined} size - `system.combat.size`
 * @returns {string}
 */
export function sizeKey(size) {
  const n = Number(size?.value);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n > 1) return String(Math.round(n));
  const letter = String(size?.letter ?? '').toUpperCase();
  return `1${letter in SIZE_SCALE ? letter : 'M'}`;
}

/**
 * The token a size key asks for.
 * @param {string} key
 * @returns {{width: number, height: number, scale: number}}
 */
export function tokenLook(key) {
  if (key.startsWith('1') && key.length === 2) return { width: 1, height: 1, scale: SIZE_SCALE[key[1]] };
  const n = Number(key);
  return { width: n, height: n, scale: 1 };
}

/**
 * A token's look as it stands, or null when its scale is uneven (mirrored or
 * stretched by hand), which counts as hand-set.
 * @param {{width?: number, height?: number, scaleX?: number, scaleY?: number}|undefined} token
 */
export function currentLook(token) {
  const scaleX = Number(token?.scaleX ?? 1);
  const scaleY = Number(token?.scaleY ?? 1);
  if (!near(scaleX, scaleY)) return null;
  return { width: Number(token?.width) || 1, height: Number(token?.height) || 1, scale: scaleX };
}

/** Whether two looks match. */
export function sameLook(a, b) {
  return !!a && !!b && near(a.width, b.width) && near(a.height, b.height) && near(a.scale, b.scale);
}

/**
 * What to do with a creature's prototype token.
 * @param {{size: object, token: object, applied: object|null}} p
 *   `token` is `{ width, height, scaleX, scaleY }`; `applied` is the flag.
 * @returns {null|{flag: object, token: object|null, previous: object|null}}
 *   null when nothing changes; `token` is the look to set (null to keep a
 *   hand-set one and only record it); `previous` is the look placed tokens
 *   still wear if they were never resized by hand.
 */
export function tokenSizePlan({ size, token, applied }) {
  const key = sizeKey(size);
  if (!key) return null;
  if (applied?.key === key) return null;
  const want = tokenLook(key);
  const now = currentLook(token);
  const flagOf = (look) => ({ key, width: look.width, height: look.height, scale: look.scale });
  if (applied?.key) {
    // The size changed: the new size wins over any earlier hand resize.
    const previous = { width: applied.width, height: applied.height, scale: applied.scale };
    return { flag: flagOf(want), token: want, previous };
  }
  // First sight. Draw Steel's own default for this size, or the wanted look
  // already, is untouched; anything else was resized by hand and stays.
  const n = Math.max(1, Math.round(Number(size?.value) || 1));
  const stock = { width: n, height: n, scale: 1 };
  if (sameLook(now, want)) return { flag: flagOf(want), token: null, previous: null };
  if (sameLook(now, stock)) return { flag: flagOf(want), token: want, previous: stock };
  return { flag: now ? flagOf(now) : { key, width: null, height: null, scale: null }, token: null, previous: null };
}

/**
 * The placed tokens to resize with the prototype: those still wearing the
 * previous look. A token resized by hand on the map keeps its size.
 * @param {{tokens: Array<{id: string, width?: number, height?: number, scaleX?: number, scaleY?: number}>, previous: object|null}} p
 * @returns {string[]}
 */
export function placedSizeIds({ tokens, previous }) {
  if (!previous) return [];
  return (tokens || []).filter((t) => sameLook(currentLook(t), previous)).map((t) => t.id);
}
