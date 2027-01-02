/**
 * The moves people choose at the table rather than an ability playing them:
 * how an enemy goes (stone, under, ash), a shown blow landing (land), a
 * hero's drawn swing and built move, and two heroes striking as one. Each is
 * a function of the seconds since it began and of the frame `K` that
 * _move-fx-plays.mjs describes, which for these also holds:
 *   K.face(t, o)  the token's own picture, whole or one of seven pieces
 *   K.cells       the marked squares, [{x, y}]
 *   K.swing       the drawn line, round the target (_own-moves.mjs)
 *   K.made        the built move's parts
 *   K.friend      the hero who gives the other a lift
 */

import { beside, blood, cell, cl, crack, chips, dirOf, dust, ei, eo, flash, hold, hop, jolt, mix, puff, rnd, sg, slam, smear, spark, ss } from './_move-fx-parts.mjs';
import { drawGround } from './_ground-fx.mjs';

const arcRound = (c, g, r, from, to) => Array.from({ length: 13 }, (_, i) => { const q = g + mix(from, to, i / 12); return [c.x + Math.cos(q) * r, c.y + Math.sin(q) * r]; });
const centre = (qs) => ({ x: qs.reduce((s, q) => s + q.x, 0) / (qs.length || 1), y: qs.reduce((s, q) => s + q.y, 0) / (qs.length || 1) });
/** Shift a token's picture to a place. */
const put = (p, seen, x, y) => { p.x += x - seen.x; p.y += y - seen.y; };

