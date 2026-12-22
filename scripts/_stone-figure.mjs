/**
 * The Sky Clock's day number as a piece of real stone: every pixel of
 * the painted stones is lit from their height map, so their broken planes,
 * ledges and cracks take light and shade from the globe's own sun or moon.
 * Pure: arrays in, arrays out.
 */

const clamp01 = (x) => Math.max(0, Math.min(1, x));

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

const speck = (i, j, k) => { const v = Math.sin(i * 12.9898 + j * 78.233 + k * 37.719) * 43758.5453; return v - Math.floor(v); };

/**
 * A field of flat facets meeting at hard creases, as struck rock breaks: a
 * jittered lattice of heights (0..1), each triangle of it one plane.
 */
function facets(x, y, cell, seed) {
  // Bent and leaned, so no crease runs level and no two facets match.
  const bx = x / cell + 0.35 * Math.sin(y / cell * 1.3 + seed) + y / cell * 0.45; const by = y / cell + 0.35 * Math.sin(x / cell * 1.1 + seed * 2.3);
  const i = Math.floor(bx); const j = Math.floor(by); const u = bx - i; const v = by - j;
  const a = speck(i, j, seed); const b = speck(i + 1, j, seed); const c = speck(i, j + 1, seed); const d = speck(i + 1, j + 1, seed);
  if (speck(i, j, seed + 9) > 0.5) return u + v < 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v);
  return u > v ? a + (b - a) * u + (d - b) * v : a + (d - c) * u + (c - a) * v;
}

/**
 * The stone itself: the way each pixel faces, how hollow it lies and its own
 * colour. `rock` is the painting's pixels (RGBA, w x h), `depth` its height
 * map (RGBA grey, white nearest), `thick` how far the stones stand out, in
 * pixels, `foot` how far down the picture the rubble begins (0..1) and `seed`
 * picks the facets, so each day breaks its own way.
 */
export function carve(alpha, rock, depth, w, h, thick, foot = 1, seed = 1) {
  const n = w * h; const lum = new Float32Array(n); const z0 = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    lum[i] = (rock[i * 4] * 0.3 + rock[i * 4 + 1] * 0.59 + rock[i * 4 + 2] * 0.11) / 255;
    z0[i] = alpha[i] * depth[i * 4] / 255;
  }
  const mean = soften(lum, w, h, Math.max(2, Math.round(thick * 0.3))); const mid = soften(lum, w, h, 1); const wide = soften(mean, w, h, Math.round(thick * 0.8));
  // The height map gives the broken planes; the painting's own grain roughens them, and its broad tones make them roll.
  const z = soften(z0, w, h, 1);
  for (let i = 0; i < n; i++) if (alpha[i]) z[i] = thick * (z[i] + 0.16 * (mid[i] - mean[i]) / (0.1 + mean[i]) + 0.5 * (mean[i] - 0.3) + 0.5 * (wide[i] - 0.3) + (i / w < h * foot ? 0.72 * facets(i % w, i / w, thick * 1.9, seed) + 0.26 * facets(i % w, i / w, thick * 0.75, seed + 5) : 0.5));
  const normal = new Float32Array(n * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x; if (!alpha[i]) continue;
      const l = x ? z[i - 1] : 0; const r = x < w - 1 ? z[i + 1] : 0;
      const u = y ? z[i - w] : 0; const b = y < h - 1 ? z[i + w] : 0;
      // Past the outline there is only air: a slope steeper than this would be a cliff the eye never sees.
      const nx = Math.max(-1.6, Math.min(1.6, (l - r) / 2)); const ny = Math.max(-1.6, Math.min(1.6, (u - b) / 2)); const k = 1 / Math.hypot(nx, ny, 1);
      normal[i * 3] = nx * k; normal[i * 3 + 1] = ny * k; normal[i * 3 + 2] = k;
    }
  }
  // How much sky each pixel sees: little down in a crack or under a ledge.
  const open = new Float32Array(n).fill(1);
  for (const r of [Math.max(1, Math.round(thick * 0.12)), Math.max(2, Math.round(thick * 0.45))]) {
    const zs = soften(z, w, h, r); const as = soften(alpha, w, h, r);
    for (let i = 0; i < n; i++) if (alpha[i]) open[i] *= 1 - 0.75 * clamp01((zs[i] / Math.max(0.05, as[i]) - z[i]) / (r * 1.1));
  }
  return { w, h, alpha, rock, lum, broad: mean, z, thick, foot, normal, open };
}

