/**
 * Chronicle Sync - the weathers whose main feature is a shape, not a fall:
 * a funnel (tornado, waterspout, dust devil), leviathans' shadows passing
 * overhead, a rift's light, an eruption's glow and bombs, meteors, an
 * aurora's light on the ground, and the six wonders. Drawn in the same frame as the rest of the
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

/** A place in the edge band for piece i, spread round the whole frame. */
function inBand(s, i, w, h, deep) {
  const u = hash(s.seed, 7000 + i) * 2 * (w + h);
  const inset = 14 + deep * hash(s.seed, 7400 + i);
  if (u < w) return [u, inset];
  if (u < 2 * w) return [u - w, h - inset];
  if (u < 2 * w + h) return [inset, u - 2 * w];
  return [w - inset, u - 2 * w - h];
}

/** How far a giant's foot sinks before it has been lifted out of sight again, in seconds. */
const STEP_S = 2.6;

/**
 * A giant walking past just outside the view: each footfall presses a dark
 * print the size of a house into the edge, throws up a ring of dust, and
 * slowly fills in.
 */
function giant(g, s, t, w, h, fade, sprite) {
  const side = hash(s.seed, 1) < 0.5 ? 0 : 2;
  const now = Math.floor(t / STEP_S);
  const stride = Math.min(w, h) * 0.34;
  const L = Math.min(w, h) * 0.17;
  const steps = Math.ceil((w + stride * 2) / stride);
  const dust = sprite ? sprite([176, 170, 160]) : null;
  for (let n = now - 4; n <= now; n++) {
    const age = t - n * STEP_S;
    const press = Math.min(1, age / 0.16);
    const a = s.k * fade * 0.8 * press * Math.max(0, 1 - age / (STEP_S * 4.6));
    if (a <= 0) continue;
    const x = (((n % steps) + steps) % steps) * stride - stride * 0.5;
    const foot = ((n % 2) + 2) % 2 ? 1 : -1;
    const y = side === 0 ? h * 0.12 + foot * L * 0.38 : h * 0.88 + foot * L * 0.38;
    glow(g, x, y, L * 0.85, L * 0.55, 0, s.rgb, a * 0.7);
    // One bare sole, heel behind and ball in front, then the toes from big to small.
    g.beginPath();
    g.moveTo(x - L * 0.62, y);
    g.bezierCurveTo(x - L * 0.62, y - L * 0.2, x - L * 0.3, y - L * 0.19, x - L * 0.05, y - foot * L * 0.05 - L * 0.13);
    g.bezierCurveTo(x + L * 0.12, y - L * 0.3, x + L * 0.42, y - L * 0.28, x + L * 0.43, y);
    g.bezierCurveTo(x + L * 0.42, y + L * 0.28, x + L * 0.12, y + L * 0.3, x - L * 0.05, y - foot * L * 0.05 + L * 0.13);
    g.bezierCurveTo(x - L * 0.3, y + L * 0.19, x - L * 0.62, y + L * 0.2, x - L * 0.62, y);
    for (let i = 0; i < 5; i++) {
      const r = L * (0.095 - 0.012 * i);
      const tx = x + L * (0.56 - 0.03 * i * i);
      const ty = y + foot * L * (0.2 - 0.12 * i);
      g.moveTo(tx + r, ty);
      g.ellipse(tx, ty, r, r * 0.85, 0, 0, TAU);
    }
    g.fillStyle = rgba(s.rgb.map((c) => Math.round(c * 0.5)), a * 0.8);
    g.fill();
    g.strokeStyle = rgba([176, 192, 216], 0.32 * a);
    g.lineWidth = Math.max(1, L * 0.018);
    g.stroke();
    // Rain pools in the print and the raised rim catches the light, so it reads on dark ground too.
    const wet = [150, 178, 214];
    glow(g, x - L * 0.36, y - L * 0.03, L * 0.2, L * 0.13, 0, wet, a * 0.5);
    glow(g, x + L * 0.16, y - L * 0.03, L * 0.3, L * 0.16, 0, wet, a * 0.5);
    if (dust && age < 1.8) {
      const q = age / 1.8;
      const puffs = s.lite ? 6 : 12;
      const size = L * (0.4 + 0.7 * q);
      g.globalAlpha = 0.75 * s.k * fade * press * (1 - q);
      for (let i = 0; i < puffs; i++) {
        const an = (i / puffs) * TAU + hash(s.seed, 300 + i);
        g.drawImage(dust, x + Math.cos(an) * L * (0.6 + 0.7 * q) - size / 2, y + Math.sin(an) * L * (0.4 + 0.6 * q) - size / 2, size, size);
      }
      g.globalAlpha = 1;
    }
  }
}

