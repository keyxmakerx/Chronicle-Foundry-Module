/**
 * Hitching a wagon to a mount, as plain geometry. A hitched wagon drives in
 * its mount's own tracks, taking each corner where the mount did, and two
 * shafts and a rope knot join them. Pure, so the placement can be tested
 * without Foundry.
 */

/** Token flag: this token is a wagon that can be hitched. */
export const WAGON_FLAG = 'wagon';
/** Token flag on a hitched wagon: `{mount: tokenId}`. */
export const HITCH_FLAG = 'hitch';
/** Write option on a wagon moved because its mount moved. */
export const HITCH_FOLLOW_OPTION = 'chronicleHitchFollow';
/** The wagon's picture, shipped with the module. */
export const WAGON_SRC = 'modules/chronicle-sync/assets/wagon.webp';
/** The gap the shafts span between the mount's edge and the wagon's front, in squares. */
const SHAFT = 0.35;
/** How far past the hitching distance a dropped wagon still catches its mount, in squares. */
const REACH = 1.2;

function sizeOf(grid) { return Number(grid?.size) || 100; }

/** A token's centre in scene pixels. */
export function centreOf(tk, grid) {
  const s = sizeOf(grid);
  return { x: tk.x + (Number(tk.width) || 1) * s / 2, y: tk.y + (Number(tk.height) || 1) * s / 2 };
}

/** Degrees clockwise from straight up, as Foundry turns a token, from a to b. */
export function heading(a, b) {
  return Math.atan2(b.x - a.x, -(b.y - a.y)) * 180 / Math.PI;
}

/** The rotation nearest `from` that faces the same way as `to`, so a turn never spins the long way round. */
export function nearTurn(from, to) {
  const f = Number(from) || 0;
  return f + ((((to - f) % 360) + 540) % 360 - 180);
}

/** Centre-to-centre distance while hitched. */
export function hitchDistance(wagon, mount, grid) {
  const s = sizeOf(grid);
  const mountR = Math.min(Number(mount.width) || 1, Number(mount.height) || 1) * s / 2;
  return mountR + SHAFT * s + (Number(wagon.height) || 1) * s / 2;
}

/**
 * Where a hitched wagon stands for its mount: facing it, the hitching
 * distance behind it, turned from where it faced before.
 * @returns {{x: number, y: number, rotation: number}} top-left and rotation
 */
export function trailPlace(wagon, mount, grid) {
  const s = sizeOf(grid);
  const w = centreOf(wagon, grid);
  const m = centreOf(mount, grid);
  const face = heading(w, m);
  const d = hitchDistance(wagon, mount, grid);
  const r = face * Math.PI / 180;
  const cx = m.x - Math.sin(r) * d;
  const cy = m.y + Math.cos(r) * d;
  return {
    x: Math.round(cx - (Number(wagon.width) || 1) * s / 2),
    y: Math.round(cy - (Number(wagon.height) || 1) * s / 2),
    rotation: Math.round(nearTurn(wagon.rotation, face) * 10) / 10,
  };
}

/**
 * The marked mount a wagon let go beside would hitch to: the nearest within
 * reach, on the same floor and height. Only marked mounts pull wagons.
 * @param {object} wagon - {id, x, y, width, height, elevation?, level?}
 * @param {Array<object>} tokens - the same, each with `marked`
 */
export function hitchTarget(wagon, tokens, grid) {
  const s = sizeOf(grid);
  const w = centreOf(wagon, grid);
  const same = (tk) => (Number(tk.elevation) || 0) === (Number(wagon.elevation) || 0) && (tk.level ?? null) === (wagon.level ?? null);
  let best = null;
  let bestD = Infinity;
  for (const tk of tokens) {
    if (!tk.marked || tk.id === wagon.id || !same(tk)) continue;
    const c = centreOf(tk, grid);
    const d = Math.hypot(c.x - w.x, c.y - w.y);
    if (d <= hitchDistance(wagon, tk, grid) + REACH * s && d < bestD) { best = tk; bestD = d; }
  }
  return best;
}

/**
 * The two shafts and the knot, in scene pixels, for a wagon whose centre is
 * `wc` turned `rotation`, pulled by a mount centred on `mc`.
 * @returns {{shafts: Array<[number, number, number, number]>, knot: {x: number, y: number}}}
 */
