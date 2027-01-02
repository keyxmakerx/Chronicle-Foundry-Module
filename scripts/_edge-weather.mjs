/**
 * Pure rules for edge weather: which quality a person gets, what a Chronicle
 * weather recipe (`SkyLooks.resolve`) draws in the frame around the view,
 * which part of a reading players may be sent, and whether a roof covers the
 * point the weather follows. No Foundry or DOM access, so
 * `tools/test-edge-weather.mjs` runs it in Node.
 */

/** How each quality draws. Density scales every count; scale is the canvas resolution against CSS pixels. */
export const QUALITY = Object.freeze({
  high: Object.freeze({ density: 1, scale: 1, fps: 60, rainLayers: 3, fog: true, motes: true, flashes: true }),
  medium: Object.freeze({ density: 0.5, scale: 0.75, fps: 30, rainLayers: 2, fog: true, motes: true, flashes: true }),
  low: Object.freeze({ density: 0.25, scale: 0.5, fps: 20, rainLayers: 1, fog: false, motes: false, flashes: false }),
});

/** The client setting's choices; 'auto' follows Foundry's own performance mode. */
export const QUALITY_CHOICES = Object.freeze(['auto', 'high', 'medium', 'low', 'off']);

const ORDER = ['off', 'low', 'medium', 'high'];

/**
 * The quality Foundry's performance mode asks for (`core.performanceMode`,
 * CONST.CANVAS_PERFORMANCE_MODES: 0 Low, 1 Medium, 2 High, 3 Maximum).
 * Unknown values take Medium rather than guess high on a weak machine.
 * @param {number} mode
 * @returns {'low'|'medium'|'high'}
 */
export function qualityFromPerformance(mode) {
  const m = Number(mode);
  if (m === 0) return 'low';
  if (m >= 2) return 'high';
  return 'medium';
}

/**
 * The quality to draw at. Off draws nothing; 'still' paints the tint alone,
 * with nothing moving (the module's motion setting at Off). Calm motion never
 * draws above Low.
 * @param {string} choice - one of QUALITY_CHOICES
 * @param {number} perfMode - core.performanceMode
 * @param {'full'|'calm'|'off'} motion
 * @returns {'off'|'still'|'low'|'medium'|'high'}
 */
export function effectiveQuality(choice, perfMode, motion) {
  const picked = choice === 'auto' || !QUALITY_CHOICES.includes(choice) ? qualityFromPerformance(perfMode) : choice;
  if (picked === 'off') return 'off';
  if (motion === 'off') return 'still';
  if (motion === 'calm' && ORDER.indexOf(picked) > ORDER.indexOf('low')) return 'low';
  return picked;
}

const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));
const HEX = /^#?([0-9a-f]{6})$/i;