/** How much of the light reaches each pixel past the rock standing in its way (1 all, 0 none). */
function shadows(S, lx, ly, lz) {
  const { w, h, alpha, z, thick } = S; const out = new Float32Array(w * h).fill(1);
  const flat = Math.hypot(lx, ly); if (flat < 0.05) return out;
  const dx = lx / flat; const dy = ly / flat; const climb = lz / flat; const reach = thick * 1.3 / climb; const step = Math.max(1, reach / 22);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x; if (!alpha[i]) continue;
      let hid = 0;
      for (let s = step; s < reach; s += step) {
        const px = Math.round(x + dx * s); const py = Math.round(y + dy * s);
        if (px < 0 || py < 0 || px >= w || py >= h) break;
        // The further off the edge that throws it, the softer the shadow.
        const over = (z[py * w + px] - z[i] - s * climb) / (0.6 + s * 0.22);
        if (over > hid) { hid = over; if (hid >= 1) break; }
      }
      out[i] = 1 - clamp01(hid);
    }
  }
  return soften(out, w, h, 1);
}

/**
 * Light the carved stone into `out` (RGBA bytes). `L`: {x, y (toward the
 * light, screen axes), sun and sky and ground (0..1 linear-ish colours),
 * tint(rgb) => rgb for the stone's own colour, wet, cover ({c, k}: snow, sand
 * or ash lying on whatever faces up), soft (0..1, how far cloud scatters the
 * light)}.
 */
export function light(S, L, out) {
  const { w, h, alpha, rock, lum, broad, normal, open } = S;
  // The light comes across the face at a slant, so every broken plane takes its own tone and ledges throw shadows.
  const front = 0.36; const len = Math.hypot(L.x, L.y, front); const lx = L.x / len; const ly = L.y / len; const lz = front / len;
  const hl = Math.hypot(lx, ly, lz + 1); const hx = lx / hl; const hy = ly / hl; const hz = (lz + 1) / hl;
  const lit = shadows(S, lx, ly, lz);
  const gloss = 8 + 70 * L.wet; const shine = 0.015 + 0.22 * L.wet;
  for (let i = 0, n = w * h; i < n; i++) {
    const o = i * 4;
    if (!alpha[i]) { out[o + 3] = 0; continue; }
    const nx = normal[i * 3]; const ny = normal[i * 3 + 1]; const nz = normal[i * 3 + 2];
    const up = 0.5 - 0.5 * ny; const y = i / w / h; const x = (i % w) / w;
    // The side of the figure nearest the light is the brightest, and it falls away across the stones.
    const near = 0.28 + 1.05 * clamp01(0.45 + 0.75 * ((x - 0.5) * lx + (y - 0.5) * ly));
    const diff = Math.max(0, nx * lx + ny * ly + nz * lz) ** 1.15 * (1 - (1 - lit[i]) * (1 - 0.55 * L.soft)) * near;
    // The sky is above, so the stones darken toward their foot, where grass and rubble shut it out.
    const hollow = open[i] * (y > S.foot ? 0.8 : 0.24 + 0.76 * clamp01((S.foot + 0.08 - y) * 1.35)) * (0.55 + 0.45 * clamp01(lum[i] * 3.2));
    const spec = shine * lit[i] * Math.max(0, nx * hx + ny * hy + nz * hz) ** gloss;
    // Wet stone mirrors the bright sky off whatever slopes up to it, and in glints off the roughness of its face.
    const mirror = L.wet && L.wet * open[i] * (0.3 * clamp01((-ny - 0.12) * 1.6) + 1.5 * clamp01((-ny - 0.02) * 2) * clamp01((lum[i] - broad[i]) * 8));
    let cover = 0;
    if (L.cover) cover = L.cover.k * clamp01((-ny - 0.52 + (broad[i] - 0.25) * 0.5) * 3.2);
    for (let c = 0; c < 3; c++) {
      let a = (rock[o + c] / 255) ** (2.2 + 0.4 * L.wet) * L.tint[c];
      if (cover) a += (L.cover.c[c] - a) * cover;
      const v = a * (L.sun[c] * 2.5 * diff + (L.ground[c] + (L.sky[c] - L.ground[c]) * up) * hollow * 0.85) + L.sun[c] * spec * 0.25 + L.sky[c] * mirror * 0.26;
      out[o + c] = 255 * Math.min(1, v) ** (1 / 2.2);
    }
    out[o + 3] = 255 * alpha[i];
  }
  return out;
}