export function shaftLines(wc, rotation, wagonSize, mc, mountR) {
  const r = (Number(rotation) || 0) * Math.PI / 180;
  const ux = Math.sin(r);
  const uy = -Math.cos(r);
  const front = { x: wc.x + ux * wagonSize.h * 0.47, y: wc.y + uy * wagonSize.h * 0.47 };
  const d = Math.hypot(mc.x - front.x, mc.y - front.y) || 1;
  const knot = { x: mc.x - (mc.x - front.x) / d * mountR * 0.95, y: mc.y - (mc.y - front.y) / d * mountR * 0.95 };
  const half = wagonSize.w * 0.18;
  const shafts = [-half, half].map((o) => [front.x - uy * o, front.y + ux * o, knot.x, knot.y]);
  return { shafts, knot };
}

/**
 * Whether a hitched wagon moved on its own is still at its mount, as when
 * both are dragged together, rather than pulled away.
 */
export function stillAtMount(wagon, mount, grid) {
  const w = centreOf(wagon, grid);
  const m = centreOf(mount, grid);
  return Math.hypot(m.x - w.x, m.y - w.y) <= hitchDistance(wagon, mount, grid) + REACH * sizeOf(grid);
}

/** Whether two segments cross (touching counts). */
function crosses(a, b, c, d) {
  const o = (p, q, r) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  const o1 = o(a, b, c); const o2 = o(a, b, d); const o3 = o(c, d, a); const o4 = o(c, d, b);
  return o1 !== o2 && o3 !== o4;
}

/**
 * Whether the path from a to b crosses a wall that stops movement.
 * @param {Array<{c: number[], blocks: boolean}>} walls - `c` is [x1, y1, x2, y2]
 */
export function crossesWall(a, b, walls) {
  return walls.some((w) => w.blocks && Array.isArray(w.c)
    && crosses(a, b, { x: w.c[0], y: w.c[1] }, { x: w.c[2], y: w.c[3] }));
}

/** The point `len` back along a path from its last point, or its first point if the path is shorter. */
function backAlong(trail, len) {
  for (let i = trail.length - 1; i > 0; i--) {
    const a = trail[i];
    const b = trail[i - 1];
    const seg = Math.hypot(b.x - a.x, b.y - a.y);
    if (seg >= len) return { x: a.x + (b.x - a.x) * len / seg, y: a.y + (b.y - a.y) * len / seg };
    len -= seg;
  }
  return trail[0];
}

/** The path a freshly hitched wagon starts on: from its back end to its mount's centre. */
export function startTrail(wagon, mount, grid) {
  const s = sizeOf(grid);
  const w = centreOf(wagon, grid);
  const r = (Number(wagon.rotation) || 0) * Math.PI / 180;
  const half = (Number(wagon.height) || 1) * s / 2;
  const m = centreOf(mount, grid);
  return [{ x: Math.round(w.x - Math.sin(r) * half), y: Math.round(w.y + Math.cos(r) * half) }, { x: Math.round(m.x), y: Math.round(m.y) }];
}

/**
 * Where a hitched wagon stands after its mount walked `steps` (scene points
 * of the mount's centre, in order): it drives in the mount's own tracks, its
 * front and back both on the path, so it takes each corner where the mount
 * did. Returns the place and the trail to keep, cut to what the wagon needs.
 * @returns {{x: number, y: number, rotation: number, trail: Array<{x: number, y: number}>}}
 */
