/**
 * Draws one frame of edge weather on a 2D canvas from an `edgePlan`. It knows
 * nothing of Foundry, so the frame-cost bench (`bench/edge-weather/`) runs the
 * very code players get. Every particle is a function of the clock, so any
 * moment can be drawn again exactly. Particles in the clear middle of the
 * view are skipped, since the element's mask hides them anyway.
 */

import { drawShapes } from './_edge-weather-shapes.mjs';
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
    frost: plan.frost ? { ...plan.frost, r: seeds(plan.frost.n, 101) } : null,
    shapes: (plan.shapes || []).map((sh, i) => {
      for (const name of SHAPE_ART[sh.kind] || []) loadArt(name);
      return { ...sh, seed: 7919 * (i + 1) + (sh.salt | 0) };
    }),
    snow: plan.snow ? { ...plan.snow, n: n(plan.snow.n), r: seeds(n(plan.snow.n), 21) } : null,
    hail: plan.hail ? { ...plan.hail, n: n(plan.hail.n), r: seeds(n(plan.hail.n), 31) } : null,
    fog: plan.fog.map((f, i) => ({ ...f, radius: f.r, r: seeds(f.n, 41 + i) })),
    motes: plan.motes.map((m, i) => ({ ...m, n: n(m.n), r: seeds(n(m.n), 51 + i) })),
  };
}

const sprites = new Map();

/** Which painted pictures each shape draws with, so a plan asks for them before its first frame. */
const SHAPE_ART = { funnel: ['vortex'], rift: ['rift'], aurora: ['aurora'] };
let artBase = null;
try { artBase = new URL('../assets/weather/', import.meta.url).href; } catch { /* no module URL: code-drawn shapes only */ }
const pictures = new Map();

/** Start loading a painted picture once; a failure leaves it null for good, and the shape draws in code. */
function loadArt(name) {
  if (pictures.has(name)) return pictures.get(name);
  const p = { img: null };
  pictures.set(name, p);
  if (!artBase || typeof Image !== 'function') return p;
  const im = new Image();
  im.onload = () => { p.img = im; };
  im.crossOrigin = 'anonymous';
  im.src = `${artBase}${name}.webp`;
  return p;
}

/**
 * A painted picture (white paint, its strength in alpha) tinted one colour,
 * made once per colour; null until the picture has loaded.
 */
function art(name, rgb) {
  const img = loadArt(name).img;
  if (!img) return null;
  const key = `art:${name}:${rgb.join(',')}`;
  if (sprites.has(key)) return sprites.get(key);
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const c = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = `rgb(${rgb.join(',')})`;
  g.fillRect(0, 0, w, h);
  sprites.set(key, c);
  return c;
}

/** A scratch canvas a shape may paint into before enlarging it, one per name and resized as the view is. */
art.layer = (name, w, h) => {
  const key = `layer:${name}`;
  let c = sprites.get(key);
  if (!c) {
    c = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
    sprites.set(key, c);
  }
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  return c;
};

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
 * A ragged puff of dust: soft round falloff broken up by layered noise, so a
 * cloud of sand has grain and edges instead of a smooth gradient. Drawn once
 * per colour; where the canvas can't give pixels it falls back to a blob.
 */
