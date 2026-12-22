/**
 * Chronicle's map drawings as SVG markup for the module's viewer, drawn the
 * way Chronicle's map page draws them.
 *
 * Everything is laid out in the map's own units (its width by height), so a
 * circle is a circle on any picture. Line widths, dashes and type are screen
 * pixels in Chronicle, so they are multiplied by `unit` (map units per screen
 * pixel); the viewer draws again when the zoom changes.
 *
 * Every string from Chronicle is escaped, every colour is checked, and a
 * drawing too damaged to draw is left out.
 *
 * Pure: `tools/test-map-drawings.mjs`.
 */
import { escapeHtml } from './_escape-html.mjs';

const ROAD_WIDTHS = {
  // [casing, line, dash]
  road: [7, 4, null],
  trail: [5, 2.5, [7, 5]],
  river_route: [7, 4, null],
  sea_lane: [5, 2.5, [2, 7]],
};
const BOXES = { room: [2, null], area: [1.5, [6, 4]], water: [1.5, null], wall: [0, null], danger: [1.5, [6, 4]] };
const ROAD_SEGMENTS = 12;
const MAX_GRID_CELLS = 60000;

/** Whether a viewer may be handed this drawing at all. */
export function isDrawingForViewer(d, isGM) {
  if (!d || typeof d !== 'object') return false;
  if (d.is_visible === false) return false;
  if (isGM) return true;
  // The player copy already holds none of these; this is the second line.
  return d.drawing_type !== 'shadow' && d.visibility !== 'dm_only' && d.is_hidden !== true;
}

const HEX = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

/** A colour from Chronicle, or the fallback when it isn't a plain hex one. */
export function drawingColor(value, fallback) {
  return typeof value === 'string' && HEX.test(value) ? value : fallback;
}

const n = (v) => String(Math.round(v * 1000) / 1000);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v, fallback) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : fallback);

/** A drawing's points in map units, or null when any of them is unusable. */
function unitPoints(raw, W, H) {
  let pts = raw;
  if (typeof pts === 'string') {
    try { pts = JSON.parse(pts); } catch { return null; }
  }
  if (!Array.isArray(pts) || !pts.length) return null;
  const out = [];
  for (const p of pts) {
    if (typeof p?.x !== 'number' || typeof p?.y !== 'number' || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
    out.push({ x: (p.x / 100) * W, y: (p.y / 100) * H });
  }
  return out;
}

const attr = (pts) => pts.map((p) => `${n(p.x)},${n(p.y)}`).join(' ');

function boxOf(pts) {
  if (!pts || pts.length !== 2) return null;
  const [a, b] = pts;
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

/** A rough text width, for where no canvas can measure it. */
export function approxTextWidth(text, fontPx) {
  return Array.from(String(text)).length * fontPx * 0.56;
}

/** Cut a line to a width, with an ellipsis, as CSS `text-overflow` does. */
function ellipsize(text, maxPx, fontPx, measure) {
  if (measure(text, fontPx) <= maxPx) return text;
  const chars = Array.from(text);
  while (chars.length && measure(`${chars.join('')}…`, fontPx) > maxPx) chars.pop();
  return chars.length ? `${chars.join('')}…` : '';
}

/** Wrap a bubble's text at a width, keeping its own line breaks and breaking long words. */
export function wrapText(text, maxPx, fontPx, measure = approxTextWidth) {
  const lines = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const word of para.split(/(\s+)/)) {
      if (measure(line + word, fontPx) <= maxPx) { line += word; continue; }
      if (line.trim()) lines.push(line.trimEnd());
      line = '';
      if (!word.trim()) continue;
      for (const ch of Array.from(word)) {
        if (line && measure(line + ch, fontPx) > maxPx) { lines.push(line); line = ''; }
        line += ch;
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

/** An arrow's head and where its shaft stops, from two points in screen pixels. */
export function arrowHead(tail, tip, width) {
  const w = Math.max(1, Number(width) || 1);
  const dx = tip.x - tail.x;
  const dy = tip.y - tail.y;
  const len = Math.hypot(dx, dy);
  if (len === 0) return { left: tip, right: tip, neck: tip, length: 0 };
  let head = Math.max(10, w * 3 + 6);
  if (head > len * 0.8) head = len * 0.8;
  const half = head * 0.6;
  const ux = dx / len;
  const uy = dy / len;
  const bx = tip.x - ux * head;
  const by = tip.y - uy * head;
  return {
    left: { x: bx - uy * half, y: by + ux * half },
    right: { x: bx + uy * half, y: by - ux * half },
    neck: { x: tip.x - ux * head * 0.7, y: tip.y - uy * head * 0.7 },
    length: head,
  };
}

/** A Catmull-Rom curve through every stop, so a road meets its places. */
export function roadCurve(points) {
  if (points.length < 3) return points.slice();
  const out = [points[0]];
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] || points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] || points[i + 1];
    for (let s = 1; s <= ROAD_SEGMENTS; s++) {
      const t = s / ROAD_SEGMENTS;
      const t2 = t * t;
      const t3 = t2 * t;
      const at = (k) => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2
        + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3);
      out.push({ x: at('x'), y: at('y') });
    }
  }
  return out;
}

