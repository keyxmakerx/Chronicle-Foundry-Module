/**
 * Ground that stays: what an ability's area leaves on the map for as long as
 * its area is there. Which kind an ability leaves, which squares it covers
 * and how each kind is drawn. No Foundry here, so tools/test-ground-fx.mjs
 * runs all of it; ground-fx.mjs finds the areas and draws them.
 */

import { cell, eo, mix, puff, rnd, sg } from './_move-fx-parts.mjs';

export const GROUNDS = Object.freeze(['acid', 'thorns', 'fog', 'fire', 'ice', 'dark', 'rubble']);
/** How long ground takes to arrive and to go, in seconds. */
export const GROUND_IN = 0.9, GROUND_OUT = 0.8;
/** The most pieces one area is drawn in; past it, blocks of squares share a larger one. */
export const MAX_PIECES = 50;

const KINDS = [
  ['acid', /\bacid\w*|\bcaustic\b|\bslime\b|\booz\w*|\bsludge\b|\bbile\b/i],
  ['thorns', /\bthorn\w*|\bbrambl\w*|\bbriar\w*|\bvines?\b|\broots?\b|\bovergrowth\b|\bwebs?\b/i],
  ['fire', /\bfire\b|\bflam\w*|\bburning\b|\bincinerat\w*|\blava\b|\bembers?\b/i],
  ['ice', /\bice\b|\bfrost\b|\bfreez\w*|\bcold\b|\bsnow\b/i],
  ['fog', /\bpoison\w*|\bfog\b|\bmist\b|\bgas\b|\bsmoke\b|\bcloud\b|\bstink\b|\bhaze\b|\bplague\w*|\bsand(?:s|storm)\b/i],
  ['dark', /\bcorruption\b|\bdarkness\b|\bshadow\w*|\bumbral\b|\bunhallowed\b|\bnight\b/i],
  ['rubble', /\brubble\b|\bstone\b|\bearth\b|\brocks?\b|\bchasm\b|\bsinkhole\b/i],
];
/** An area that lasts says so; one that only strikes leaves nothing. */
const LASTING = /\bdifficult terrain\b|\bwhile\b|\benters?\b|\bmoves? (?:into|through)\b|\b(?:starts?|ends?) (?:their|its|a) turn\b|\blasts\b|\bremains\b|\buntil the (?:start|end) of\b/i;
const lasts = (text) => text.split(/\.\s/).some((s) => /\b(?:area|wall)\b(?! of effect)/i.test(s) && LASTING.test(s));

const BROKEN = /\b(?:rubble|boulders?|debris|fissures?|sinkholes?|chasm|stone (?:wall|pillars?|spikes?)|wall of (?:stone|earth|rock)|(?:earth|ground|floor|stone) (?:\w+ ){0,2}(?:cracks?|splits?|breaks?|shatters?|erupts?|crumbles?|opens?))\b/i;

/**
 * The ground an ability leaves, or null. Its name and damage choose; broken
 * stone needs the text to say so, and anything unclear leaves nothing rather
 * than the wrong picture.
 * @param {{name?: unknown, text?: unknown, damageTypes?: unknown[]}} info
 */
export function groundFor({ name = '', text = '', damageTypes = [] } = {}) {
  const words = String(text ?? '');
  if (!lasts(words)) return null;
  const kind = (s) => KINDS.find(([, re]) => re.test(String(s ?? '')))?.[0] ?? null;
  return kind(name) ?? kind(damageTypes.join(' ')) ?? (BROKEN.test(words) ? 'rubble' : null);
}

/**
 * The pieces an area is drawn in, by their middles in grid squares: one a
 * square, or for a large area a bigger one (`n` squares across) wherever a
 * whole block is inside, so its edge stays true. Never more than MAX_PIECES.
 * @param {{x: number, y: number, width: number, height: number}} bounds  in pixels
 * @param {number} grid
 * @param {(p: {x: number, y: number}) => boolean} inside
 */
