/**
 * Chronicle Sync - the weathers whose main feature is a shape, not a fall:
 * a funnel (tornado, waterspout, dust devil), leviathans' shadows passing
 * overhead, a rift's light, an eruption's glow and bombs, meteors and an
 * aurora's light on the ground. Drawn in the same frame as the rest of the
 * edge weather, seen from above as a map is, and kept to the edge band the
 * mask leaves.
 *
 * Each drawer is pure canvas work on numbers it is given: no Foundry, no
 * sprites of its own beyond the cloud sprite the caller lends it.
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
  if (side === 3) return [w * 0.07, h * (0.15 + 0.7 * wander)];
  return [w * (0.08 + 0.4 * wander), side === 0 ? h * 0.08 : h * 0.92];
}

/**
 * A funnel seen from above: a dark eye, cloud arms wound round it and debris
 * flung outward. Coming, it spins up from a point; going, it lifts and
 * shrinks away.
 */
function funnel(g, s, t, w, h, fade, sprite) {
  const R = Math.min(w, h) * (0.14 + 0.1 * s.w) * (0.35 + 0.65 * fade);
  const [cx, cy] = funnelCentre(s, t, w, h);
  const spin = t * (1.1 + 0.9 * s.w);
  const k = s.k * fade;
  // Seen from above, the arms are lit cloud and dust round a dark eye, so a
  // dark funnel still shows on a dark map.
  const arm = mix(s.rgb, [214, 210, 204], 0.5);
  glow(g, cx, cy, R * 1.25, R * 1.25, 0, s.rgb, 0.5 * k);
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
function rift(g, s, t, w, h, fade) {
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
function aurora(g, s, t, w, h, fade) {
  g.save();
  g.globalCompositeOperation = 'lighter';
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
 * (0 gone, 1 full); `sprite(rgb)` lends the cloud sprite for funnel arms.
 */
export function drawShapes(g, shapes, t, w, h, fade, sprite) {
  if (!shapes?.length || fade <= 0) return;
  for (const s of shapes) DRAW[s.kind]?.(g, s, t, w, h, fade, sprite);
  g.globalAlpha = 1;
}