/** How little the stone stands out from the sky (0 not at all dull, 1 night or thick cloud). Snowlight is bright behind it. */
export function dullness(warm, cloud, snow) {
  if (!warm) return 1;
  const k = clamp01((cloud - 0.55) / 0.3);
  return k * k * (3 - 2 * k) * (1 - clamp01(snow));
}

/** The least time between two relights of the stones, in ms: each one costs a good part of a frame. */
export const RELIGHT_MS = 250;
/** How long a change of light still has to wait, in ms, after stones last lit at `last` (null: never). */
export const relightWait = (last, now) => (last === null ? 0 : Math.max(0, RELIGHT_MS - (now - last)));

const lin = (c) => (c / 255) ** 2.2;

/**
 * The light on the stone from the moment's sky: `x`, `y` toward the sun or
 * moon, its strength `k`, `warm` for the sun, `twi` for how low it stands,
 * `amb` the sky's own colour (0..255) and `S` the weather on the stone
 * (`stoneWeather`). `soft` is how much cloud stands in front of the sun,
 * `dull` how hard the light makes the number to read (`dullness`).
 */
export function stoneLight({ x, y, k, warm, twi, amb, S, soft = 0, dull = 0 }) {
  const low = warm ? twi : 0;
  const beam = warm ? [1.05, 0.9 - 0.36 * low, 0.7 - 0.45 * low] : [0.76, 0.85, 1];
  const power = warm ? 0.5 + 3 * k : 0.75 + 2.3 * k;
  let sun = beam.map((c) => c * power);
  // The sky lights whatever the sun doesn't; by night a little is always left, so the number can be read.
  let sky = amb.map((c, i) => (warm ? 0.3 : 0.55) * [0.74, 0.91, 1.14][i] + 1.5 * lin(c));
  if (S.grey) { const g = (c) => { const m = (c[0] + c[1] + c[2]) / 3; return c.map((v) => v + (m - v) * S.grey); }; sun = g(sun); sky = g(sky); }
  // Cloud scatters the light: less from the sun's own side, more from the whole sky.
  if (warm && soft) { sun = sun.map((c) => c * (1 - 0.5 * soft)); sky = sky.map((c, i) => c * (1 + 0.35 * soft) + sun[i] * 0.22 * soft); }
  // Where the sky behind is as grey or dark as the stone, the face is lit a little more so the number still reads.
  const lift = 1 + ((warm ? 0.45 : 0.9) + 0.6 * S.wet) * dull; sun = sun.map((c) => c * lift); sky = sky.map((c) => c * lift);
  const dark = (1 - 0.62 * S.wet) * (1 - 0.65 * S.soot) * (1 + 0.5 * S.heat);
  const cover = S.snow > 0.05 ? { c: [0.8, 0.85, 0.92], k: Math.min(1, S.snow * 1.2) }
    : S.hail > 0.05 ? { c: [0.66, 0.72, 0.8], k: S.hail * 0.7 }
      : S.dust?.k > 0.05 ? { c: S.dust.c.map((c) => lin(c) * 0.55 + lin(110) * 0.35), k: S.dust.k * 0.7 } : null;
  return { x, y, sun, sky, ground: sky.map((c) => c * 0.35), tint: [dark, dark, dark * (1 - 0.12 * S.heat)], wet: S.wet, cover, soft };
}