const pathLength = (pts) => pts.reduce((t, p, i) => (i ? t + Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y) : 0), 0);

/** Where a road's name sits: halfway along its longest leg, reading left to right. */
function roadNameSpot(curve, stops) {
  let leg = curve;
  if (stops >= 3) {
    let best = -1;
    for (let i = 0; i < stops - 1; i++) {
      const part = curve.slice(i * ROAD_SEGMENTS, (i + 1) * ROAD_SEGMENTS + 1);
      if (pathLength(part) > best) { best = pathLength(part); leg = part; }
    }
  }
  const half = pathLength(leg) / 2;
  if (!(half > 0)) return null;
  let t = 0;
  for (let i = 1; i < leg.length; i++) {
    const a = leg[i - 1];
    const b = leg[i];
    const seg = Math.hypot(b.x - a.x, b.y - a.y);
    if (t + seg >= half) {
      const f = seg > 0 ? (half - t) / seg : 0;
      let deg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
      if (deg > 90) deg -= 180;
      if (deg < -90) deg += 180;
      return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, angle: deg };
    }
    t += seg;
  }
  return null;
}

/* One function per kind. `c` carries the map size, `u` (map units per screen
   pixel), the text measure and the layers being filled. */

function shape(d, c) {
  const pts = unitPoints(d.points, c.W, c.H);
  if (!pts) return;
  const stroke = drawingColor(d.stroke_color, '#000000');
  const width = n(num(d.stroke_width, 2) * c.u);
  const fill = drawingColor(d.fill_color, stroke);
  const alpha = n(clamp(Number(d.fill_alpha) || 0, 0, 1));
  const paint = `stroke="${stroke}" stroke-width="${width}" fill="${fill}" fill-opacity="${alpha}" stroke-linecap="round" stroke-linejoin="round"`;
  if (d.drawing_type === 'rectangle') {
    if (pts.length < 2) return;
    const b = boxOf(pts.slice(0, 2));
    c.lines.push(`<rect x="${n(b.x)}" y="${n(b.y)}" width="${n(b.w)}" height="${n(b.h)}" ${paint}/>`);
  } else if (d.drawing_type === 'ellipse') {
    // Chronicle's ellipse is a circle: a centre and a point on its edge.
    if (pts.length < 2) return;
    const r = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    c.lines.push(`<circle cx="${n(pts[0].x)}" cy="${n(pts[0].y)}" r="${n(r)}" ${paint}/>`);
  } else if (d.drawing_type === 'polygon') {
    if (pts.length < 3) return;
    c.lines.push(`<polygon points="${attr(pts)}" ${paint}/>`);
  } else {
    if (pts.length < 2) return;
    c.lines.push(`<polyline points="${attr(pts)}" stroke="${stroke}" stroke-width="${width}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`);
  }
}