export function trackPlace(wagon, mount, trail, steps, grid) {
  const s = sizeOf(grid);
  const path = (Array.isArray(trail) && trail.length ? trail : startTrail(wagon, mount, grid)).map((p) => ({ x: p.x, y: p.y }));
  for (const p of steps) {
    const last = path[path.length - 1];
    if (Math.hypot(p.x - last.x, p.y - last.y) > 0.5) path.push({ x: Math.round(p.x), y: Math.round(p.y) });
  }
  const lead = hitchDistance(wagon, mount, grid) - (Number(wagon.height) || 1) * s / 2;
  const len = (Number(wagon.height) || 1) * s;
  const front = backAlong(path, lead);
  const rear = backAlong(path, lead + len);
  const face = heading(rear, front);
  // Keep only the stretch the wagon still stands on, plus one point behind it.
  let keep = 0;
  let run = 0;
  for (let i = path.length - 1; i > 0; i--) {
    run += Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y);
    if (run >= lead + len) { keep = i - 1; break; }
  }
  return {
    x: Math.round((front.x + rear.x) / 2 - (Number(wagon.width) || 1) * s / 2),
    y: Math.round((front.y + rear.y) / 2 - (Number(wagon.height) || 1) * s / 2),
    rotation: Math.round(nearTurn(wagon.rotation, face) * 10) / 10,
    trail: path.slice(keep).slice(-40),
  };
}

/* ---------- Riders in the wagon ---------- */

/** Token flag on a rider in a wagon: `{wagon: tokenId, scaleX, scaleY}`, scales as before boarding. */
export const ABOARD_FLAG = 'aboard';
/** Write option on a rider moved because its wagon moved, or seated or let off by the module. */
export const ABOARD_OPTION = 'chronicleAboard';
/** How many riders sit in the bed where they can be seen; the rest ride on the count. */
export const SEATS_SHOWN = 6;

/**
 * Where rider `i` of `n` sits, in the wagon's own frame as fractions of its
 * size (x to its right, y towards its back, 0 at its centre), and its
 * picture's width as a fraction of the wagon's. Past six, a rider rides on
 * the count: `shown` is false.
 */
export function seatOf(i, n) {
  const shown = Math.min(n, SEATS_SHOWN);
  if (i >= shown) return { x: 0, y: 0.3, d: 0.12, shown: false };
  const bedW = 0.53;
  const bedH = 0.76;
  const bedY = 0.045;
  const cols = shown <= 2 ? 1 : 2;
  const rows = shown <= 2 ? 2 : Math.ceil(shown / cols);
  const d = Math.min(0.37, Math.min(bedW / cols, (bedH * 1.5) / rows) * 0.96);
  const c = i % cols;
  const r = Math.floor(i / cols);
  let y = bedY + (r - (rows - 1) / 2) * (bedH / rows);
  if (shown === 1) y = bedY - 0.11;
  return { x: (c - (cols - 1) / 2) * (bedW / cols), y, d, shown: true };
}

/**
 * The rider's top-left, picture scale and whether it shows, for seat `i` of
 * `n` in this wagon as it stands. The picture shrinks to fit the seat; the
 * token keeps its own squares so it can still be targeted.
 */
export function seatPlace(wagon, i, n, rider, grid, baseScale = 1) {
  const s = sizeOf(grid);
  const seat = seatOf(i, n);
  const ww = (Number(wagon.width) || 1) * s;
  const wh = (Number(wagon.height) || 1) * s;
  const c = centreOf(wagon, grid);
  const r = (Number(wagon.rotation) || 0) * Math.PI / 180;
  const lx = seat.x * ww;
  const ly = seat.y * wh;
  const px = c.x + lx * Math.cos(r) - ly * Math.sin(r);
  const py = c.y + lx * Math.sin(r) + ly * Math.cos(r);
  const rw = (Number(rider.width) || 1) * s;
  const rh = (Number(rider.height) || 1) * s;
  return {
    x: Math.round(px - rw / 2), y: Math.round(py - rh / 2),
    scale: Math.round((seat.d * ww / rw) * Math.abs(Number(baseScale) || 1) * 1000) / 1000,
    shown: seat.shown,
  };
}

/** Whether a point lands in the wagon's bed (its own turned rectangle, a little inside the edges). */
export function inWagon(wagon, pt, grid) {
  const s = sizeOf(grid);
  const c = centreOf(wagon, grid);
  const r = -(Number(wagon.rotation) || 0) * Math.PI / 180;
  const dx = pt.x - c.x;
  const dy = pt.y - c.y;
  const lx = dx * Math.cos(r) - dy * Math.sin(r);
  const ly = dx * Math.sin(r) + dy * Math.cos(r);
  return Math.abs(lx) < (Number(wagon.width) || 1) * s * 0.37 && Math.abs(ly) < (Number(wagon.height) || 1) * s * 0.46;
}
