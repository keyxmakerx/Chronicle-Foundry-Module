/**
 * Draws one frame of edge weather on a 2D canvas from an `edgePlan`. It knows
 * nothing of Foundry, so the frame-cost bench (`bench/edge-weather/`) runs the
 * very code players get. Every particle is a function of the clock, so any
 * moment can be drawn again exactly. Particles in the clear middle of the
 * view are skipped, since the element's mask hides them anyway.
 */

import { CLEAR_INNER } from './_edge-weather.mjs';

/** Counts in a plan are for this view; a bigger or smaller view scales them by area, within limits. */
const REF_AREA = 1920 * 1080;

/** A few cheap random numbers per particle, made once per plan so a frame does no hashing. */
function seeds(n, salt) {
  const a = new Float32Array(n * 4);
  for (let i = 0; i < a.length; i++) {
    const x = Math.sin((i + 1) * 127.1 + salt * 311.7) * 43758.5453;
    a[i] = x - Math.floor(x);
  }
  return a;
}

/**
 * The plan made ready to draw at a view size (CSS pixels): counts scaled by
 * area and each set's random numbers made. Call again when the view resizes.
 * `inner` is the clear middle (reachInner), so drops are skipped where the
 * mask hides them at this person's reach.
 */
export function preparePlan(plan, cssW, cssH, inner = CLEAR_INNER) {
  const k = Math.max(0.4, Math.min(1.8, (cssW * cssH) / REF_AREA));
  const n = (v) => Math.round(v * k);
  return {
    ...plan,
    inner,
    rain: plan.rain.map((l, i) => ({ ...l, n: n(l.n), r: seeds(n(l.n), 11 + i) })),
    sand: (plan.sand || []).map((l, i) => ({ ...l, n: n(l.n), r: seeds(n(l.n), 61 + i) })),
    gusts: plan.gusts ? { ...plan.gusts, r: seeds(plan.gusts.n, 71) } : null,
    grit: plan.grit ? { ...plan.grit, n: n(plan.grit.n), r: seeds(n(plan.grit.n), 81) } : null,
    snow: plan.snow ? { ...plan.snow, n: n(plan.snow.n), r: seeds(n(plan.snow.n), 21) } : null,
    hail: plan.hail ? { ...plan.hail, n: n(plan.hail.n), r: seeds(n(plan.hail.n), 31) } : null,
    fog: plan.fog.map((f, i) => ({ ...f, radius: f.r, r: seeds(f.n, 41 + i) })),
    motes: plan.motes.map((m, i) => ({ ...m, n: n(m.n), r: seeds(n(m.n), 51 + i) })),
  };
}

const sprites = new Map();