function box(d, c) {
  const b = boxOf(unitPoints(d.points, c.W, c.H));
  if (!b) return;
  const [w, dash] = BOXES[d.drawing_type];
  const line = w ? ` stroke-width="${n(w * c.u)}"${dash ? ` stroke-dasharray="${dash.map((v) => n(v * c.u)).join(' ')}"` : ''}` : '';
  c.lines.push(`<rect class="cs-shp cs-shp-${d.drawing_type}" x="${n(b.x)}" y="${n(b.y)}" width="${n(b.w)}" height="${n(b.h)}"${line}/>`);
  const name = typeof d.text_content === 'string' ? d.text_content.trim().replace(/\s+/g, ' ') : '';
  if (d.drawing_type === 'wall' || !name) return;
  const pxW = b.w / c.u;
  const pxH = b.h / c.u;
  if (pxW < 40 || pxH < 22) return;
  const fs = d.font_size >= 8 && d.font_size <= 48 ? d.font_size : 13;
  const shown = ellipsize(name, pxW - 12, fs, c.measure);
  if (!shown) return;
  c.labels.push(`<text class="cs-shp-name" x="${n(b.x + 6 * c.u)}" y="${n(b.y + (3 + fs) * c.u)}" font-size="${n(fs * c.u)}" stroke-width="${n(4 * c.u)}">${escapeHtml(shown)}</text>`);
}

function road(d, c) {
  const stops = unitPoints(d.points, c.W, c.H);
  if (!stops || stops.length < 2) return;
  const [casing, width, dash] = ROAD_WIDTHS[d.drawing_type];
  const curve = roadCurve(stops);
  const points = attr(curve);
  const dashes = dash ? ` stroke-dasharray="${dash.map((v) => n(v * c.u)).join(' ')}"` : '';
  const hidden = d.visibility === 'dm_only' ? ' cs-road-hidden' : '';
  c.lines.push(`<polyline class="cs-road-case cs-road-case-${d.drawing_type}${hidden}" points="${points}" stroke-width="${n(casing * c.u)}"/>`);
  c.lines.push(`<polyline class="cs-road cs-road-${d.drawing_type}${hidden}" points="${points}" stroke-width="${n(width * c.u)}"${dashes}/>`);
  const name = typeof d.text_content === 'string' ? d.text_content.trim() : '';
  const at = name && roadNameSpot(curve, stops.length);
  if (!at) return;
  c.labels.push(`<text class="cs-road-name" text-anchor="middle" transform="translate(${n(at.x)} ${n(at.y)}) rotate(${n(at.angle)})" y="${n(-7 * c.u)}" font-size="${n(12 * c.u)}" stroke-width="${n(4 * c.u)}">${escapeHtml(name)}</text>`);
}

function arrow(d, c) {
  const pts = unitPoints(d.points, c.W, c.H);
  if (!pts || pts.length < 2) return;
  const color = drawingColor(d.stroke_color, '#000000');
  const width = Math.max(1, Number(d.stroke_width) || 2);
  const px = (p) => ({ x: p.x / c.u, y: p.y / c.u });
  const g = arrowHead(px(pts[0]), px(pts[1]), width);
  if (!g.length) return;
  const map = (p) => ({ x: p.x * c.u, y: p.y * c.u });
  c.lines.push(`<polyline points="${attr([pts[0], map(g.neck)])}" stroke="${color}" stroke-width="${n(width * c.u)}" fill="none" stroke-linecap="round"/>`);
  c.lines.push(`<polygon class="cs-arrow-head" points="${attr([pts[1], map(g.left), map(g.right)])}" fill="${color}"/>`);
}