/**
 * Rain that stopped above the ground: beads hanging still, each over its own
 * small shadow. Every half minute they drop, ring the ground, and more hang.
 */
function heldrain(g, s, t, w, h, fade) {
  const cycle = 32;
  const u = ((t % cycle) + cycle) % cycle;
  const fell = u < 26 ? 0 : Math.min(1, (u - 26) / 0.35);
  const back = Math.min(1, u / 2.5);
  const n = s.lite ? 70 : 170;
  const set = Math.floor(t / cycle) % 16;
  const k = s.k * fade;
  for (let i = 0; i < n; i++) {
    const [x, y] = inBand(s, i + set * 1000, w, h, 150);
    const r = 1.6 + 3 * hash(s.seed, 7800 + i) ** 3;
    const high = (7 + 12 * hash(s.seed, 8000 + i)) * (1 - fell * fell);
    if (fell < 1) {
      const bob = Math.sin(t * 1.1 + i) * 0.6;
      const a = k * back;
      g.fillStyle = rgba([6, 8, 18], 0.4 * a);
      g.beginPath();
      g.arc(x + high * 0.7, y + high, r, 0, TAU);
      g.fill();
      g.fillStyle = rgba(mix(s.rgb, [120, 132, 170], 0.35), 0.75 * a);
      g.beginPath();
      g.arc(x, y + bob, r, 0, TAU);
      g.fill();
      g.fillStyle = rgba([255, 255, 255], 0.95 * a);
      g.fillRect(x - r * 0.55, y + bob - r * 0.6, Math.max(1, r * 0.5), Math.max(1, r * 0.5));
    } else if (u < 27.6) {
      const q = (u - 26.35) / 1.25;
      g.strokeStyle = rgba(s.rgb, 0.6 * k * (1 - q));
      g.lineWidth = 1.2;
      g.beginPath();
      g.arc(x, y, r + 11 * q, 0, TAU);
      g.stroke();
    }
  }
}

/** One sword standing in the ground, seen from above and leaning toward `rot`, with the shadow it throws. */
function sword(g, x, y, len, rot, blue, hot, a) {
  g.save();
  g.translate(x, y);
  g.save();
  g.rotate(rot + 0.55);
  g.fillStyle = rgba([4, 6, 12], 0.42 * a);
  g.fillRect(0, -len * 0.03, len * 1.25, len * 0.06);
  g.fillRect(len * 0.86, -len * 0.16, len * 0.06, len * 0.32);
  g.restore();
  g.rotate(rot);
  if (hot > 0.03) glow(g, len * 0.4, 0, len * 0.7, len * 0.3, 0, blue, 0.6 * hot * a);
  const steel = mix([176, 186, 200], blue, hot * 0.7);
  g.fillStyle = rgba(steel, a);
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(len * 0.12, -len * 0.045);
  g.lineTo(len * 0.7, -len * 0.06);
  g.lineTo(len * 0.7, len * 0.06);
  g.lineTo(len * 0.12, len * 0.045);
  g.fill();
  g.fillStyle = rgba([240, 246, 255], 0.75 * a);
  g.fillRect(len * 0.1, -len * 0.012, len * 0.6, len * 0.02);
  g.fillStyle = rgba([150, 116, 58], a);
  g.fillRect(len * 0.7, -len * 0.2, len * 0.06, len * 0.4);
  g.fillStyle = rgba([54, 34, 24], a);
  g.fillRect(len * 0.76, -len * 0.03, len * 0.2, len * 0.06);
  g.fillStyle = rgba([172, 134, 70], a);
  g.beginPath();
  g.arc(len * 0.99, 0, len * 0.05, 0, TAU);
  g.fill();
  g.restore();
}

