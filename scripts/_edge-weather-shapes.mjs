/**
 * Chronicle Sync - the weathers whose main feature is a shape, not a fall:
 * a funnel (tornado, waterspout, dust devil), leviathans' shadows passing
 * overhead, a rift's light, an eruption's glow and bombs, meteors and an
 * aurora's light on the ground. Drawn in the same frame as the rest of the
 * edge weather, seen from above as a map is, and kept to the edge band the
 * mask leaves.
 *
 * Each drawer is pure canvas work on numbers it is given: no Foundry, no
 * pictures of its own. The caller lends the cloud sprite and, once they have
 * loaded, the painted pictures (`art(name, rgb)`, tinted); until then, or if
 * one fails, the shape draws in code alone.
 */

const TAU = Math.PI * 2;

// Foundry's sidebar covers the right of the view, so a shape that sits in
// one place picks the top, bottom or left, and keeps to the left two thirds
// of the top and bottom.
const OPEN_SIDES = [0, 2, 3];
const openSide = (u) => OPEN_SIDES[Math.min(2, Math.floor(u * 3))];
const OPEN_U = 0.66;

/** A repeatable 0..1 from a seed and a counter, so a moment draws the same twice. */
export function hash(seed, i) {
  let h = Math.imul((seed | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(i | 0, 0xc2b2ae35);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return ((h >>> 0) % 100000) / 100000;
}

const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${Math.max(0, Math.min(1, a))})`;
const mix = (a, b, u) => a.map((v, i) => Math.round(v + (b[i] - v) * u));

/** A soft round glow, its centre at alpha a, through a scaled unit circle. */
function glow(g, x, y, rx, ry, rot, c, a) {
  if (a <= 0 || rx <= 0 || ry <= 0) return;
  g.save();
  g.translate(x, y);
  g.rotate(rot);
  g.scale(rx, ry);
  const gr = g.createRadialGradient(0, 0, 0, 0, 0, 1);
  gr.addColorStop(0, rgba(c, a));
  gr.addColorStop(1, rgba(c, 0));
  g.fillStyle = gr;
  g.beginPath();
  g.arc(0, 0, 1, 0, TAU);
  g.fill();
  g.restore();
}

/**
 * A painted picture centred on (x, y), turned by rot and drawn wide by tall;
 * `flip` mirrors it top to bottom.
 */
function stamp(g, img, x, y, wide, tall, rot, a, flip = false) {
  if (!img || a <= 0) return;
  g.save();
  g.translate(x, y);
  g.rotate(rot);
  if (flip) g.scale(1, -1);
  g.globalAlpha = Math.min(1, a);
  g.drawImage(img, -wide / 2, -tall / 2, wide, tall);
  g.restore();
}

/** A point along one side of the view, inset into the edge band; side 0 top, 1 right, 2 bottom, 3 left. */
export function onSide(side, u, inset, w, h) {
  if (side === 0) return [u * w, inset];
  if (side === 1) return [w - inset, u * h];
  if (side === 2) return [u * w, h - inset];
  return [inset, u * h];
}

/**
 * Where a funnel's eye is at time t: wandering along the top, bottom or left,
 * close enough to the edge that the frame shows it at nearly full strength
 * at every reach.
 */
export function funnelCentre(s, t, w, h) {
  const side = openSide(hash(s.seed, 1));
  const wander = 0.5 + 0.5 * Math.sin(t * 0.045 + hash(s.seed, 2) * TAU);
  // Foundry's players list sits in the bottom-left corner, so the eye
  // keeps above it on the left and right of it along the bottom.
  if (side === 3) return [w * 0.07, h * (0.12 + 0.6 * wander)];
  if (side === 2) return [w * (0.22 + 0.3 * wander), h * 0.92];
  return [w * (0.08 + 0.4 * wander), h * 0.08];
}

/**
 * A funnel seen from above: a dark eye, cloud arms wound round it and debris
 * flung outward. Coming, it spins up from a point; going, it lifts and
 * shrinks away.
 */
function funnel(g, s, t, w, h, fade, sprite, art) {
  if (s.water) { waterspout(g, s, t, w, h, fade, art); return; }
  // Pinned by the Director (`at`, screen pixels), it stands on its spot at map scale.
  const R = (s.at ? s.at.r : Math.min(w, h) * (0.14 + 0.1 * s.w)) * (0.35 + 0.65 * fade);
  const [cx, cy] = s.at ? [s.at.x, s.at.y] : funnelCentre(s, t, w, h);
  const spin = t * (1.1 + 0.9 * s.w);
  // On the open map nothing fades it as the edge frame does, so it is lighter there and the ground shows through.
  const k = s.k * fade * (s.at ? 0.7 : 1);
  // Seen from above, the arms are lit cloud and dust round a dark eye, so a
  // dark funnel still shows on a dark map.
  const arm = mix(s.rgb, [214, 210, 204], 0.5);
  glow(g, cx, cy, R * 1.25, R * 1.25, 0, s.rgb, 0.5 * k);
  // Only lightly lit: a storm's funnel is dark cloud, and a pale one glares on a dark map.
  const tex = art ? art('vortex', mix(s.rgb, [196, 192, 186], 0.32)) : null;
  if (tex) {
    // Two copies of the painted vortex, the inner one smaller and turning
    // faster, so the bands shear against each other as a real one does and
    // the paint never reads as one stamp going round.
    stamp(g, tex, cx, cy, R * 2.5, R * 2.5, -spin * 0.55 + hash(s.seed, 3) * TAU, 0.85 * k);
    if (!s.lite) stamp(g, tex, cx, cy, R * 1.6, R * 1.6, -spin * 1.1 + 2.1, 0.6 * k);
    funnelCore(g, s, cx, cy, R, spin, k);
    return;
  }
  g.lineCap = 'round';
  g.lineJoin = 'round';
  // Each band is one soft path per layer, wound outward; the cloud sprite
  // adds grain along it.
  const steps = s.lite ? 8 : 18;
  const arms = s.lite ? 3 : 5;
  const layers = s.lite ? [[0.22, 0.24]] : [[0.32, 0.12], [0.16, 0.2], [0.06, 0.24]];
  const img = sprite ? sprite(arm) : null;
  for (let a = 0; a < arms; a++) {
    const base = spin + a * (TAU / arms) + hash(s.seed, 200 + a) * 0.4;
    const turn = 3 + hash(s.seed, 210 + a);
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const f = i / steps;
      const r = R * (0.12 + 1.0 * f);
      const ang = base - f * turn;
      pts.push([cx + Math.cos(ang) * r, cy + Math.sin(ang) * r, f]);
    }
    for (const [lw, al] of layers) {
      g.strokeStyle = rgba(arm, al * k);
      g.lineWidth = R * lw;
      g.beginPath();
      g.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
      g.stroke();
    }
    if (img) {
      for (let i = 2; i < pts.length; i += 3) {
        const [x, y, f] = pts[i];
        const size = R * (0.18 + 0.4 * f);
        g.globalAlpha = 0.5 * k * (1 - f * 0.5);
        g.drawImage(img, x - size / 2, y - size / 2, size, size);
      }
      g.globalAlpha = 1;
    }
  }
  funnelCore(g, s, cx, cy, R, spin, k);
}

/**
 * A waterspout seen from above: a tight, fast blue-green column over water,
 * a skirt of white spray where it meets the sea, rings spreading out on the
 * water, and spray flung off instead of debris. Tighter and wetter than a
 * tornado, so the two never read as the same thing.
 */
function waterspout(g, s, t, w, h, fade, art) {
  const R = (s.at ? s.at.r * 0.6 : Math.min(w, h) * (0.09 + 0.06 * s.w)) * (0.35 + 0.65 * fade);
  const [cx, cy] = s.at ? [s.at.x, s.at.y] : funnelCentre(s, t, w, h);
  const spin = t * 2.4;
  const k = s.k * fade * (s.at ? 0.8 : 1);
  const sea = mix(s.rgb, [24, 44, 52], 0.5);
  const foam = [196, 220, 226];
  glow(g, cx, cy, R * 2.6, R * 2.6, 0, sea, 0.45 * k);
  // Rings on the water, spreading and fading, one after another.
  g.lineWidth = Math.max(1, R * 0.04);
  for (let i = 0; i < (s.lite ? 2 : 4); i++) {
    const p = (t * 0.22 + i / 4 + hash(s.seed, 300 + i) * 0.1) % 1;
    g.strokeStyle = rgba(foam, 0.32 * (1 - p) * k);
    g.beginPath();
    g.arc(cx, cy, R * (0.9 + 1.9 * p), 0, TAU);
    g.stroke();
  }
  // The spray skirt: a soft pale ring round the foot of the column.
  glow(g, cx, cy, R * 1.25, R * 1.25, 0, foam, 0.3 * k);
  const tex = art ? art('vortex', mix(s.rgb, [150, 190, 200], 0.35)) : null;
  if (tex) {
    stamp(g, tex, cx, cy, R * 1.9, R * 1.9, -spin * 0.8 + hash(s.seed, 3) * TAU, 0.8 * k);
    if (!s.lite) stamp(g, tex, cx, cy, R * 1.15, R * 1.15, -spin * 1.5 + 1.3, 0.6 * k);
  }
  glow(g, cx, cy, R * 0.35, R * 0.35, 0, mix(s.rgb, [10, 24, 30], 0.6), 0.8 * k);
  // Spray flung off the skirt, pale flecks that stream outward as they turn.
  g.fillStyle = rgba(foam, 0.7 * k);
  const bits = s.lite ? 20 : 40;
  for (let i = 0; i < bits; i++) {
    const r = R * (0.7 + ((hash(s.seed, 10 + i) + t * 0.3) % 1) * 1.1);
    const a = hash(s.seed, 70 + i) * TAU + spin * (R / r) * 0.9;
    const z = 1 + hash(s.seed, 130 + i) * 1.6;
    g.fillRect(cx + Math.cos(a) * r, cy + Math.sin(a) * r, z, z);
  }
}

/** The funnel's dark eye and the debris flung round it. */
function funnelCore(g, s, cx, cy, R, spin, k) {
  glow(g, cx, cy, R * 0.22, R * 0.22, 0, s.debris, 0.85 * k);
  g.fillStyle = rgba(s.debris, 0.85 * k);
  const bits = s.lite ? 24 : 48;
  for (let i = 0; i < bits; i++) {
    const r = R * (0.3 + hash(s.seed, 10 + i) * 0.95);
    const a = hash(s.seed, 70 + i) * TAU + spin * (R / r) * 1.1;
    const z = 1.2 + hash(s.seed, 130 + i) * 2.4;
    g.fillRect(cx + Math.cos(a) * r, cy + Math.sin(a) * r, z, z);
  }
}

/**
 * Shadows of great creatures flying overhead: soft, slow, a beat in the
 * fins, each crossing the view along a band near an edge and coming round
 * again. Going, they swim on and fade.
 */
function leviathan(g, s, t, w, h, fade) {
  for (let n = 0; n < s.n; n++) {
    const period = 46 + hash(s.seed, n) * 18;
    const p = ((t + hash(s.seed, 20 + n) * period) % period) / period;
    const across = n % 2 === 0;
    const len = Math.min(w, h) * (0.32 + 0.12 * hash(s.seed, 40 + n));
    const dir = hash(s.seed, 60 + n) < 0.5 ? 1 : -1;
    const band = 0.1 + 0.08 * hash(s.seed, 80 + n);
    let x;
    let y;
    let rot;
    if (across) {
      x = dir > 0 ? -len + p * (w + 2 * len) : w + len - p * (w + 2 * len);
      y = (n % 4 === 0 ? band : 1 - band) * h + Math.sin(p * TAU * 1.5) * h * 0.03;
      rot = dir > 0 ? 0 : Math.PI;
    } else {
      y = dir > 0 ? -len + p * (h + 2 * len) : h + len - p * (h + 2 * len);
      x = (n % 4 === 1 ? band : 1 - band) * w + Math.sin(p * TAU * 1.5) * w * 0.03;
      rot = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
    }
    const a = s.k * 0.62 * fade;
    const beat = Math.sin(t * 0.9 + n) * 0.35;
    const ca = Math.cos(rot);
    const sa = Math.sin(rot);
    const at = (fwd, side) => [x + ca * fwd - sa * side, y + sa * fwd + ca * side];
    let [bx, by] = at(0, 0);
    glow(g, bx, by, len * 0.5, len * 0.16, rot, s.rgb, a);
    [bx, by] = at(len * 0.32, 0);
    glow(g, bx, by, len * 0.2, len * 0.13, rot, s.rgb, a * 0.9);
    for (const sd of [1, -1]) {
      [bx, by] = at(len * 0.05, sd * len * 0.2);
      glow(g, bx, by, len * 0.24, len * 0.07, rot + sd * (0.9 + beat), s.rgb, a * 0.8);
    }
    const sway = Math.sin(t * 0.7 + n * 2) * 0.25;
    [bx, by] = at(-len * 0.55, Math.sin(sway) * len * 0.06);
    glow(g, bx, by, len * 0.2, len * 0.05, rot + sway, s.rgb, a * 0.7);
  }
}

/** A rift's jagged line near an edge of the view, the same for as long as the weather lasts. */
export function riftPath(seed, w, h) {
  const side = openSide(hash(seed, 1));
  const len = 0.28 + 0.1 * hash(seed, 3);
  const room = (side === 3 ? 0.9 : OPEN_U) - len - 0.08;
  const u0 = 0.08 + room * hash(seed, 2);
  const pts = [];
  const steps = 14;
  for (let i = 0; i <= steps; i++) {
    const u = u0 + (len * i) / steps;
    const jag = (hash(seed, 10 + i) - 0.5) * 36 + Math.sin(i * 1.3) * 10;
    pts.push(onSide(side, u, 70 + jag, w, h));
  }
  return pts;
}

/**
 * Light falling through a tear in the sky: a pool of the rift's colour on
 * the ground under a jagged, flickering line, and now and then a short crack
 * of light off it.
 */
function rift(g, s, t, w, h, fade, sprite, art) {
  const pts = riftPath(s.seed, w, h);
  // Calm motion and Low draw it steady, without the flicker or the cracks.
  const flick = s.lite ? 0.9 : 0.8 + 0.12 * Math.sin(t * 7.3) + 0.08 * Math.sin(t * 17.1);
  const k = s.k * fade * flick;
  const mid = pts[pts.length >> 1];
  const span = Math.hypot(pts[pts.length - 1][0] - pts[0][0], pts[pts.length - 1][1] - pts[0][1]);
  const rot = Math.atan2(pts[pts.length - 1][1] - pts[0][1], pts[pts.length - 1][0] - pts[0][0]);
  g.save();
  g.globalCompositeOperation = 'lighter';
  glow(g, mid[0], mid[1], span * 0.62, span * 0.26, rot, s.rgb, 0.22 * k);
  const tex = art ? art('rift', s.rgb) : null;
  if (tex) {
    // The painted tear, its colour wide and soft, then a whiter, narrower
    // copy for the hot core; it breathes a little rather than holding still.
    const wide = span * 1.3 * (s.lite ? 1 : 1 + 0.03 * Math.sin(t * 0.9));
    const tall = wide * (tex.height / tex.width);
    stamp(g, tex, mid[0], mid[1], wide, tall, rot, 0.9 * k);
    stamp(g, art('rift', mix(s.rgb, [255, 255, 255], 0.7)), mid[0], mid[1], wide * 0.92, tall * 0.55, rot, 0.6 * k, true);
    g.restore();
    return;
  }
  const line = (width, c, a) => {
    g.strokeStyle = rgba(c, a);
    g.lineWidth = width;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.beginPath();
    g.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
    g.stroke();
  };
  line(26, s.rgb, 0.16 * k);
  line(9, s.rgb, 0.45 * k);
  line(2.5, mix(s.rgb, [255, 255, 255], 0.75), 0.95 * k);
  const slot = Math.floor(t / 1.4);
  const age = t - slot * 1.4;
  if (!s.lite && age < 0.3 && hash(s.seed, 500 + slot) < 0.75) {
    const from = pts[1 + Math.floor(hash(s.seed, 600 + slot) * (pts.length - 2))];
    const ang = hash(s.seed, 700 + slot) * TAU;
    g.strokeStyle = rgba(mix(s.rgb, [255, 255, 255], 0.5), 0.8 * k * (1 - age / 0.3));
    g.lineWidth = 1.6;
    g.beginPath();
    g.moveTo(from[0], from[1]);
    let [x, y] = from;
    for (let i = 0; i < 4; i++) {
      x += Math.cos(ang + (hash(s.seed, 800 + slot * 4 + i) - 0.5)) * 18;
      y += Math.sin(ang + (hash(s.seed, 900 + slot * 4 + i) - 0.5)) * 18;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  g.restore();
}

/**
 * A volcano off one corner of the view: its glow breathing on the ground
 * and glowing bombs arcing in to land in the edge band, each with a short
 * flash where it lands. The ash is the recipe's own falling particles.
 */
function eruption(g, s, t, w, h, fade) {
  const corner = hash(s.seed, 1) < 0.5 ? 0 : 3;
  const ox = 0;
  const oy = corner === 3 ? h : 0;
  const k = s.k * fade;
  const R = Math.min(w, h) * 0.6;
  g.save();
  g.globalCompositeOperation = 'lighter';
  glow(g, ox, oy, R, R, 0, s.rgb, (0.26 + 0.06 * Math.sin(t * 1.3)) * k);
  const n = s.lite ? 5 : 10;
  for (let i = 0; i < n; i++) {
    const period = 3 + 2.5 * hash(s.seed, 10 + i);
    const slot = Math.floor((t + hash(s.seed, 20 + i) * period) / period);
    const p = ((t + hash(s.seed, 20 + i) * period) % period) / period;
    const flight = 0.7;
    const along = 0.15 + 0.7 * hash(s.seed, 1000 + slot * 16 + i);
    const inset = 30 + 90 * hash(s.seed, 2000 + slot * 16 + i);
    // Bombs land along the top or bottom edge and the left edge in turn.
    const down = corner === 0 ? 1 : -1;
    const [tx, ty] = i % 2 === 0 ? [along * w * 0.5, oy + down * inset] : [inset, oy + down * along * h * 0.5];
    if (p < flight) {
      const q = p / flight;
      const x = ox + (tx - ox) * q;
      const y = oy + (ty - oy) * q;
      const lift = Math.sin(q * Math.PI) * 0.18;
      const z = 3 + 4 * lift;
      glow(g, x, y, z * 3, z * 3, 0, s.rgb, 0.6 * k);
      g.fillStyle = rgba([255, 226, 160], 0.95 * k);
      g.beginPath();
      g.arc(x, y, z * 0.6, 0, TAU);
      g.fill();
    } else {
      const q = (p - flight) / (1 - flight);
      if (q < 0.5) glow(g, tx, ty, 26 * (0.4 + q), 26 * (0.4 + q), 0, s.rgb, 0.7 * k * (1 - q * 2));
    }
  }
  g.restore();
}

/** Meteors streaking along the edge band, about one a second (half that on Low), each lit for under a second. */
function meteors(g, s, t, w, h, fade) {
  const every = 1 / Math.max(0.05, s.rate * (s.lite ? 4 : 8));
  const life = 0.8;
  const now = Math.floor(t / every);
  g.save();
  g.globalCompositeOperation = 'lighter';
  g.lineCap = 'round';
  for (let slot = now - 1; slot <= now; slot++) {
    const age = t - slot * every;
    if (age < 0 || age > life || hash(s.seed, slot) > 0.8) continue;
    const side = openSide(hash(s.seed, 3000 + slot));
    const [x0, y0] = onSide(side, 0.1 + 0.8 * hash(s.seed, 4000 + slot), 40 + 80 * hash(s.seed, 5000 + slot), w, h);
    const ang = (side % 2 === 0 ? 0 : Math.PI / 2) + (hash(s.seed, 6000 + slot) < 0.5 ? 0.35 : Math.PI - 0.35);
    const q = age / life;
    const go = 520 * q;
    const x = x0 + Math.cos(ang) * go;
    const y = y0 + Math.sin(ang) * go;
    const tail = 220;
    const tx = x - Math.cos(ang) * tail;
    const ty = y - Math.sin(ang) * tail;
    const a = fade * Math.sin(q * Math.PI);
    const gr = g.createLinearGradient(tx, ty, x, y);
    gr.addColorStop(0, rgba(s.rgb, 0));
    gr.addColorStop(1, rgba(mix(s.rgb, [255, 240, 210], 0.5), 0.9 * a));
    g.strokeStyle = gr;
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(tx, ty);
    g.lineTo(x, y);
    g.stroke();
    glow(g, x, y, 16, 16, 0, s.rgb, 0.8 * a);
  }
  g.restore();
}

/** An aurora's light on the ground: wide bands of its two colours rolling slowly along the top and bottom edges. */
function aurora(g, s, t, w, h, fade, sprite, art) {
  g.save();
  g.globalCompositeOperation = 'lighter';
  const a0 = art ? art('aurora', s.c0) : null;
  if (a0) {
    // Painted curtains hanging in from the top and bottom edges, the second
    // colour a wider copy drifting the other way, so they fold through each
    // other and never line up the same twice.
    const a1 = s.lite ? null : art('aurora', s.c1);
    // Each curtain is a large blended picture, so they stop short of the
    // sidebar and stay inside the band the mask shows. Where the caller
    // lends a layer they are painted there at a third of the size and
    // enlarged in two strips: the light is soft enough not to show it, and a
    // frame blends a ninth of the pixels.
    const reach = w * 0.84;
    const depth = h * 0.3;
    const K = 3;
    const layer = art.layer ? art.layer('aurora', Math.ceil(w / K), Math.ceil(h / K)) : null;
    const d = layer ? layer.getContext('2d') : g;
    if (layer) {
      d.setTransform(1, 0, 0, 1, 0, 0);
      d.clearRect(0, 0, layer.width, layer.height);
      d.setTransform(1 / K, 0, 0, 1 / K, 0, 0);
      d.globalCompositeOperation = 'lighter';
    }
    const pass = (img, tileW, speed, phase, a, deep) => {
      if (!img) return;
      const tall = Math.min(tileW * (img.height / img.width), h * deep);
      const step = tileW * 0.9;
      const off = (((t * speed + phase) % step) + step) % step;
      for (const top of [true, false]) {
        const y = top ? tall / 2 : h - tall / 2;
        for (let x = -step + off, i = 0; x < reach; x += step, i++) {
          const pulse = 0.8 + 0.2 * Math.sin(t * 0.5 + i * 1.7 + (top ? 0 : 2));
          stamp(d, img, x + tileW / 2, y, tileW, tall, 0, a * pulse * s.k * fade, top);
        }
      }
    };
    pass(a0, Math.max(420, w * 0.42), 9, 0, 0.65, 0.3);
    pass(a1, Math.max(520, w * 0.55), -6, 230, 0.45, 0.2);
    if (layer) {
      d.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = 1;
      g.drawImage(layer, 0, 0, reach / K, depth / K, 0, 0, reach, depth);
      g.drawImage(layer, 0, (h - depth) / K, reach / K, depth / K, 0, h - depth, reach, depth);
    }
    g.restore();
    return;
  }
  g.lineCap = 'round';
  for (let b = 0; b < 4; b++) {
    const top = b < 2;
    const base = top ? 34 + b * 46 : h - 34 - (b - 2) * 46;
    const shift = (t * 0.03 + b * 0.27) % 1;
    const gr = g.createLinearGradient(0, 0, w, 0);
    for (let i = 0; i <= 4; i++) {
      const u = i / 4;
      const c = mix(s.c0, s.c1, 0.5 + 0.5 * Math.sin((u + shift) * TAU));
      gr.addColorStop(u, rgba(c, (0.14 + 0.06 * Math.sin(t * 0.6 + i + b)) * s.k * fade));
    }
    g.strokeStyle = gr;
    g.lineWidth = 70;
    g.beginPath();
    for (let i = 0; i <= 12; i++) {
      const x = (w * i) / 12;
      const y = base + Math.sin(i * 0.8 + t * 0.25 + b) * 18;
      if (i) g.lineTo(x, y);
      else g.moveTo(x, y);
    }
    g.stroke();
  }
  g.restore();
}

const DRAW = { funnel, leviathan, rift, eruption, meteors, aurora };

/**
 * Draw every shape in the plan. `fade` is how present the weather is
 * (0 gone, 1 full); `sprite(rgb)` lends the cloud sprite for funnel arms,
 * and `art(name, rgb)` a painted picture tinted that colour, or null while it
 * is not loaded.
 */
export function drawShapes(g, shapes, t, w, h, fade, sprite, art = null) {
  if (!shapes?.length || fade <= 0) return;
  for (const s of shapes) DRAW[s.kind]?.(g, s, t, w, h, fade, sprite, art);
  g.globalAlpha = 1;
}