function highlight(d, c) {
  const pts = unitPoints(d.points, c.W, c.H);
  if (!pts || pts.length < 2) return;
  const alpha = Number(d.fill_alpha) > 0 ? Number(d.fill_alpha) : 0.35;
  c.highlights.push(`<polyline points="${attr(pts)}" fill="none" stroke="${drawingColor(d.stroke_color, '#facc15')}" stroke-width="${n(Math.max(1, Number(d.stroke_width) || 18) * c.u)}" stroke-opacity="${n(Math.min(0.7, alpha))}" stroke-linecap="round" stroke-linejoin="round"/>`);
}

function text(d, c) {
  const pts = unitPoints(d.points, c.W, c.H);
  const words = typeof d.text_content === 'string' ? d.text_content : '';
  if (!pts || !words.trim()) return;
  const fs = clamp(num(d.font_size, 14), 4, 200);
  c.marks.push(`<text class="cs-map-text" x="${n(pts[0].x)}" y="${n(pts[0].y + fs * c.u)}" fill="${drawingColor(d.stroke_color, '#ffffff')}" font-size="${n(fs * c.u)}" stroke-width="${n(3 * c.u)}">${escapeHtml(words.replace(/\s+/g, ' '))}</text>`);
}

function step(d, c) {
  const pts = unitPoints(d.points, c.W, c.H);
  const raw = String(d.text_content ?? '').trim();
  const number = /^[0-9]{1,3}$/.test(raw) ? Number(raw) : 0;
  if (!pts || !number) return;
  const fs = clamp(Number(d.font_size) || 14, 8, 48);
  const { x, y } = pts[0];
  // The disc is twice the type across, its white rim inside that size.
  const r = (fs - 1.25) * c.u;
  c.marks.push(`<circle class="cs-step-shade" cx="${n(x)}" cy="${n(y + c.u)}" r="${n(fs * c.u)}"/>`);
  c.marks.push(`<circle class="cs-step" cx="${n(x)}" cy="${n(y)}" r="${n(r)}" fill="${drawingColor(d.stroke_color, '#7c3aed')}" stroke-width="${n(2.5 * c.u)}"/>`);
  c.marks.push(`<text class="cs-step-number" x="${n(x)}" y="${n(y)}" font-size="${n(fs * c.u)}" text-anchor="middle" dominant-baseline="central">${number}</text>`);
}

function callout(d, c) {
  const pts = unitPoints(d.points, c.W, c.H);
  const words = typeof d.text_content === 'string' ? d.text_content : '';
  if (!pts || !words.trim()) return;
  const fs = d.font_size >= 8 && d.font_size <= 48 ? d.font_size : 13;
  const lines = wrapText(words.trim(), 220, fs, c.measure);
  const lh = fs * 1.35;
  const textW = Math.max(...lines.map((l) => c.measure(l, fs)));
  // Chronicle's bubble, in screen pixels around its tail's point at (0, 0).
  const padX = 10, padY = 7, r = 10, tailH = 12, tailBase = 14, tailInset = 16;
  const w = Math.max(tailInset + tailBase + r, Math.ceil(textW) + 2 * padX);
  const h = Math.max(2 * r, Math.ceil(lines.length * lh) + 2 * padY);
  const x = -tailInset;
  const y = -tailH - h;
  const b = y + h;
  const P = (px, py) => `${n(pts[0].x + px * c.u)} ${n(pts[0].y + py * c.u)}`;
  const path = `M${P(x + r, y)}L${P(x + w - r, y)}Q${P(x + w, y)} ${P(x + w, y + r)}L${P(x + w, b - r)}`
    + `Q${P(x + w, b)} ${P(x + w - r, b)}L${P(tailBase, b)}L${P(0, 0)}L${P(0, b)}L${P(x + r, b)}`
    + `Q${P(x, b)} ${P(x, b - r)}L${P(x, y + r)}Q${P(x, y)} ${P(x + r, y)}Z`;
  c.marks.push(`<path class="cs-bubble" d="${path}" stroke="${drawingColor(d.stroke_color, '#7c3aed')}" stroke-width="${n(2 * c.u)}"/>`);
  lines.forEach((line, i) => {
    c.marks.push(`<text class="cs-bubble-text" x="${n(pts[0].x + (x + padX) * c.u)}" y="${n(pts[0].y + (y + padY + i * lh + fs) * c.u)}" font-size="${n(fs * c.u)}">${escapeHtml(line)}</text>`);
  });
}

