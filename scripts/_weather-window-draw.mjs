/**
 * Chronicle Sync - the weather window's own small picture and words.
 *
 * Pure helpers for weather-window.mjs: the little round window draws the same
 * plan the edges do (edgePlan), at a few dozen marks, so it shows the day's
 * weather even while this person has the edges turned off. No DOM here, so
 * tools/test-weather-window.mjs runs it against a recording context.
 */

const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

/**
 * How the wind reads in words: its strength band and the compass point it
 * blows from. Below 5 km/h, or with no wind given, there is none to name.
 * @param {object|null} reading
 * @returns {{strength:'breeze'|'wind'|'gale', from:string|null}|null}
 */
export function windWords(reading) {
  const kph = Number(reading?.wind?.speed_kph);
  if (!Number.isFinite(kph) || kph < 5) return null;
  const strength = kph < 20 ? 'breeze' : kph < 40 ? 'wind' : 'gale';
  const deg = Number(reading.wind.direction_degrees);
  const from = Number.isFinite(deg) ? DIRS[Math.round((((deg % 360) + 360) % 360) / 45) % 8] : null;
  return { strength, from };
}

/** The colour the window rings in: the weather's own, else its tint, else a calm blue. */
export function ringColour(reading, plan) {
  const c = reading?.color;
  if (typeof c === 'string' && /^#[0-9a-f]{3,8}$/i.test(c)) return c;
  const t = plan?.tint?.rgb;
  if (Array.isArray(t)) return `rgb(${t.map((v) => Math.min(255, Math.round(v * 1.2 + 30))).join(',')})`;
  return '#9fc3ff';
}

/** A fixed scatter so the window looks the same each frame and each visit. */
function rnd(i, s) {
  const x = Math.sin((i + 1) * 127.1 + s * 311.7) * 43758.5453;
  return x - Math.floor(x);
}

const mod = (v, n) => ((v % n) + n) % n;

/**
 * A far ridge of pines. Fog only reads as fog when something is seen through
 * it, so a foggy window keeps woods behind the misted glass.
 */
function woods(g, w, h, y0, amp, seed, rgb, a, tall) {
  g.fillStyle = `rgba(${rgb.join(',')},${a})`;
  const ridge = (x) => y0 - (Math.sin((x / w) * 3.1 + seed) * amp * 0.5 + Math.sin((x / w) * 7.3 + seed * 2) * amp * 0.2);
  g.beginPath();
  g.moveTo(0, h);
  for (let x = 0; x <= w; x += w / 32) g.lineTo(x, ridge(x));
  g.lineTo(w, h);
  g.fill();
  g.beginPath();
  for (let i = 0, x = -4; x < w + 4; i++) {
    const th = tall * (0.55 + rnd(i, seed * 7) * 0.7);
    const tw = th * 0.32;
    const b = ridge(x) + 2;
    g.moveTo(x, b - th);
    for (const [fx, fy] of [[0.35, 0.6], [0.2, 0.6], [0.5, 0.25], [0.3, 0.25], [0.55, 0]]) g.lineTo(x + tw * fx, b - th * fy);
    for (const [fx, fy] of [[-0.55, 0], [-0.3, 0.25], [-0.5, 0.25], [-0.2, 0.6], [-0.35, 0.6]]) g.lineTo(x + tw * fx, b - th * fy);
    x += tw * (0.5 + rnd(i, seed * 9) * 1.1);
  }
  g.fill();
}

/**
 * Fog on the window's own glass: it mists over from the rim, with beads of
 * water, a few running down, and one wiped streak the woods show through,
 * slowly misting again. The streak needs a scratch canvas to cut out of the
 * mist; without one the glass is misted whole.
 */
function mistedGlass(g, f, t, w, h, u, scratch) {
  const c = f.rgb.map((v) => Math.round(v * 0.35 + 236 * 0.65)).join(',');
  const k = Math.min(1, f.a / 0.4);
  let q = g;
  if (scratch) {
    if (scratch.width !== w) { scratch.width = w; scratch.height = h; }
    q = scratch.getContext('2d');
    q.setTransform(1, 0, 0, 1, 0, 0);
    q.clearRect(0, 0, w, h);
  }
  const gr = q.createRadialGradient(w / 2, h / 2, w * 0.15, w / 2, h / 2, w * 0.7);
  gr.addColorStop(0, `rgba(${c},${(0.84 * k).toFixed(3)})`);
  gr.addColorStop(1, `rgba(${c},${(0.96 * k).toFixed(3)})`);
  q.fillStyle = gr;
  q.fillRect(0, 0, w, h);
  if (scratch) {
    q.globalCompositeOperation = 'destination-out';
    q.filter = `blur(${3 * u}px)`;
    q.lineCap = 'round';
    q.strokeStyle = `rgba(0,0,0,${(0.8 + 0.15 * Math.sin(t * 0.25)).toFixed(3)})`;
    q.lineWidth = 22 * u;
    q.beginPath();
    q.moveTo(w * 0.05, h * 0.78);
    q.bezierCurveTo(w * 0.35, h * 0.55, w * 0.6, h * 0.66, w * 0.98, h * 0.5);
    q.stroke();
    q.filter = 'none';
    q.globalCompositeOperation = 'source-over';
    g.drawImage(scratch, 0, 0);
  }
  g.fillStyle = 'rgba(120,130,140,0.35)';
  g.beginPath();
  for (let i = 0; i < 38; i++) {
    const x = rnd(i, 81) * w; const y = rnd(i, 82) * h; const r = (0.6 + rnd(i, 83) * 1.6) * u;
    g.moveTo(x + r, y + r * 0.3);
    g.arc(x, y + r * 0.3, r, 0, 6.2832);
  }
  g.fill();
  g.fillStyle = 'rgba(255,255,255,0.75)';
  g.beginPath();
  for (let i = 0; i < 38; i++) {
    const x = rnd(i, 81) * w; const y = rnd(i, 82) * h; const r = (0.6 + rnd(i, 83) * 1.6) * u;
    g.moveTo(x - r * 0.3 + r * 0.45, y - r * 0.3);
    g.arc(x - r * 0.3, y - r * 0.3, r * 0.45, 0, 6.2832);
  }
  g.fill();
  g.strokeStyle = 'rgba(255,255,255,0.35)';
  g.lineWidth = 1.2 * u;
  g.beginPath();
  const drops = [];
  for (let i = 0; i < 3; i++) {
    const x = w * (0.2 + 0.28 * i + rnd(i, 91) * 0.1);
    const y0 = h * (0.15 + rnd(i, 92) * 0.3);
    const y = y0 + mod(t * 4 * u + i * 9 * u, h * 0.18);
    g.moveTo(x, y0);
    g.lineTo(x + u, y);
    drops.push([x + u, y]);
  }
  g.stroke();
  g.fillStyle = 'rgba(255,255,255,0.8)';
  g.beginPath();
  for (const [x, y] of drops) { g.moveTo(x + 1.8 * u, y); g.arc(x, y, 1.8 * u, 0, 6.2832); }
  g.fill();
}

/**
 * One frame of the window, `size` canvas pixels square; the CSS clips it round.
 * @param {CanvasRenderingContext2D} g
 * @param {object|null} plan - edgePlan's result (unprepared)
 * @param {number} t - seconds; 0 for a still picture
 * @param {number} size
 * @param {{flash?:number, sweep?:number, sweepColour?:string, scratch?:HTMLCanvasElement}} [opt] - lightning 0..1; sweep 0..1 through a change of weather, else null;
 *   scratch, a spare canvas the misted glass cuts its wiped streak out of
 */
export function drawWindow(g, plan, t, size, opt = {}) {
  const w = size;
  const h = size;
  const u = size / 128;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, w, h);
  const tint = plan?.tint?.rgb || [70, 90, 120];
  const sky = g.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, `rgb(${tint.map((c) => Math.round(c * 0.9 + 20)).join(',')})`);
  sky.addColorStop(1, `rgb(${tint.map((c) => Math.round(c * 0.45)).join(',')})`);
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  if (!plan) return;
  const dx = plan.drift || 0;
  const wv = plan.wind || { x: 1, y: 0 };
  const mist = (plan.fog || []).find((f) => f.kind === 'fog');
  if (mist) {
    const sun = g.createRadialGradient(w * 0.7, h * 0.22, 0, w * 0.7, h * 0.22, 24 * u);
    sun.addColorStop(0, 'rgba(246,244,236,0.4)');
    sun.addColorStop(1, 'rgba(246,244,236,0)');
    g.fillStyle = sun;
    g.fillRect(0, 0, w, h);
    woods(g, w, h, h * 0.6, 10 * u, 1.3, tint.map((c) => Math.round(c * 0.5)), 0.8, 12 * u);
    woods(g, w, h, h * 0.84, 6 * u, 4.1, tint.map((c) => Math.round(c * 0.22)), 0.95, 22 * u);
  }

  // In fog the drizzle is a stray tick or two at this size; the beads on the glass carry the wet.
  (mist ? [] : plan.rain || []).forEach((l, li) => {
    g.strokeStyle = `rgba(${l.rgb.join(',')},${Math.min(0.9, l.a + 0.25)})`;
    g.lineWidth = Math.max(1.2, l.w) * u;
    g.beginPath();
    const n = Math.min(40, Math.round(l.n / 12));
    for (let i = 0; i < n; i++) {
      const y = mod(rnd(i, li) * (h + 40 * u) + l.v * 0.12 * u * t, h + 40 * u) - 20 * u;
      const x = mod(rnd(i, li + 7) * (w + 40 * u) + y * dx, w + 40 * u) - 20 * u;
      g.moveTo(x, y);
      g.lineTo(x - l.len * 0.35 * u * dx, y - l.len * 0.35 * u);
    }
    g.stroke();
  });

  // Dust: a few ragged clouds rolling through, and streams of grit waving
  // straight along the wind, as on the edges, never on a slant.
  const horiz = Math.abs(wv.x) >= Math.abs(wv.y);
  const sgn = (horiz ? wv.x : wv.y) >= 0 ? 1 : -1;
  if (plan.gusts) {
    const c = plan.gusts.rgb.join(',');
    for (let i = 0; i < 4; i++) {
      const run = mod(rnd(i, 71) * (w + 80 * u) + 26 * u * t * (0.7 + rnd(i, 72) * 0.6), w + 80 * u) - 40 * u;
      const a = sgn > 0 ? run : w - run;
      const b = h * (0.15 + rnd(i, 73) * 0.7) + Math.sin(t * 0.5 + i) * 4 * u;
      const x = horiz ? a : b;
      const y = horiz ? b : a;
      const r = w * (0.28 + rnd(i, 74) * 0.18);
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, `rgba(${c},${Math.min(0.8, plan.gusts.a)})`);
      gr.addColorStop(1, `rgba(${c},0)`);
      g.fillStyle = gr;
      g.fillRect(0, 0, w, h);
    }
  }
  (plan.sand || []).forEach((l, li) => {
    g.strokeStyle = `rgba(${l.rgb.join(',')},${Math.min(0.95, l.a + 0.3)})`;
    g.lineWidth = Math.max(1, l.w) * u;
    g.lineCap = 'round';
    g.beginPath();
    for (let i = 0; i < 26; i++) {
      const run = mod(rnd(i, 61 + li) * (w + 60 * u) + l.v * 0.1 * u * t, w + 60 * u) - 30 * u;
      const a = sgn > 0 ? run : w - run;
      const ph = run / u * 0.05 + rnd(i, 63) * 6.28;
      const b = rnd(i, 62 + li) * h + Math.sin(ph) * 3 * u;
      const len = l.len * 0.5 * u * (0.6 + rnd(i, 63));
      const bend = Math.cos(ph) * len * 0.15;
      if (horiz) {
        g.moveTo(a, b);
        g.quadraticCurveTo(a - sgn * len / 2, b - bend, a - sgn * len, b);
      } else {
        g.moveTo(b, a);
        g.quadraticCurveTo(b - bend, a - sgn * len / 2, b, a - sgn * len);
      }
    }
    g.stroke();
  });

  if (plan.snow) {
    g.fillStyle = 'rgba(255,255,255,.9)';
    g.beginPath();
    for (let i = 0; i < 46; i++) {
      const s = (1.2 + rnd(i, 21) * 2.2) * u;
      const y = mod(rnd(i, 22) * (h + 20 * u) + 14 * u * (0.6 + rnd(i, 23)) * t, h + 20 * u) - 10 * u;
      const x = mod(rnd(i, 24) * w + Math.sin(t * 1.3 + i) * 5 * u + t * 6 * u * dx, w);
      g.moveTo(x + s, y);
      g.arc(x, y, s, 0, 6.2832);
    }
    g.fill();
  }

  if (plan.hail) {
    g.fillStyle = 'rgba(240,246,252,.9)';
    g.beginPath();
    for (let i = 0; i < 24; i++) {
      const y = mod(rnd(i, 31) * (h + 20 * u) + 160 * u * t, h + 20 * u) - 10 * u;
      const x = mod(rnd(i, 32) * w + y * dx * 0.6, w);
      g.moveTo(x + 1.6 * u, y);
      g.arc(x, y, 1.6 * u, 0, 6.2832);
    }
    g.fill();
  }

  (plan.fog || []).forEach((f, fi) => {
    if (f === mist) return;
    for (let i = 0; i < 5; i++) {
      const x = mod(rnd(i, 41 + fi) * w * 1.6 + t * 6 * u, w * 1.6) - w * 0.3;
      const y = h * (0.2 + rnd(i, 42) * 0.7);
      const r = w * (0.35 + rnd(i, 43) * 0.3);
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, `rgba(${f.rgb.join(',')},${Math.min(0.85, f.a * 1.6)})`);
      gr.addColorStop(1, `rgba(${f.rgb.join(',')},0)`);
      g.fillStyle = gr;
      g.fillRect(0, 0, w, h);
    }
  });

  (plan.motes || []).forEach((m, mi) => {
    g.fillStyle = `rgba(${m.rgb.join(',')},${m.a})`;
    g.beginPath();
    for (let i = 0; i < 14; i++) {
      const s = (m.size[0] + (m.size[1] - m.size[0]) * rnd(i, 51 + mi)) * u * 0.7;
      const x = mod(rnd(i, 52 + mi) * w + m.vx * 0.15 * u * t + Math.sin(t * 0.7 + i) * m.wob * 0.2 * u, w);
      const y = mod(rnd(i, 53 + mi) * h + m.vy * 0.15 * u * t, h);
      g.moveTo(x + s, y);
      g.arc(x, y, s, 0, 6.2832);
    }
    g.fill();
  });

  if (mist) mistedGlass(g, mist, t, w, h, u, opt.scratch);

  if (opt.flash > 0) {
    const c = plan.flashRgb || [235, 240, 255];
    g.fillStyle = `rgba(${c.join(',')},${0.45 * opt.flash})`;
    g.fillRect(0, 0, w, h);
    // A small forked bolt, so the window shows the strike and not only its light.
    const pts = [[w * 0.62, 0]];
    for (let i = 1; i <= 6; i++) pts.push([w * 0.62 + (rnd(i, 81) - 0.5) * 26 * u - i * 2 * u, i * h * 0.13]);
    g.lineCap = 'round';
    g.lineJoin = 'round';
    for (const [lw, col] of [[5 * u, `rgba(${c.join(',')},${0.35 * opt.flash})`], [1.6 * u, `rgba(255,255,255,${opt.flash})`]]) {
      g.strokeStyle = col;
      g.lineWidth = lw;
      g.beginPath();
      g.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
      g.moveTo(pts[3][0], pts[3][1]);
      g.lineTo(pts[3][0] + 14 * u, pts[3][1] + 16 * u);
      g.stroke();
    }
  }
  // A change of weather sweeps through the window from the side the wind comes from.
  const k = opt.sweep;
  if (k != null && k >= 0 && k < 1) {
    const x0 = dx >= 0 ? w * k : w * (1 - k);
    const gr = g.createLinearGradient(x0 - 24 * u, 0, x0 + 24 * u, 0);
    gr.addColorStop(0, 'rgba(255,255,255,0)');
    gr.addColorStop(0.5, opt.sweepColour || '#ffffff');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.globalAlpha = 0.55 * (1 - k);
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
    g.globalAlpha = 1;
  }
}