/** A soft round blob in one colour, drawn once and stamped for fog banks. */
function blob(rgb) {
  const key = rgb.join(',');
  if (sprites.has(key)) return sprites.get(key);
  const c = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(64, 64) : Object.assign(document.createElement('canvas'), { width: 64, height: 64 });
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, `rgba(${key},1)`);
  grad.addColorStop(1, `rgba(${key},0)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  sprites.set(key, c);
  return c;
}

/**
 * Spread a 0..1 seed across the view, crowded into the outer fifth on each
 * side: wind-driven grit crosses the whole width, so only where it sits
 * across the wind decides whether the frame shows it.
 */
function edgeBias(u) {
  if (u < 0.35) return (u / 0.35) * 0.2;
  if (u < 0.7) return 1 - ((u - 0.35) / 0.35) * 0.2;
  return 0.2 + ((u - 0.7) / 0.3) * 0.6;
}

/** Positions wrap through the view with a margin, so nothing pops in at an edge. */
function wrap(v, n) {
  return ((v % n) + n) % n;
}

/** Seconds the weather takes to clear once it stops, or to build once it starts. */
export const LIFE_S = 2.6;

/**
 * How the weather comes and goes, per kind, instead of one fade: when it
 * stops, no new drop, flake or streak begins and the ones in the air carry on
 * out of view; snow and grit also thin as they go; fog and dust banks blow on
 * downwind as they clear. When it starts, drops begin at the edge they fall
 * from and banks roll in from upwind. `life` is `{on, at}` with `at` in the
 * same seconds as `t`; null means steady.
 * @param {{on:boolean, at:number}|null} life
 * @param {number} t
 * @returns {number} 0..1, how far into the change
 */
export function lifeProgress(life, t) {
  if (!life) return 1;
  return Math.max(0, Math.min(1, (t - life.at) / LIFE_S));
}

/** Whether a stopped weather has nothing left to draw. */
export function lifeDone(life, t) {
  return !!life && !life.on && t - life.at >= LIFE_S + 0.2;
}

/**
 * Whether a particle on its wrap cycle may be drawn: one that began falling
 * before the weather stopped finishes its fall; after a start only new ones
 * show. `base` and `v` are its start offset and speed along a wrap of `span`.
 */
function born(life, base, v, t, span) {
  if (!life || v <= 0) return true;
  const k = Math.floor((base + v * t) / span);
  const began = (k * span - base) / v;
  return life.on ? began >= life.at : began <= life.at;
}

/**
 * One frame. The canvas is `scale` canvas pixels per CSS pixel; positions are
 * worked out in CSS pixels and scaled once by the context transform.
 * @param {CanvasRenderingContext2D} g
 * @param {object} P - preparePlan's result
 * @param {number} t - seconds
 * @param {number} cssW
 * @param {number} cssH
 * @param {number} scale
 * @param {number} [flash] - 0..1 lightning brightness this frame
 * @param {Array<[number, number, number]>} [holes] - circles (x, y, r) kept free of drops: the tokens near the edge
 * @param {{on:boolean, at:number}|null} [life] - the weather starting or stopping (lifeProgress)
 */
export function drawEdge(g, P, t, cssW, cssH, scale, flash = 0, holes = [], life = null) {
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, g.canvas.width, g.canvas.height);
  g.setTransform(scale, 0, 0, scale, 0, 0);
  const hw = cssW / 2;
  const hh = cssH / 2;
  const skip = ((P.inner ?? CLEAR_INNER) - 0.04) ** 2;
  const clear = (x, y) => {
    const nx = (x - hw) / hw;
    const ny = (y - hh) / hh;
    if (nx * nx + ny * ny < skip) return true;
    for (let i = 0; i < holes.length; i++) {
      const hx = x - holes[i][0];
      const hy = y - holes[i][1];
      if (hx * hx + hy * hy < holes[i][2] * holes[i][2]) return true;
    }
    return false;
  };
  const W = cssW + 300;
  const H = cssH + 200;
  const dx = P.drift;
  const k = lifeProgress(life, t);
  // Snow, grit and banks thin as the weather goes and thicken as it comes.
  const thin = life ? (life.on ? k : 1 - k) : 1;

  for (const l of P.rain) {
    if (!l.n) continue;
    g.strokeStyle = `rgba(${l.rgb.join(',')},${l.a})`;
    g.lineWidth = l.w;
    g.lineCap = 'round';
    g.beginPath();
    for (let i = 0; i < l.n; i++) {
      const r = l.r;
      const v = l.v * (0.85 + r[i * 4 + 2] * 0.3);
      if (!born(life, r[i * 4 + 1] * H, v, t, H)) continue;
      const y = wrap(r[i * 4 + 1] * H + v * t, H) - 100;
      const x = wrap(r[i * 4] * W + y * dx, W) - 150;
      if (clear(x, y)) continue;
      g.moveTo(x, y);
      g.lineTo(x - l.len * dx, y - l.len);
    }
    g.stroke();
  }

  // Blowing sand: dust walls sweep through first, streaks run over them
  // along the wind, and a gust swells and passes.
  const wv = P.wind || { x: 1, y: 0, strength: 0.5 };
  if (P.gusts?.n && thin > 0) {
    const G = P.gusts;
    const img = blob(G.rgb);
    const ang = Math.atan2(wv.y, wv.x);
    const span = Math.abs(wv.x) >= Math.abs(wv.y) ? W + G.len : H + G.len;
    for (let i = 0; i < G.n; i++) {
      const r = G.r;
      const v = G.v * (0.75 + r[i * 4 + 2] * 0.5);
      const base = r[i * 4] * span;
      if (life && !born(life, base, v, t, span)) continue;
      const run = wrap(base + v * t, span) - G.len / 2;
      const cross = edgeBias(r[i * 4 + 1]);
      const along = Math.abs(wv.x) >= Math.abs(wv.y);
      const x = along ? (wv.x >= 0 ? run : W - run) - 150 : cross * W - 150;
      const y = along ? cross * H - 100 : (wv.y >= 0 ? run : H - run) - 100;
      const len = G.len * (0.7 + 0.6 * r[i * 4 + 3]);
      g.save();
      g.globalAlpha = G.a * thin * (0.7 + 0.3 * Math.sin(t * 0.8 + r[i * 4 + 3] * 6.28));
      g.translate(x, y);
      g.rotate(ang);
      g.drawImage(img, -len / 2, -G.thick / 2, len, G.thick);
      g.restore();
    }
  }
  for (const l of P.sand || []) {
    if (!l.n) continue;
    // Slow streaks take longer than LIFE_S to cross, so they fade as they go rather than vanish at the end.
    g.strokeStyle = `rgba(${l.rgb.join(',')},${l.a * (life && !life.on ? 1 - k : 1)})`;
    g.lineWidth = l.w;
    g.lineCap = 'round';
    g.beginPath();
    const along = Math.abs(wv.x) >= Math.abs(wv.y);
    const span = along ? W : H;
    for (let i = 0; i < l.n; i++) {
      const r = l.r;
      const v = l.v * (0.8 + r[i * 4 + 2] * 0.4);
      const base = r[i * 4] * span;
      if (!born(life, base, v, t, span)) continue;
      const run = wrap(base + v * t, span);
      const cross = edgeBias(r[i * 4 + 1]) + Math.sin(t * 0.9 + r[i * 4 + 3] * 6.28) * 0.01;
      const x = along ? (wv.x >= 0 ? run : W - run) - 150 : cross * W - 150;
      const y = along ? cross * H - 100 + (wv.y * (run - span / 2)) * 0.15 : (wv.y >= 0 ? run : H - run) - 100;
      const gust = 0.55 + 0.45 * Math.sin(x * 0.004 - t * 1.7 + r[i * 4 + 3]);
      if (gust < 0.35 || clear(x, y)) continue;
      const len = l.len * (0.6 + 0.6 * r[i * 4 + 3]) * gust;
      g.moveTo(x, y);
      g.lineTo(x - wv.x * len, y - wv.y * len);
    }
    g.stroke();
  }
  if (P.grit?.n) {
    const l = P.grit;
    const along = Math.abs(wv.x) >= Math.abs(wv.y);
    const span = along ? W : H;
    g.fillStyle = `rgba(${l.rgb.join(',')},${l.a * (life && !life.on ? 1 - k : 1)})`;
    g.beginPath();
    for (let i = 0; i < l.n; i++) {
      const r = l.r;
      const v = l.v * (0.6 + r[i * 4 + 2] * 0.8);
      const base = r[i * 4] * span;
      if (!born(life, base, v, t, span)) continue;
      const run = wrap(base + v * t, span);
      const cross = edgeBias(r[i * 4 + 1]) + Math.sin(t * 3 + r[i * 4 + 3] * 40) * 0.004;
      const x = along ? (wv.x >= 0 ? run : W - run) - 150 : cross * W - 150;
      const y = along ? cross * H - 100 : (wv.y >= 0 ? run : H - run) - 100;
      if (clear(x, y)) continue;
      const s = 0.7 + r[i * 4 + 3] * 1.1;
      g.rect(x, y, s * (along ? 2.2 : 1), s * (along ? 1 : 2.2));
    }
    g.fill();
  }

  if (P.hail?.n) {
    const l = P.hail;
    g.strokeStyle = `rgba(240,246,252,${l.a})`;
    g.lineWidth = l.size;
    g.lineCap = 'round';
    g.beginPath();
    for (let i = 0; i < l.n; i++) {
      const r = l.r;
      const v = l.v * (0.8 + r[i * 4 + 2] * 0.4);
      if (!born(life, r[i * 4 + 1] * H, v, t, H)) continue;
      const y = wrap(r[i * 4 + 1] * H + v * t, H) - 100;
      const x = wrap(r[i * 4] * W + y * dx * 0.6, W) - 150;
      if (clear(x, y)) continue;
      g.moveTo(x, y);
      g.lineTo(x - 5 * dx, y - 5);
    }
    g.stroke();
  }

  if (P.snow?.n && thin > 0) {
    const l = P.snow;
    g.fillStyle = `rgba(255,255,255,${l.a * thin})`;
    g.beginPath();
    for (let i = 0; i < l.n; i++) {
      const r = l.r;
      const v = l.v * (0.6 + r[i * 4 + 2] * 0.8);
      const s = l.size * (0.5 + r[i * 4 + 3]);
      if (life && !life.on && !born(life, r[i * 4 + 1] * H, v, t, H)) continue;
      const y = wrap(r[i * 4 + 1] * H + v * t, H) - 100;
      const x = wrap(r[i * 4] * W + v * t * dx * 1.5 + Math.sin(t * 1.3 + r[i * 4 + 3] * 6.28) * 10, W) - 150;
      if (clear(x, y)) continue;
      g.moveTo(x + s, y);
      g.arc(x, y, s, 0, 6.2832);
    }
    g.fill();
  }

  // Fog banks drift round the frame, never through the middle; coming and
  // going they ride the wind in from, or out to, the far side.
  const blowOff = life ? (life.on ? 1 - k : k) * Math.max(cssW, cssH) * 0.35 : 0;
  for (const f of P.fog) {
    if (thin <= 0) break;
    const img = blob(f.rgb);
    for (let i = 0; i < f.n; i++) {
      const r = f.r;
      const ang = r[i * 4] * 6.2832 + (t * f.v * (0.7 + r[i * 4 + 2] * 0.6)) / Math.max(cssW, cssH);
      const rr = 0.92 + r[i * 4 + 1] * 0.3;
      const rad = (0.7 + r[i * 4 + 3] * 0.6) * f.radius;
      const sign = life?.on ? -1 : 1;
      const x = hw + Math.cos(ang) * hw * rr + wv.x * blowOff * sign;
      const y = hh + Math.sin(ang) * hh * rr + wv.y * blowOff * sign;
      g.globalAlpha = f.a * thin;
      g.drawImage(img, x - rad, y - rad, rad * 2, rad * 2);
    }
    g.globalAlpha = 1;
  }

  for (const m of P.motes) {
    if (!m.n || thin <= 0) continue;
    g.fillStyle = `rgba(${m.rgb.join(',')},${m.a * thin})`;
    if (m.glow) g.globalCompositeOperation = 'lighter';
    g.beginPath();
    for (let i = 0; i < m.n; i++) {
      const r = m.r;
      const sp = 0.5 + 0.5 * r[i * 4 + 2];
      const s = m.size[0] + (m.size[1] - m.size[0]) * r[i * 4 + 3];
      const x = wrap(r[i * 4] * W + m.vx * sp * t + Math.sin(t * 0.7 + r[i * 4 + 3] * 6.28) * m.wob, W) - 150;
      const y = wrap(r[i * 4 + 1] * H + m.vy * sp * t + Math.cos(t * 0.5 + r[i * 4 + 2] * 6.28) * m.wob * 0.6, H) - 100;
      if (clear(x, y)) continue;
      g.moveTo(x + s, y);
      g.arc(x, y, s, 0, 6.2832);
    }
    g.fill();
    g.globalCompositeOperation = 'source-over';
  }

  if (flash > 0 && (!life || life.on)) {
    const c = P.flashRgb || [235, 240, 255];
    g.fillStyle = `rgba(${c.join(',')},${Math.min(0.14, flash * 0.14)})`;
    g.fillRect(0, 0, cssW, cssH);
  }
}