/** What the GM sees of a shadowed area: a faint box, a dashed edge and Chronicle's words. */
function shadow(d, c) {
  const b = boxOf(unitPoints(d.points, c.W, c.H));
  if (!b) return;
  c.under.push(`<rect class="cs-shadow" x="${n(b.x)}" y="${n(b.y)}" width="${n(b.w)}" height="${n(b.h)}" stroke-width="${n(1.5 * c.u)}" stroke-dasharray="${n(5 * c.u)} ${n(3 * c.u)}"/>`);
  const room = b.w / c.u - 30;
  const label = room > 0 && b.h / c.u >= 24 ? ellipsize(c.shadowLabel, room, 11, c.measure) : '';
  if (!label) return;
  c.under.push(`<rect class="cs-shadow-pill" x="${n(b.x + 8 * c.u)}" y="${n(b.y + 6 * c.u)}" width="${n((c.measure(label, 11) + 14) * c.u)}" height="${n(19 * c.u)}" rx="${n(9.5 * c.u)}"/>`);
  c.under.push(`<text class="cs-shadow-label" x="${n(b.x + 15 * c.u)}" y="${n(b.y + 19.5 * c.u)}" font-size="${n(11 * c.u)}">${escapeHtml(label)}</text>`);
}

/** A placed picture: stretched to its box, cropped, turned and faded as stored. */
function picture(d, c) {
  const b = boxOf(unitPoints(d.points, c.W, c.H));
  const src = b && b.w > 0 && b.h > 0 ? c.pictureSrc(d) : '';
  if (!src) return;
  let crop = d.crop;
  if (typeof crop === 'string') {
    try { crop = JSON.parse(crop); } catch { crop = null; }
  }
  const side = (v) => (Number.isFinite(Number(v)) ? clamp(Number(v), 0, 45) : 0) / 100;
  const [t, r, bt, l] = [side(crop?.t), side(crop?.r), side(crop?.b), side(crop?.l)];
  const a = Number(d.fill_alpha);
  const opacity = !Number.isFinite(a) || a === 0 ? 1 : clamp(a, 0.2, 1);
  const turn = Number.isFinite(Number(d.rotation)) ? clamp(Number(d.rotation), -45, 45) : 0;
  const view = `${n(l * 100)} ${n(t * 100)} ${n((1 - l - r) * 100)} ${n((1 - t - bt) * 100)}`;
  c.pictures.push({
    order: Number(d.sort_order) || 0,
    markup: `<g opacity="${n(opacity)}"${turn ? ` transform="rotate(${n(turn)} ${n(b.x + b.w / 2)} ${n(b.y + b.h / 2)})"` : ''}>`
      + `<svg x="${n(b.x + b.w * l)}" y="${n(b.y + b.h * t)}" width="${n(b.w * (1 - l - r))}" height="${n(b.h * (1 - t - bt))}" viewBox="${view}" preserveAspectRatio="none">`
      + `<image href="${escapeHtml(src)}" x="0" y="0" width="100" height="100" preserveAspectRatio="none"/></svg></g>`,
  });
}

const DRAW = {
  rectangle: shape, ellipse: shape, polygon: shape, freehand: shape, line: shape,
  text, shadow, image: picture, arrow, highlight, step, callout,
  room: box, area: box, water: box, wall: box, danger: box,
  road, trail: road, river_route: road, sea_lane: road,
};

