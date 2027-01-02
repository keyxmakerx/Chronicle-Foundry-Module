/**
 * The moves themselves. Each is a function of the seconds since it began and
 * of `K`, the frame move-fx.mjs hands it:
 *   K.a        who used the ability: {id, x, y, r} in grid squares, r its radius
 *   K.bs       its targets, the same way, the user left out
 *   K.from, K.to   where a travelling user stood and where it lands
 *   K.words    what a villain's shadow says
 *   K.pose(t)  how far that token's picture is moved this frame: x, y, z (off
 *              the floor), r (turn), q (squash), s (size), a (showing), dk (darkened)
 *   K.d, K.brush, K.line   draw a sprite, a stroke along a path, a thin line
 *   K.over(fn) draw above the tokens; everything else is under them
 *   K.dim(a), K.ripple(r), K.type(...)   darken the map, bend it, write words
 * A token's picture is only ever shifted; the token itself never moves here.
 */

import { beside, blood, cell, chips, cl, crack, dirOf, dist, dust, ei, eo, flash, hold, hop, jolt, light, mix, puff, rnd, sg, shade, slam, smear, spark, ss } from './_move-fx-parts.mjs';
import { mobBeats } from './_move-fx.mjs';
import { MORE_PLAYS } from './_move-fx-plays-more.mjs';
import { OWN_PLAYS } from './_move-fx-plays-own.mjs';

/** Where along a travelling token's way its picture is, when Foundry has already put the token at the end. */
function at(K, k) {
  const p = K.pose(K.a);
  p.x += (K.from.x - K.to.x) * (1 - k);
  p.y += (K.from.y - K.to.y) * (1 - k);
  return p;
}

