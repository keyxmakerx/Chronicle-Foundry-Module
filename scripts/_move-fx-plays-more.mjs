/**
 * Moves that answer, trick, swallow and threaten: stepping aside, handing a
 * blow back, a plan chalked on the floor, a song, a taunt, three of someone,
 * the beast inside, the floor torn up or opening its mouth, a day in two
 * seconds, blood drunk, acid, blight, a swarm, a gale, and a villain's black
 * sun in three acts. Each is a function of the seconds since it began and of
 * the frame `K` that _move-fx-plays.mjs describes, which for these also holds:
 *   K.foes    enemies this person can see, for the plan's arrows
 *   K.all     everyone this person can see but the user, for the sun's shadows
 *   K.foe     the enemy nearest the one stepping aside
 *   K.kind    which animals a swarm is made of: rats, bats or flies
 *   K.sun     the villain's light
 *   K.way     where the one the sundial is for would go next, in radians
 *   K.vanish  whether the one among three really disappears
 *   K.floor   whether the map's own picture can be drawn (`k: 8`)
 *   K.len     how long the move lasts
 */

import {
  beside,
  cell,
  chips,
  cl,
  crack,
  dirOf,
  dist,
  dust,
  ei,
  eo,
  flash,
  hold,
  hop,
  jolt,
  light,
  mix,
  puff,
  rnd,
  sg,
  shade,
  slam,
  smear,
  spark,
  ss,
} from './_move-fx-parts.mjs';
const TAU = 6.28318,
  cos = Math.cos,
  sin = Math.sin;
const at = (c, g, r) => ({ x: c.x + cos(g) * r, y: c.y + sin(g) * r });
const along = (a, b, bend, n = 14) => {
  const g = dirOf(a, b),
    L = dist(a, b);
  return Array.from({ length: n + 1 }, (_, i) => {
    const u = i / n,
      o = sin(u * 3.1416) * bend * L;
    return [mix(a.x, b.x, u) - sin(g) * o, mix(a.y, b.y, u) + cos(g) * o];
  });
};
const on = (pts, u) => {
  const f = cl(u) * (pts.length - 1),
    i = Math.min(pts.length - 2, Math.floor(f)),
    k = f - i;
  return { x: mix(pts[i][0], pts[i + 1][0], k), y: mix(pts[i][1], pts[i + 1][1], k), r: Math.atan2(pts[i + 1][1] - pts[i][1], pts[i + 1][0] - pts[i][0]) };
};
const arc = (c, r, g0, g1, n = 20, wob = 0) =>
  Array.from({ length: n + 1 }, (_, i) => {
    const g = mix(g0, g1, i / n),
      q = r + sin(g * 3.1 + r * 9) * wob;
    return [c.x + cos(g) * q, c.y + sin(g) * q];
  });
const mid = (qs, or) => (qs.length ? { x: qs.reduce((s, q) => s + q.x, 0) / qs.length, y: qs.reduce((s, q) => s + q.y, 0) / qs.length } : or);
const BRUSH = { t: 'marks-b', ch: 'b', lo: 0.4, soft: 0.5 };
const IRON = [0.3, 0.29, 0.28],
  IRON2 = [0.03, 0.03, 0.032];

