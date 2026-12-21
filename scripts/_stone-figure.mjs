/**
 * The Sky Clock's day number as a piece of real stone: a height is built
 * from the number's outline and the relief of a photographed rock, and every
 * pixel is lit from it, so its bevels, chips and pits catch the globe's own
 * sun or moon. Pure: arrays in, arrays out.
 */

const clamp01 = (x) => Math.max(0, Math.min(1, x));

/**
 * How far each inside pixel lies from the outline, in pixels (0 outside).
 * Two passes of a chamfer; close enough to the true distance for a bevel.
 */
export function edgeDistance(alpha, w, h) {
  const d = new Float32Array(w * h);
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : d[y * w + x]);
  for (let i = 0; i < d.length; i++) d[i] = alpha[i] > 0.5 ? 1e4 : 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x; if (!d[i]) continue;
      d[i] = Math.min(d[i], at(x - 1, y) + 1, at(x, y - 1) + 1, at(x - 1, y - 1) + 1.414, at(x + 1, y - 1) + 1.414);
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x; if (!d[i]) continue;
      d[i] = Math.min(d[i], at(x + 1, y) + 1, at(x, y + 1) + 1, at(x + 1, y + 1) + 1.414, at(x - 1, y + 1) + 1.414);
    }
  }
  return d;
}

/** A box blur of `a` (w x h) by `r` pixels, across and then down. */
function soften(a, w, h, r) {
  const run = (src, n, m, at) => {
    const out = new Float32Array(src.length);
    for (let j = 0; j < m; j++) {
      for (let i = 0; i < n; i++) {
        let sum = 0; let c = 0;
        for (let k = Math.max(0, i - r); k <= Math.min(n - 1, i + r); k++) { sum += src[at(k, j)]; c++; }
        out[at(i, j)] = sum / c;
      }
    }
    return out;
  };
  return run(run(a, w, h, (i, j) => j * w + i), h, w, (i, j) => i * w + j);
}

/**
 * The stone itself: the way each pixel faces, how hollow it lies and its own
 * colour. `rock` is the photograph's pixels under the figure (RGBA, w x h);
 * `bevel` is the width of the worn edge in pixels.
 */
export function carve(alpha, rock, w, h, bevel) {
  const d = edgeDistance(alpha, w, h);
  const n = w * h;
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) lum[i] = (rock[i * 4] * 0.3 + rock[i * 4 + 1] * 0.59 + rock[i * 4 + 2] * 0.11) / 255;
  // Facets a chisel's width across carry the shape; the fine grain only roughens it.
  const broad = soften(lum, w, h, Math.max(1, Math.round(bevel * 0.55))); const fine = soften(lum, w, h, 1);
  let z = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (!alpha[i]) continue;
    // The worn edge wanders in and out with the rock, so it reads as broken, not machined.
    const t = clamp01((d[i] - 0.5) / (bevel * (0.6 + 1.6 * broad[i])));
    z[i] = bevel * (Math.sqrt(1 - (1 - t) * (1 - t)) * 1.1 + ((broad[i] - 0.3) * 2.6 + (fine[i] - broad[i]) * 0.7) * (0.3 + 0.7 * t));
  }
  z = soften(z, w, h, 1);
  const normal = new Float32Array(n * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x; if (!alpha[i]) continue;
      const l = x ? z[i - 1] : 0; const r = x < w - 1 ? z[i + 1] : 0;
      const u = y ? z[i - w] : 0; const b = y < h - 1 ? z[i + w] : 0;
      const nx = (l - r) / 2; const ny = (u - b) / 2; const k = 1 / Math.hypot(nx, ny, 1);
      normal[i * 3] = nx * k; normal[i * 3 + 1] = ny * k; normal[i * 3 + 2] = k;
    }
  }
  return { w, h, alpha, rock, lum, broad, normal };
}

/**
 * Light the carved stone into `out` (RGBA bytes). `L`: {x, y (toward the
 * light, screen axes), sun and sky and ground (0..1 linear-ish colours),
 * tint(rgb) => rgb for the stone's own colour, wet, cover ({c, k}: snow, sand
 * or ash lying on whatever faces up)}.
 */
