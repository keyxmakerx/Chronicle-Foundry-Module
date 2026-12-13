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

/** Positions wrap through the view with a margin, so nothing pops in at an edge. */
function wrap(v, n) {
  return ((v % n) + n) % n;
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
 */
export function drawEdge(g, P, t, cssW, cssH, scale, flash = 0, holes = []) {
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

  for (const l of P.rain) {
    if (!l.n) continue;
    g.strokeStyle = `rgba(${l.rgb.join(',')},${l.a})`;
    g.lineWidth = l.w;
    g.lineCap = 'round';
    g.beginPath();
    for (let i = 0; i < l.n; i++) {
      const r = l.r;
      const v = l.v * (0.85 + r[i * 4 + 2] * 0.3);
      const y = wrap(r[i * 4 + 1] * H + v * t, H) - 100;
      const x = wrap(r[i * 4] * W + y * dx, W) - 150;
      if (clear(x, y)) continue;
      g.moveTo(x, y);
      g.lineTo(x - l.len * dx, y - l.len);
    }
    g.stroke();
  }

  if (P.hail?.n) {
    const l = P.hail;
    g.strokeStyle = `rgba(240,246,252,${l.a})`;
    g.lineWidth = l.size;
    g.lineCap = 'round';
    g.beginPath();
    for (let i = 0; i < l.n; i++) {
      const r = l.r;
      const y = wrap(r[i * 4 + 1] * H + l.v * (0.8 + r[i * 4 + 2] * 0.4) * t, H) - 100;
      const x = wrap(r[i * 4] * W + y * dx * 0.6, W) - 150;
      if (clear(x, y)) continue;
      g.moveTo(x, y);
      g.lineTo(x - 5 * dx, y - 5);
    }
    g.stroke();
  }

  if (P.snow?.n) {
    const l = P.snow;
    g.fillStyle = `rgba(255,255,255,${l.a})`;
    g.beginPath();
    for (let i = 0; i < l.n; i++) {
      const r = l.r;
      const v = l.v * (0.6 + r[i * 4 + 2] * 0.8);
      const s = l.size * (0.5 + r[i * 4 + 3]);
      const y = wrap(r[i * 4 + 1] * H + v * t, H) - 100;
      const x = wrap(r[i * 4] * W + v * t * dx * 1.5 + Math.sin(t * 1.3 + r[i * 4 + 3] * 6.28) * 10, W) - 150;
      if (clear(x, y)) continue;
      g.moveTo(x + s, y);
      g.arc(x, y, s, 0, 6.2832);
    }
    g.fill();
  }

  // Fog banks drift round the frame, never through the middle.
  for (const f of P.fog) {
    const img = blob(f.rgb);
    for (let i = 0; i < f.n; i++) {
      const r = f.r;
      const ang = r[i * 4] * 6.2832 + (t * f.v * (0.7 + r[i * 4 + 2] * 0.6)) / Math.max(cssW, cssH);
      const rr = 0.92 + r[i * 4 + 1] * 0.3;
      const rad = (0.7 + r[i * 4 + 3] * 0.6) * f.radius;
      const x = hw + Math.cos(ang) * hw * rr;
      const y = hh + Math.sin(ang) * hh * rr;
      g.globalAlpha = f.a;
      g.drawImage(img, x - rad, y - rad, rad * 2, rad * 2);
    }
    g.globalAlpha = 1;
  }

  for (const m of P.motes) {
    if (!m.n) continue;
    g.fillStyle = `rgba(${m.rgb.join(',')},${m.a})`;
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

  if (flash > 0) {
    g.fillStyle = `rgba(235,240,255,${Math.min(0.14, flash * 0.14)})`;
    g.fillRect(0, 0, cssW, cssH);
  }
}