function puff(rgb, crisp = false) {
  const key = `puff:${rgb.join(',')}:${crisp ? 1 : 0}`;
  if (sprites.has(key)) return sprites.get(key);
  const N = 96;
  const c = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(N, N) : Object.assign(document.createElement('canvas'), { width: N, height: N });
  const g = c.getContext('2d');
  if (!g?.createImageData || !g.putImageData) {
    const b = blob(rgb);
    sprites.set(key, b);
    return b;
  }
  const img = g.createImageData(N, N);
  const grid = (n, salt) => {
    const v = seeds(n * n, salt);
    return (x, y) => {
      const fx = x * (n - 1);
      const fy = y * (n - 1);
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const x1 = Math.min(n - 1, x0 + 1);
      const y1 = Math.min(n - 1, y0 + 1);
      const sx = fx - x0;
      const sy = fy - y0;
      const at = (a, b) => v[b * n + a];
      const top = at(x0, y0) + (at(x1, y0) - at(x0, y0)) * sx;
      const bot = at(x0, y1) + (at(x1, y1) - at(x0, y1)) * sx;
      return top + (bot - top) * sy;
    };
  };
  // Crisp is frost: finer grain and a hard edge, so it reads as crystals, not cloud.
  const o1 = grid(crisp ? 9 : 5, 91);
  const o2 = grid(crisp ? 17 : 9, 92);
  const o3 = grid(crisp ? 33 : 17, 93);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const u = x / (N - 1);
      const w = y / (N - 1);
      const d = Math.hypot(u - 0.5, w - 0.5) * 2;
      const fall = Math.max(0, 1 - d * d) ** 1.6;
      const n = o1(u, w) * 0.55 + o2(u, w) * 0.3 + o3(u, w) * 0.15;
      const a = Math.max(0, Math.min(1, crisp ? (n - 0.42) * 3.4 : (n - 0.3) * 1.9)) * fall;
      const i = (y * N + x) * 4;
      img.data[i] = rgb[0];
      img.data[i + 1] = rgb[1];
      img.data[i + 2] = rgb[2];
      img.data[i + 3] = Math.round(a * 255);
    }
  }
  g.putImageData(img, 0, 0);
  sprites.set(key, c);
  return c;
}

/**
 * A whole dust cloud as one sprite: a darker puff low and behind for body, a
 * light one over it and a second, fainter one trailing, so drawing a cloud
 * is a single stamp per frame.
 */
