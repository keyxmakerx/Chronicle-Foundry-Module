/**
 * Chronicle Sync - the evening on a line (pure)
 *
 * What the evening panel works out before it draws: which question is next,
 * and where each moment stands when the line lies across a wide panel.
 * tools/test-screen-night.mjs pins it.
 */

/** Below this width the line stands up, one moment under another. */
export const WIDE_FROM = 560;
/** From here each moment may take a wider place. */
export const ROOMY_FROM = 900;
const GAP = 8;

/** Whether a moment asks how it ended. */
export const asks = (m) => Array.isArray(m?.choices) && m.choices.length > 0;
export const unanswered = (m) => asks(m) && !m.answer;
export const openCount = (moments) => (moments ?? []).filter(unanswered).length;

/** The moment to ask about: the one chosen while it is still there, else the first without an answer. */
export function askedNow(moments, chosen) {
  const list = (moments ?? []).filter(asks);
  return (list.find((m) => m.key === chosen) ?? list.find(unanswered))?.key ?? '';
}

/** After an answer: the next moment without one, or the same one when none is left, so nothing moves under the pointer. */
export const askedNext = (moments, key) => (moments ?? []).find((m) => unanswered(m) && m.key !== key)?.key ?? key;

/**
 * Where each moment stands on a line lying across `width`: by its time,
 * above and below in turn, moved apart only as far as the words need. Null
 * when they don't fit, and the line stands up instead.
 * @param {{at: string}[]} moments - in order of time
 * @returns {{size: number, places: {x: number, down: boolean}[]}|null} middles, in pixels
 */
export function layAcross(moments, width) {
  if (!(width >= WIDE_FROM) || !moments?.length) return null;
  const size = width >= ROOMY_FROM ? 160 : 118;
  const step = size + GAP;
  const min = size / 2;
  const max = width - size / 2;
  const first = Date.parse(moments[0].at);
  const span = Date.parse(moments.at(-1).at) - first;
  const x = moments.map((m, i) => min + (max - min) * (span > 0 ? (Date.parse(m.at) - first) / span : (i + 0.5) / moments.length));
  for (const side of [0, 1]) {
    const lane = moments.map((_, i) => i).filter((i) => i % 2 === side);
    if (min + (lane.length - 1) * step > max) return null;
    lane.forEach((i, n) => { x[i] = Math.max(x[i], n ? x[lane[n - 1]] + step : min); });
    for (let n = lane.length - 1; n >= 0; n--) x[lane[n]] = Math.min(x[lane[n]], n === lane.length - 1 ? max : x[lane[n + 1]] - step);
  }
  return { size, places: x.map((v, i) => ({ x: Math.round(v), down: i % 2 === 1 })) };
}