export const MORE_PLAYS = {
  aside(t0, K) {
    // The blow lands on where they were. The picture left behind comes apart along the cut.
    const D = K.a,
      E = K.bs[0] ?? K.foe ?? { x: D.x + 1.6, y: D.y, r: 0.46 },
      T = 0.36,
      t = hold(t0, T + 0.05, 0.22, 0.12),
      h = t - T,
      g = dirOf(E, D),
      cut = g + 1.05,
      s = D.r / 0.46,
      p = K.pose(D),
      side = { x: D.x - sin(g) * 0.95 * s, y: D.y + cos(g) * 0.95 * s };
    const go = eo(sg(t, T - 0.1, T + 0.16)) * (1 - ss(sg(t, 1.25, 1.75)));
    p.x += (side.x - D.x) * go;
    p.y += (side.y - D.y) * go;
    p.r += 0.3 * go * (1 - sg(h, 0.1, 0.5));
    p.top = 1;
    // Only someone the card names is seen to swing; the nearest foe just gives the cut its direction.
    if (K.bs[0]) {
      const e = K.pose(E);
      e.x -= cos(g) * 0.1 * ss(sg(t, 0, 0.2)) - cos(g) * 0.35 * sg(t, 0.22, T) * (1 - ss(sg(t, 0.6, 1)));
      e.y -= sin(g) * 0.1 * ss(sg(t, 0, 0.2)) - sin(g) * 0.35 * sg(t, 0.22, T) * (1 - ss(sg(t, 0.6, 1)));
    }
    dust(K, side.x, side.y, h, { n: 6, v: 0.6, size: 0.6, dir: g + 1.57, arc: 2, s: 3 });
    K.over(() => {
      if (h > -0.1)
        for (let i = 0; i < 7; i++) {
          const q = ((i + 0.5) / 7) * TAU - Math.PI,
            up = sin(q - cut) > 0 ? 1 : -1,
            o = eo(sg(h, 0.0, 0.5)) * 0.3 * s * up + ei(sg(h, 0.2, 1.1)) * 0.25 * up;
          K.face(D, {
            x: D.x - sin(cut) * o + cos(cut) * o * 0.5,
            y: D.y + cos(cut) * o + sin(cut) * o * 0.5 + sg(h, 0.2, 1.1) * 0.08,
            r: eo(sg(h, 0.05, 1)) * 0.16 * up,
            f2: 0.85,
            f1: 0.25,
            f3: i + 1,
            a: 0.92 * sg(h, -0.1, 0),
            e: sg(h, 0.3, 1.15),
          });
        }
      const c = [];
      for (let i = 0; i <= 12; i++) {
        const u = i / 12 - 0.5;
        c.push([D.x + cos(cut) * u * 2.7 * s - sin(cut) * u * u * 0.6, D.y + sin(cut) * u * 2.7 * s + cos(cut) * u * u * 0.6]);
      }
      smear(K, c, 0.26 * s, eo(sg(h, -0.06, 0.05)), ss(sg(h, 0.1, 0.34)), { c: [0.78, 0.8, 0.83] });
    });
  },

  answer(t0, K) {
    // Their blow is caught, carried round once, and given back heavier.
    const D = K.a,
      E = K.bs[0],
      T = 0.4,
      T2 = 0.86,
      g = dirOf(E, D),
      L = dist(D, E),
      t = hold(hold(t0, T, 0.1), T2 + 0.0, 0.05),
      h = t - T,
      h2 = t - T2 - 0.12,
      s = D.r / 0.46;
    const p = K.pose(D),
      e = K.pose(E),
      turn = ss(sg(t, T, T2));
    p.r += turn * TAU * (1 - sg(t, 2, 2.1) * 0);
    if (t > T2) p.r -= TAU;
    p.top = 1;
    p.x += cos(g) * 0.1 * Math.exp(-Math.max(0, h) * 8) * (h > 0 ? 1 : 0) - cos(g) * 0.3 * sg(t, T2 - 0.05, T2 + 0.05) * (1 - ss(sg(t, T2 + 0.2, 1.6)));
    p.y += sin(g) * 0.1 * Math.exp(-Math.max(0, h) * 8) * (h > 0 ? 1 : 0) - sin(g) * 0.3 * sg(t, T2 - 0.05, T2 + 0.05) * (1 - ss(sg(t, T2 + 0.2, 1.6)));
    e.x -= cos(g) * 0.12 * ss(sg(t, 0, 0.2)) * (1 - sg(t, 0.2, 0.3)) - cos(g) * 0.25 * sg(t, 0.2, T) * (1 - ss(sg(t, 0.5, 0.8)));
    e.y -= sin(g) * 0.12 * ss(sg(t, 0, 0.2)) * (1 - sg(t, 0.2, 0.3)) - sin(g) * 0.25 * sg(t, 0.2, T) * (1 - ss(sg(t, 0.5, 0.8)));
    K.over(() => {
      const blade = (x, y, r, size, c, a) => {
        const pts = [];
        for (let i = 0; i <= 10; i++) {
          const u = i / 5 - 1,
            b = (1 - u * u) * 0.32;
          pts.push([x + cos(r) * b * size - sin(r) * u * 0.62 * size, y + sin(r) * b * size + cos(r) * u * 0.62 * size]);
        }
        K.brush(pts, 0.2 * size, 1, 0, { ...BRUSH, c, c2: [0.08, 0.05, 0.04], a });
      };
      const u = sg(t, 0.12, T),
        from = at(E, g, E.r * 0.8),
        to = at(D, g + 3.1416, D.r + 0.12);
      if (u > 0 && h <= 0) blade(mix(from.x, to.x, ei(u)), mix(from.y, to.y, ei(u)), g, 0.85 * s, [0.34, 0.07, 0.05], 1);
      if (h > 0 && t < T2 + 0.05) {
        const g0 = g + 3.1416,
          r = D.r + 0.24 * s;
        K.brush(arc(D, r, g0, g0 + TAU), 0.36 * s, turn, Math.max(0, turn - 0.62), {
          ...BRUSH,
          c: [mix(0.36, 0.7, turn), mix(0.08, 0.66, turn), mix(0.06, 0.58, turn)],
          c2: [0.06, 0.05, 0.05],
          a: 1,
        });
        K.ripple({ x: D.x, y: D.y, r: 0.9 * s, w: 0.5, a: 0.05 * sin(turn * 3.14) });
      }
      spark(K, to.x, to.y, h, { n: 14, dir: g + 3.14, arc: 2.6 });
      flash(K, to.x, to.y, h, 0.4);
      const back = sg(t, T2, T2 + 0.12),
        a2 = at(D, g + 3.1416, D.r + 0.2),
        b2 = at(E, g, E.r * 0.7);
      if (back > 0 && h2 < 0.16) {
        blade(mix(a2.x, b2.x, back), mix(a2.y, b2.y, back), g + 3.1416, 1.35 * s, [0.95, 0.9, 0.8], 1 - sg(h2, 0.04, 0.16));
        K.brush(
          [
            [a2.x, a2.y],
            [b2.x, b2.y],
          ],
          0.5 * s,
          back,
          Math.max(0, back - 0.7),
          { ...BRUSH, c: [0.5, 0.47, 0.42], a: 0.6 * (1 - sg(h2, 0, 0.16)) },
        );
      }
      if (h2 > 0) {
        flash(K, b2.x, b2.y, h2, 0.7);
        spark(K, b2.x, b2.y, h2, { n: 20, dir: g + 3.14, arc: 2.2 });
        dust(K, b2.x, b2.y, h2, { n: 8, v: 0.9, size: 0.8 });
      }
    });
    if (h2 > 0) {
      jolt(K, E, h2, g + 3.1416, 0.7, 3);
      hop(K, E, h2, 0.25);
      K.ripple({ x: E.x, y: E.y, r: h2 * 6, w: 0.45, a: 0.06 * Math.exp(-h2 * 6) });
    }
  },

  plan(t, K) {
    // The commander's plan is chalked on the floor itself, then everyone in it moves at once.
    const A = K.a,
      allies = K.bs,
      foes = K.foes ?? [],
      n = allies.length,
      CH = [0.82, 0.79, 0.7],
      T = 0.95 + n * 0.12,
      rub = sg(t, 2.1, 2.9);
    const chalk = (pts, k, w = 0.085, a = 1) => {
      K.brush(pts, w, k, 0, { ...BRUSH, c: CH, c2: [0.24, 0.23, 0.2], lo: 0.75, soft: 0.7, e: 0.12 + rub * 0.8, a });
    };
    const pa = K.pose(A);
    pa.q += 0.09 * sin(sg(t, T - 0.25, T + 0.1) * 3.14);
    pa.z = 0.22 * sin(sg(t, T - 0.25, T) * 3.14);
    const ring = (q, r, k, seed) => {
      chalk(arc(q, r, seed, seed + 6.9, 26, 0.035), k);
      chalk(arc(q, r + 0.02, seed + 3.2, seed + 9.4, 26, 0.045), sg(k, 0.3, 1), 0.075, 0.9);
    };
    ring(A, A.r + 0.2, eo(sg(t, 0.05, 0.4)), 1);
    allies.forEach((b, i) => {
      const t1 = 0.28 + i * 0.12,
        E = foes.length
          ? foes.reduce((m, f) => (dist(f, b) + (f === foes[i % foes.length] ? -1.5 : 0) < dist(m, b) ? f : m), foes[i % foes.length])
          : { ...at(b, dirOf(A, b), 2.4), r: 0.46 },
        g = dirOf(b, E),
        far = Math.min(1.9, Math.max(0.7, dist(b, E) - E.r - b.r - 0.25));
      const from = at(b, g, b.r + 0.22),
        tip = at(b, g, b.r + 0.22 + far),
        line = along(from, tip, i % 2 ? 0.13 : -0.13),
        k = eo(sg(t, t1 + 0.2, t1 + 0.55)),
        e = on(line, 1);
      chalk(along(at(A, dirOf(A, b), A.r + 0.24), at(b, dirOf(b, A), b.r + 0.24), 0.1), eo(sg(t, t1 - 0.1, t1 + 0.15)), 0.05, 0.55);
      ring(b, b.r + 0.15, eo(sg(t, t1, t1 + 0.3)), i * 2);
      chalk(line, k, 0.12);
      for (const sd of [-1, 1])
        chalk(
          [
            [e.x, e.y],
            [e.x - cos(e.r + sd * 0.55) * 0.17, e.y - sin(e.r + sd * 0.55) * 0.17],
            [e.x - cos(e.r + sd * 0.6) * 0.36, e.y - sin(e.r + sd * 0.6) * 0.36],
          ],
          sg(t, t1 + 0.5, t1 + 0.62),
          0.1,
        );
      const h = t - T - i * 0.03,
        p = K.pose(b),
        step = eo(sg(h, 0, 0.22)) * (1 - ss(sg(h, 0.75, 1.25)));
      if (h > 0) {
        p.x += cos(g) * 0.62 * step;
        p.y += sin(g) * 0.62 * step;
        p.top = 1;
        p.q += 0.1 * Math.exp(-h * 9);
        p.r += sin(h * 22) * 0.1 * Math.exp(-h * 6);
        dust(K, b.x, b.y, h, { n: 7, v: 0.8, size: 0.7, dir: g + 3.14, arc: 1.8, s: i });
      } else {
        p.x -= cos(g) * 0.08 * ss(sg(t, T - 0.3, T));
        p.y -= sin(g) * 0.08 * ss(sg(t, T - 0.3, T));
      }
    });
    slam(K, A.x, A.y, t - T, 0.5);
  },

  song(t, K) {
    // A stave of music winds out of the singer and through everyone it reaches, for as long as they sing.
    const A = K.a,
      inn = eo(sg(t, 0, 1.1)),
      out = 1 - ss(sg(t, K.len - 0.8, K.len)),
      C = [0.95, 0.74, 0.38],
      C2 = [0.2, 0.12, 0.05],
      beat = (t * 1.9) % 1,
      pa = K.pose(A);
    pa.r += sin(t * 5.97) * 0.07 * out;
    pa.q += 0.05 * Math.exp(-beat * 6) * out;
    light(K, A.x, A.y, 2.2, [1, 0.75, 0.4], 0.55 * inn * out * (0.8 + 0.2 * Math.exp(-beat * 4)));
    K.ripple({ x: A.x, y: A.y, r: 0.5 + beat * 2.4, w: 0.4, a: 0.022 * (1 - beat) * inn * out });
    const way = (u, o) => {
      const g = -1.2 + u * 9.2 + t * 0.35,
        r = A.r + 0.28 + u * 1.75 + sin(u * 15 - t * 3) * 0.07 + o;
      return [A.x + cos(g) * r, A.y + sin(g) * r * 0.97];
    };
    for (let j = 0; j < 5; j++) {
      const pts = [];
      for (let i = 0; i <= 54; i++) pts.push(way(i / 54, (j - 2) * 0.072));
      for (let s = 0; s < 3; s++) {
        const part = pts.slice(s * 18, s * 18 + 19),
          k = sg(inn, s / 3, (s + 1) / 3);
        K.brush(part, 0.034, k, 0, { k: 2, soft: 0.5, c: C, add: 0.5, a: 0.62 * out * (1 - 0.22 * s) });
      }
    }
    const note = (x, y, s, a, r, two) => {
      K.d({ k: 2, x: x + 0.03, y: y + 0.05, w: s * 1.1, h: s * 0.8, r: r - 0.4, c: [0, 0, 0], soft: 0.5, a: 0.6 * a });
      K.d({ k: 2, x, y, w: s, h: s * 0.72, r: r - 0.4, c: [1.05, 0.86, 0.5], soft: 0.25, a });
      const hx = x + cos(r - 0.1) * s * 0.75,
        hy = y + sin(r - 0.1) * s * 0.75,
        tx = hx + sin(r) * s * 3.1,
        ty = hy - cos(r) * s * 3.1;
      K.line(
        [
          [hx, hy],
          [tx, ty],
        ],
        0.018,
        { c: [1, 0.82, 0.46], a },
      );
      if (two)
        K.line(
          [
            [tx, ty],
            [tx + cos(r + 0.7) * s * 1.3, ty + sin(r + 0.7) * s * 1.3],
          ],
          0.03,
          { c: [1, 0.82, 0.46], a },
        );
    };
    K.over(() => {
      for (let i = 0; i < 13; i++) {
        const u = (i / 13 + t * 0.055) % 1,
          lane = [0, 2, 1, -1, 2, 0, -2, 1, 0, 2, -1, 1, -2][i],
          [x, y] = way(u, lane * 0.072),
          up = Math.exp(-((t * 1.9 + i * 0.5) % 1) * 5) * 0.07,
          a = sg(inn, u - 0.1, u + 0.05) * out * sg(u, 0, 0.05) * (1 - sg(u, 0.9, 1)),
          g = Math.atan2(y - A.y, x - A.x);
        note(x, y - up, 0.085, a, g + 1.57, i % 3 === 0);
      }
      K.bs.forEach((b, i) => {
        const q = ss(sg(t, 0.7 + i * 0.2, 1.4 + i * 0.2)) * out,
          c = (t * 1.9 + i * 0.33) % 1;
        for (let j = 0; j < 3; j++) K.brush(arc(b, b.r + 0.1 + j * 0.06, t * 1.1 + i, t * 1.1 + i + 4.4), 0.03, q, 0, { k: 2, soft: 0.5, c: C, add: 0.5, a: 0.7 * q });
        const g = t * 1.1 + i + 4.4;
        note(b.x + cos(g) * (b.r + 0.16), b.y + sin(g) * (b.r + 0.16), 0.08, q, g + 1.57, 1);
        const p = K.pose(b);
        p.q += 0.05 * Math.exp(-c * 6) * q;
        p.r += sin((t * 1.9 + i * 0.33) * 3.14) * 0.05 * q;
      });
    });
  },

  lane(t, K) {
    // A line scored through the dirt: nothing else in the room but the two ends of it.
    const A = K.a,
      B = K.bs[0],
      g = dirOf(A, B),
      L = dist(A, B),
      on_ = ss(sg(t, 0, 0.4)) * (1 - ss(sg(t, 2.2, 2.8))),
      T = 0.95,
      h = t - T,
      a = at(A, g, A.r + 0.1),
      b = at(B, g + 3.1416, B.r + 0.2);
    K.dim(0.82 * on_);
    const n = Math.ceil(L * 1.5);
    for (let i = 0; i <= n; i++) light(K, mix(A.x, B.x, i / n), mix(A.y, B.y, i / n), i === 0 || i === n ? 1.5 : 0.95, [3.4, 2.7, 2], on_ * 0.62);
    const line = along(a, b, 0.03, 20).map(([x, y], i) => [x - sin(g) * (rnd(i * 3) - 0.5) * 0.05, y + cos(g) * (rnd(i * 3) - 0.5) * 0.05]),
      k = sg(t, 0.32, T - 0.1) ** 0.8,
      gone = sg(t, 2.1, 2.8);
    K.brush(line, 0.34, k, 0, { ...BRUSH, c: [0.01, 0.008, 0.007], c2: [0.01, 0.008, 0.007], lo: 1, a: 0.9, e: gone });
    K.brush(line, 0.13, k, 0, { ...BRUSH, c: [0.75, 0.1, 0.05], c2: [0.22, 0.02, 0.01], lo: 0.7, a: 1, e: gone });
    if (k >= 1) K.brush([...line].reverse(), 0.12, 1, 0, { ...BRUSH, c: [0.75, 0.1, 0.05], c2: [0.22, 0.02, 0.01], lo: 0.7, a: 1, e: gone });
    if (k > 0 && k < 1) {
      const q = on(line, k);
      spark(K, q.x, q.y, (t * 9) % 0.3, { n: 7, dir: g + 3.1, arc: 1.5 });
      dust(K, q.x, q.y, 0.12 + ((t * 3) % 0.2), { n: 3, v: 0.3, size: 0.5, s: Math.floor(t * 12) });
    }
    const pa = K.pose(A);
    pa.x += cos(g) * 0.16 * sg(t, 0.2, 0.36) * (1 - ss(sg(t, 2, 2.5)));
    pa.y += sin(g) * 0.16 * sg(t, 0.2, 0.36) * (1 - ss(sg(t, 2, 2.5)));
    for (const s of [1.35, 1.62]) {
      pa.z += 0.2 * sin(sg(t, s, s + 0.2) * 3.14);
      dust(K, A.x, A.y, t - s - 0.2, { n: 6, v: 0.6, size: 0.6, len: 0.5, s: s * 9 });
    }
    const close = eo(sg(h, -0.05, 0.22));
    for (let i = 0; i < 3; i++)
      K.brush(arc(B, B.r + mix(0.95, 0.13 + i * 0.07, close), g + 3.14 + i * 2.1, g + 3.14 + i * 2.1 + 4.6, 20, 0.03), 0.1, close, 0, {
        ...BRUSH,
        c: [0.72, 0.1, 0.05],
        c2: [0.2, 0.02, 0.01],
        lo: 0.7,
        e: gone,
      });
    if (h > 0) {
      const p = K.pose(B),
        lean = ss(sg(h, 0.1, 0.3)) * (1 - ss(sg(t, 2.1, 2.6)));
      p.r += 0.9 * sin(Math.min(h * 9, 3.14)) * Math.exp(-h * 2) + sin(t * 37) * 0.025 * lean;
      p.x -= cos(g) * 0.3 * lean;
      p.y -= sin(g) * 0.3 * lean;
      p.top = 1;
      K.ripple({ x: B.x, y: B.y, r: 1.3 - Math.min(1.2, h * 5), w: 0.4, a: 0.06 * Math.exp(-h * 6) });
      dust(K, B.x, B.y, h, { n: 7, v: 0.6, size: 0.6 });
    }
  },

  cups(t, K) {
    // One becomes three. Watch the real one, if you can.
    const A = K.a,
      p = K.pose(A),
      s = A.r / 0.46,
      R = 0.98 * s,
      T0 = 0.42,
      D = 0.36,
      moves = [
        [0, 1],
        [1, 2],
        [0, 2],
        [0, 1],
        [1, 2],
      ],
      T1 = T0 + 0.16 + moves.length * D,
      slot = (i) => at(A, -1.57 + i * 2.094, R);
    const end = T1 + 0.1,
      open = eo(sg(t, T0 - 0.1, T0 + 0.14));
    p.q += 0.16 * ss(sg(t, 0.05, 0.28)) * (1 - sg(t, 0.28, 0.34));
    if (t > T0 - 0.12 && t < end + 0.62) p.a = 0;
    dust(K, A.x, A.y, t - T0 + 0.12, { n: 13, v: 0.9 * s, size: 0.9 * s, c: [0.11, 0.1, 0.14], c2: [0.014, 0.012, 0.02] });
    if (t < T0 - 0.12 || t > end + 0.62) {
      dust(K, A.x, A.y, t - end - 0.6, { n: 7, v: 0.5, size: 0.7, c: [0.11, 0.1, 0.14], c2: [0.014, 0.012, 0.02] });
      return;
    }
    const where = [0, 1, 2],
      pos = [],
      trail = [];
    moves.forEach(([a, b], j) => {
      const u = ss(sg(t, T0 + 0.16 + j * D, T0 + 0.16 + (j + 1) * D));
      if (u >= 1) {
        const q = where.indexOf(a),
          w = where.indexOf(b);
        where[q] = b;
        where[w] = a;
      } else if (u > 0) {
        const sw = (i, f, to, sd) => {
          const P = slot(f),
            Q = slot(to),
            path = along(P, Q, 0.42 * sd);
          pos[i] = on(path, u);
          pos[i].z = sin(u * 3.14) * (sd > 0 ? 0.5 : 0);
          trail.push([path, u]);
        };
        const q = where.indexOf(a),
          w = where.indexOf(b);
        sw(q, a, b, 1);
        sw(w, b, a, -0.55);
      }
    });
    for (const [path, u] of trail)
      K.brush(path, 0.5 * s, u, Math.max(0, u - 0.55), { ...BRUSH, c: [0.06, 0.055, 0.085], c2: [0.01, 0.01, 0.02], lo: 0.8, soft: 0.6, a: 0.85 });
    // Someone who has truly gone leaves three empty pictures, and nothing says which was them.
    const real = K.vanish ? -1 : 2,
      back = ss(sg(t, end, end + 0.55));
    K.over(() =>
      [0, 1, 2]
        .sort((a, b) => (pos[a]?.z ?? 0) - (pos[b]?.z ?? 0))
        .forEach((i) => {
          const q = pos[i] ?? slot(where[i]),
            x0 = mix(A.x, q.x, open),
            y0 = mix(A.y, q.y, open),
            z = q.z ?? 0,
            e = i === real ? 0 : sg(t, end, end + 0.5),
            x = i === real ? mix(x0, A.x, back) : x0,
            y = i === real ? mix(y0, A.y, back) : y0;
          shade(K, x + 0.06 + z * 0.3, y + 0.1 + z * 0.4, A.r * 1.25, 0.7 * (1 - e));
          K.face(A, { x, y: y - z * 0.35, s: 1 + z * 0.22, r: sin(t * 9 + i * 2) * 0.04, a: 1 - e, f2: e * 0.8, f1: e * 0.6 });
          if (e > 0)
            for (let j = 0; j < 4; j++)
              puff(K, x + cos(j * 1.7 + i) * 0.22 * e, y + sin(j * 1.7 + i) * 0.22 * e - e * 0.3, (0.18 + e * 0.3) * s, 0.15 + e * 0.8, {
                i: j + i * 4,
                a: 0.6,
                c: [0.11, 0.1, 0.14],
                c2: [0.014, 0.012, 0.02],
              });
        }),
    );
  },

  beast(t, K) {
    // Their shadow changes first. Then it stands up through them.
    const A = K.a,
      E = K.bs[0] ?? { x: A.x + 2, y: A.y },
      p = K.pose(A),
      s = A.r / 0.46,
      T = 1.02,
      h = hold(t, T, 0.1) - T,
      g = dirOf(A, E),
      home = ss(sg(t, 2.55, 3.05)),
      low = ss(sg(t, 0.1, 0.95)),
      way = cos(g);
    K.dim(0.35 * low * (1 - home));
    // The painting stands on its torn end, so its middle sits above the token; height grows before width.
    const body = (x, y, w, hh, c, c2, a, e = 0) =>
      K.d({ t: 'moves-e', ch: 'r', x, y: y - hh * 0.5, w, h: hh, r: way * 0.1 + sin(t * 3) * 0.025, c, c2, lo: 0.02, soft: 0.16, a, e, f1: h < 0 ? 0.03 : 0.006 });
    if (h <= 0) {
      const k = mix(0.5, 1.25, low) * s;
      K.d({
        t: 'moves-e',
        ch: 'r',
        x: A.x + 0.12,
        y: A.y + k * 0.55,
        w: k * 1.1,
        h: -k * 0.85,
        r: sin(t * 23) * 0.03 * low,
        c: [0, 0, 0],
        lo: 1,
        soft: 0.16,
        a: 0.92 * low,
        f1: 0.03,
      });
      p.r += sin(t * 41) * 0.05 * low;
      p.s *= 1 + 0.1 * low;
      p.dk = 0.35 * low;
      return;
    }
    const lunge = eo(sg(h, 0.1, 0.3)) * 0.5 * (1 - ss(sg(h, 0.75, 1.25))),
      x = A.x + cos(g) * lunge,
      y = A.y + 0.5 * s + sin(g) * lunge,
      rise = eo(sg(h, 0, 0.2)),
      big = (1.55 + 0.14 * Math.exp(-h * 7)) * s * (1 - 0.2 * home);
    p.a = home;
    p.s *= mix(1.25, 1, home);
    K.ripple({ x, y, r: h * 6, w: 0.5, a: 0.11 * Math.exp(-h * 3) });
    crack(K, A.x, A.y, h, { size: 1.1 * s, stay: 1 });
    K.over(() => {
      const aa = 1 - home,
        tall = big * mix(0.45, 1.02, rise),
        wide = big * mix(1.15, 1, rise);
      shade(K, A.x + 0.1, A.y + 0.2, big * 0.95, 0.85 * aa);
      shade(K, A.x + 0.35, A.y + 0.5, big * 0.8, 0.6 * aa);
      body(x + 0.12, y + 0.1, wide * 1.03, tall * 1.02, [0, 0, 0], [0, 0, 0], 0.6 * aa, home * 0.8);
      body(x, y, wide, tall, [0.52, 0.47, 0.41], [0.003, 0.003, 0.004], aa, home * 0.8);
      for (const sd of [-1, 1]) {
        const rr = way * 0.1 + sin(t * 3) * 0.025,
          lx = sd * 0.13 * wide,
          ly = -0.395 * tall,
          q = { x: x + lx * cos(rr) - ly * sin(rr), y: y - tall * 0.5 + lx * sin(rr) + ly * cos(rr) };
        K.d({ k: 2, x: q.x, y: q.y, s: 0.05 * s, c: [1.7, 0.7, 0.12], add: 1, soft: 1.2, a: aa * sg(h, 0.12, 0.2) });
      }
      for (let i = 0; i < 7; i++) {
        const q = ((i + 0.5) / 7) * TAU - Math.PI,
          u = eo(sg(h, 0, 0.7)),
          o = u * mix(0.9, 1.7, rnd(i * 3)) * s;
        K.face(A, {
          x: A.x + cos(q) * o,
          y: A.y + sin(q) * o,
          r: u * mix(-2, 2, rnd(i * 5)),
          s: 1 - 0.3 * u,
          f2: 0.4,
          f1: 0.3 * u,
          f3: i + 1,
          a: 1 - sg(h, 0.3, 0.8),
          e: sg(h, 0.25, 0.9),
        });
      }
      if (K.bs.length)
        for (let j = 0; j < 4; j++) {
          const pts = [],
            o = (j - 1.5) * 0.24;
          for (let i = 0; i <= 9; i++) {
            const u = i / 9 - 0.5;
            pts.push([
              A.x + cos(g) * (1.05 + lunge) + (cos(g + 1) * u * 1.7 - sin(g + 1) * (o + u * u * 0.3)) * s,
              A.y + sin(g) * (1.05 + lunge) + (sin(g + 1) * u * 1.7 + cos(g + 1) * (o + u * u * 0.3)) * s,
            ]);
          }
          smear(K, pts, 0.13 * s, eo(sg(h, 0.22, 0.32)), ss(sg(h, 0.4, 0.65)), { c: [0.8, 0.78, 0.72] });
        }
      dust(K, A.x, A.y, h, { n: 14, v: 1.3 * s, size: 1.1 * s });
      chips(K, A.x, A.y, h, { n: 12, v: 1.1 });
      for (let i = 0; i < 9; i++) {
        const q = (h * 0.8 + rnd(i)) % 1;
        puff(K, x + (rnd(i * 3) - 0.5) * big * 1.1, y - 0.1 + (rnd(i * 5) - 0.5) * 0.25 - q * 0.25, 0.22 + q * 0.25, 0.3 + q * 0.6, {
          i,
          c: [0.035, 0.032, 0.036],
          c2: [0.004, 0.004, 0.005],
          a: 0.8 * aa,
        });
      }
    });
    for (const b of K.bs) jolt(K, b, h - 0.24, dirOf(A, b), 0.22, 4);
  },

  lift(t0, K) {
    // The piece of floor they stand on comes up with them, and goes down without asking.
    const T = 1.78,
      t = hold(t0, T, 0.09),
      A = K.a,
      pa = K.pose(A),
      up = ss(sg(t, 0.35, 1.1)) * (1 - ei(sg(t, 1.56, T))),
      h = t - T;
    pa.z = 0.24 * up;
    pa.r += 0.12 * up;
    K.bs.forEach((b, i) => {
      const s = b.r / 0.46,
        z = 1.5 * up + sin(t * 3 + i) * 0.05 * up,
        p = K.pose(b),
        y = b.y - z * 0.42,
        tilt = sin(t * 1.7 + i) * 0.1 * up,
        gone = sg(t, 2.4, 3),
        size = 1.0 * s,
        br = cl(t / 0.35);
      if (t > 0.1) {
        crack(K, b.x, b.y, t - 0.12, { size: 1.25 * s * (0.5 + 0.5 * br), r: i + 1, stay: 2.1 });
        K.d({
          t: 'moves-d',
          ch: 'g',
          x: b.x,
          y: b.y,
          s: size * 1.03,
          r: i * 2,
          c: [0.004, 0.004, 0.005],
          lo: 1,
          soft: 0.2,
          a: 0.97 * sg(t, 0.2, 0.36) * (1 - gone),
          e: gone,
        });
      }
      shade(K, b.x + z * 0.5, b.y + z * 0.62, size * (1.3 + z * 0.15), 0.85 * sg(up, 0, 0.2));
      if (h < 0 && t > 0.2) {
        light(K, b.x, b.y, 1.9 * s, [0.7, 1, 1.5], 0.9 * up);
        K.d({ k: 2, x: b.x, y: b.y, s: size * 0.8, c: [0.25, 0.5, 0.8], add: 1, soft: 1.3, a: 0.5 * up });
        for (const [dy, c, c2] of [
          [0.26 * up, [0.008, 0.008, 0.01], [0.002, 0.002, 0.003]],
          [0.17 * up, [0.045, 0.044, 0.046], [0.008, 0.008, 0.009]],
          [0.08 * up, [0.09, 0.088, 0.09], [0.012, 0.012, 0.014]],
          [0, [0.34, 0.325, 0.3], [0.008, 0.008, 0.009]],
        ])
          K.d({
            k: dy || !K.floor ? 0 : 8,
            t: 'moves-d',
            ch: 'g',
            x: b.x,
            y: y + dy * s,
            s: size * (1 + z * 0.2),
            r: i * 2 + tilt * 0.6,
            c: dy || !K.floor ? c : [1.9, 1.95, 2.05],
            c2,
            lo: dy || !K.floor ? 0.12 : 0.65,
            soft: 0.2,
            a: sg(t, 0.2, 0.36),
            ...(dy || !K.floor ? {} : { f1: b.x, f2: b.y, f3: size, f4: i * 2 }),
          });
      }
      p.z = z;
      p.r += tilt + sin(t * 31) * 0.03 * sg(up, 0.3, 1);
      K.over(() => {
        for (let j = 0; j < 12; j++) {
          const g = j * 2.4 + t * 0.8,
            r = (0.75 + 0.35 * rnd(j)) * s,
            zz = up * mix(0.3, 2.1, rnd(j * 3)) + sin(t * 2.5 + j) * 0.06 * up;
          if (up < 0.03 || h > 0) break;
          K.d({
            t: 'painted-c',
            ch: 'g',
            rc: cell((j * 5 + 1) % 16, 4),
            x: b.x + cos(g) * r,
            y: b.y + sin(g) * r - zz * 0.42,
            s: mix(0.05, 0.13, rnd(j * 7)) * s,
            r: g * 2 + t,
            c: [0.3, 0.3, 0.31],
            c2: [0.02, 0.02, 0.025],
            lo: 0.2,
            soft: 0.2,
            a: sg(up, 0.03, 0.2),
          });
        }
      });
      if (h > 0) {
        slam(K, b.x, b.y, h, 1.25 * s);
        K.ripple({ x: b.x, y: b.y, r: h * 6, w: 0.5, a: 0.1 * Math.exp(-h * 4) });
        p.q += 0.24 * Math.exp(-h * 9);
        jolt(K, b, h, 1.57, 0.12, 6);
        K.over(() => {
          for (let j = 0; j < 7; j++) {
            const g = j * 0.9 + i,
              u = eo(sg(h, 0, 0.5)),
              zz = sin(sg(h, 0, 0.5) * 3.14) * 0.5;
            K.d({
              t: 'painted-c',
              ch: 'g',
              rc: cell([1, 9, 10, 15, 4, 14, 0][j], 4),
              x: b.x + cos(g) * (0.5 + u * 0.75) * s,
              y: b.y + sin(g) * (0.5 + u * 0.75) * s - zz * 0.5,
              s: 0.24 * s,
              r: g + u * 3,
              c: [0.3, 0.29, 0.27],
              c2: [0.025, 0.024, 0.022],
              lo: 0.2,
              soft: 0.2,
              a: 1 - gone,
            });
          }
        });
      }
    });
  },

  sundial(t, K) {
    // A day goes round them in two seconds, and they are already where they are going.
    const A = K.bs[0] ?? K.a,
      p = K.pose(A),
      s = A.r / 0.46,
      inn = ss(sg(t, 0, 0.35)),
      out = 1 - ss(sg(t, 2.35, 2.9)),
      T = 2,
      u = sg(t, 0.35, T),
      turn = mix(u, u * u * u, 0.55),
      g = -2.1 + turn * TAU * 2,
      R = 1.62 * s,
      h = t - T;
    K.dim(0.45 * inn * out);
    light(K, A.x, A.y, 2.6 * s, [1.5, 1.15, 0.7], 0.8 * inn * out);
    for (let i = 0; i < 12; i++) {
      const q = -2.1 + (i / 12) * TAU,
        past = turn * 2 - i / 12,
        lit = past > 0 ? Math.exp(-(past % 1) * 5) : 0,
        big = i % 3 === 0,
        a = at(A, q, R - (big ? 0.2 : 0.1) * s),
        b = at(A, q, R + 0.1 * s);
      K.brush(
        [
          [a.x, a.y],
          [b.x, b.y],
        ],
        (big ? 0.11 : 0.07) * s,
        eo(sg(t, 0.02 * i, 0.02 * i + 0.2)),
        0,
        { ...BRUSH, c: [0.5 + lit * 0.9, 0.42 + lit * 0.6, 0.27 + lit * 0.2], c2: [0.2, 0.15, 0.09], lo: 0.8, a: out },
      );
    }
    for (const o of [0, 0.08])
      for (const q of [0, 2.094, 4.189])
        K.brush(arc(A, R + 0.16 * s + o, q, q + 3.1, 26, 0.02), 0.055 * s, inn, 0, {
          ...BRUSH,
          c: [0.45, 0.38, 0.25],
          c2: [0.15, 0.11, 0.07],
          lo: 0.8,
          a: out * (o ? 0.5 : 0.9),
        });
    for (let j = 6; j >= 0; j--) {
      const gg = g - j * 0.06 * (1 + sin(u * 3.14) * 2.4),
        e = at(A, gg, R * 0.62);
      K.d({ k: 2, x: e.x, y: e.y, w: R * 0.62, h: A.r * (0.95 - j * 0.03), r: gg, c: [0, 0, 0], soft: 0.35, a: (0.95 - j * 0.13) * inn * out });
    }
    K.over(() => {
      if (u > 0.25 && h < 0)
        for (let j = 1; j < 5; j++) {
          const back = (1 - sg(t, 0.8, T)) * j,
            q = at(A, K.way ?? 0, back * 0.74 * s);
          K.face(A, { x: q.x, y: q.y + sin(j + t * 8) * 0.02, a: (0.85 - j * 0.12) * sg(t, 0.8, 1.05), f2: 0.5, f1: 0.1 * j });
        }
      if (h > 0) {
        K.brush(arc(A, A.r + 0.1 + eo(sg(h, 0, 0.3)) * 0.3, 0, TAU), 0.09, 1, 0, { ...BRUSH, c: [1.3, 1, 0.55], a: 1 - sg(h, 0.05, 0.4) });
        flash(K, A.x, A.y, h, 0.5, [1.5, 1.2, 0.7]);
      }
      for (let i = 0; i < 16; i++) {
        const q = i * 2.4 + g * 0.5,
          r = R * (0.35 + 0.65 * rnd(i)),
          z = (t * 0.5 + rnd(i * 3)) % 1;
        K.d({ k: 2, x: A.x + cos(q) * r, y: A.y + sin(q) * r - z * 0.3, s: 0.03, c: [1.3, 1, 0.6], add: 1, soft: 1, a: inn * out * sin(z * 3.14) * 0.8 });
      }
    });
    if (h > 0) {
      p.q += 0.15 * Math.exp(-h * 9) * sin(h * 24 + 1);
      p.s *= 1 + 0.12 * Math.exp(-h * 7);
      K.ripple({ x: A.x, y: A.y, r: h * 5, w: 0.5, a: 0.07 * Math.exp(-h * 4) });
    } else {
      p.s *= 1 - 0.04 * inn;
      p.r += sin(t * 2) * 0.03;
    }
  },

  drain(t, K) {
    // Veins crawl out, take hold, and pull back full.
    const A = K.a,
      pa = K.pose(A),
      fade = 1 - ss(sg(t, 2.2, 2.75));
    let got = 0;
    K.bs.slice(0, 4).forEach((b, j) => {
      const s = b.r / 0.46,
        p = K.pose(b),
        T = 0.7,
        pull = sg(t, T, 2.1),
        g = dirOf(b, A),
        from = at(A, dirOf(A, b), A.r * 0.8),
        grip = eo(sg(t, T - 0.15, T + 0.15));
      K.d({
        t: 'marks-a',
        ch: 'r',
        x: b.x,
        y: b.y,
        s: 1.15 * s * grip,
        r: j + t * 0.1,
        c: [0.17, 0.01, 0.012],
        c2: [0.02, 0.002, 0.003],
        lo: 0.4,
        soft: 0.35,
        a: 0.95 * fade,
        e: 1 - fade,
      });
      K.over(() => {
        for (let i = 0; i < 5; i++) {
          const to = at(b, g + (i - 2) * 0.55, b.r * 0.75),
            way = along(from, to, (i - 2) * 0.13 + 0.03).map(([x, y], n) => {
              const w = sin(n * 1.7 + i * 3 + t * 6) * 0.035 * (1 - 0.5 * pull);
              return [x + w, y - w];
            }),
            k = ei(sg(t, 0.05 + i * 0.05, T)) * 1,
            w = 0.085 - Math.abs(i - 2) * 0.012,
            let_ = sg(t, 2, 2.5);
          K.brush(way, w * 2.1, k, 0, { ...BRUSH, c: [0.02, 0.002, 0.003], c2: [0.01, 0, 0], lo: 1, a: 0.8 * fade, e: let_ });
          K.brush(way, w, k, 0, { ...BRUSH, c: [0.17, 0.012, 0.014], c2: [0.04, 0.003, 0.004], lo: 0.7, a: fade, e: let_ });
          for (let n = 0; n < 4; n++) {
            const u = (t - T - n * 0.32 - i * 0.07) / 0.55;
            if (u <= 0 || u >= 1 || t > 2.3) continue;
            const q = on(way, 1 - ss(u)),
              z = (0.05 + 0.03 * sin(u * 3.14)) * s;
            K.d({ k: 2, x: q.x, y: q.y, w: z * 1.9, h: z * 1.15, r: q.r, c: [0.13, 0.007, 0.007], soft: 0.3 });
            K.d({ k: 2, x: q.x - 0.015, y: q.y - 0.02, w: z * 0.7, h: z * 0.35, r: q.r, c: [0.5, 0.22, 0.18], soft: 1, a: 0.5 });
          }
        }
      });
      const q = ss(pull) * fade;
      p.dk = 0.55 * q;
      p.s *= 1 - 0.1 * q;
      p.r += sin(t * 33) * 0.035 * grip * fade * (1 - pull * 0.5);
      p.x += cos(g) * 0.12 * grip * fade;
      p.y += sin(g) * 0.12 * grip * fade;
      for (let n = 0; n < 4; n++) got += Math.exp(-(((t - T - n * 0.32 - 0.6) / 0.09) ** 2));
    });
    pa.s *= 1 + 0.05 * sg(t, 0.9, 2) * fade + 0.05 * Math.min(1, got);
    light(K, A.x, A.y, 1.9, [1.9, 0.35, 0.25], (0.25 * sg(t, 1, 2) + 0.4 * Math.min(1, got)) * fade);
  },

  acid(t0, K) {
    // It doesn't burst. It lands, it spreads, and it keeps eating.
    const A = K.a,
      T = 0.56,
      t = hold(t0, T, 0.05),
      C = [0.27, 0.285, 0.055],
      C2 = [0.02, 0.028, 0.004],
      pa = K.pose(A),
      g0 = dirOf(A, K.bs[0]);
    pa.q += 0.12 * sin(sg(t, 0, 0.2) * 3.14);
    pa.x -= cos(g0) * 0.1 * sin(sg(t, 0, 0.25) * 3.14);
    pa.y -= sin(g0) * 0.1 * sin(sg(t, 0, 0.25) * 3.14);
    K.bs.forEach((b, j) => {
      const s = b.r / 0.46,
        g = dirOf(A, b),
        h = t - T - j * 0.07,
        u = sg(t, 0.14, T + j * 0.07),
        a = at(A, g, A.r),
        x = mix(a.x, b.x, u),
        y = mix(a.y, b.y, u),
        z = sin(u * 3.14) * 1.1,
        end = sg(t, 2.3, 2.95);
      if (u > 0 && h <= 0) {
        shade(K, x + z * 0.2, y + z * 0.3, 0.3 * s, 0.6);
        K.over(() => {
          for (let i = 5; i >= 0; i--) {
            const v = Math.max(0, u - i * 0.055),
              zz = sin(v * 3.14) * 1.1,
              q = 0.25 * s * (1 - i * 0.14);
            K.d({
              t: 'moves-b',
              ch: 'r',
              x: mix(a.x, b.x, v),
              y: mix(a.y, b.y, v) - zz * 0.55,
              w: q * 1.25,
              h: q * 0.9,
              r: g + i + t * 3,
              c: C,
              c2: C2,
              lo: 0.15,
              soft: 0.3,
              f1: 0.05,
            });
          }
        });
        return;
      }
      if (h <= 0) return;
      const k = eo(sg(h, 0, 0.4)),
        o = { t: 'moves-b', ch: 'r', r: j * 2 + 1, f1: 0.03 + 0.02 * sin(h * 5) };
      K.d({ ...o, x: b.x + 0.03, y: b.y + 0.06, s: 1.3 * s * k, c: [0.003, 0.004, 0.001], c2: [0.002, 0.003, 0.001], lo: 1, soft: 0.12, a: 0.85, e: end });
      K.d({ ...o, x: b.x, y: b.y, s: 1.25 * s * k, c: [0.26, 0.28, 0.045], c2: [0.012, 0.018, 0.003], lo: 0.06, soft: 0.3, a: 0.95, e: end });
      for (let i = 0; i < 9; i++) {
        const q = i * 2.4 + j,
          r = mix(0.55, 1.15, rnd(i * 3 + j)) * s,
          v = sg(h, 0.15 + rnd(i) * 0.6, 1.5 + rnd(i) * 0.5);
        K.d({
          t: 'area-a',
          ch: 'g',
          x: b.x + cos(q) * r,
          y: b.y + sin(q) * r,
          s: 0.2 * s * v * mix(0.6, 1.3, rnd(i * 7)),
          r: i,
          c: [0.001, 0.0015, 0.001],
          lo: 1,
          soft: 0.2,
          a: 1,
          e: end,
        });
      }
      const p = K.pose(b),
        ache = ss(sg(h, 0.1, 0.4)) * (1 - ss(sg(h, 1.3, 1.9)));
      jolt(K, b, h, g, 0.2);
      p.r += sin(t * 46) * 0.035 * ache;
      p.dk = 0.25 * ache;
      p.q += sin(t * 9) * 0.025 * ache;
      K.over(() => {
        for (let i = 0; i < 16; i++) {
          const q = i * 2.4 + rnd(i) * 0.8,
            v = sg(h, 0, mix(0.25, 0.6, rnd(i))),
            r = (0.3 + eo(v) * mix(0.5, 1.7, rnd(i * 3))) * s,
            zz = sin(v * 3.14) * mix(0.2, 0.8, rnd(i * 5)),
            w = mix(0.05, 0.17, rnd(i * 7) ** 2) * s,
            dry = sg(h, 0.9 + rnd(i) * 0.5, 1.9),
            x = b.x + cos(q) * r,
            y = b.y + sin(q) * r;
          shade(K, x + 0.02 + zz * 0.2, y + 0.04 + zz * 0.2, w * 1.5, 0.5 * (1 - dry));
          K.d({ t: 'moves-b', ch: 'r', x, y: y - zz * 0.5, w: w * (1.9 - v * 0.7), h: w, r: q, c: C, c2: C2, lo: 0.15, soft: 0.3, e: dry });
        }
        K.d({
          t: 'moves-b',
          ch: 'r',
          x: b.x,
          y: b.y,
          s: b.r * mix(0.5, 0.92, sg(h, 0, 0.5)),
          r: j + 4,
          c: C,
          c2: C2,
          lo: 0.1,
          soft: 0.35,
          f1: 0.03,
          a: 0.9,
          e: mix(0, 1, sg(h, 0.5, 1.7)),
        });
        for (let i = 0; i < 10; i++) {
          const c = h * 1.5 + rnd(i * 3.1) * 5,
            n = Math.floor(c),
            v = c - n,
            q = rnd(n * 1.7 + i) * TAU,
            r = Math.sqrt(rnd(n * 2.3 + i)) * 0.95 * s,
            x1 = b.x + cos(q) * r,
            y1 = b.y + sin(q) * r,
            a1 = ss(sg(h, 0.15, 0.4)) * (1 - end);
          if (v < 0.55) K.d({ k: 4, x: x1, y: y1, s: (0.05 + 0.1 * eo(v / 0.55)) * s, c: [0.27, 0.29, 0.11], f1: 0.74, f2: 0.2, f3: -1, a: 0.9 * a1 });
          else
            puff(K, x1, y1 - (v - 0.55) * 1.3, (0.12 + (v - 0.55) * 0.5) * s, 0.25 + (v - 0.55) * 1.5, {
              i,
              c: [0.2, 0.215, 0.12],
              c2: [0.045, 0.05, 0.025],
              a: 0.6 * a1,
            });
        }
      });
    });
  },

  blight(t, K) {
    // A low breath, and then it grows on them.
    const A = K.a,
      pa = K.pose(A),
      end = ss(sg(t, 2.6, 3.2)),
      c = [0.15, 0.165, 0.085],
      c2 = [0.014, 0.018, 0.009];
    pa.s *= 1 + 0.09 * ss(sg(t, 0, 0.35)) * (1 - ss(sg(t, 0.4, 0.8)));
    pa.q += 0.06 * sin(sg(t, 0.35, 0.7) * 3.14);
    const M = mid(K.bs, A),
      g = dirOf(A, M),
      L = dist(A, M) + 0.9;
    K.bs.forEach((b, j) => {
      const s = b.r / 0.46,
        h = t - 0.45 - dist(A, b) * 0.13,
        k = eo(sg(h, 0, 1.5)),
        p = K.pose(b);
      if (h <= 0) return;
      K.d({ t: 'moves-c', ch: 'b', x: b.x + 0.03, y: b.y + 0.05, s: 1.45 * s * k, r: j * 1.9, c: [0, 0, 0], lo: 1, soft: 0.3, a: 0.7, e: 1 - k + end });
      K.d({
        t: 'moves-c',
        ch: 'b',
        x: b.x,
        y: b.y,
        s: 1.45 * s * k,
        r: j * 1.9,
        c: [0.36, 0.38, 0.24],
        c2: [0.03, 0.038, 0.018],
        lo: 0.15,
        soft: 0.35,
        e: (1 - k) * 0.8 + end,
      });
      const sick = ss(sg(h, 0.4, 1.1)) * (1 - end);
      p.dk = 0.38 * sick;
      p.r += sin(h * 7) * 0.1 * sick * Math.exp(-((h * 1.1) % 1) * 2);
      p.q += 0.05 * Math.exp(-((h * 1.1) % 1) * 7) * sick;
      K.over(() => {
        K.d({
          t: 'moves-c',
          ch: 'b',
          rc: [0.12, 0.12, 0.88, 0.88],
          x: b.x,
          y: b.y,
          s: b.r * 0.98 * sg(h, 0.4, 1.5),
          r: j + 2,
          c: [0.42, 0.44, 0.27],
          c2: [0.05, 0.06, 0.03],
          lo: 0.2,
          soft: 0.4,
          a: 0.8,
          e: (1 - sg(h, 0.4, 1.6)) * 0.7 + end,
        });
        for (let i = 0; i < 9; i++) {
          const q = i * 2.4 + j,
            r = Math.sqrt(rnd(i * 3 + j)) * b.r * 0.85,
            v = sg(h, 0.8 + rnd(i) * 0.7, 1.05 + rnd(i) * 0.7),
            pop = sg(h, 1.5 + rnd(i * 5) * 0.5, 1.6 + rnd(i * 5) * 0.5),
            x = b.x + cos(q) * r,
            y = b.y + sin(q) * r;
          if (v > 0 && pop < 1) {
            shade(K, x + 0.02, y + 0.03, 0.1 * s * v, 0.7);
            K.d({ k: 2, x, y, s: 0.075 * s * (v + pop * 0.5), c: [0.4, 0.37, 0.2], soft: 0.35, a: 1 - pop });
            K.d({ k: 2, x: x - 0.015, y: y - 0.02, s: 0.03 * s * v, c: [0.9, 0.85, 0.55], soft: 0.8, add: 0.6, a: 0.8 * (1 - pop) });
          } else if (pop >= 1)
            puff(K, x + cos(q) * (h - 1.5) * 0.2, y - (h - 1.5) * 0.45, 0.17 * s, 0.15 + sg(h, 1.5, 2.6) * 0.8, {
              i,
              c: [0.3, 0.29, 0.15],
              c2: [0.06, 0.06, 0.03],
              a: 0.75,
            });
        }
      });
    });
    K.over(() => {
      for (let i = 0; i < 26; i++) {
        const u = (t - 0.32 - (i % 9) * 0.045) / mix(1.1, 1.7, rnd(i));
        if (u <= 0 || u >= 1) continue;
        const q = g + (rnd(i * 3) - 0.5) * 0.95,
          r = A.r * 0.6 + eo(u) * L * mix(0.4, 1.05, rnd(i * 7));
        puff(K, A.x + cos(q) * r, A.y + sin(q) * r + sin(u * 6 + i) * 0.05, 0.18 + 0.55 * eo(u), 0.08 + u * 0.85, { i, c, c2, r: i, a: 0.85 });
      }
    });
  },

  maw(t0, K) {
    // The floor was a mouth.
    const B = K.bs[0],
      s = B.r / 0.46,
      T = 1.16,
      t = hold(t0, T, 0.08),
      h = t - T,
      p = K.pose(B),
      open = eo(sg(t, 0.22, 0.62)),
      fall = ei(sg(t, 0.5, T)),
      shut = eo(sg(h, 0, 0.09)),
      bye = ss(sg(t, 2.05, 2.5)),
      R = 1.5 * s;
    crack(K, B.x, B.y, t - 0.05, { size: 1.3 * s, stay: 1.8 });
    K.ripple({ x: B.x, y: B.y, r: 0.9 * s, w: 0.6, a: -0.05 * sin(sg(t, 0.1, 1.1) * 3.14) });
    // The edge is broken floor: slabs of the map itself, tipped back as the mouth opens and lying over its rim.
    const rim = (o) => {
      for (let i = 0; i < 17; i++) {
        const q = (i / 17) * TAU + (rnd(i * 3) - 0.5) * 0.22,
          big = mix(0.34, 0.56, rnd(i * 5)) * s,
          r = R * mix(0.45, 0.84 + rnd(i * 7) * 0.12, o),
          x = B.x + cos(q) * r,
          y = B.y + sin(q) * r,
          at0 = { x: B.x + cos(q) * R * 0.95, y: B.y + sin(q) * R * 0.95 },
          sh = { t: 'painted-c', ch: 'g', rc: cell([1, 9, 10, 15, 4, 14, 0][i % 7], 4), w: big * mix(1, 0.74, o), h: big, r: q };
        K.d({ ...sh, x: x - cos(q) * 0.1 + 0.03, y: y - sin(q) * 0.1 + 0.09, c: [0, 0, 0], lo: 1, soft: 0.2, a: sg(o, 0, 0.15) });
        K.d({
          ...sh,
          k: K.floor ? 8 : 0,
          x,
          y,
          c: K.floor ? [2, 2, 2.05] : [0.2, 0.2, 0.2],
          c2: [0.01, 0.009, 0.009],
          lo: 0.4,
          soft: 0.2,
          a: sg(o, 0, 0.15),
          f1: at0.x,
          f2: at0.y,
          f3: big,
          f4: q,
        });
      }
    };
    if (open > 0 && h < 0.14) {
      K.d({ k: 2, x: B.x, y: B.y, s: R * 1.35 * open, c: [0, 0, 0], soft: 0.5, a: 0.8 });
      K.d({
        t: 'moves-c',
        ch: 'g',
        x: B.x,
        y: B.y,
        s: R * 0.9 * open * (1 + 0.03 * sin(t * 17)),
        r: t * 0.5,
        c: [0.105, 0.043, 0.036],
        c2: [0.002, 0.001, 0.001],
        lo: 0.02,
        soft: 0.2,
      });
      K.d({ k: 2, x: B.x, y: B.y, s: R * 0.62 * open, c: [0, 0, 0], soft: 0.7, a: 0.8 });
      rim(open);
    }
    for (let i = 0; i < 10; i++) {
      const u = sg(t, 0.3 + rnd(i) * 0.4, T),
        q = i * 2.4,
        r = mix(1.5, 0.2, ei(u)) * s;
      if (u > 0 && u < 1)
        K.d({
          t: 'painted-c',
          ch: 'g',
          rc: cell([1, 9, 10, 15][i % 4], 4),
          x: B.x + cos(q + u) * r,
          y: B.y + sin(q + u) * r,
          s: 0.13 * s * (1 - u * 0.6),
          r: q + u * 7,
          c: [0.27, 0.26, 0.23],
          c2: [0.02, 0.02, 0.02],
          lo: 0.2,
          soft: 0.2,
        });
    }
    if (h <= 0) {
      p.s *= 1 - 0.62 * fall;
      p.r += fall * 2.4 + sin(t * 38) * 0.05 * open;
      p.dk = 0.8 * fall;
      p.x += sin(t * 29) * 0.03 * open;
    } else if (t < 2.1) p.a = 0;
    else {
      const u = sg(t, 2.1, 2.4);
      p.z = sin(u * 3.14) * 1;
      p.r += (1 - u) * -3;
      p.s *= mix(0.5, 1, eo(u));
      p.dk = 0.5 * (1 - sg(t, 2.4, 2.9));
    }
    K.over(() => {
      const cls = t < T ? ei(sg(t, 0.92, T)) : 1,
        out = 1 - ss(sg(t, 1.95, 2.2));
      if (cls > 0 && out > 0) {
        const chew = h > 0.25 ? Math.abs(sin((h - 0.25) * 11)) * 0.1 * (1 - sg(h, 0.7, 0.8)) : 0;
        if (h > -0.02) {
          K.d({ k: 2, x: B.x, y: B.y, s: R * 0.95, c: [0.05, 0.016, 0.013], soft: 0.3, a: out });
          K.d({
            t: 'moves-c',
            ch: 'g',
            x: B.x,
            y: B.y,
            s: R * (1.02 + chew),
            r: 0.6,
            c: [0.3, 0.14, 0.115],
            c2: [0.02, 0.006, 0.005],
            lo: 0.1,
            soft: 0.2,
            a: 0.55 * out,
            e: 0.12,
          });
        }
        for (let i = 0; i < 15; i++) {
          const q = (i / 15) * TAU + (rnd(i) - 0.5) * 0.2,
            len = mix(0.5, 0.74, rnd(i * 3)) * s * mix(0.45, 1, cls),
            r = mix(R * 0.98, R * 0.46 + rnd(i * 5) * 0.12, cls) + chew * 1.5;
          K.d({
            t: 'moves-d',
            ch: 'b',
            rc: cell(12 + (i % 4), 4),
            x: B.x + cos(q) * r + 0.03,
            y: B.y + sin(q) * r + 0.05,
            w: len * 0.8,
            h: len,
            r: q - 1.5708,
            c: [0, 0, 0],
            lo: 1,
            soft: 0.25,
            a: 0.6 * cls * out,
          });
          K.d({
            t: 'moves-d',
            ch: 'b',
            rc: cell(12 + (i % 4), 4),
            x: B.x + cos(q) * r,
            y: B.y + sin(q) * r,
            w: len * 0.8,
            h: len,
            r: q - 1.5708,
            c: [0.62, 0.56, 0.42],
            c2: [0.05, 0.025, 0.018],
            lo: 0.1,
            soft: 0.25,
            a: sg(cls, 0, 0.3) * out,
          });
        }
      }
      if (h > 0) {
        flash(K, B.x, B.y, h, 0.5);
        dust(K, B.x, B.y, h, { n: 13, v: 1.5 * s, size: 1.1 * s });
        chips(K, B.x, B.y, h, { n: 10, v: 1.3 });
      }
      const w = t - 2.08;
      if (w > 0) {
        for (let i = 0; i < 12; i++) {
          const q = i * 2.4,
            v = sg(w, 0, mix(0.3, 0.5, rnd(i))),
            r = eo(v) * mix(0.7, 1.6, rnd(i * 3)) * s;
          K.d({ k: 2, x: B.x + cos(q) * r, y: B.y + sin(q) * r - sin(v * 3.14) * 0.3, w: 0.13, h: 0.08, r: q, c: [0.3, 0.3, 0.2], soft: 0.4, a: 1 - sg(w, 0.5, 0.9) });
        }
        dust(K, B.x, B.y, w, { n: 9, v: 1, size: 0.9 });
      }
    });
    if (t > 2.08)
      K.d({
        t: 'moves-b',
        ch: 'r',
        x: B.x,
        y: B.y,
        s: 1.1 * s * eo(sg(t, 2.08, 2.35)),
        r: 2,
        c: [0.2, 0.2, 0.13],
        c2: [0.01, 0.01, 0.007],
        lo: 0.1,
        soft: 0.3,
        a: 0.85,
        e: sg(t, 2.6, 3.1),
      });
    if (h > 0) K.ripple({ x: B.x, y: B.y, r: h * 5, w: 0.5, a: 0.12 * Math.exp(-h * 4) + 0.03 * sin(h * 22) * (1 - sg(h, 0.7, 0.9)) });
  },

  swarm(t, K) {
    // One animal is nothing. This is not one animal.
    const A = K.a,
      kind = K.kind ?? 'rats',
      bs = K.bs,
      fly = kind !== 'rats',
      n = Math.round((kind === 'flies' ? 46 : kind === 'rats' ? 20 : 5) * Math.min(3, 1 + bs.length * 0.5)),
      pa = K.pose(A);
    pa.q += 0.1 * sin(sg(t, 0, 0.35) * 3.14);
    const size = { bats: 0.56, rats: 0.25, flies: 0.1 }[kind],
      spin = { bats: 2.6, rats: 3.4, flies: 7 }[kind];
    const where = (i, T) => {
      const b = bs[i % bs.length],
        t0 = 0.12 + rnd(i) * 0.55,
        far = dist(A, b),
        dur = mix(0.55, 0.95, rnd(i * 3)) * (0.7 + far * 0.09),
        u = sg(T, t0, t0 + dur),
        g = dirOf(A, b),
        sd = (rnd(i * 5) - 0.5) * 2,
        a = at(A, rnd(i * 7) * TAU, A.r * rnd(i * 9));
      const dir = kind === 'bats' || i % 2 ? 1 : -1,
        q0 = kind === 'bats' ? g + 3.14 + Math.floor(i / bs.length) * 2.4 : g + 3.14 + sd * 0.9,
        w = T - t0 - dur,
        q = q0 + dir * Math.max(0, w) * spin * mix(0.7, 1.3, rnd(i * 2)),
        r =
          kind === 'bats'
            ? b.r * (1.2 + 2.6 * ((Math.floor(i / bs.length) * 0.382) % 1))
            : b.r * (kind === 'rats' ? 0.5 : 0.25) + Math.sqrt(rnd(i * 13.7)) * b.r * (kind === 'flies' ? 1.8 : 2.7) + sin(w * 7 + i) * 0.1,
        c = at(b, q, r),
        k = ss(u);
      let x = mix(a.x, c.x, k) - sin(g) * sin(k * 3.14) * sd * (fly ? 1 : 0.55),
        y = mix(a.y, c.y, k) + cos(g) * sin(k * 3.14) * sd * (fly ? 1 : 0.55);
      x += sin(T * 11 + i * 4) * 0.045;
      y += cos(T * 9 + i * 6) * 0.045;
      const go = ei(sg(T, 2.35 + rnd(i * 4) * 0.3, 3.45)) * 6;
      x += cos(q + dir * 0.9) * go;
      y += sin(q + dir * 0.9) * go;
      return { x, y, u: T - t0, z: fly ? 0.5 + 0.5 * rnd(i * 6) : 0 };
    };
    bs.forEach((b, j) => {
      const on_ = ss(sg(t, 1, 1.4)) * (1 - ss(sg(t, 2.3, 2.7))),
        p = K.pose(b);
      p.dk = 0.55 * on_;
      p.x += sin(t * 27 + j) * 0.05 * on_;
      p.y += cos(t * 23 + j) * 0.05 * on_;
      p.r += sin(t * 19 + j) * 0.09 * on_;
      shade(K, b.x, b.y, (1.6 * b.r) / 0.46, 0.75 * on_);
    });
    const all = () => {
      for (let i = 0; i < n; i++) {
        const q = where(i, t);
        if (q.u <= 0) continue;
        const w = where(i, t + 0.03),
          g = Math.atan2(w.y - q.y, w.x - q.x) + 1.5708,
          a = sg(q.u, 0, 0.12) * (1 - sg(t, 3.1, 3.5)),
          s = size * mix(0.75, 1.25, rnd(i * 8)),
          cellOf = kind === 'bats' ? [0, 1, 3, 1][Math.floor(t * 15 + i * 1.3) % 4] : kind === 'rats' ? 4 + (Math.floor(t * 9 + i) % 4) : 8 + (i % 7 === 0 ? 1 : 0),
          rc = cell(cellOf, 4);
        if (kind === 'bats') {
          const beat = 0.5 + 0.5 * sin(t * 19 + i * 2.1),
            w2 = s * mix(1, 0.66, beat ** 2),
            h2 = s * mix(1, 0.92, beat),
            o = { t: 'moves-e', ch: 'g', w: w2, h: h2, r: g + sin(t * 5 + i) * 0.12, lo: 0.02, soft: 0.14 };
          K.d({ ...o, x: q.x + 0.12 + q.z * 0.25, y: q.y + 0.16 + q.z * 0.34, c: [0, 0, 0], a: 0.5 * a });
          K.d({ ...o, x: q.x, y: q.y - q.z * 0.2, c: [0.62, 0.55, 0.5], c2: [0.003, 0.003, 0.004], a });
          continue;
        }
        K.d({ t: 'moves-d', ch: 'b', rc, x: q.x + 0.05 + q.z * 0.22, y: q.y + 0.07 + q.z * 0.3, s, r: g, c: [0, 0, 0], lo: 1, soft: 0.4, a: 0.55 * a });
        K.d({
          t: 'moves-d',
          ch: 'b',
          rc,
          x: q.x,
          y: q.y - q.z * 0.2,
          s,
          r: g,
          c: { bats: [0.25, 0.2, 0.185], rats: [0.42, 0.33, 0.25], flies: [0.17, 0.18, 0.19] }[kind],
          c2: [0.006, 0.005, 0.006],
          lo: 0.05,
          soft: 0.13,
          a,
        });
      }
    };
    K.over(all);
    if (!fly) bs.forEach((b, j) => dust(K, b.x, b.y, t - 1.1 - j * 0.1, { n: 8, v: 0.7, size: 0.8 }));
    dust(K, A.x, A.y, t - 0.1, { n: 8, v: 0.7, size: 0.7, c: [0.05, 0.045, 0.05], c2: [0.008, 0.008, 0.01] });
  },

  gale(t, K) {
    // The air itself takes a swing at the room.
    const A = K.a,
      bs = K.bs,
      M = mid(bs, { x: A.x + 2, y: A.y }),
      g = dirOf(A, M),
      L = Math.max(3, ...bs.map((b) => dist(A, b))) + 2,
      T = 0.38,
      pa = K.pose(A),
      V = 9,
      h = t - T,
      half = cl(Math.max(0.35, ...bs.map((b) => Math.abs(Math.atan2(sin(dirOf(A, b) - g), cos(dirOf(A, b) - g))) + 0.2)), 0.35, 1.2);
    pa.x -= cos(g) * 0.16 * ss(sg(t, 0, 0.28)) * (1 - sg(t, 0.28, T));
    pa.y -= sin(g) * 0.16 * ss(sg(t, 0, 0.28)) * (1 - sg(t, 0.28, T));
    if (h > 0) {
      pa.x += cos(g) * 0.2 * Math.exp(-h * 3);
      pa.y += sin(g) * 0.2 * Math.exp(-h * 3);
    }
    if (h <= 0) {
      for (let i = 0; i < 12; i++) {
        const u = (t / T + rnd(i)) % 1,
          q = g + 3.14 + (rnd(i * 3) - 0.5) * 2.4,
          r = 1.8 * (1 - ei(u)) + A.r;
        puff(K, A.x + cos(q) * r, A.y + sin(q) * r, 0.18, 0.4, { i, a: 0.5 });
      }
      return;
    }
    const front = A.r + h * V;
    K.ripple({ x: A.x, y: A.y, r: front, w: 0.7, a: 0.1 * Math.exp(-h * 2.4) });
    bs.forEach((b, i) => {
      const d = dist(A, b),
        w = h - (d - A.r) / V,
        q = dirOf(A, b),
        heavy = b.r / 0.46,
        far = 0.95 / heavy;
      if (w <= 0) return;
      const p = K.pose(b),
        k = eo(sg(w, 0, 0.5 + 0.1 * i)) * (1 - ss(sg(t, 1.75, 2.3)));
      p.x += cos(q) * far * k;
      p.y += sin(q) * far * k;
      p.r += (i % 2 ? 1 : -1) * 0.35 * sin(Math.min(3.14, w * 6)) + sin(w * 30) * 0.05 * Math.exp(-w * 4);
      p.q += 0.08 * Math.exp(-w * 6);
      for (const sd of [-1, 1]) {
        const o = sd * b.r * 0.45,
          x0 = b.x - sin(q) * o,
          y0 = b.y + cos(q) * o;
        K.brush(
          [
            [x0, y0],
            [x0 + cos(q) * far * 0.5 - sin(q) * 0.03 * sd, y0 + sin(q) * far * 0.5],
            [x0 + cos(q) * far, y0 + sin(q) * far],
          ],
          0.2 * heavy,
          eo(sg(w, 0, 0.5)),
          0,
          { ...BRUSH, c: [0.01, 0.009, 0.008], c2: [0.01, 0.009, 0.008], lo: 1, a: 0.85, e: sg(t, 1.7, 2.4) },
        );
      }
      K.over(() => dust(K, b.x + cos(q) * far * k, b.y + sin(q) * far * k, w, { n: 8, v: 1.1, size: 0.8, dir: q, arc: 1.5, s: i }));
    });
    K.over(() => {
      for (let i = 0; i < 30; i++) {
        const q = g + ((i + 0.5) / 30 - 0.5) * 2 * half * 1.15 + (rnd(i) - 0.5) * 0.1,
          d = h - rnd(i * 3) * 0.22,
          f = d * V * mix(0.8, 1.1, rnd(i * 7));
        if (d <= 0 || f > L * 1.5) continue;
        const len = mix(2.2, 4.4, rnd(i * 5)),
          r0 = A.r + Math.max(0, f - len),
          r1 = A.r + f,
          pts = [];
        for (let n = 0; n <= 8; n++) {
          const r = mix(r0, r1, n / 8),
            z = q + sin(r * 1.1 + i) * 0.045;
          pts.push([A.x + cos(z) * r, A.y + sin(z) * r]);
        }
        K.brush(pts, mix(0.05, 0.3, rnd(i * 11) ** 3), 1, 0, {
          ...BRUSH,
          c: [0.44, 0.44, 0.41],
          c2: [0.16, 0.16, 0.15],
          lo: 0.6,
          soft: 0.9,
          a: 0.5 * (1 - sg(f, L * 0.7, L * 1.5)),
          e: 0.1,
        });
      }
      for (let i = 0; i < 30; i++) {
        const q = g + (rnd(i * 2) - 0.5) * 2 * half,
          d = h - rnd(i * 9) * 0.35,
          r = A.r + d * V * mix(0.35, 0.8, rnd(i * 4));
        if (d <= 0 || r > L * 1.2) continue;
        K.d({
          t: 'painted-c',
          ch: 'g',
          rc: cell([3, 12, 7, 1][i % 4], 4),
          x: A.x + cos(q) * r,
          y: A.y + sin(q) * r + sin(d * 20 + i) * 0.06,
          s: 0.05 + 0.05 * rnd(i),
          r: d * 20 + i,
          c: [0.2, 0.16, 0.11],
          c2: [0.03, 0.022, 0.015],
          lo: 0.4,
          soft: 0.2,
          a: 1 - sg(r, L * 0.8, L * 1.2),
        });
      }
      for (let i = 0; i < 9; i++) {
        const q = g + ((i + 0.5) / 9 - 0.5) * 2 * half,
          r = Math.min(front, L) - rnd(i) * 0.4;
        if (h < 0.6) puff(K, A.x + cos(q) * r, A.y + sin(q) * r, 0.35 + h * 0.5, 0.2 + h * 1.2, { i, a: 0.7 });
      }
    });
  },

  sun1(t, K) {
    // Act one. Light stops coming from where it should.
    const A = K.a,
      s = A.r / 0.93,
      C = K.sun ?? [1.7, 0.62, 0.18],
      inn = ss(sg(t, 0.1, 1)),
      out = 1 - ss(sg(t, 2.9, 3.5)),
      T = 1.25,
      h = t - T,
      R = (3 * eo(sg(t, 0.15, 1.15)) + 0.2 * Math.exp(-Math.max(0, h) * 5) * (h > 0 ? 1 : 0)) * s,
      p = K.pose(A);
    K.dim(0.62 * inn * out);
    light(
      K,
      A.x,
      A.y,
      7.5,
      C.map((c) => c * 2.2),
      1 * inn * out,
    );
    for (const b of K.all ?? K.bs)
      light(
        K,
        b.x + cos(dirOf(A, b)) * 0.6,
        b.y + sin(dirOf(A, b)) * 0.6,
        2.4,
        C.map((c) => c * 1.1),
        0.8 * inn * out,
      );
    for (const b of K.all ?? K.bs) {
      const q = dirOf(A, b),
        d = dist(A, b),
        L = (1.5 + d * 0.36) * inn * out;
      {
        const e = at(b, q, L * 0.5 + b.r * 0.3);
        K.d({ k: 2, x: e.x, y: e.y, w: L * 0.5 + b.r, h: b.r * 1.15, r: q, c: [0, 0, 0], soft: 0.5, a: 0.93 * inn * out });
      }
      const m = K.pose(b),
        k = h > 0 ? Math.exp(-h * 2.4) * (1 - Math.exp(-h * 18)) : 0;
      m.x += cos(q) * 0.28 * k;
      m.y += sin(q) * 0.28 * k;
      m.r += sin(t * 31 + d) * 0.03 * inn * (h < 0 ? 1 : Math.exp(-h * 3));
    }
    for (let i = 0; i < 2; i++)
      K.d({
        t: 'moves-d',
        ch: 'r',
        x: A.x,
        y: A.y,
        s: R * (1 + i * 0.22 + 0.03 * sin(t * 3 + i * 2)),
        r: t * (i ? -0.16 : 0.11) + i * 2,
        c: C.map((c) => c * (i ? 0.55 : 1.1)),
        lo: 0,
        soft: 0.9,
        add: 1,
        a: out,
        f1: 0.03,
      });
    K.d({ k: 2, x: A.x, y: A.y, s: R * 0.5, c: [0, 0, 0], soft: 0.06, a: out });
    K.d({ k: 4, x: A.x, y: A.y, s: R * 0.5, c: C.map((c) => c * 1.6), f1: 0.86, f2: 0.07, f3: 0.05, f4: t * 0.05, add: 1, a: out });
    p.z = 0.5 * inn * out + 0.04 * sin(t * 3);
    p.s *= 1 + 0.08 * inn * out;
    if (h > 0) K.ripple({ x: A.x, y: A.y, r: h * 6, w: 0.7, a: 0.13 * Math.exp(-h * 2) });
    K.over(() => {
      for (let i = 0; i < 30; i++) {
        const u = (t * 0.4 + rnd(i)) % 1,
          q = i * 2.4 + u,
          r = R * (0.55 + u * 0.9);
        K.d({ k: 2, x: A.x + cos(q) * r, y: A.y + sin(q) * r, s: 0.035 * (1 - u) + 0.01, c: C.map((c) => c * 1.5), add: 1, soft: 1, a: sin(u * 3.14) * inn * out });
      }
      K.type(K.words, A.x, Math.max(0.55, A.y - 2.3 * s), t - 1, { len: 2.3, size: 0.46, in: 0.6, c: C.map((c) => Math.min(1, c * 0.62)) });
    });
  },

  sun2(t, K) {
    // Act two. It has hold of you.
    const A = K.a,
      s = A.r / 0.93,
      C = K.sun ?? [1.7, 0.62, 0.18],
      inn = ss(sg(t, 0, 0.45)),
      out = 1 - ss(sg(t, 2.8, 3.4)),
      p = K.pose(A),
      R = 1.95 * s * inn,
      yank = 1.3;
    K.dim(0.55 * inn * out);
    light(
      K,
      A.x,
      A.y,
      5.2,
      C.map((c) => c * 1.3),
      0.8 * inn * out,
    );
    K.d({ t: 'moves-d', ch: 'r', x: A.x, y: A.y, s: R * (1 + 0.04 * sin(t * 4)), r: t * -0.2, c: C, lo: 0, soft: 0.9, add: 1, a: out, f1: 0.03 });
    K.d({ k: 2, x: A.x, y: A.y, s: R * 0.52, c: [0, 0, 0], soft: 0.06, a: out });
    K.d({ k: 4, x: A.x, y: A.y, s: R * 0.5, c: C.map((c) => c * 1.5), f1: 0.88, f2: 0.07, f3: 0.05, f4: t * 0.05, add: 1, a: out });
    p.z = 0.3 * inn * out;
    K.bs.forEach((b, i) => {
      const t1 = 0.45 + i * 0.09,
        T = t1 + 0.24,
        h = t - T,
        g = dirOf(A, b),
        d = dist(A, b),
        m = K.pose(b),
        grip = h > 0 ? 1 : 0,
        y0 = yank + i * 0.06,
        pull = eo(sg(t, y0, y0 + 0.2)) * (1 - ss(sg(t, 2.75, 3.2))),
        far = Math.min(0.95, d * 0.2) * pull;
      m.x -= cos(g) * far;
      m.y -= sin(g) * far;
      m.r += sin(t * 34 + i) * 0.04 * grip * out + 0.25 * sin(sg(t, y0, y0 + 0.35) * 3.14) * (i % 2 ? 1 : -1);
      for (const sd of [-1, 1]) {
        const o = sd * b.r * 0.4,
          x = b.x - sin(g) * o,
          y = b.y + cos(g) * o;
        K.brush(
          [
            [x, y],
            [x - cos(g) * far * 0.5, y - sin(g) * far * 0.5],
            [x - cos(g) * far, y - sin(g) * far],
          ],
          0.17,
          pull > 0.05 ? 1 : 0,
          0,
          { ...BRUSH, c: [0.01, 0.009, 0.008], c2: [0.01, 0.009, 0.008], lo: 1, a: 0.85, e: sg(t, 2.8, 3.4) },
        );
      }
      dust(K, b.x, b.y, t - y0, { n: 9, v: 0.9, size: 0.8, dir: g, arc: 2, s: i });
      const reach = sg(t, t1, T),
        end = { x: b.x - cos(g) * (b.r * 0.55 + far), y: b.y - sin(g) * (b.r * 0.55 + far) },
        from = at(A, g, R * 0.45),
        L = dist(from, end) * eo(reach),
        slack = (1 - sg(t, y0 - 0.1, y0)) * 0.09 * grip + sin(t * 40) * 0.004,
        n = Math.ceil(L / (K.bs.length > 4 ? 0.32 : 0.2)),
        fade = 1 - sg(t, 2.65, 3.05);
      if (reach <= 0) return;
      K.over(() => {
        for (let pass = 0; pass < 2; pass++)
          for (let j = 0; j < n; j++) {
            const u = (j + 0.5) / n,
              q = L * u,
              w = sin(u * 9 + t * 9) * slack;
            K.d({
              t: 'moves-d',
              ch: 'b',
              rc: cell(11, 4),
              x: from.x + cos(g) * q - sin(g) * w + (pass ? 0 : 0.05),
              y: from.y + sin(g) * q + cos(g) * w + (pass ? 0 : 0.1),
              w: j % 2 ? 0.05 : 0.12,
              h: K.bs.length > 4 ? 0.2 : 0.155,
              r: g + 1.5708,
              c: pass ? (j % 2 ? [0.16, 0.15, 0.14] : IRON) : [0, 0, 0],
              c2: pass ? IRON2 : [0, 0, 0],
              lo: pass ? 0.2 : 1,
              soft: 0.25,
              a: (pass ? 1 : 0.6) * fade,
            });
          }
        const tip = { x: from.x + cos(g) * L, y: from.y + sin(g) * L };
        for (const c of [
          [0, 0, 0],
          [0.4, 0.38, 0.36],
        ])
          K.d({
            t: 'moves-d',
            ch: 'b',
            rc: cell(10, 4),
            x: tip.x + (c[0] ? 0 : 0.05),
            y: tip.y + (c[0] ? 0 : 0.08),
            s: 0.3,
            r: g + 1.5708,
            c,
            c2: c[0] ? IRON2 : c,
            lo: c[0] ? 0.2 : 1,
            soft: 0.25,
            a: (c[0] ? 1 : 0.6) * fade,
          });
        spark(K, tip.x, tip.y, h, { n: 12, dir: g, arc: 3 });
        flash(K, tip.x, tip.y, h, 0.35);
        spark(K, tip.x, tip.y, t - y0, { n: 8, dir: g + 3.14, arc: 2 });
      });
    });
    const q = t - yank;
    p.q += q > 0 ? 0.1 * Math.exp(-q * 6) : 0;
    if (q > 0) {
      p.z += 0.3 * Math.exp(-q * 4);
      K.ripple({ x: A.x, y: A.y, r: Math.max(0.2, 3.2 - q * 6), w: 0.6, a: 0.1 * Math.exp(-q * 3) });
    }
  },

  sun3(t0, K) {
    // Act three. It comes down.
    const A = K.a,
      C = K.sun ?? [1.7, 0.62, 0.18],
      T = 2.15,
      t = hold(t0, T, 0.12),
      h = t - T,
      M = mid(K.bs, A),
      g = dirOf(A, M),
      p = K.pose(A),
      up = ss(sg(t, 0.1, 0.8)),
      fall = ei(sg(t, 1.15, T)),
      x = mix(A.x, M.x, ss(sg(t, 0.5, T))),
      y = mix(A.y, M.y, ss(sg(t, 0.5, T))),
      R = 1.5 * up + 1.1 * sg(t, 0.6, 1.2) + 5.2 * fall,
      dark = ss(sg(t, 0.1, 1)),
      back = ss(sg(t, 3.3, 4.2));
    K.dim((h < 0 ? 0.86 : mix(0.97, 0.6, ss(sg(h, 0.15, 0.7)))) * dark * (1 - back));
    if (h < 0) {
      light(
        K,
        x,
        y,
        4.5 + R,
        C.map((c) => c * 2),
        0.9 * up,
      );
      p.z = 0.7 * up * (1 - fall * 0.6);
      p.s *= 1 + 0.1 * up;
      for (const b of K.all ?? K.bs)
        light(
          K,
          b.x,
          b.y,
          2.3,
          C.map((c) => c * 1.2),
          0.7 * up * (1 - fall),
        );
      for (const b of K.all ?? K.bs) {
        const q = dirOf({ x, y }, b),
          m = K.pose(b);
        {
          const L = 1.7 + fall,
            e = at(b, q, L * 0.5 + b.r * 0.3);
          K.d({ k: 2, x: e.x, y: e.y, w: L * 0.5 + b.r, h: b.r * 1.1, r: q, c: [0, 0, 0], soft: 0.5, a: 0.9 * up });
        }
        m.r += sin(t * 40 + b.x) * 0.03 * fall;
        m.s *= 1 - 0.07 * fall;
      }
    }
    K.over(() => {
      if (h < 0.1) {
        const a = up * (1 - sg(h, 0.02, 0.1)),
          z = (1 - fall) * 0.6;
        for (let i = 0; i < 2; i++)
          K.d({
            t: 'moves-d',
            ch: 'r',
            x,
            y: y - z,
            s: R * (1 + i * 0.2),
            r: t * (i ? -0.2 : 0.14) + i,
            c: C.map((c) => c * (i ? 0.5 : 1)),
            lo: 0,
            soft: 0.9,
            add: 1,
            a,
            f1: 0.03,
          });
        K.d({ k: 2, x, y: y - z, s: R * 0.5, c: [0.001, 0.001, 0.002], soft: 0.05, a: a * mix(1, 0.93, fall) });
        K.d({ k: 4, x, y: y - z, s: R * 0.5, c: C.map((c) => c * 1.7), f1: 0.88, f2: 0.06, f3: 0.02, f4: t * 0.05, add: 1, a });
      } else {
        for (let i = 0; i < 46; i++) {
          const q = i * 2.4,
            v = sg(h, 0.1, mix(0.9, 1.9, rnd(i))),
            r = eo(v) * mix(1, 5.2, rnd(i * 3));
          K.d({ k: 2, x: M.x + cos(q) * r, y: M.y + sin(q) * r - sin(v * 3.14) * 0.5, s: 0.045 * (1 - v) + 0.01, c: C.map((c) => c * 1.6), add: 1, soft: 1, a: 1 - v });
        }
        dust(K, M.x, M.y, h - 0.06, { n: 22, v: 2.9, size: 2, len: 1.6, c: [0.1, 0.09, 0.085] });
        dust(K, M.x, M.y, h - 0.12, { n: 16, v: 1.5, size: 1.5, len: 1.9, s: 30 });
        chips(K, M.x, M.y, h, { n: 26, v: 2.6, size: 1.5, stay: 1.3 });
      }
    });
    if (h <= 0) return;
    const cool = Math.exp(-h * 1.1),
      gone = 1 - back;
    K.d({ t: 'area-a', ch: 'g', x: M.x, y: M.y, s: 2.7, r: 0.5, c: [0.002, 0.002, 0.002], lo: 1, soft: 0.25, a: 0.9 * gone, e: back });
    for (let i = 0; i < 11; i++) {
      const q = (i / 11) * TAU + rnd(i) * 0.4,
        L = mix(2.6, 5.8, rnd(i * 3)),
        pts = [];
      for (let n = 0; n <= 12; n++) {
        const u = n / 12;
        pts.push([M.x + cos(q + sin(n * 2.1 + i) * 0.07) * (0.4 + u * L), M.y + sin(q + sin(n * 2.1 + i) * 0.07) * (0.4 + u * L)]);
      }
      pts.reverse();
      const k = eo(sg(h, 0, 0.28));
      K.brush(pts, 0.5, 1, 1 - k, { ...BRUSH, c: [0.004, 0.004, 0.005], c2: [0.004, 0.004, 0.005], lo: 1, a: 0.95 * gone, e: back });
      K.brush(pts, 0.09, 1, 1 - k, { ...BRUSH, c: C.map((c) => c * 1.2), c2: C.map((c) => c * 0.3), lo: 0.2, add: 1, a: cool * gone });
    }
    for (let i = 0; i < 9; i++)
      crack(K, M.x + cos(i * 2.4) * (0.8 + i * 0.42), M.y + sin(i * 2.4) * (0.6 + i * 0.3), h - i * 0.02, { size: 1.15, r: i, stay: 1, hot: C.map((c) => c * 0.5) });
    K.ripple({ x: M.x, y: M.y, r: h * 7, w: 0.9, a: 0.2 * Math.exp(-h * 1.8) });
    if (h > 0.15) K.ripple({ x: M.x, y: M.y, r: (h - 0.15) * 6, w: 0.6, a: 0.1 * Math.exp(-h * 2) });
    for (const b of K.bs) {
      const q = h - dist(b, M) * 0.04;
      jolt(K, b, q, dirOf(M, b), 0.85, 1.9);
      hop(K, b, q, 1, 0.55);
    }
    p.z = 0.28 * Math.exp(-h * 2);
    jolt(K, A, h, g + 3.14, 0.15);
  },
};