function cloud(rgb, shade) {
  const key = `cloud:${rgb.join(',')}:${shade ? shade.join(',') : ''}`;
  if (sprites.has(key)) return sprites.get(key);
  const Wc = 192;
  const Hc = 112;
  const c = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(Wc, Hc) : Object.assign(document.createElement('canvas'), { width: Wc, height: Hc });
  const g = c.getContext('2d');
  if (!g?.drawImage) return puff(rgb);
  if (shade) {
    g.globalAlpha = 0.55;
    g.drawImage(puff(shade), 6, 22, Wc * 0.9, Hc * 0.8);
  }
  g.globalAlpha = 1;
  g.drawImage(puff(rgb), 14, 6, Wc * 0.62, Hc * 0.82);
  g.globalAlpha = 0.6;
  g.drawImage(puff(rgb), Wc * 0.36, 16, Wc * 0.6, Hc * 0.8);
  g.globalAlpha = 1;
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
 * Draw a funnel the Director pinned to a spot (`at`, screen pixels, with its
 * radius) on its own unmasked canvas, so it shows in the middle of the view.
 * It comes and goes with the rest of the weather.
 */
export function drawStorm(g, shape, at, t, cssW, cssH, scale, life = null) {
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, g.canvas.width, g.canvas.height);
  if (!shape || !at) return;
  const k = lifeProgress(life, t);
  const thin = life ? (life.on ? k : 1 - k) : 1;
  g.setTransform(scale, 0, 0, scale, 0, 0);
  drawShapes(g, [{ ...shape, at }], t, cssW, cssH, thin, puff, art);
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
 * @param {{seed:number, age:number, left?:number, right?:number}|null} [bolt] - a lightning strike: its seed, seconds since it began and where the open view ends on each side
 */
export function drawEdge(g, P, t, cssW, cssH, scale, flash = 0, holes = [], life = null, bolt = null) {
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

  // Blowing sand: textured dust clouds roll through first, then streams of
  // grit ride over them in waves. Both run straight along the wind's main
  // axis, never on a slant, so the storm reads as air moving, not as rain.
  const wv = P.wind || { x: 1, y: 0, strength: 0.5 };
  const along = Math.abs(wv.x) >= Math.abs(wv.y);
  const sgn = (along ? wv.x : wv.y) >= 0 ? 1 : -1;
  const place = (run, cross, span) => {
    const a = sgn > 0 ? run : span - run;
    return along ? [a - 150, cross * H - 100] : [cross * W - 150, a - 100];
  };
  const going = life && !life.on ? 1 - k : 1;
  if (P.gusts?.n && thin > 0) {
    const G = P.gusts;
    const img = cloud(G.rgb, G.shade || null);
    const span = (along ? W : H) + G.len;
    for (let i = 0; i < G.n; i++) {
      const r = G.r;
      const v = G.v * (0.75 + r[i * 4 + 2] * 0.5);
      const base = r[i * 4] * span;
      if (life && !born(life, base, v, t, span)) continue;
      const run = wrap(base + v * t, span) - G.len / 2;
      const cross = edgeBias(r[i * 4 + 1]) + Math.sin(t * 0.5 + r[i * 4 + 3] * 6.28) * 0.025;
      const [x, y] = place(run, cross, span - G.len);
      // One stamp per cloud; it swells and thins a little as it rolls, so it billows.
      const swell = 1 + 0.08 * Math.sin(t * 0.6 + r[i * 4 + 3] * 6.28);
      const len = G.len * (0.6 + 0.7 * r[i * 4 + 3]) * swell;
      const thick = G.thick * (0.7 + 0.6 * r[i * 4 + 2]) / swell;
      g.globalAlpha = G.a * thin * (0.75 + 0.25 * Math.sin(t * 0.7 + r[i * 4 + 3] * 6.28));
      if (along) {
        const flip = sgn < 0;
        if (flip) { g.save(); g.translate(x, y); g.scale(-1, 1); g.drawImage(img, -len / 2, -thick / 2, len, thick); g.restore(); }
        else g.drawImage(img, x - len / 2, y - thick / 2, len, thick);
      } else {
        g.save();
        g.translate(x, y);
        g.rotate(Math.PI / 2);
        g.drawImage(img, -len / 2, -thick / 2, len, thick);
        g.restore();
      }
    }
    g.globalAlpha = 1;
  }
  for (const l of P.sand || []) {
    if (!l.n) continue;
    // Streams take longer than LIFE_S to cross, so they fade as they go rather than vanish at the end.
    g.strokeStyle = `rgba(${l.rgb.join(',')},${l.a * going})`;
    g.lineWidth = l.w;
    g.lineCap = 'round';
    g.beginPath();
    const span = along ? W : H;
    for (let i = 0; i < l.n; i++) {
      const r = l.r;
      const v = l.v * (0.8 + r[i * 4 + 2] * 0.4);
      const base = r[i * 4] * span;
      if (!born(life, base, v, t, span)) continue;
      const run = wrap(base + v * t, span);
      // The stream a grain rides in waves across the wind as it goes.
      const ph = run * 0.011 + r[i * 4 + 3] * 6.28 - t * 0.8;
      const cross = edgeBias(r[i * 4 + 1]);
      const [x, y] = place(run, cross, span);
      const off = Math.sin(ph) * 9;
      const px = along ? x : x + off;
      const py = along ? y + off : y;
      if (clear(px, py)) continue;
      const len = l.len * (0.6 + 0.8 * r[i * 4 + 3]);
      // A slight bow, ending level with where it began: never a slant.
      const bend = Math.cos(ph) * len * 0.12;
      g.moveTo(px, py);
      if (along) g.quadraticCurveTo(px - sgn * len / 2, py - bend, px - sgn * len, py);
      else g.quadraticCurveTo(px - bend, py - sgn * len / 2, px, py - sgn * len);
    }
    g.stroke();
  }
  if (P.grit?.n) {
    const l = P.grit;
    const span = along ? W : H;
    g.fillStyle = `rgba(${l.rgb.join(',')},${l.a * going})`;
    g.beginPath();
    for (let i = 0; i < l.n; i++) {
      const r = l.r;
      const v = l.v * (0.6 + r[i * 4 + 2] * 0.8);
      const base = r[i * 4] * span;
      if (!born(life, base, v, t, span)) continue;
      const run = wrap(base + v * t, span);
      const [x, y0] = place(run, edgeBias(r[i * 4 + 1]), span);
      const off = Math.sin(run * 0.011 + r[i * 4 + 3] * 6.28 - t * 0.8) * 9;
      const px = along ? x : x + off;
      const py = along ? y0 + off : y0;
      if (clear(px, py)) continue;
      const sz = 0.7 + r[i * 4 + 3] * 1.1;
      g.rect(px, py, sz * (along ? 2.2 : 1), sz * (along ? 1 : 2.2));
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
    // Ragged puffs, not smooth discs, so a bank has wisps and thin places.
    const img = puff(f.rgb);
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

  drawShapes(g, P.shapes, t, cssW, cssH, thin, puff, art);

  // Frost creeps in from the frame's edge over FROST_S once the cold comes,
  // and thaws as it goes; it never moves, so it is drawn from fixed seeds.
  if (P.frost?.n && thin > 0) {
    const F = P.frost;
    const img = puff(F.rgb, true);
    const grow = life?.on ? Math.min(1, (t - life.at) / FROST_S) : 1;
    const per = 2 * (cssW + cssH);
    for (let i = 0; i < F.n; i++) {
      const r = F.r;
      let d = r[i * 4] * per;
      const inset = (r[i * 4 + 1] ** 2 * F.depth) * (0.4 + 0.6 * grow);
      let x;
      let y;
      if (d < cssW) { x = d; y = inset; } else if ((d -= cssW) < cssH) { x = cssW - inset; y = d; } else if ((d -= cssH) < cssW) { x = cssW - d; y = cssH - inset; } else { x = inset; y = cssH - (d - cssW); }
      const size = F.size * (0.6 + 0.8 * r[i * 4 + 2]) * (0.5 + 0.5 * grow);
      g.globalAlpha = F.a * thin * grow * (0.7 + 0.3 * r[i * 4 + 3]);
      g.drawImage(img, x - size / 2, y - size / 2, size, size);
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
  if (bolt && bolt.age >= 0 && bolt.age < BOLT_S && (!life || life.on)) {
    // Bright while the sky flashes, then a short afterglow.
    const a = bolt.age < 0.2 ? 1 : 1 - (bolt.age - 0.2) / (BOLT_S - 0.2);
    drawBolt(g, boltPath(bolt.seed, bolt.right || cssW, cssH, bolt.left || 0), a, P.flashRgb || [225, 232, 255]);
  }
}

/** Seconds frost takes to creep in from the edge once the cold arrives. */
export const FROST_S = 18;

/** Seconds a bolt stays on screen, flash and afterglow together. */
export const BOLT_S = 0.45;

/** A small seeded random source, so both flashes of a strike draw the same bolt. */
function rng(seed) {
  let a = (Math.floor(seed) >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A forked bolt from the top of the view down one side, kept to the outer
 * band the frame shows: a jagged main stroke and two or three branches.
 * `right` and `left` are where the open view ends on each side (the sidebar,
 * the scene controls), so a bolt is never struck behind them.
 * @returns {{w:number, pts:number[][]}[]} strokes, main first
 */
export function boltPath(seed, right, cssH, left = 0) {
  const R = rng(seed);
  const onLeft = R() < 0.5;
  const open = Math.max(200, right - left);
  const x0 = onLeft ? left + 30 + R() * open * 0.18 : right - 30 - R() * open * 0.18;
  const out = onLeft ? -1 : 1;
  const steps = 9 + Math.floor(R() * 5);
  const drop = (cssH * (0.38 + R() * 0.2)) / steps;
  const main = [[x0, -8]];
  for (let i = 1; i <= steps; i++) {
    const [px, py] = main[i - 1];
    main.push([px + (R() - 0.45) * 46 + out * 6, py + drop * (0.7 + R() * 0.6)]);
  }
  const strokes = [{ w: 2.4, pts: main }];
  const forks = 2 + Math.floor(R() * 2);
  for (let f = 0; f < forks; f++) {
    const from = main[2 + Math.floor(R() * (steps - 4))];
    const dir = R() < 0.6 ? out : -out;
    const pts = [from];
    for (let i = 1; i <= 3 + Math.floor(R() * 3); i++) {
      const [px, py] = pts[i - 1];
      pts.push([px + dir * (14 + R() * 26), py + drop * (0.4 + R() * 0.5)]);
    }
    strokes.push({ w: 1.2, pts });
  }
  return strokes;
}

function drawBolt(g, strokes, a, rgb) {
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const line = (pts) => {
    g.beginPath();
    g.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
    g.stroke();
  };
  for (const s of strokes) {
    g.strokeStyle = `rgba(${rgb.join(',')},${0.22 * a})`;
    g.lineWidth = s.w * 5;
    line(s.pts);
  }
  for (const s of strokes) {
    g.strokeStyle = `rgba(255,255,255,${0.95 * a})`;
    g.lineWidth = s.w;
    line(s.pts);
  }
}