/** Chronicle's plain grid, square or hex, in the map's units. */
export function gridMarkup(grid, W, H, u) {
  if (grid?.type !== 'square' && grid?.type !== 'hex') return '';
  const cell = (clamp(Number(grid.size) || 50, 10, 300) * W) / 1000;
  const cells = (W / cell + 2) * (H / (cell * (grid.type === 'hex' ? 0.75 : 1)) + 2);
  if (!(cell >= 2) || cells > MAX_GRID_CELLS) return '';
  let d = '';
  if (grid.type === 'square') {
    for (let x = 0; x <= W; x += cell) d += `M${n(x)} 0V${n(H)}`;
    for (let y = 0; y <= H; y += cell) d += `M0 ${n(y)}H${n(W)}`;
  } else {
    const r = cell / 2;
    const hw = Math.sqrt(3) * r;
    for (let row = 0; row * 1.5 * r < H + r; row++) {
      for (let col = 0; col * hw < W + hw; col++) {
        const cx = col * hw + (row % 2 ? hw / 2 : 0);
        const cy = row * 1.5 * r;
        d += `M${n(cx)} ${n(cy - r)}`;
        for (let i = 1; i <= 6; i++) {
          const a = (Math.PI / 3) * i - Math.PI / 2;
          d += `L${n(cx + r * Math.cos(a))} ${n(cy + r * Math.sin(a))}`;
        }
      }
    }
  }
  const strength = clamp(Number(grid.strength) || 30, 5, 80);
  return `<path class="cs-grid" d="${d}" stroke-opacity="${n(strength / 100)}" stroke-width="${n(u)}"/>`;
}

/**
 * The markup of the viewer's three drawing sheets, bottom to top: pictures and
 * the GM's shadow boxes; highlighter strokes (the sheet multiplies with what is
 * under it); then lines, grid, names, and the labels and bubbles.
 *
 * @param {object[]} drawings in Chronicle's order
 * @param {object} opts
 * @param {number} opts.width the map's width in its own units
 * @param {number} opts.height
 * @param {number} [opts.unit] map units per screen pixel
 * @param {boolean} [opts.isGM]
 * @param {object|null} [opts.grid] `{ type, size, strength }`
 * @param {(d: object) => string} [opts.pictureSrc] a safe address for a picture, or ''
 * @param {(text: string, fontPx: number) => number} [opts.measure]
 * @param {string} [opts.shadowLabel]
 * @returns {{ under: string, highlights: string, over: string }}
 */
export function drawingSheets(drawings, {
  width, height, unit = 1, isGM = false, grid = null,
  pictureSrc = () => '', measure = approxTextWidth, shadowLabel = '',
} = {}) {
  const c = {
    W: width > 0 ? width : 1000,
    H: height > 0 ? height : 1000,
    u: unit > 0 ? unit : 1,
    measure, pictureSrc, shadowLabel,
    pictures: [], under: [], highlights: [], lines: [], labels: [], marks: [],
  };
  // A hex layer pinned to a picture sits where only Chronicle knows, so a hex
  // grid is drawn only on a map that has no picture to pin it to.
  const pinned = grid?.type === 'hex' && (drawings || []).some((d) => d?.drawing_type === 'image');
  for (const d of drawings || []) {
    if (!isDrawingForViewer(d, isGM)) continue;
    const type = d.drawing_type || 'rectangle';
    const draw = Object.hasOwn(DRAW, type) ? DRAW[type] : shape;
    draw({ ...d, drawing_type: type }, c);
  }
  c.pictures.sort((a, b) => a.order - b.order);
  return {
    under: c.pictures.map((p) => p.markup).join('') + c.under.join(''),
    highlights: c.highlights.join(''),
    over: c.lines.join('') + (pinned ? '' : gridMarkup(grid, c.W, c.H, c.u)) + c.labels.join('') + c.marks.join(''),
  };
}
