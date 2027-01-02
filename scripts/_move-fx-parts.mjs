/**
 * The pieces the board's moves are built from: dust, chips, cracks, a blade's
 * smear, a flash, a splash. Each is a function of the time since it began and
 * draws through `K`, the frame move-fx.mjs hands it, so a move can be drawn at
 * any moment in any order. Lengths are grid squares; colours are linear light.
 */

export const cl = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
/** How far t is from a to b, 0 to 1. */
export const sg = (t, a, b) => cl((t - a) / (b - a));
export const ss = (x) => x * x * (3 - 2 * x);
export const eo = (x) => 1 - (1 - x) ** 3;
export const ei = (x) => x ** 3;
export const mix = (a, b, k) => a + (b - a) * k;
/** The same uneven number every time for a seed, so every screen draws the same thing. */
export const rnd = (s) => { const x = Math.sin(s * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); };
/** Time that nearly stops at `at` for `len` seconds: the beat a hit is held for. */
export const hold = (t, at, len, k = 0.08) => (t < at ? t : t < at + len ? at + (t - at) * k : t - len * (1 - k));
export const dirOf = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
/** A point d from `to`, on the side `from` is on. */
export const beside = (to, from, d) => { const g = dirOf(to, from); return { x: to.x + Math.cos(g) * d, y: to.y + Math.sin(g) * d }; };
/** One cell of a picture sheet, a hair inside so its neighbours don't show. */
export const cell = (i, n) => { const x = i % n, y = Math.floor(i / n) % n; return [x / n + 0.004, y / n + 0.004, (x + 1) / n - 0.004, (y + 1) / n - 0.004]; };

const DUST = [0.145, 0.132, 0.115], DUST_DARK = [0.022, 0.02, 0.018];

export function light(K, x, y, r, c, a = 1) { K.d({ k: 2, x, y, s: r, c, a, soft: 1.6, mode: 'gain' }); }
export function shade(K, x, y, r, a) { K.d({ k: 2, x, y, s: r, c: [0, 0, 0], a, soft: 0.8 }); }

export function puff(K, x, y, s, age, o = {}) {
  const i = o.i ?? 0;
  K.d({ k: 6, x, y, s: s * 1.35, c: o.c ?? DUST, c2: o.c2 ?? DUST_DARK, e: age * 0.8, soft: 0.9, a: (o.a ?? 0.8) * 0.5 * (1 - sg(age, 0.5, 1)), f4: i * 0.37 + (o.r ?? 0) * 0.05 });
}

/** Dust thrown out of a point: each puff leaves at its own speed and is eaten away. */
export function dust(K, x, y, t, o = {}) {
  const n = o.n ?? 11, L = (o.len ?? 1.1) * 0.85;
  if (t <= 0 || t > L) return;
  for (let i = 0; i < n; i++) {
    const g = ((i + rnd(i + (o.s ?? 0)) * 0.9) / n) * (o.arc ?? 6.283) + (o.dir ?? 0) - (o.arc ? o.arc / 2 : 0);
    const u = (t / L) * mix(1, 1.5, rnd(i + 9));
    if (u > 1) continue;
    const q = eo(u) * mix(0.5, 1.25, rnd(i * 3.1 + 2)) * (o.v ?? 1) + 0.38;
    puff(K, x + Math.cos(g) * q, y + Math.sin(g) * q * 0.9, (0.2 + 0.36 * eo(u)) * mix(0.65, 1.25, rnd(i * 7)) * (o.size ?? 1), u * 0.95, { i: i + 1, c: o.c, c2: o.c2, r: g + u * 0.6, a: o.a ?? 0.85 });
  }
}

/** Stone chips: up, over, down and still. */
export function chips(K, x, y, t, o = {}) {
  if (t <= 0) return;
  const stay = o.stay ?? 1.1;
  for (let i = 0; i < (o.n ?? 12); i++) {
    const g = (o.dir ?? 0) + (rnd(i * 2.3 + (o.s ?? 1)) - 0.5) * (o.arc ?? 6.283), v = mix(0.5, 1.9, rnd(i * 5.7)) * (o.v ?? 1);
    const u = cl(t / mix(0.34, 0.62, rnd(i * 1.9))), z = 4 * u * (1 - u) * mix(0.3, 0.9, rnd(i + 3));
    const px = x + Math.cos(g) * v * u, py = y + Math.sin(g) * v * u, s = 0.085 * (i < 2 ? 1.7 : i < 6 ? 1 : 0.6) * (1 + z * 0.5) * (o.size ?? 1);
    const from = stay + rnd(i) * 0.4, a = 1 - sg(t, from, from + 0.7);
    shade(K, px + z * 0.25, py + z * 0.3, s * 1.5, 0.5 * a);
    K.d({ t: 'painted-c', ch: 'g', rc: cell((i * 5 + 1) % 16, 4), x: px, y: py - z * 0.5, s, r: g * 3 + u * mix(-9, 9, rnd(i * 11)), c: o.c ?? [0.3, 0.29, 0.27], c2: o.c2 ?? [0.03, 0.03, 0.03], soft: 0.2, lo: 0.2, a });
  }
}