/** '#rrggbb' as [r, g, b], or null. */
export function hexRgb(hex) {
  const m = HEX.exec(String(hex ?? ''));
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * Sideways drift per unit of fall, from the reading's wind. Chronicle gives
 * the direction the wind comes from, so it blows toward the opposite side;
 * north is up the screen. Stronger wind slants harder, within a sane range.
 * @param {object|null} reading
 * @param {number} [slant] - the recipe's own slant (a gale drives rain sideways)
 * @returns {number}
 */
export function windDrift(reading, slant = 0) {
  const w = reading?.wind;
  const deg = Number(w?.direction_degrees);
  const kph = Number(w?.speed_kph);
  const strength = Number.isFinite(kph) ? Math.min(1, kph / 60) : 0.3;
  const toward = Number.isFinite(deg) ? ((deg + 180) % 360) * Math.PI / 180 : Math.PI / 2;
  const dx = Math.sin(toward) * (0.1 + 0.5 * strength) * (1 + Math.min(2, Number(slant) || 0) * 0.4);
  return Math.max(-0.9, Math.min(0.9, dx));
}

/**
 * Where the wind blows the air along the screen, north up: a unit vector
 * toward where it goes, and how strong it is (0..1). With no wind given it
 * blows gently from the west.
 * @param {object|null} reading
 * @returns {{x:number, y:number, strength:number}}
 */
export function windVector(reading) {
  const w = reading?.wind;
  const deg = Number(w?.direction_degrees);
  const kph = Number(w?.speed_kph);
  const toward = Number.isFinite(deg) ? ((deg + 180) % 360) * Math.PI / 180 : Math.PI / 2;
  return {
    x: +Math.sin(toward).toFixed(4),
    y: +(-Math.cos(toward)).toFixed(4),
    strength: Number.isFinite(kph) ? Math.min(1, Math.max(0, kph / 60)) : 0.5,
  };
}

/** How much frost a weather lays on the frame, 0..1. */
const FROST_EFFECTS = { frost: 0.9, ice: 0.8, 'snow-heavy': 0.8, 'freezing-rain': 0.6, 'diamond-dust': 0.6, snow: 0.5, sleet: 0.4, flurries: 0.3, thundersnow: 0.6, 'snow-glow': 0.4 };
// Presets reach this through their effect (hard frost is frost, an ice storm is ice).
export function frostOf(R, snow = 0) {
  let k = 0;
  for (const e of Array.isArray(R?.effects) ? R.effects : []) k = Math.max(k, FROST_EFFECTS[e] || 0);
  if (snow > 0.02) k = Math.max(k, Math.min(0.5, 0.25 + snow * 0.3));
  return clamp01(k);
}

/** The wonders' shapes, each drawn on a map under the name the sky gives it. */
const WONDERS = ['giant', 'heldrain', 'blades', 'cloudfall', 'drowned', 'pages'];

/**
 * The shapes a recipe's main feature needs on a map, seen from above: a
 * funnel, leviathans' shadows, a rift, an eruption, meteors, an aurora or one
 * of the wonders (a giant's footfalls, held rain, fallen swords, pouring cloud,
 * light through deep water, blown pages).
 * Sky-only shapes (rainbow, halo, lens clouds) have nothing to show on the
 * ground and stay out. Low draws fewer pieces of each.
 */
export function shapesOf(R, lite = false) {
  const out = [];
  if (!R) return out;
  const f = R.funnel;
  const fc = f && hexRgb(f.c);
  // A blue-green funnel is a waterspout: over water it throws spray and rings, not debris.
  const water = !!fc && fc[2] > fc[0] + 25 && fc[1] > fc[0] + 15;
  if (fc) out.push({ kind: 'funnel', rgb: fc, debris: fc.map((v) => Math.round(v * 0.55)), k: clamp01(f.k ?? 1), w: clamp01(f.w ?? 0.5), lite, water });
  for (const sh of Array.isArray(R.shapes) ? R.shapes : []) {
    const c = hexRgb(sh?.c);
    if (!c) continue;
    if (sh.s === 'leviathan') out.push({ kind: 'leviathan', rgb: c, k: clamp01(sh.k ?? 1), n: lite ? 1 : 2 });
    else if (sh.s === 'rift') out.push({ kind: 'rift', rgb: c, k: clamp01(sh.k ?? 1), lite });
    else if (sh.s === 'eruption') out.push({ kind: 'eruption', rgb: c, k: clamp01(sh.k ?? 1), lite });
    else if (WONDERS.includes(sh.s)) out.push({ kind: sh.s, rgb: c, k: clamp01(sh.k ?? 1), lite });
  }
  for (const fi of Array.isArray(R.fire) ? R.fire : []) {
    const c = hexRgb(fi?.c);
    if (c) out.push({ kind: 'meteors', rgb: c, rate: Math.max(0.05, Math.min(1, Number(fi.rate) || 0.2)), lite });
  }
  for (const a of Array.isArray(R.aurora) ? R.aurora : []) {
    const c0 = hexRgb(a?.c0);
    const c1 = hexRgb(a?.c1) || c0;
    if (c0) out.push({ kind: 'aurora', c0, c1, k: clamp01(a.k ?? 1) });
  }
  return out;
}

/** The frame under a kind marked "darker light": its tint deeper and stronger. */
function darker(t) {
  const base = t || { rgb: [40, 44, 56], a: 0 };
  return { rgb: base.rgb.map((c) => Math.round(c * 0.55)), a: +Math.min(0.6, base.a + 0.18).toFixed(3) };
}

/** Counts are for a 1920×1080 view at High; drawEdge scales them by the view's area. */
const REF = { rain: 900, snow: 520, hail: 200, fog: 8, motesCap: 90, sand: 1500 };

/**
 * What a recipe draws in the frame. Empty (nothing drawn at all) for a clear
 * day. Counts are at High for the reference view; the quality's density
 * scales them, and Low drops fog banks, motes and flashes.
 * @param {object|null} R - SkyLooks.resolve recipe
 * @param {object|null} reading - the day's reading (wind)
 * @param {'still'|'low'|'medium'|'high'} quality
 * @returns {{empty:boolean, tint:{rgb:number[], a:number}|null, drift:number, wind:object|null, rain:object[], sand:object[], gusts:object|null, grit:object|null, frost:object|null, shapes:object[], snow:object|null,
 *   hail:object|null, fog:object[], motes:object[], flash:number}}
 */
export function edgePlan(R, reading, quality) {
  const Q = QUALITY[quality] || QUALITY.low;
  const plan = { empty: true, tint: null, drift: 0, wind: null, rain: [], sand: [], gusts: null, grit: null, frost: null, shapes: [], snow: null, hail: null, fog: [], motes: [], flash: 0 };
  if (!R) return plan;
  const rain = Math.max(0, Math.min(1.6, R.rain || 0));
  const snow = Math.max(0, Math.min(1.6, R.snow || 0));
  const hail = clamp01(R.hail);
  const fog = clamp01(R.fog);
  const dark = clamp01(R.dark);
  const sky = Array.isArray(R.sky) ? hexRgb(R.sky[0]) : null;
  const skyK = Array.isArray(R.sky) ? clamp01(R.sky[1]) : 0;
  // The frame's colour: the weather's own sky colour, darkened by its gloom.
  const tintA = Math.min(0.5, skyK * 0.6 + dark * 0.3 + fog * 0.15);
  if (sky && tintA > 0.02) {
    const k = 1 - dark * 0.55;
    plan.tint = { rgb: sky.map((c) => Math.round(c * k)), a: +tintA.toFixed(3) };
  }
  // Extras the owner set on their kind of weather in Chronicle's calendar.
  const extras = reading?.extras;
  plan.drift = windDrift(reading, R.slant);
  plan.wind = windVector(reading);
  if (quality === 'still') {
    if (extras?.dark) plan.tint = darker(plan.tint);
    plan.empty = !plan.tint;
    return plan;
  }
  // A funnel or a leviathan is the weather itself, so Low keeps it, with fewer pieces.
  plan.shapes = shapesOf(R, quality === 'low');
  // Each weather keeps its shapes in its own place, rather than every one on the same edge.
  const salt = [...String(reading?.preset_id ?? '')].reduce((h, ch) => (Math.imul(h, 31) + ch.charCodeAt(0)) | 0, 7);
  for (const sh of plan.shapes) sh.salt = salt;
  const rainRgb = hexRgb(R.rainTint?.[0]) || [214, 228, 242];
  if (rain > 0.02) {
    // Three depths, far to near: slower, shorter and fainter far away.
    const depths = [
      { v: 900, len: 18, w: 1, a: 0.28, share: 0.5 },
      { v: 1200, len: 28, w: 1.4, a: 0.42, share: 0.33 },
      { v: 1600, len: 44, w: 2.2, a: 0.55, share: 0.17 },
    ].slice(3 - Q.rainLayers);
    const heavy = 1 + clamp01(R.heavy) * 0.6;
    const total = REF.rain * rain * Q.density;
    const shares = depths.reduce((n, d) => n + d.share, 0);
    for (const d of depths) {
      plan.rain.push({
        n: Math.round(total * d.share / shares),
        v: d.v, len: d.len * heavy, w: d.w * heavy, a: +(d.a * Math.min(1, 0.6 + 0.4 * rain)).toFixed(3), rgb: rainRgb,
      });
    }
  }
  // Blowing sand or dust: long streaks driven along the wind at up to three
  // depths, gusting, so a sandstorm reads as moving air, not a brown tint.
  const sandAir = (Array.isArray(R.air) ? R.air : []).find((a) => (a?.t === 'sand' || a?.t === 'dust') && hexRgb(a.c) && a.k > 0.1);
  if (sandAir) {
    const k = clamp01(sandAir.k);
    const rgb = hexRgb(sandAir.c);
    // Grit reads against its own haze only if the near streaks are lighter
    // (sunlit) and the far ones darker, so each depth gets its own shade.
    const shade = (to, m) => rgb.map((c, i) => Math.round(c + (to[i] - c) * m));
    const gust = 0.6 + 0.8 * plan.wind.strength;
    const depths = [
      { v: 420, len: 16, w: 0.9, a: 0.3, share: 0.5, rgb: shade([70, 48, 24], 0.35) },
      { v: 640, len: 26, w: 1.2, a: 0.38, share: 0.33, rgb: shade([250, 222, 176], 0.3) },
      { v: 900, len: 40, w: 1.6, a: 0.45, share: 0.17, rgb: shade([255, 236, 200], 0.45) },
    ].slice(3 - Q.rainLayers);
    const total = REF.sand * k * Q.density;
    const shares = depths.reduce((n, d) => n + d.share, 0);
    for (const d of depths) {
      plan.sand.push({ n: Math.round(total * d.share / shares), v: Math.round(d.v * gust), len: d.len, w: d.w, a: +(d.a * (0.6 + 0.4 * k)).toFixed(3), rgb: d.rgb });
    }
    // Clouds of dust: big ragged puffs that roll through the frame on the
    // wind, so the storm comes in gusts rather than as an even haze. They are
    // the storm's body; the streams of grit only ride over them.
    if (Q.fog) plan.gusts = { n: Math.max(4, Math.round(14 * Q.density * k)), rgb: shade([255, 232, 196], 0.25), shade: shade([96, 64, 34], 0.45), a: +Math.min(1, 1.05 * k).toFixed(3), v: Math.round(170 * gust), len: 560, thick: 300 };
    // Fine grit: a fast sparkle of single grains under the streaks.
    plan.grit = { n: Math.round(REF.sand * 1.6 * k * Q.density), v: Math.round(1250 * gust), a: +(0.55 * (0.6 + 0.4 * k)).toFixed(3), rgb: shade([255, 244, 222], 0.5) };
    // Airborne sand lights up rather than greys out: the frame takes the
    // sand's own colour, not the gloom of the sky behind it.
    plan.tint = { rgb: rgb, a: +Math.max(0.3, Math.min(0.4, 0.25 + 0.2 * k)).toFixed(3) };
  }
  // Frost on the frame for cold weather: how cold reads from the sky's own
  // effects, since a player's reading carries no temperature.
  const frost = frostOf(R, snow);
  if (frost > 0 && Q.fog) plan.frost = { n: Math.round(56 * frost), rgb: [232, 242, 252], a: +(0.85 * frost).toFixed(3), depth: 80, size: 160 };
  if (snow > 0.02) plan.snow = { n: Math.round(REF.snow * snow * Q.density), v: 55, size: 2.2, a: 0.8 };
  if (hail > 0.02) plan.hail = { n: Math.round(REF.hail * hail * Q.density), v: 1400, size: 1.8, a: 0.85 };
  if (Q.fog) {
    // Banks only for real fog: the light haze rain and cloud carry is in the tint already.
    if (fog > 0.3) {
      // Thick air takes the colour of what thickens it: blowing sand or smog, not grey fog.
      const dusty = (Array.isArray(R.air) ? R.air : []).find((a) => (a?.t === 'sand' || a?.t === 'haze') && hexRgb(a.c));
      const fogRgb = hexRgb(R.fogTint?.[0]) || (dusty && hexRgb(dusty.c)) || [215, 220, 226];
      plan.fog.push({ n: Math.max(2, Math.round(REF.fog * Q.density * fog)), rgb: fogRgb, a: +(0.45 * fog).toFixed(3), r: 230, v: (dusty ? 90 : 28) * (R.drift || 1), kind: dusty ? 'air' : 'fog' });
    }
    for (const b of Array.isArray(R.air) ? R.air : []) {
      if (b?.t !== 'blob' || !(b.k > 0.15)) continue;
      const rgb = hexRgb(b.c);
      if (rgb) plan.fog.push({ n: Math.max(1, Math.round(REF.fog * Q.density * 0.5)), rgb, a: +(0.3 * clamp01(b.k)).toFixed(3), r: 180, v: 22 });
    }
  }
  if (Q.motes) {
    let budget = Math.round(REF.motesCap * Q.density * 2);
    for (const p of Array.isArray(R.parts) ? R.parts : []) {
      const rgb = hexRgb(p?.c);
      if (!rgb || budget <= 0) continue;
      const n = Math.min(budget, Math.round((Number(p.n) || 0) * Q.density * 2));
      if (n <= 0) continue;
      budget -= n;
      const s = Array.isArray(p.s) ? p.s : [1.5, 2.5];
      const v = Array.isArray(p.v) ? p.v : [0, 10];
      plan.motes.push({ n, rgb, a: clamp01(p.a ?? 0.9), size: [s[0] * 1.3, s[1] * 1.3], vx: Number(v[0]) || 0, vy: Number(v[1]) || 0, wob: Number(p.wob) || 0, glow: (p.e || 0) > 0.4 });
    }
  }
  if (Q.flashes) plan.flash = clamp01(Math.max(R.flash?.lightning || 0, (R.storm || 0) > 0.6 ? R.storm : 0));
  if (extras?.lightning && Q.flashes) plan.flash = Math.max(plan.flash, 0.75);
  if (extras?.dark) plan.tint = darker(plan.tint);
  // Lightning seen through blowing sand is warm, not blue-white.
  if (plan.sand.length) plan.flashRgb = [255, 232, 196];
  plan.empty = !plan.tint && !plan.rain.length && !plan.sand.length && !plan.snow && !plan.hail && !plan.fog.length && !plan.motes.length && !plan.flash && !plan.frost && !plan.shapes.length;
  return plan;
}

/**
 * How far a point sits from the middle of the view, 0 at the centre and 1 at
 * the middle of each edge (corners go past 1). The CSS mask shows nothing
 * inside CLEAR_INNER, so particles there are not drawn at all.
 */
export function edgeDistance(x, y, w, h) {
  const nx = (x - w / 2) / (w / 2);
  const ny = (y - h / 2) / (h / 2);
  return Math.sqrt(nx * nx + ny * ny);
}

/** Inside this edgeDistance the view is clear; the frame fades in to full by 1. */
export const CLEAR_INNER = 0.55;

/**
 * How far in the frame reaches, each person's choice: the clear middle's
 * size. Medium is the look signed on Sign-offs.
 */
export const REACH = Object.freeze({ thin: 0.68, medium: CLEAR_INNER, wide: 0.42 });

/** The clear middle for a reach choice; anything unknown is Medium. */
export function reachInner(choice) {
  return REACH[choice] ?? CLEAR_INNER;
}

/**
 * The mask that keeps the middle clear; the compositor applies it, so it
 * costs no drawing. The half-strength stop sits the same share of the way
 * out at every reach, so Thin and Wide keep Medium's soft edge.
 * @param {number} [inner]
 */
export function edgeMask(inner = CLEAR_INNER) {
  const i = Math.max(0.2, Math.min(0.9, Number(inner) || CLEAR_INNER));
  const mid = Math.round((i + (1 - i) * 0.51) * 100);
  return `radial-gradient(ellipse farthest-side at 50% 50%, transparent ${Math.round(i * 100)}%, rgba(0,0,0,.45) ${mid}%, #000 100%)`;
}

export const EDGE_MASK = edgeMask(CLEAR_INNER);

/**
 * What makes one day's weather different from another's, for the icon's
 * flash: the kind and how it falls, never the wind alone, so a gust of
 * re-read numbers doesn't flash. Null when there is no weather.
 * @param {object|null} r - a reading
 * @returns {string|null}
 */
export function weatherKey(r) {
  if (!r || typeof r !== 'object') return null;
  const p = r.precipitation && typeof r.precipitation === 'object' ? r.precipitation.type ?? '' : '';
  return [r.preset_id ?? '', r.preset_label ?? '', r.icon ?? '', p].join('|');
}

/**
 * How the icon tells a person the weather changed: a ring once, a still dot
 * under Calm or Off motion, or nothing when they switched the flash off or
 * the weather did not change. The first reading on a scene is never a change.
 * @param {string|null} before - weatherKey of the last reading on this scene, or undefined for none yet
 * @param {string|null} after
 * @param {{flash: boolean, motion: 'full'|'calm'|'off'}} p
 * @returns {'ring'|'dot'|null}
 */
export function changeSignal(before, after, { flash, motion }) {
  if (!flash || before === undefined || after === null || before === after) return null;
  return motion === 'full' ? 'ring' : 'dot';
}

/**
 * A gate that lets lightning flash at most `maxPerSecond` times in any
 * second, whatever the schedule asks.
 * @param {number} [maxPerSecond=3]
 * @returns {(nowMs:number) => boolean}
 */
export function flashLimiter(maxPerSecond = 3) {
  const times = [];
  return (now) => {
    while (times.length && now - times[0] >= 1000) times.shift();
    if (times.length >= maxPerSecond) return false;
    times.push(now);
    return true;
  };
}

/**
 * The next lightning after `now`: a strike every 4 to 12 seconds (sooner in
 * a fiercer storm), each a double flash 120 ms apart. `rand` is 0..1.
 * @returns {number[]} flash times in ms
 */
export function nextStrike(now, storm, rand) {
  const gap = (12 - 8 * clamp01(storm)) * 1000 * (0.35 + 0.65 * clamp01(rand)) + 4000 * (1 - clamp01(storm));
  const at = Math.round(now + Math.max(4000, gap));
  return [at, at + 120];
}

/**
 * Where a scene's weather comes from: none when the GM turned it off, the
 * place the GM pinned it to, else wherever the party is on the calendar.
 * @param {unknown} place - the scene's pinned page id
 * @param {unknown} off - the scene's "no weather" flag
 * @returns {{mode:'off'}|{mode:'place', place:string}|{mode:'party'}}
 */
export function weatherSource(place, off) {
  if (off === true) return { mode: 'off' };
  if (typeof place === 'string' && place) return { mode: 'place', place };
  return { mode: 'party' };
}

/** Whether a read of today's weather holds any weather; `{}` is none. */
export function hasWeather(r) {
  return !!r && typeof r === 'object' && !!(r.preset_id || r.preset_label || r.precipitation);
}

/**
 * The part of a reading players are sent. Only what the edge layer draws
 * from: never the zone, the lock or the Director's notes.
 * @param {object|null} r
 * @returns {object|null}
 */
export function playersReading(r) {
  if (!r || typeof r !== 'object') return null;
  const str = (v) => (typeof v === 'string' && v ? v.slice(0, 80) : undefined);
  const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : undefined);
  const out = {
    preset_id: str(r.preset_id), preset_label: str(r.preset_label), icon: str(r.icon), color: str(r.color),
  };
  if (r.precipitation && typeof r.precipitation === 'object') {
    out.precipitation = { type: str(r.precipitation.type), intensity: num(r.precipitation.intensity) };
  }
  if (r.wind && typeof r.wind === 'object') {
    out.wind = { direction_degrees: num(r.wind.direction_degrees), speed_kph: num(r.wind.speed_kph) };
  }
  if (r.extras && typeof r.extras === 'object' && (r.extras.lightning === true || r.extras.dark === true)) {
    out.extras = { lightning: r.extras.lightning === true || undefined, dark: r.extras.dark === true || undefined };
  }
  return JSON.parse(JSON.stringify(out));
}

/**
 * Whether a roof covers the point the weather follows: it is inside an
 * enabled suppressWeather region on the level being viewed. A region bound
 * to no level counts on every level. Regions are plain stand-ins:
 * {levels: string[], behaviors: [{type, disabled}], contains(point): boolean}.
 * @param {object[]} regions
 * @param {{x:number, y:number, elevation?:number}|null} point
 * @param {string|null} levelId
 * @returns {boolean}
 */
export function coveredAt(regions, point, levelId) {
  if (!point || !Array.isArray(regions)) return false;
  for (const r of regions) {
    const suppresses = (r?.behaviors || []).some((b) => b?.type === 'suppressWeather' && !b.disabled);
    if (!suppresses) continue;
    const levels = r.levels || [];
    // A floor's own roof counts only when this build says which floor is viewed.
    if (levels.length && (!levelId || !levels.includes(levelId))) continue;
    try {
      if (r.contains(point)) return true;
    } catch {
      // A region whose shape can't be tested covers nothing.
    }
  }
  return false;
}