/** Swords falling out of the sky and standing where they strike, until each goes out in blue light. */
function blades(g, s, t, w, h, fade) {
  const n = s.lite ? 12 : 26;
  const k = s.k * fade;
  for (let i = 0; i < n; i++) {
    const period = 15 + 11 * hash(s.seed, 10 + i);
    const at = t / period + hash(s.seed, 40 + i);
    const slot = Math.floor(at);
    const age = (at - slot) * period - 0.45;
    const [x, y] = inBand(s, i + (slot % 64) * 100, w, h, 130);
    const len = 46 + 26 * hash(s.seed, 90 + i);
    const rot = -0.9 + 0.7 * hash(s.seed, 130 + i + slot * 31);
    if (age < 0) {
      const d = -age * 900;
      const [hx, hy] = [x + Math.cos(rot) * d, y + Math.sin(rot) * d];
      const [tx, ty] = [hx + Math.cos(rot) * 170, hy + Math.sin(rot) * 170];
      const gr = g.createLinearGradient(tx, ty, hx, hy);
      gr.addColorStop(0, rgba(s.rgb, 0));
      gr.addColorStop(1, rgba(mix(s.rgb, [255, 255, 255], 0.5), 0.85 * k));
      g.strokeStyle = gr;
      g.lineWidth = 5;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(tx, ty);
      g.lineTo(hx, hy);
      g.stroke();
      continue;
    }
    const gone = Math.max(0, Math.min(1, (age - (period - 2.6)) / 1.8));
    if (gone >= 1) continue;
    const hot = Math.max(Math.exp(-age * 1.8), Math.sin(gone * Math.PI));
    if (age < 0.9) glow(g, x, y, 34 * (0.4 + age), 26 * (0.4 + age), 0, [150, 140, 124], 0.5 * k * (1 - age / 0.9));
    sword(g, x, y, len, rot + Math.exp(-age * 5) * Math.sin(age * 40) * 0.08, s.rgb, hot, k * (1 - gone));
  }
}

/** Cloud pouring in over the edges of the view like water over a sill, thinning as it runs out across the ground. */
function cloudfall(g, s, t, w, h, fade, sprite) {
  const img = sprite ? sprite(s.rgb) : null;
  const n = s.lite ? 30 : 84;
  const deep = Math.min(w, h) * 0.17;
  for (let i = 0; i < n; i++) {
    const u = hash(s.seed, 10 + i) * 2 * (w + h);
    const p = (t / (6.5 + 3 * hash(s.seed, 200 + i)) + hash(s.seed, 400 + i)) % 1;
    const inset = -40 + deep * 1.25 * p ** 0.7;
    const lane = 0.45 + 0.55 * Math.sin(u * 0.012 + s.seed) ** 2;
    const [x, y] = u < w ? [u, inset] : u < 2 * w ? [u - w, h - inset] : u < 2 * w + h ? [inset, u - 2 * w] : [w - inset, u - 2 * w - h];
    const size = (110 + 90 * hash(s.seed, 600 + i)) * (0.8 + 0.8 * p);
    const a = s.k * fade * 0.75 * lane * Math.min(1, p * 6) * (1 - p) ** 0.8;
    if (img) {
      g.globalAlpha = a;
      g.drawImage(img, x - size / 2, y - size / 2, size, size);
    } else glow(g, x, y, size / 2, size / 2, 0, s.rgb, a * 0.6);
  }
  g.globalAlpha = 1;
}

let netTile;
/**
 * The bright net sunlight makes through moving water, as a tile that repeats
 * without a seam. Made once; null where the browser can't, and the fish swim
 * without it.
 */
function waterLight() {
  if (netTile !== undefined) return netTile;
  netTile = null;
  try {
    const N = 256;
    const c = new OffscreenCanvas(N, N);
    const g = c.getContext('2d');
    const im = g.createImageData(N, N);
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const px = (i / N) * TAU - 250;
        const py = (j / N) * TAU - 250;
        let x = px;
        let y = py;
        let sum = 1;
        for (let n = 0; n < 5; n++) {
          const q = 11.5 * (1 - 3.5 / (n + 1));
          const nx = px + Math.cos(q - x) + Math.sin(q + y);
          y = py + Math.sin(q - y) + Math.cos(q + x);
          x = nx;
          sum += 1 / Math.hypot(px / (Math.sin(x + q) / 0.005), py / (Math.cos(y + q) / 0.005));
        }
        const v = Math.min(1, Math.abs(1.17 - (sum / 5) ** 1.4) ** 8);
        im.data.set([170, 236, 226, Math.round(255 * v)], (j * N + i) * 4);
      }
    }
    g.putImageData(im, 0, 0);
    netTile = c;
  } catch { /* no picture, no net */ }
  return netTile;
}