export function crack(K, x, y, t, o = {}) {
  if (t <= 0) return;
  const stay = o.stay ?? 1.3, out = sg(t, stay, stay + 0.8), s = (o.size ?? 1) * mix(0.55, 1, eo(sg(t, 0, 0.09)));
  K.d({ t: 'marks-a', ch: 'b', x, y, s, r: o.r ?? 0.6, c: [0.006, 0.006, 0.007], lo: 1, soft: 0.35, a: 0.95 * (1 - out), e: out * 0.6 });
  if (o.hot) K.d({ t: 'marks-a', ch: 'b', x, y, s: s * 0.97, r: o.r ?? 0.6, c: o.hot, soft: 0.9, lo: 0, add: 1, a: Math.exp(-t * 3) * 0.9 });
}

/** The hit itself: uneven strokes of light for a tenth of a second, small and only where it lands. */
export function flash(K, x, y, t, s = 0.55, c = [1.9, 1.5, 1.1]) {
  if (t < 0 || t > 0.1) return;
  const q = 1 - t / 0.1;
  for (let i = 0; i < 7; i++) {
    const g = rnd(i * 5.1 + s * 9) * 6.28, l = s * mix(0.5, 1.5, rnd(i * 2.7 + s)) * (1.2 - q * 0.4);
    K.line([[x + Math.cos(g) * l * 0.25, y + Math.sin(g) * l * 0.25], [x + Math.cos(g) * l, y + Math.sin(g) * l]], 0.03, { c, add: 1, a: q * 0.8 });
  }
  K.d({ k: 2, x, y, s: s * 0.7, c, add: 1, a: q * 0.7, soft: 2 });
  light(K, x, y, s * 3, c, q * 0.3);
}

export function spark(K, x, y, t, o = {}) {
  if (t < 0 || t > 0.5) return;
  for (let i = 0; i < (o.n ?? 12); i++) {
    const g = (o.dir ?? 0) + (rnd(i * 3.3) - 0.5) * (o.arc ?? 2.2), u = t / mix(0.18, 0.5, rnd(i));
    if (u > 1) continue;
    const q = eo(u) * mix(0.6, 2.3, rnd(i * 7.1)), l = (1 - u) * 0.26, drop = u * u;
    K.line([[x + Math.cos(g) * q, y + Math.sin(g) * q + drop * 0.15], [x + Math.cos(g) * (q - l), y + Math.sin(g) * (q - l) + drop * 0.1]], 0.022, { c: o.c ?? [2.2, 1, 0.32], add: 1, a: 1 - u });
  }
}

export function blood(K, x, y, t, dir, o = {}) {
  if (t <= 0) return;
  const s = (o.size ?? 1) * 0.75, k = eo(sg(t, 0, 0.12));
  K.d({ t: 'marks-b', ch: 'r', x: x + Math.cos(dir) * s * 0.8 * k, y: y + Math.sin(dir) * s * 0.8 * k, w: s * mix(0.3, 1, k), h: s * 0.62, r: dir, c: [0.2, 0.012, 0.008], c2: [0.05, 0.003, 0.003], soft: 0.25, lo: 0.5, e: sg(t, 1.3, 2.1), a: 0.92 });
}

/** The dry stroke a blade or a claw leaves along a path: `head` and `tail` are how far along it is painted. */
export function smear(K, pts, wide, head, tail, o = {}) {
  if (head > tail) K.brush(pts, wide, head, tail, { t: 'marks-b', ch: 'b', c: o.c ?? [0.56, 0.58, 0.61], c2: o.c2 ?? [0.05, 0.055, 0.06], lo: 0.3, soft: 0.5, a: o.a ?? 0.95, e: o.e ?? 0 });
}

/** Push a token's picture away from a hit and let it settle. */
export function jolt(K, token, t, dir, far, back = 5) {
  if (t <= 0) return;
  const p = K.pose(token), q = far * Math.exp(-t * back) * (1 - Math.exp(-t * 60));
  p.x += Math.cos(dir) * q; p.y += Math.sin(dir) * q;
  p.r += Math.sin(t * 26) * Math.exp(-t * 7) * 0.48 * far;
}

/** Throw a token's picture off its feet and set it down. */
export function hop(K, token, t, high, L = 0.42) {
  if (t <= 0 || t > L + 0.3) return;
  const p = K.pose(token), u = cl(t / L);
  p.z += 4 * u * (1 - u) * high;
  if (t > L) p.q = Math.sin(((t - L) / 0.3) * Math.PI) * 0.07;
}

/** Something heavy meeting the floor. */
export function slam(K, x, y, h, size = 1) {
  crack(K, x, y, h, { size: size * 1.15 });
  K.over(() => {
    dust(K, x, y, h, { n: 13, v: 1.15 * size, size, s: 4 });
    chips(K, x, y, h, { n: 14, v: 1.05 * size });
    flash(K, x, y, h, 0.55 * size);
  });
}