export const OWN_PLAYS = {
  stone(h, K) {
    const V = K.a, p = K.pose(V), s = V.r / 0.46;
    p.a = 0;
    K.over(() => {
      for (let i = 0; i < 7; i++) {
        const g = ((i + 0.5) / 7) * 6.283 - Math.PI, u = eo(sg(h, 0.16 + rnd(i) * 0.1, 1)), fall = ei(sg(h, 0.3, 1.15)), out = s * (0.05 * sg(h, 0, 0.05) + u * mix(0.35, 0.9, rnd(i * 3)));
        K.face(V, { x: V.x + Math.cos(g) * out, y: V.y + Math.sin(g) * out * 0.85 + fall * 0.12, r: u * mix(-1.3, 1.3, rnd(i * 5)), s: 1 - 0.25 * fall, f1: fall * 0.55, f2: eo(sg(h, 0, 0.14)), f3: i + 1, a: 1 - sg(h, 1.6, 2.4) });
      }
      chips(K, V.x, V.y, h - 0.14, { n: 20, v: 1.1 * s, c: [0.42, 0.42, 0.41], size: 0.8 * s });
      dust(K, V.x, V.y, h - 0.14, { n: 7, v: 0.7 * s, size: 0.7 * s });
    });
  },

  under(h, K) {
    const V = K.a, p = K.pose(V), s = V.r / 0.46, o = eo(sg(h, 0.1, 0.5)), shut = ss(sg(h, 1.75, 2.2)), k = eo(sg(h, 0.3, 0.7)), pull = ei(sg(h, 0.95, 1.6));
    K.d({ t: 'area-a', ch: 'g', x: V.x, y: V.y, s: 1.2 * s * o * (1 - shut), r: h * 0.2, c: [0, 0, 0.001], lo: 1, soft: 0.2 });
    const hand = (r, size, a) => K.d({ t: 'moves-a', ch: 'g', x: V.x, y: V.y, s: size * s * k * (1 - 0.7 * pull), r, c: [0.85, 0.8, 0.68], c2: [0.004, 0.004, 0.005], lo: 0.1, soft: 0.22, a: a * (1 - sg(h, 1.5, 1.75)) });
    hand(0.3, 1.5, 1);
    p.s *= 1 - 0.75 * pull; p.dk = pull; p.a = 1 - sg(h, 1.45, 1.65); p.r += Math.sin(h * 34) * 0.05 * k * (1 - pull) + pull * 1.2;
    K.over(() => { hand(1.2 + pull * 0.8, 0.82, eo(sg(h, 0.6, 0.9))); dust(K, V.x, V.y, h - 1.8, { n: 9, v: 0.7 * s, size: 0.7 * s, c: [0.07, 0.07, 0.08], c2: [0.01, 0.01, 0.012] }); });
  },

  ash(h, K) {
    const V = K.a, p = K.pose(V), s = V.r / 0.46;
    p.a = 0;
    K.d({ t: 'area-a', ch: 'g', x: V.x, y: V.y, s: 0.8 * s, r: 1, c: [0.012, 0.011, 0.01], lo: 1, soft: 0.4, a: 0.8 * sg(h, 0.3, 1) * (1 - sg(h, 1.9, 2.5)) });
    K.face(V, { x: V.x, y: V.y, e: sg(h, 0.12, 1.25), f2: eo(sg(h, 0, 0.3)) * 0.8 });
    K.over(() => {
      for (let i = 0; i < 34; i++) {
        const b = 0.15 + rnd(i * 2.1) * 0.95, q = (h - b) / mix(0.8, 1.5, rnd(i * 3.7));
        if (q <= 0 || q > 1) continue;
        const a = rnd(i * 9) * 6.28, r = Math.sqrt(rnd(i * 4)) * 0.42 * s, x = V.x + Math.cos(a) * r + q * q * 1.7 + Math.sin(q * 6 + i) * 0.09, y = V.y + Math.sin(a) * r - q * 1.25;
        if (i % 4 === 0) puff(K, x, y, (0.2 + q * 0.25) * s, q, { i, c: [0.1, 0.097, 0.094], c2: [0.02, 0.02, 0.02], a: 0.7 });
        else K.d({ t: 'painted-c', ch: 'g', rc: cell([3, 7, 12][i % 3], 4), x, y, s: 0.03 + 0.045 * rnd(i) ** 2, r: q * 7 + i, c: q < 0.16 ? [0.85, 0.2, 0.03] : [0.16, 0.155, 0.15], lo: 0.15, soft: 0.2, a: 1 - sg(q, 0.7, 1) });
      }
    });
  },

  land(t0, K) {
    // The blow the marks promised, over all of them at once.
    const c = centre(K.cells), T = 0.26, t = hold(t0, T, 0.09), A = K.a, g = dirOf(A, c), p = K.pose(A), k = ei(sg(t, 0.08, T)), b = ss(sg(t, 0.7, 1.2)), h = t - T;
    const wide = Math.max(1, ...K.cells.map((q) => 2 * Math.max(Math.abs(q.x - c.x), Math.abs(q.y - c.y)) + 1)), by = 0.7 * k * (1 - b) - 0.2 * ss(sg(t, 0, 0.08)) * (1 - k);
    p.x += Math.cos(g) * by; p.y += Math.sin(g) * by; p.top = 1;
    if (h <= 0) return;
    slam(K, c.x, c.y, h, Math.min(1.9, 0.6 + wide * 0.36));
    K.ripple({ x: c.x, y: c.y, r: h * 6, w: 0.5, a: 0.08 * Math.exp(-h * 4) });
    K.over(() => {
      for (let j = 0; j < 3; j++) { const pts = [], o = (j - 1) * wide * 0.27, a = g + 0.35; for (let n = 0; n <= 10; n++) { const u = n / 10 - 0.5, l = u * wide * 1.1, w = o + u * u * 0.8; pts.push([c.x + Math.cos(a) * l - Math.sin(a) * w, c.y + Math.sin(a) * l + Math.cos(a) * w]); } smear(K, pts, 0.3, eo(sg(h, 0, 0.09)), ss(sg(h, 0.1, 0.4))); }
    });
    for (const q of K.bs) { jolt(K, q, h, dirOf(A, q), 0.9, 2.4); K.over(() => blood(K, q.x, q.y, h, dirOf(A, q))); }
  },

  swing(t0, K) {
    // The player's own line, turned to come from their side and sized to who it cuts.
    const A = K.a, V = K.bs[0], g = dirOf(A, V), size = V.r / 0.46, pts = K.swing.map(([x, y]) => [V.x + (Math.cos(g) * x - Math.sin(g) * y) * size, V.y + (Math.sin(g) * x + Math.cos(g) * y) * size]), n = pts.length;
    let near = 0, best = 1e9, len = 0;
    pts.forEach((q, i) => { const d = Math.hypot(q[0] - V.x, q[1] - V.y); if (d < best) { best = d; near = i; } if (i) len += Math.hypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1]); });
    const T0 = 0.42, D = cl((len / size) * 0.042, 0.1, 0.34), at = near / (n - 1), T = T0 + D * at, t = hold(t0, T, 0.1), u = sg(t, T0, T0 + D), h = t - T, p = K.pose(A), q = pts[near];
    const a = pts[Math.max(0, near - 2)], b = pts[Math.min(n - 1, near + 2)], dir = Math.atan2(b[1] - a[1], b[0] - a[0]), st = beside(V, A, V.r + A.r * 0.8), go = ss(sg(t, 0.02, 0.36)) * (1 - ss(sg(t, 1.3, 1.9)));
    put(p, A, mix(A.x, st.x, go), mix(A.y, st.y, go)); p.r += Math.sin(u * 3.14) * 0.35; p.top = 1;
    K.over(() => {
      if (u > 0) { smear(K, pts, 0.46 * size, u, ss(sg(t, T0 + D * 0.7, T0 + D + 0.34)), { e: sg(t, T0 + D, T0 + D + 0.5) * 0.6 }); smear(K, pts, 0.11 * size, u, ss(sg(t, T0 + D * 0.6, T0 + D + 0.2)), { c: [1.15, 1.1, 1], a: 0.9 }); }
      if (h <= 0) return;
      const w = 0.9 / Math.max(len / size, 0.9), cut = pts.slice(Math.floor(Math.max(0, at - w) * (n - 1)), Math.ceil(Math.min(1, at + w) * (n - 1)) + 1);
      if (cut.length > 1) K.brush(cut, 0.1 * size, 1, 0, { t: 'marks-b', ch: 'b', c: [0.16, 0.008, 0.005], c2: [0.03, 0.001, 0.001], lo: 0.6, soft: 0.5, a: 1 - sg(h, 1.3, 2) });
      spark(K, q[0], q[1], h, { n: 8, dir, arc: 1.4 }); flash(K, q[0], q[1], h, 0.5);
    });
    if (h > 0) { jolt(K, V, h, dir, 0.45); blood(K, q[0], q[1], h, dir, { size: 1.25 * size }); }
  },

  made(t0, K) {
    const { start, hit, after } = K.made, A = K.a, V = K.bs[0], st = beside(V, A, V.r + A.r * 0.9), g = dirOf(A, V), TW = 0.62, T = TW + { cut: 0.2, smash: 0.3, drop: 0.52, rush: 0.16 }[hit], t = hold(t0, T, 0.1), w = sg(t, 0, TW), h = t - T, p = K.pose(A), early = t < TW;
    p.top = 1;
    if (start === 'crouch') { if (early) p.q += ss(w) * 0.15; dust(K, A.x, A.y, t - 0.35, { n: 5, v: 0.4, size: 0.5 }); }
    if (start === 'stamp') { p.z = Math.sin(sg(t, 0, 0.34) * 3.14) * 0.35; slam(K, A.x, A.y, t - 0.34, 0.55); }
    if (start === 'breath' && early) { p.s *= 1 + 0.1 * ss(w); for (let i = 0; i < 10; i++) { const a = rnd(i * 3.7) * 6.28, u = (w * 1.1 + rnd(i)) % 1, r = 1.5 * (1 - ei(u)) + 0.45; puff(K, A.x + Math.cos(a) * r, A.y + Math.sin(a) * r, 0.15, 0.25 + 0.5 * Math.abs(u - 0.5), { i, a: 0.5 * ss(w) }); } }
    if (start === 'vanish') { if (t < TW + 0.1) p.a = early ? 1 - sg(t, 0.2, 0.5) : sg(t, TW, TW + 0.1); K.over(() => dust(K, A.x, A.y, t - 0.2, { n: 9, v: 0.5, size: 0.7, c: [0.05, 0.049, 0.055], c2: [0.01, 0.01, 0.012] })); }
    const home = ss(sg(t, T + 0.8, T + 1.35));
    if (home > 0) put(p, A, mix(st.x, A.x, home), mix(st.y, A.y, home));
    else if (!early) {
      const u = hit === 'drop' ? sg(t, TW, T) : hit === 'rush' ? ei(sg(t, TW, T)) : ss(sg(t, TW, TW + 0.14));
      put(p, A, mix(A.x, st.x, u), mix(A.y, st.y, u));
      if (hit === 'drop') p.z = 1.6 * (u < 0.55 ? Math.sin((u / 0.55) * 1.5708) : 1 - ei((u - 0.55) / 0.45));
      if (hit === 'smash' && h < 0) { p.z = 0.8 * Math.sin(sg(t, TW, T) * 2.6); p.r += 0.3 * sg(t, TW, T); }
    }
    K.over(() => {
      if (hit === 'cut') smear(K, arcRound(st, g, V.r + A.r * 0.9 + 0.1, -1.35, 1.2), 0.44, eo(sg(t, T - 0.1, T + 0.05)), ss(sg(t, T + 0.06, T + 0.34)));
      if (hit === 'rush') smear(K, Array.from({ length: 13 }, (_, i) => [mix(A.x, V.x + Math.cos(g) * 0.9, i / 12), mix(A.y, V.y + Math.sin(g) * 0.9, i / 12) + Math.sin(i * 0.5) * 0.05]), 0.3, eo(sg(t, T - 0.1, T + 0.05)), ss(sg(t, T + 0.06, T + 0.34)));
      K.type(K.made.say, (A.x + V.x) / 2, Math.min(A.y - A.r, V.y - V.r) - 0.6, t - 0.25, { len: 1.9, size: 0.42, in: 0.45, c: [0.62, 0.55, 0.42] });
    });
    if (h <= 0) return;
    const at = beside(V, A, V.r * 0.7);
    jolt(K, V, h, g, 0.5);
    if (hit === 'smash' || hit === 'drop') slam(K, at.x, at.y, h, 1.15);
    else { blood(K, V.x, V.y, h, g, { size: 1.1 }); K.over(() => { flash(K, at.x, at.y, h, 0.5); spark(K, at.x, at.y, h, { n: 9, dir: g + Math.PI }); }); }
    if (after === 'cracks') crack(K, V.x, V.y, h, { size: 1.9, r: 1.9, stay: 2, hot: [0.9, 0.3, 0.07] });
    else if (after !== 'crows') { const q = []; for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) if (i * j === 0) q.push({ x: V.x + i, y: V.y + j }); drawGround(K, after, q, h * 1.6, sg(h, 1.7, 2.3), h); }
    else K.over(() => {
      for (let i = 0; i < 7; i++) {
        const a = g + Math.PI + (i - 3) * 0.42, l = 2.6 * eo(sg(h, 0.05 + rnd(i) * 0.2, 0.9)), flap = Math.sin(h * 24 + i * 2), x = V.x + Math.cos(a) * l, y = V.y + Math.sin(a) * l - h * 0.5;
        for (const sd of [-1, 1]) K.d({ t: 'painted-d', ch: 'b', rc: sd < 0 ? flip(cell(i % 4, 2)) : cell(i % 4, 2), x: x + sd * 0.09, y, w: 0.15, h: 0.09 + 0.05 * flap, r: sd * (0.5 + flap * 0.5), c: [0.012, 0.012, 0.014], lo: 1, soft: 0.3, a: 1 - sg(h, 1, 1.5) });
      }
    });
  },

  together(t0, K) {
    // One braces, the other runs, goes up off their shield and comes down on the enemy.
    const B = K.friend, S = K.a, F = K.bs[0], g = dirOf(B, F), to = beside(F, B, F.r + S.r * 0.8), up = { x: B.x - Math.cos(g) * (B.r + 0.1), y: B.y - Math.sin(g) * (B.r + 0.1) }, TR = 0.74, TL = 0.9, T = 1.56, t = hold(t0, T, 0.11), b = K.pose(B), s = K.pose(S), h = t - T, h1 = t - TL;
    const brace = ss(sg(t, 0.1, 0.5)), run = ss(sg(t, 0.2, TR));
    b.q += 0.11 * brace * (1 - sg(t, TL, TL + 0.2)); b.x += Math.cos(g) * 0.05 * brace; s.top = 1;
    if (h1 < 0) { const l = sg(t, TR, TL); put(s, S, mix(mix(S.x, up.x, run), B.x, l), mix(mix(S.y, up.y, run), B.y, l)); s.z = 0.45 * ss(sg(t, TR - 0.1, TL)); }
    else {
      const u = sg(t, TL, T), back = ss(sg(t, 2.6, 3.2)), x = mix(B.x, to.x, u), y = mix(B.y, to.y, u);
      put(s, S, mix(x, S.x, back), mix(y, S.y, back)); s.z = u < 1 ? 0.45 + 2.1 * Math.sin(Math.min(1, u * 1.05) * 3.14) * (1 - u * 0.2) : 0; s.r += u < 1 ? u * 6.283 : 0;
      b.x += Math.cos(g) * 0.28 * Math.exp(-h1 * 5); b.y += Math.sin(g) * 0.28 * Math.exp(-h1 * 5);
      K.over(() => { dust(K, B.x, B.y, h1, { n: 8, v: 0.8, size: 0.7 }); spark(K, B.x, B.y - 0.3, h1, { n: 9, dir: g, arc: 2 }); });
    }
    for (let i = 0; i < 4; i++) { const k = ss(cl((i * 0.12 + 0.05) / 0.5)); dust(K, mix(S.x, up.x, k), mix(S.y, up.y, k) + 0.3, t - 0.25 - i * 0.12, { n: 3, v: 0.3, size: 0.5, len: 0.5, s: i }); }
    K.over(() => {
      K.type(K.words, (B.x + F.x) / 2, Math.min(B.y - B.r, F.y - F.r) - 0.7, h1, { len: 1.9, size: 0.4, in: 0.45, c: [0.62, 0.55, 0.42] });
      if (h > -0.1) smear(K, arcRound(to, g, F.r + S.r * 0.8, -1.3, 1.1), 0.42, eo(sg(h, -0.08, 0.06)), ss(sg(h, 0.08, 0.35)));
    });
    if (h <= 0) return;
    s.q += Math.exp(-h * 10) * 0.2;
    slam(K, to.x, to.y, h, 1.5); jolt(K, F, h, g, 0.75, 2.2); hop(K, F, h, 0.2);
    blood(K, F.x, F.y, h, g + 0.3, { size: 1.3 });
    K.ripple({ x: to.x, y: to.y, r: h * 5, w: 0.5, a: 0.09 * Math.exp(-h * 4) });
  },
};

const flip = ([a, b, c, d]) => [c, b, a, d];