export function light(S, L, out) {
  const { w, h, alpha, rock, lum, broad, normal } = S;
  // The light stands well in front of the figure, so the face is lit and the edges tell which side it comes from.
  const len = Math.hypot(L.x, L.y, 0.62); const lx = L.x / len; const ly = L.y / len; const lz = 0.62 / len;
  const hl = Math.hypot(lx, ly, lz + 1); const hx = lx / hl; const hy = ly / hl; const hz = (lz + 1) / hl;
  const gloss = 8 + 34 * L.wet; const shine = 0.015 + 0.6 * L.wet;
  for (let i = 0, n = w * h; i < n; i++) {
    const o = i * 4;
    if (!alpha[i]) { out[o + 3] = 0; continue; }
    const nx = normal[i * 3]; const ny = normal[i * 3 + 1]; const nz = normal[i * 3 + 2];
    const diff = Math.max(0, nx * lx + ny * ly + nz * lz);
    const up = 0.5 - 0.5 * ny;
    // Pits stay dark, and so does the foot, close to the ground.
    const hollow = (0.45 + 0.55 * clamp01(lum[i] * 3.2)) * Math.min(1, 0.35 + (h - i / w) / h * 4);
    const spec = shine * Math.max(0, nx * hx + ny * hy + nz * hz) ** gloss;
    let cover = 0;
    if (L.cover) cover = L.cover.k * clamp01((-ny - 0.18 + (broad[i] - 0.25) * 0.7) * 3);
    for (let c = 0; c < 3; c++) {
      let a = (rock[o + c] / 255) ** 2.2 * L.tint[c];
      if (cover) a += (L.cover.c[c] - a) * cover;
      const v = a * (L.sun[c] * diff * Math.min(1, 0.5 + hollow) + (L.ground[c] + (L.sky[c] - L.ground[c]) * up) * hollow) + L.sun[c] * spec * 0.25;
      out[o + c] = 255 * Math.min(1, v) ** (1 / 2.2);
    }
    out[o + 3] = 255 * alpha[i];
  }
  return out;
}

const lin = (c) => (c / 255) ** 2.2;

/**
 * The light on the stone from the moment's sky: `x`, `y` toward the sun or
 * moon, its strength `k`, `warm` for the sun, `twi` for how low it stands,
 * `amb` the sky's own colour (0..255) and `S` the weather on the stone
 * (`stoneWeather`).
 */
export function stoneLight({ x, y, k, warm, twi, amb, S }) {
  const low = warm ? twi : 0;
  const beam = warm ? [1, 0.93 - 0.36 * low, 0.8 - 0.52 * low] : [0.76, 0.85, 1];
  const power = warm ? 0.5 + 3 * k : 0.35 + 1.5 * k;
  let sun = beam.map((c) => c * power);
  // The sky lights whatever the sun doesn't; by night a little is always left, so the number can be read.
  let sky = amb.map((c, i) => (warm ? 0.3 : 0.55) * [0.8, 0.92, 1.1][i] + 1.5 * lin(c));
  if (S.grey) { const g = (c) => { const m = (c[0] + c[1] + c[2]) / 3; return c.map((v) => v + (m - v) * S.grey); }; sun = g(sun); sky = g(sky); }
  const dark = (1 - 0.5 * S.wet) * (1 - 0.65 * S.soot) * (1 + 0.5 * S.heat);
  const cover = S.snow > 0.05 ? { c: [0.8, 0.85, 0.92], k: Math.min(1, S.snow * 1.2) }
    : S.hail > 0.05 ? { c: [0.66, 0.72, 0.8], k: S.hail * 0.7 }
      : S.dust?.k > 0.05 ? { c: S.dust.c.map((c) => lin(c) * 0.55 + lin(110) * 0.35), k: S.dust.k * 0.7 } : null;
  return { x, y, sun, sky, ground: sky.map((c) => c * 0.35), tint: [dark, dark, dark * (1 - 0.12 * S.heat)], wet: S.wet, cover };
}