/** The ground under deep water: the net of light the waves throw on it, and a shoal's shadows going over. */
function drowned(g, s, t, w, h, fade) {
  const k = s.k * fade;
  const net = waterLight();
  if (net) {
    g.save();
    g.globalCompositeOperation = 'lighter';
    // Two sizes drifting across each other keep the net from ever looking like one sliding picture.
    for (const [size, vx, vy, al] of s.lite ? [[420, 9, 5, 0.6]] : [[420, 9, 5, 0.42], [290, -7, 6, 0.36]]) {
      g.globalAlpha = al * k;
      g.save();
      g.translate(t * vx + 6 * Math.sin(t * 0.7), t * vy + 6 * Math.cos(t * 0.6));
      g.scale(size / net.width, size / net.width);
      g.fillStyle = g.createPattern(net, 'repeat');
      const q = net.width / size;
      g.fillRect((-t * vx - 6) * q, (-t * vy - 6) * q, (w + 12) * q, (h + 12) * q);
      g.restore();
    }
    g.restore();
  }
  const fish = s.lite ? 12 : 30;
  const dir = hash(s.seed, 3) < 0.5 ? 1 : -1;
  const cx = ((t * 55 + hash(s.seed, 4) * w) % (w + 500)) - 250;
  const cy = h * (hash(s.seed, 5) < 0.5 ? 0.1 : 0.9);
  g.fillStyle = rgba([2, 26, 32], 0.55 * k);
  for (let i = 0; i < fish; i++) {
    const an = hash(s.seed, 20 + i) * TAU;
    const rr = Math.sqrt(hash(s.seed, 60 + i));
    const x = cx + Math.cos(an) * rr * 130 + Math.sin(t * 0.8 + i) * 8;
    const y = cy + Math.sin(an) * rr * 38 + Math.sin(t * 0.6 + cx * 0.008) * 16;
    const L = 8 + 6 * hash(s.seed, 100 + i);
    const X = dir > 0 ? x : w - x;
    const tail = Math.sin(t * 9 + i * 2) * L * 0.25;
    g.beginPath();
    g.ellipse(X, y, L, L * 0.3, 0, 0, TAU);
    g.moveTo(X - dir * L * 0.8, y);
    g.lineTo(X - dir * L * 1.6, y + tail - L * 0.32);
    g.lineTo(X - dir * L * 1.6, y + tail + L * 0.32);
    g.fill();
  }
}

/** Loose pages of a book blowing over the ground, turning as they go, each over its own shadow. */
function pages(g, s, t, w, h, fade) {
  const n = s.lite ? 18 : 46;
  const k = s.k * fade;
  for (let i = 0; i < n; i++) {
    const side = i % 2 === 0;
    const v = 120 + 110 * hash(s.seed, 10 + i);
    const ph = hash(s.seed, 60 + i) * 9;
    const x = ((hash(s.seed, 110 + i) * (w + 120) + t * v + 40 * Math.sin(t * 0.8 + ph)) % (w + 120)) - 60;
    const inset = 10 + 130 * hash(s.seed, 160 + i) + 14 * Math.sin(t * 0.9 + ph * 2);
    const y = side ? inset : h - inset;
    const size = 20 + 16 * hash(s.seed, 210 + i);
    const spin = ph + t * (0.7 + hash(s.seed, 260 + i));
    // A turning sheet narrows to its edge and shows its plain back; it is never drawn thinner than that edge.
    const turn = Math.cos(spin * 1.3);
    const wide = Math.max(0.12, Math.abs(turn));
    const high = 8 + 10 * (0.5 + 0.5 * Math.sin(t * 1.1 + ph));
    for (const shadow of [true, false]) {
      g.save();
      g.translate(x + (shadow ? high * 0.7 : 0), y + (shadow ? high : 0));
      g.rotate(ph + 0.6 * Math.sin(t * 0.7 + ph));
      g.scale(wide, 1);
      const lit = 0.72 + 0.28 * Math.sin(spin);
      g.fillStyle = shadow ? rgba([10, 7, 4], 0.32 * k) : rgba(s.rgb.map((c) => Math.round(c * lit)), 0.96 * k);
      g.fillRect(-size * 0.36, -size * 0.5, size * 0.72, size);
      if (!shadow && turn > 0) {
        g.fillStyle = rgba([70, 44, 22], 0.6 * k);
        for (let l = 0; l < 6; l++) g.fillRect(-size * 0.27, size * (-0.38 + 0.13 * l), size * (0.54 - 0.2 * hash(s.seed, 300 + i * 6 + l)), Math.max(0.8, size * 0.03));
      }
      g.restore();
    }
  }
}

const DRAW = { funnel, leviathan, rift, eruption, meteors, aurora, giant, heldrain, blades, cloudfall, drowned, pages };

/**
 * Draw every shape in the plan. `fade` is how present the weather is
 * (0 gone, 1 full); `sprite(rgb)` lends the cloud sprite for funnel arms.
 */
export function drawShapes(g, shapes, t, w, h, fade, sprite) {
  if (!shapes?.length || fade <= 0) return;
  for (const s of shapes) DRAW[s.kind]?.(g, s, t, w, h, fade, sprite);
  g.globalAlpha = 1;
}