export function squaresIn(bounds, grid, inside) {
  const out = [];
  const x0 = Math.floor(bounds.x / grid), y0 = Math.floor(bounds.y / grid), x1 = Math.ceil((bounds.x + bounds.width) / grid), y1 = Math.ceil((bounds.y + bounds.height) / grid);
  if (!Number.isFinite(x0 + y0 + x1 + y1) || (x1 - x0) * (y1 - y0) > 4000) return out;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (inside({ x: (x + 0.5) * grid, y: (y + 0.5) * grid })) out.push({ x: x + 0.5, y: y + 0.5 });
  let pieces = out;
  for (let n = 2; pieces.length > MAX_PIECES && n <= 8; n++) pieces = blocks(out, n);
  return pieces.slice(0, MAX_PIECES);
}

function blocks(squares, n) {
  const groups = new Map(), x0 = Math.min(...squares.map((q) => q.x)), y0 = Math.min(...squares.map((q) => q.y));
  for (const q of squares) {
    const key = `${Math.floor((q.x - x0) / n)},${Math.floor((q.y - y0) / n)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(q);
  }
  return [...groups.values()].flatMap((g) => (g.length === n * n ? [{ x: g[0].x + (n - 1) / 2, y: g[0].y + (n - 1) / 2, n }] : g));
}

/** One square of each kind: q the square, i its number, k how far it has arrived, t the loop's clock. */
const PATCH = {
  acid(K, q, i, k, t, e) {
    const s = 0.86 * (0.6 + 0.4 * k), o = { t: 'moves-b', ch: 'r', s, r: rnd(i) * 6.28, e, f1: 0.03 };
    K.d({ ...o, x: q.x + 0.03, y: q.y + 0.05, s: s * 1.04, c: [0.003, 0.004, 0.002], lo: 1, soft: 0.12, a: 0.75 });
    K.d({ ...o, x: q.x, y: q.y, c: [0.155, 0.17, 0.035], c2: [0.008, 0.012, 0.003], lo: 0.05, soft: 0.3, a: 0.9 });
    const c = t * 0.5 + rnd(i * 3.1) * 7, n = Math.floor(c), u = c - n, px = q.x + (rnd(n * 1.7 + i) - 0.5) * 0.8, py = q.y + (rnd(n * 2.3 + i) - 0.5) * 0.8;
    if (u < 0.62) K.d({ k: 4, x: px, y: py, s: 0.11 * eo(u / 0.62) + 0.03, c: [0.24, 0.27, 0.07], f1: 0.74, f2: 0.22, f3: -1, a: 0.9 * k * (1 - e) });
    else puff(K, px, py - (u - 0.62) * 0.9, 0.07 + (u - 0.62) * 0.35, 0.3 + (u - 0.62) * 1.8, { i, c: [0.12, 0.14, 0.05], c2: [0.03, 0.035, 0.015], a: 0.6 * (1 - e) });
  },
  thorns(K, q, i, k, t, e) {
    const g = rnd(i * 3) * 6.28 + Math.sin(t * 0.8 + i * 2) * 0.02;
    for (const [o, c, a] of [[0.05, [0, 0, 0], 0.6], [0, [0.17, 0.125, 0.08], 1]]) K.d({ t: 'area-b', ch: 'g', rc: [0.02, 0.02, 0.98, 0.98], x: q.x + Math.cos(g) * 0.2 * k + o, y: q.y + Math.sin(g) * 0.2 * k + o * 1.4, w: 0.9 * k, h: 0.5 * k, r: g, c, c2: a < 1 ? c : [0.012, 0.009, 0.006], lo: a < 1 ? 1 : 0.2, soft: 0.22, a, e });
    K.d({ t: 'level-one', ch: 'g', x: q.x + 0.04, y: q.y + 0.06, s: 0.72 * k, r: i * 2.1, c: [0, 0, 0], lo: 1, soft: 0.25, a: 0.6, e });
    K.d({ t: 'level-one', ch: 'g', x: q.x, y: q.y, s: 0.72 * k, r: i * 2.1, c: [0.24, 0.175, 0.105], c2: [0.02, 0.014, 0.009], lo: 0.15, soft: 0.2, e });
  },
  fog(K, q, i, k, t, e) {
    for (let j = 0; j < 2; j++) {
      const g = i * 2.4 + j * 3 + t * 0.07 * (i % 2 ? 1 : -1);
      K.d({ k: 6, x: q.x + Math.cos(g) * 0.28, y: q.y + Math.sin(g) * 0.28, s: 0.95, c: [0.125, 0.15, 0.075], c2: [0.012, 0.018, 0.008], soft: 1.1, a: 0.5 * k, e: 0.24 + 0.07 * (1 + Math.sin(t * 0.7 + i * 1.9 + j)) + e * 0.8 + (1 - k) * 0.4, f4: (i * 2 + j) * 0.3 });
    }
  },
  fire(K, q, i, k, t, e) {
    const beat = 0.7 + 0.3 * Math.sin(t * 2.1 + i * 1.7);
    K.d({ t: 'area-a', ch: 'g', x: q.x, y: q.y, s: 0.85 * k, r: rnd(i) * 6.28, c: [0.006, 0.005, 0.005], lo: 1, soft: 0.3, a: 0.85, e });
    K.d({ t: 'marks-a', ch: i % 2 ? 'r' : 'g', x: q.x, y: q.y, s: 0.72 * k, r: rnd(i * 4) * 6.28, c: [1.5, 0.3, 0.04], c2: [0.2, 0.02, 0], lo: 0.1, soft: 0.5, add: 1, a: 0.75 * beat * (1 - e) });
    const u = (t * 0.35 + rnd(i * 5)) % 1, px = q.x + (rnd(i * 7) - 0.5) * 0.7 + Math.sin(u * 7 + i) * 0.08, py = q.y + 0.2 - u * 0.9;
    K.d({ k: 2, x: px, y: py, s: 0.045, c: [1.6, 0.5, 0.1], add: 1, a: Math.sin(u * 3.14) * k * (1 - e), soft: 1 });
    if (i % 2) puff(K, q.x, q.y - 0.1 - u * 0.5, 0.2 + u * 0.3, 0.2 + u * 0.75, { i, c: [0.05, 0.046, 0.043], c2: [0.01, 0.009, 0.009], a: 0.9 * (1 - e) });
  },
  ice(K, q, i, k, t, e) {
    K.d({ t: 'painted-c', ch: 'r', x: q.x, y: q.y, s: 0.78 * (0.5 + 0.5 * k), r: rnd(i) * 6.28, c: [0.34, 0.44, 0.5], c2: [0.05, 0.085, 0.11], lo: 0.35, soft: 0.4, a: 0.62 * k, e });
    K.d({ t: 'painted-c', ch: 'g', rc: cell((i * 5 + 1) % 16, 4), x: q.x + (rnd(i * 3) - 0.5) * 0.6, y: q.y + (rnd(i * 5) - 0.5) * 0.6, s: 0.17 * k, r: rnd(i * 9) * 6.28, c: [0.5, 0.62, 0.7], c2: [0.05, 0.08, 0.11], lo: 0.2, soft: 0.2, e });
    if (i % 3 === 0) puff(K, q.x + Math.sin(t * 0.3 + i) * 0.2, q.y, 0.5, 0.35, { i, c: [0.3, 0.36, 0.4], c2: [0.06, 0.08, 0.1], a: 0.35 * k * (1 - e) });
  },
  dark(K, q, i, k, t, e) {
    K.d({ k: 2, x: q.x, y: q.y, s: 1.05, c: [0, 0, 0], a: 0.75 * k * (1 - e), soft: 0.7 });
    K.d({ t: 'area-b', ch: 'g', rc: [0.02, 0.02, 0.98, 0.98], x: q.x, y: q.y, w: 0.85 * k, h: 0.42 * k, r: rnd(i) * 6.28 + Math.sin(t * 0.6 + i) * 0.12, c: [0.02, 0.016, 0.03], c2: [0.002, 0.002, 0.004], lo: 0.3, soft: 0.3, e });
    puff(K, q.x, q.y - 0.05, 0.55, 0.28 + 0.1 * Math.sin(t * 0.5 + i * 2), { i, c: [0.035, 0.03, 0.05], c2: [0.004, 0.004, 0.007], a: 0.9 * k * (1 - e) });
  },
  rubble(K, q, i, k, _t, e) {
    K.d({ t: 'marks-a', ch: 'b', x: q.x, y: q.y, s: 0.8 * k, r: rnd(i) * 6.28, c: [0.006, 0.006, 0.007], lo: 1, soft: 0.35, a: 0.9, e });
    for (let j = 0; j < 3; j++) { const x = q.x + (rnd(i * 3 + j) - 0.5) * 0.85, y = q.y + (rnd(i * 5 + j) - 0.5) * 0.85, s = mix(0.09, 0.2, rnd(i * 7 + j)) * k; K.d({ k: 2, x: x + 0.04, y: y + 0.06, s: s * 1.4, c: [0, 0, 0], a: 0.55 * (1 - e), soft: 0.8 }); K.d({ t: 'painted-c', ch: 'g', rc: cell([1, 9, 10, 15, 4, 14][(i + j) % 6], 4), x, y, s, r: rnd(i * 11 + j) * 6.28, c: [0.26, 0.245, 0.22], c2: [0.025, 0.023, 0.02], lo: 0.2, soft: 0.2, e }); }
  },
};
/** The squares a monster is about to strike: darkened, scored toward them and outlined so they read on any map. */
function told(K, squares, age, gone, t, turn) {
  const has = new Set(squares.map((q) => `${q.x},${q.y}`)), g = turn + 0.35, br = 0.86 + 0.14 * Math.sin(t * 2.2);
  squares.forEach((q, i) => {
    const k = eo(sg(age, 0.08 + 0.4 * (i / squares.length), 0.45 + 0.4 * (i / squares.length))) * (1 - gone);
    if (k <= 0) return;
    K.d({ k: 5, x: q.x, y: q.y, s: 0.5, c: [0.62, 0.2, 0.16], a: k * br, mode: 'dark' });
    for (let j = 0; j < 3; j++) {
      const pts = [], o = (j - 1) * 0.22;
      for (let n = 0; n <= 6; n++) { const u = n / 6 - 0.5, w = o + u * u * 0.2; pts.push([q.x + Math.cos(g) * u * 0.86 - Math.sin(g) * (w + (rnd(i * 7 + j) - 0.5) * 0.06), q.y + Math.sin(g) * u * 0.86 + Math.cos(g) * w]); }
      K.brush(pts, 0.065, k, 0, { t: 'marks-b', ch: 'b', c: [0.42 * br, 0.04, 0.025], c2: [0.07, 0.005, 0.005], lo: 0.6, soft: 0.6, a: 0.95 });
    }
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (has.has(`${q.x + dx},${q.y + dy}`)) continue;
      const mx = q.x + dx * 0.48, my = q.y + dy * 0.48;
      K.d({ k: 5, x: mx, y: my, w: dx ? 0.018 : 0.5, h: dx ? 0.5 : 0.018, c: [0.75, 0.13, 0.08], a: k });
    }
  });
}

/** The same frame, drawing everything about a point `n` times as large. */
function larger(K, q) {
  const size = (v) => (v === undefined ? undefined : v * q.n);
  return { d: (o) => K.d({ ...o, x: q.x + (o.x - q.x) * q.n, y: q.y + (o.y - q.y) * q.n, s: size(o.s), w: size(o.w), h: size(o.h) }) };
}

/** The kinds that hang in the air over the tokens rather than lie under them. */
export const OVERHEAD = Object.freeze(['fog']);

/**
 * Draw an area at a moment.
 * @param {object} K  something with `d` (move-fx.mjs's Easel)
 * @param {string} kind
 * @param {{x: number, y: number}[]} squares
 * @param {number} age  seconds since it came
 * @param {number} gone  0 while it lasts, to 1 as it goes
 * @param {number} t  the loop's own clock, which may be resting
 * @param {number} [turn]  which way marked squares are struck from
 */
export function drawGround(K, kind, squares, age, gone, t, turn = 0) {
  if (kind === 'told') return told(K, squares, age, gone, t, turn);
  const last = Math.max(1, squares.length - 1);
  squares.forEach((q, i) => {
    const k = eo(sg(age, 0.25 * (i / last), GROUND_IN));
    if (k > 0) PATCH[kind]?.(q.n ? larger(K, q) : K, q, i, k, t, gone);
  });
}