const PLAYS = {
  leap(t0, K) {
    const T0 = 0.28, T1 = 0.8, t = hold(t0, T1, 0.09), A = K.from, B = K.to, far = dist(A, B), h = t - T1, big = Math.max(1, K.a.r * 2);
    const u = sg(t, T0, T1), p = at(K, t < T0 ? 0 : mix(u, ss(u), 0.35)), g = dirOf(A, B), crouch = t < T0 ? ss(sg(t, 0, T0)) : 0;
    p.q += crouch * 0.13;
    p.x -= Math.cos(g) * crouch * 0.12; p.y -= Math.sin(g) * crouch * 0.12;
    if (t >= T0) p.z = Math.min(1.9, 0.8 + far * 0.18) * (u < 0.55 ? Math.sin((u / 0.55) * 1.5708) : 1 - ei((u - 0.55) / 0.45));
    p.r += Math.sin(u * 3.14) * 0.2;
    dust(K, A.x, A.y, t - T0, { n: 6, v: 0.5, size: 0.6, len: 0.6, s: 8 });
    if (h <= 0) return;
    p.q += Math.exp(-h * 11) * 0.2;
    slam(K, B.x, B.y, h, 1.1 * big ** 0.6);
    K.ripple({ x: B.x, y: B.y, r: h * 5, w: 0.5, a: 0.05 * Math.exp(-h * 5) });
    for (const b of K.bs) { const d = dist(b, B); if (d < 4) { jolt(K, b, h - d * 0.04, dirOf(B, b), 0.45); hop(K, b, h - d * 0.04, 0.3); } }
  },

  charge(t, K) {
    const A = K.from, B = K.to, g = dirOf(A, B), L = dist(A, B), T0 = 0.48, T1 = T0 + cl(0.3 + L * 0.055, 0.4, 0.9), R = K.a.r;
    const u = sg(t, T0, T1), k = u < 1 ? mix(ei(u), u, 0.55) : 1, back = t < T0 ? ss(sg(t, 0, 0.36)) : 0, p = at(K, t < T0 ? 0 : k);
    p.x -= Math.cos(g) * 0.3 * back; p.y -= Math.sin(g) * 0.3 * back; p.q += back * 0.07;
    p.r += Math.sin(t * 60) * 0.018 * back + Math.sin(t * 30) * 0.05 * (u > 0 && u < 1 ? 1 - u : 0);
    const on = (s) => ({ x: mix(A.x, B.x, s), y: mix(A.y, B.y, s) }), when = (s) => T0 + (T1 - T0) * s ** 0.72;
    const pts = [];
    for (let i = 0; i <= 16; i++) { const q = on(i / 16), n = (rnd(i * 4.4) - 0.5) * 0.16; pts.push([q.x - Math.sin(g) * n, q.y + Math.cos(g) * n]); }
    if (k > 0.02) K.brush(pts, 1.3 * R, k, 0, { t: 'marks-b', ch: 'b', c: [0.012, 0.011, 0.01], lo: 1, soft: 0.5, a: 0.62 * (1 - sg(t, 2.1, 2.7)) });
    const n = Math.round(cl(L * 1.6, 3, 10));
    for (let i = 0; i < n; i++) {
      const s = (i + 0.5) / n, h = t - when(s), q = on(s);
      if (h <= 0) continue;
      if (i % 2 === 0) crack(K, q.x, q.y, h, { size: 0.9 * R, r: i * 1.3, stay: 1 });
      K.over(() => { dust(K, q.x, q.y, h, { n: 4, v: 0.6 + R * 0.5, size: 0.6 + R * 0.5, len: 0.8, a: 0.6, s: i * 3 }); chips(K, q.x, q.y, h, { n: 4, v: 0.9, s: i * 5, stay: 0.9 }); });
    }
    K.bs.forEach((b, i) => {
      const h = t - T1 + 0.04;
      if (h <= 0) return;
      const w = g + (i % 2 ? -0.5 : 0.35);
      jolt(K, b, h, w, 0.7, 3.2); hop(K, b, h, 0.45, 0.4);
      K.over(() => flash(K, mix(B.x, b.x, 0.5), mix(B.y, b.y, 0.5), h, 0.5));
    });
  },

  burrow(t, K) {
    const A = K.from, B = K.to, p = K.pose(K.a), T0 = 0.44, T1 = T0 + cl(0.45 + dist(A, B) * 0.1, 0.6, 1.3), g0 = dirOf(A, B), sag = Math.min(1.1, dist(A, B) * 0.2), R = K.a.r / 0.46;
    const M = { x: (A.x + B.x) / 2 - Math.sin(g0) * sag, y: (A.y + B.y) / 2 + Math.cos(g0) * sag };
    const on = (k) => ({ x: (1 - k) ** 2 * A.x + 2 * k * (1 - k) * M.x + k * k * B.x, y: (1 - k) ** 2 * A.y + 2 * k * (1 - k) * M.y + k * k * B.y });
    const hole = (x, y, k, a, r) => {
      K.d({ t: 'area-a', ch: 'g', x, y, s: 0.78 * k * R, r, c: [0.006, 0.005, 0.004], lo: 1, soft: 0.25, a });
      K.d({ t: 'level-one', ch: 'b', x, y, s: 0.74 * k * R, r: -r, c: [0.17, 0.155, 0.13], c2: [0.02, 0.018, 0.015], lo: 0.3, soft: 0.25, a });
    };
    const down = ss(sg(t, 0.08, T0)), fade = 1 - sg(t, 2.5, 3.2), h = hold(t, T1 + 0.1, 0.08) - T1 - 0.1;
    hole(A.x, A.y, eo(sg(t, 0.05, 0.4)), fade, 0.4);
    K.over(() => { dust(K, A.x, A.y, t - 0.1, { n: 9, v: 0.6, size: 0.8 * R }); chips(K, A.x, A.y, t - 0.1, { n: 8, v: 0.7 }); });
    const u = sg(t, T0, T1), N = Math.round(cl(dist(A, B) * 2.4, 5, 20));
    for (let i = 0; i < N; i++) {
      const s = (i + 0.6) / N, a = t - mix(T0, T1, s);
      if (a < 0) continue;
      const q = on(s), q2 = on(s + 0.03), g = Math.atan2(q2.y - q.y, q2.x - q.x), up = Math.sin(cl(a / 0.5) * 3.14) * 0.6 + 0.42;
      shade(K, q.x + 0.06, q.y + 0.1, 0.5 * R, 0.6 * fade * up);
      K.d({ t: 'marks-a', ch: 'b', x: q.x, y: q.y, s: 0.46 * R, r: i * 2.1, c: [0.008, 0.007, 0.006], lo: 1, soft: 0.4, a: 0.9 * fade });
      for (const sd of [-1, 1]) {
        const off = 0.17 * sd * (1 + up * 0.3) * R;
        K.d({ t: 'painted-c', ch: 'g', rc: cell([1, 9, 10, 15, 4, 14][(i + (sd > 0 ? 3 : 0)) % 6], 4), x: q.x - Math.sin(g) * off, y: q.y + Math.cos(g) * off - up * 0.08, s: 0.2 * R * (0.75 + 0.5 * up) * mix(0.75, 1.25, rnd(i * 3 + sd)), r: g + sd + rnd(i) * 0.7, c: [0.26, 0.245, 0.215], c2: [0.025, 0.022, 0.018], lo: 0.2, soft: 0.2, a: fade });
      }
      dust(K, q.x, q.y, a, { n: 2, v: 0.35, size: 0.55, len: 0.6, s: i });
    }
    if (u > 0 && u < 1) { const q = on(u); K.ripple({ x: q.x, y: q.y, r: 0.25, w: 0.35, a: 0.028 }); }
    if (h <= 0) { p.x += A.x - B.x; p.y += A.y - B.y; p.s *= 1 - 0.5 * down; p.dk = down; p.a = 1 - sg(t, T0 - 0.1, T0); return; }
    hole(B.x, B.y, eo(sg(h, 0, 0.12)) * 1.1, fade, 1.1);
    p.dk = 1 - sg(h, 0, 0.2); p.s *= mix(0.7, 1, eo(sg(h, 0, 0.2))); p.z = 4 * cl(h / 0.5) * (1 - cl(h / 0.5)) * 0.9;
    for (const b of K.bs) if (dist(b, B) < 3) { jolt(K, b, h, dirOf(B, b), 0.5, 3); hop(K, b, h, 0.6, 0.5); }
    K.over(() => { dust(K, B.x, B.y, h, { n: 15, v: 1.2 * R, size: 1.15 * R }); chips(K, B.x, B.y, h, { n: 18, v: 1.3, size: 1.2 }); flash(K, B.x, B.y, h, 0.5); });
  },

  wave(t0, K) {
    const T = 0.48, t = hold(t0, T, 0.1), A = K.a, p = K.pose(A), up = ss(sg(t, 0, 0.32)) * (1 - ei(sg(t, 0.32, T))), h = t - T, V = 5;
    p.z = 0.75 * up; p.r += 0.22 * up;
    if (h <= 0) return;
    p.q += Math.exp(-h * 10) * 0.18;
    slam(K, A.x, A.y, h, 0.9 * (A.r / 0.46) ** 0.6);
    K.ripple({ x: A.x, y: A.y, r: h * V, w: 0.55, a: 0.16 * Math.exp(-h * 1.3) });
    for (const b of K.bs) {
      const d = dist(b, A), q = h - d / V;
      if (q <= 0) continue;
      crack(K, b.x, b.y, q, { size: 1.6 * b.r, r: d * 3, stay: 1 });
      hop(K, b, q, 0.3 / b.r, 0.4); jolt(K, b, q, dirOf(A, b), 0.35, 3.4);
      K.over(() => { dust(K, b.x, b.y, q, { n: 7, v: 0.8, size: 1.7 * b.r, s: d }); chips(K, b.x, b.y, q, { n: 7, v: 0.8, s: d * 7, stay: 0.9 }); flash(K, b.x, b.y, q, 0.42); });
    }
    const reach = Math.max(2.5, ...K.bs.map((b) => dist(b, A)));
    for (let i = 0; i < 46; i++) {
      const g = i * 2.39996, r = A.r + 0.25 + (i / 46) * reach, q = h - r / V;
      if (q <= 0 || q > 0.5) continue;
      K.d({ t: 'painted-c', ch: 'g', rc: cell([1, 9, 10, 15, 4][i % 5], 4), x: A.x + Math.cos(g) * r, y: A.y + Math.sin(g) * r - Math.sin((q / 0.5) * 3.14) * 0.22, s: 0.12 + 0.07 * rnd(i), r: g, c: [0.25, 0.24, 0.22], c2: [0.02, 0.02, 0.02], lo: 0.2, soft: 0.2, a: 1 - sg(q, 0.35, 0.5) });
    }
  },

  guard(t0, K) {
    const V = K.bs[0], D = K.a, E = K.foe ?? { x: 2 * V.x - D.x, y: 2 * V.y - D.y, r: 0.46 };
    const slowA = 0.34, slowB = 1.02, t = t0 < slowA ? t0 : t0 < slowB ? slowA + (t0 - slowA) * 0.05 : slowA + (slowB - slowA) * 0.05 + (t0 - slowB);
    const still = ss(sg(t0, slowA - 0.06, slowA + 0.1)) * (1 - ss(sg(t0, slowB - 0.05, slowB + 0.12))), TH = 0.43, h = t - TH, g = dirOf(V, E);
    const post = { x: V.x + Math.cos(g) * (V.r + D.r + 0.06), y: V.y + Math.sin(g) * (V.r + D.r + 0.06) };
    const go = eo(sg(t0, 0.46, 0.84)) * (1 - ss(sg(t0, 2.1, 2.75))), p = K.pose(D), hx = post.x + Math.cos(g) * (D.r + 0.05), hy = post.y + Math.sin(g) * (D.r + 0.05);
    p.x += (post.x - D.x) * go; p.y += (post.y - D.y) * go; p.top = 1;
    if (still > 0.01) { K.dim(0.85 * still); light(K, hx, hy, 2.3, [9, 8.6, 8], still); }
    const c = { x: post.x + Math.cos(g) * (D.r + 1), y: post.y + Math.sin(g) * (D.r + 1) }, arc = [];
    for (let i = 0; i <= 14; i++) { const a = g + Math.PI + mix(-1.75, 0.25, i / 14) * 1.15; arc.push([c.x + Math.cos(a) * 1.3, c.y + Math.sin(a) * 1.3]); }
    K.over(() => {
      const sw = sg(t, 0.2, TH);
      if (h < 0.25) smear(K, arc, 0.55, 0.2 + sw * 0.8, cl(sw * 0.9 - 0.75 + Math.max(0, h) * 6), { c: [0.6, 0.62, 0.65], a: 0.95 * sg(t, 0.12, 0.3) });
      if (h <= 0) return;
      K.d({ t: 'level-one', ch: 'b', rc: [0.03, 0.03, 0.97, 0.97], x: post.x, y: post.y, s: D.r * 1.6 * (0.9 + 0.12 * eo(sg(h, 0, 0.07))), r: g, c: [0.34, 0.345, 0.35], c2: [0.03, 0.03, 0.033], lo: 0.2, soft: 0.2, e: sg(h, 0.7, 1.3) });
      spark(K, hx, hy, h, { n: 26, dir: g, arc: 2.6 }); flash(K, hx, hy, h, 0.6, [2, 1.6, 1.1]);
      dust(K, post.x, post.y, h, { n: 7, v: 0.7, size: 0.7 });
    });
    if (h > 0) { jolt(K, D, h, g + Math.PI, 0.16); K.ripple({ x: hx, y: hy, r: h * 6, w: 0.4, a: 0.06 * Math.exp(-h * 6) }); }
  },

  roar(t, K) {
    const A = K.a, p = K.pose(A), T = 0.68, full = t < T ? ss(sg(t, 0, 0.58)) : 0, h = t - T;
    p.s *= 1 + 0.1 * full; p.r += full * 0.1;
    if (t < T) for (let i = 0; i < 14; i++) { const g = rnd(i * 3.7) * 6.28, u = ((t / T) * 1.1 + rnd(i)) % 1, r = 2.6 * (1 - ei(u)) + A.r * 1.4; puff(K, A.x + Math.cos(g) * r, A.y + Math.sin(g) * r, 0.2 * (1 - u * 0.5), 0.25 + 0.5 * Math.abs(u - 0.5), { i, a: 0.45 * full }); }
    if (h <= 0) return;
    const on = Math.exp(-Math.max(0, h - 0.7) * 5);
    p.s *= 1 + 0.07 * on * (1 + 0.35 * Math.sin(h * 47)); p.r += Math.sin(h * 53) * 0.03 * on;
    for (let i = 0; i < 4; i++) { const q = h - i * 0.21, R = A.r + 0.1 + q * 7; if (q > 0 && q < 1.1 && R > A.r + 0.9) K.ripple({ x: A.x, y: A.y, r: R, w: 0.5, a: (0.13 - i * 0.018) * Math.exp(-q * 1.5) }); }
    for (let i = 0; i < 7; i++) { const q = h - i * 0.12, u = q / 0.75; if (u > 0 && u < 1) K.d({ k: 4, x: A.x, y: A.y, s: A.r + 0.3 + eo(u) * 5.2, r: i * 1.9, c: [0.3, 0.285, 0.26], f1: 0.9, f2: 0.035 * (1 - u) + 0.004, f3: 0.42, f4: i * 0.23, a: (1 - u) * 0.6 }); }
    for (const b of K.bs) {
      const d = dist(b, A), q = h - d / 7, g = dirOf(A, b);
      if (q <= 0) continue;
      const m = K.pose(b), k = ss(sg(q, 0, 0.35)) * (1 - ss(sg(q, 0.9, 1.7)));
      m.x += Math.cos(g) * 0.4 * k; m.y += Math.sin(g) * 0.4 * k; m.r += Math.sin(q * 40) * 0.07 * on;
      dust(K, b.x - Math.cos(g) * 0.2, b.y - Math.sin(g) * 0.2, q, { n: 4, v: 1, size: 0.6, dir: g, arc: 1.2, s: d });
    }
    for (let i = 0; i < 26; i++) {
      const g = rnd(i * 5.3) * 6.28, r0 = A.r + 0.4 + rnd(i * 2.9) * 2.6, q = h - r0 / 7;
      if (q <= 0 || q > 1.2) continue;
      const r = r0 + eo(q / 1.2) * 1.9;
      K.d({ t: 'painted-c', ch: 'g', rc: cell([3, 12, 7][i % 3], 4), x: A.x + Math.cos(g) * r, y: A.y + Math.sin(g) * r - Math.sin((q / 1.2) * 3.14) * 0.3, s: 0.07 + 0.05 * rnd(i), r: g + q * 9, c: [0.16, 0.085, 0.03], c2: [0.03, 0.015, 0.008], lo: 0.5, soft: 0.2, a: 1 - sg(q, 0.8, 1.2) });
    }
  },

  rise(t, K) {
    // The floor opens beside whoever called, where nobody stands.
    const A = K.to, shut = sg(t, 2.3, 3.05), reach = eo(sg(t, 0.35, 0.8)) * (1 - ei(sg(t, 1.75, 2.35))), p = K.pose(K.a);
    p.q -= 0.05 * ss(sg(t, 0, 0.3)) * (1 - ss(sg(t, 0.6, 1)));
    K.d({ t: 'marks-a', ch: 'b', x: A.x, y: A.y, s: 1.35 * eo(sg(t, 0, 0.35)), r: 1, c: [0.005, 0.005, 0.006], lo: 1, soft: 0.35, a: 1 - shut });
    K.d({ t: 'area-a', ch: 'g', x: A.x, y: A.y, s: 0.95 * eo(sg(t, 0.15, 0.6)) * (1 - shut * 0.6), r: 2, c: [0.002, 0.002, 0.003], lo: 1, soft: 0.2, a: 1 - shut });
    light(K, A.x, A.y, 2.3, [0.35, 0.5, 0.46], 0.9 * Math.sin(sg(t, 0.2, 2.4) * 3.14));
    const hands = (r, s, k, c) => K.d({ t: 'moves-a', ch: 'g', x: A.x, y: A.y, s: s * k, r, c, c2: [0.004, 0.004, 0.004], lo: 0.1, soft: 0.22, a: sg(k, 0.05, 0.3) });
    if (reach > 0) {
      K.d({ t: 'moves-a', ch: 'g', x: A.x + 0.1, y: A.y + 0.14, s: 1.62 * reach, r: 0.35, c: [0, 0, 0], lo: 1, soft: 0.2, a: 0.6 * reach });
      hands(0.35 + Math.sin(t * 5) * 0.03, 1.6, reach, [0.95, 0.88, 0.72]);
      K.over(() => hands(1.25 - Math.sin(t * 6) * 0.04, 1.12, eo(sg(t, 0.85, 1.15)) * (1 - ei(sg(t, 1.5, 2))), [1.05, 0.98, 0.82]));
    }
    K.over(() => { chips(K, A.x, A.y, t - 0.33, { n: 15 }); dust(K, A.x, A.y, t - 0.33, { n: 7, v: 0.9, len: 0.6, a: 0.6, c: [0.13, 0.135, 0.13], c2: [0.03, 0.032, 0.032] }); dust(K, A.x, A.y, t - 1.7, { n: 9, v: 0.7, size: 0.8 }); });
  },

  mob(t, K) {
    // Each of the squad takes its own cut at the one they surround, a beat apart.
    const V = K.bs[0], squad = [K.a, ...K.squad], beats = mobBeats(squad.length);
    squad.forEach((m, i) => {
      const g = dirOf(V, m), th = beats[i], h = t - th, p = K.pose(m), gap = Math.max(0, dist(V, m) - V.r - m.r);
      const back = ss(sg(t, th - 0.3, th - 0.07)) * (1 - sg(t, th - 0.07, th)) * 0.16, into = ei(sg(t, th - 0.07, th)) * (1 - ss(sg(t, th + 0.07, th + 0.4))) * Math.min(0.7, gap + 0.12);
      p.x += Math.cos(g) * (back - into); p.y += Math.sin(g) * (back - into); p.top = into > 0 ? 1 : 0;
      if (h <= -0.05) return;
      jolt(K, V, h, g + Math.PI, 0.2, 9);
      const pts = [], f = i % 2 ? 1 : -1, s = V.r / 0.46;
      for (let j = 0; j <= 10; j++) { const q = j / 10 - 0.5, o = 0.18 - q * q * 0.5; pts.push([V.x + (Math.cos(g) * o - Math.sin(g) * q * 1.15 * f) * s, V.y + (Math.sin(g) * o + Math.cos(g) * q * 1.15 * f) * s]); }
      const hit = beside(V, m, V.r);
      K.over(() => { smear(K, pts, 0.2 * s, eo(sg(h, -0.02, 0.09)), ss(sg(h, 0.06, 0.26))); spark(K, hit.x, hit.y, h, { n: 5, dir: g, arc: 2 }); });
      blood(K, V.x, V.y, h, g + Math.PI + 0.4, { size: 0.55 * s });
    });
    K.over(() => dust(K, V.x, V.y, t - beats.at(-1) - 0.08, { n: 9, v: 0.9, size: 0.8 }));
  },

  shadow(t, K) {
    // The light drops, the villain's shadow crosses the floor and opens its eyes, then it strikes.
    const A = K.a, bs = K.bs, n = bs.length || 1, c = bs.length ? { x: bs.reduce((s, b) => s + b.x, 0) / n, y: bs.reduce((s, b) => s + b.y, 0) / n } : { x: A.x - 3, y: A.y + 1 };
    const g = dirOf(A, c), down = ss(sg(t, 0, 0.55)) * (1 - ss(sg(t, 2.9, 3.6))), grow = eo(sg(t, 0.25, 1.25)), T = 1.95, lunge = ei(sg(t, T - 0.16, T)), h = hold(t, T, 0.1) - T, p = K.pose(A);
    p.s *= 1 + 0.12 * down; p.top = 1;
    K.dim(0.3 * down);
    light(K, A.x - Math.cos(g) * 1.2, A.y - Math.sin(g) * 1.2, 5.5, [1.5, 0.9, 0.5], 0.9 * down);
    const L = (Math.max(2, dist(A, c)) * 1.28 + 0.7) * (0.35 + 0.65 * grow + 0.06 * lunge), d = g + Math.sin(t * 1.9) * 0.035 * (1 - lunge), ux = Math.cos(d), uy = Math.sin(d), cx = A.x + ux * L * 0.47, cy = A.y + uy * L * 0.47;
    for (const [q, al] of [[1.03, 0.5], [1, 0.93]]) K.d({ t: 'moves-a', ch: 'r', x: cx, y: cy, w: L * 0.66 * q * (0.72 + 0.28 * grow), h: L * 0.6 * q, r: g + 1.5708, c: [0.001, 0.001, 0.003], lo: 1, soft: 0.55, a: down * sg(t, 0.25, 0.5) * al, f1: 0.03 });
    const eye = sg(t, 1.15, 1.3) * (1 - sg(t, 2.6, 2.9)) * (1 - 0.9 * Math.exp(-(((t - 1.62) / 0.05) ** 2)));
    for (const sd of [-1, 1]) {
      const ex = cx + ux * L * 0.42 - uy * sd * L * 0.05, ey = cy + uy * L * 0.42 + ux * sd * L * 0.05;
      K.d({ k: 2, x: ex, y: ey, w: L * 0.026, h: L * 0.009, r: g + 1.57 + sd * 0.5, c: [2.4, 0.28, 0.04], add: 1, a: eye, soft: 0.5 });
      K.d({ k: 2, x: ex, y: ey, s: L * 0.06, c: [0.35, 0.05, 0.01], add: 1, a: eye * 0.5, soft: 2 });
    }
    K.over(() => K.type(K.words, A.x - 0.6, A.y - A.r - 0.65, t - 0.5, { len: 2.3, size: 0.5, in: 0.55, c: [0.42, 0.05, 0.03] }));
    bs.forEach((b, i) => {
      const q = h - Math.min(i, 8) * 0.06, w = dirOf(A, b), s = b.r / 0.46;
      if (q <= 0) { K.pose(b).r += Math.sin(t * 43 + i) * 0.02 * sg(t, 1, 1.9); return; }
      jolt(K, b, q, w, 0.6, 2.6);
      crack(K, b.x, b.y, q, { size: 0.7 * s, r: i * 2, stay: 0.9 });
      K.over(() => {
        for (let j = 0; j < 3; j++) { const pts = []; for (let k = 0; k <= 9; k++) { const u = k / 9 - 0.5, o = (j - 1) * 0.24 + u * u * 0.35; pts.push([b.x + (Math.cos(w) * u * 1.9 - Math.sin(w) * o) * s, b.y + (Math.sin(w) * u * 1.9 + Math.cos(w) * o) * s]); } smear(K, pts, 0.15 * s, eo(sg(q, 0, 0.1)), ss(sg(q, 0.3, 0.8)), { c: [0.34, 0.02, 0.012], c2: [0.01, 0, 0], a: 1 }); }
        dust(K, b.x, b.y, q, { n: 5, v: 0.9, a: 0.5, size: 0.7, c: [0.035, 0.033, 0.045], c2: [0.005, 0.005, 0.008], s: i * 4 });
      });
    });
  },

  window(t, K) {
    // Light falls through a chapel window that is not there; then the glass comes down.
    const V = K.bs[0], T = 1.3, h = hold(t, T, 0.08) - T, on = ss(sg(t, 0.1, 0.75)), R = Math.max(1.9, V.r + 1.3), drift = 0.16 * (1 - on), p = K.pose(K.a);
    p.z = 0.25 * Math.sin(sg(t, 0, 1.3) * 3.14);
    K.dim(0.68 * ss(sg(t, 0, 0.5)) * (1 - ss(sg(t, 2.2, 3))));
    if (h <= 0) {
      const o = { t: 'moves-a', ch: 'b', x: V.x + drift, y: V.y - drift * 2, s: R * mix(1.25, 1, on), r: t * 0.07, lo: 0, soft: 1 };
      for (let i = 0; i < 2; i++) K.d({ ...o, c: [13, 9.5, 5.2], c2: [0, 0, 0], mode: 'gain', a: on });
      K.d({ ...o, c: [0.55, 0.36, 0.15], add: 1, a: on * 0.6 });
    }
    K.over(() => {
      if (h <= 0) { for (let i = 0; i < 20; i++) { const g = rnd(i * 3.3) * 6.28, r = R * Math.sqrt(rnd(i * 7.7)) * 0.9, q = (t * 0.22 + rnd(i)) % 1; K.d({ k: 2, x: V.x + Math.cos(g) * r, y: V.y + Math.sin(g) * r - q * 0.6, s: 0.028 + 0.02 * rnd(i), c: [1.3, 1.05, 0.7], add: 1, a: on * Math.sin(q * 3.14) * 0.9, soft: 1 }); } return; }
      flash(K, V.x, V.y, h, 0.8, [2.1, 1.75, 1.2]);
      for (let i = 0; i < 30; i++) {
        const g = i * 2.39996, r0 = R * Math.sqrt((i + 0.5) / 30) * 0.92, u = cl(h / mix(0.5, 0.95, rnd(i * 1.3))), z = Math.sin(u * 3.14) * mix(0.2, 0.8, rnd(i)), r = r0 + eo(u) * mix(0.25, 1.05, rnd(i * 6)), a = 1 - sg(h, 1 + rnd(i) * 0.4, 1.7);
        const px = V.x + Math.cos(g) * r, py = V.y + Math.sin(g) * r, s = mix(0.07, 0.2, rnd(i * 2.2) ** 2) * (1 + z * 0.4), gl = 0.35 + 0.9 * Math.max(0, Math.sin(h * 11 + i * 2)) * (1 - u);
        shade(K, px + 0.05 + z * 0.2, py + 0.08 + z * 0.25, s * 1.2, 0.45 * a);
        K.d({ t: 'painted-c', ch: 'g', rc: cell([1, 5, 10, 14, 4, 0][i % 6], 4), x: px, y: py - z * 0.5, s, r: g + u * mix(-8, 8, rnd(i * 4)), c: [0.85 * gl, 0.66 * gl, 0.38 * gl], c2: [0.05, 0.035, 0.018], lo: 0.2, soft: 0.2, a });
      }
      dust(K, V.x, V.y, h, { n: 9, c: [0.26, 0.23, 0.17] });
    });
    if (h <= 0) return;
    for (const b of K.bs) { jolt(K, b, h - dist(b, V) * 0.04, dirOf(K.a, b), 0.25); K.pose(b).q += 0.16 * Math.exp(-h * 7); }
    crack(K, V.x, V.y, h, { size: 1, hot: [1.1, 0.7, 0.28] });
  },
};

/** Draw one moment of a move. */
export function playMove(move, t, K) {
  (PLAYS[move] ?? MORE_PLAYS[move] ?? OWN_PLAYS[move])?.(t, K);
}
