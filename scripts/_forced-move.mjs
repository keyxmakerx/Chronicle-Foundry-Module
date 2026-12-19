/**
 * Chronicle Sync - pushes, pulls and slides (pure)
 *
 * Draw Steel's forced movement on a square grid: where the creature may land,
 * what it runs into, and what that costs. The Combat tab shows these ends and
 * plays the one chosen; the map itself is asked through the `world` callbacks,
 * so these rules run the same in tests and in Foundry.
 *
 * Rules followed (Heroes, ch. 10): a push moves straight away from the source,
 * each square farther; a pull straight toward it, each square nearer; a slide
 * any way. Stability shortens it unless the ability ignores stability; a bigger
 * creature's melee weapon ability moves a smaller one 1 extra. Running into a
 * creature ends the move and both take 1 damage per square left; into a wall
 * or object, 2 plus 1 per square left. A creature left over open space falls
 * after the whole move.
 */

export const FORCED_KINDS = new Set(['push', 'pull', 'slide']);

/** A size as one number: 1T < 1S < 1M < 1L < 2 < 3 ... */
export function sizeRank(size) {
  const value = Number(size?.value) || 1;
  if (value > 1) return value + 2;
  return { T: 0, S: 1, M: 2, L: 3 }[size?.letter] ?? 2;
}

/**
 * How many squares the creature is moved after stability and big versus little.
 * @param {{distance: number, stability?: number, ignoresStability?: boolean,
 *   moverSize?: object, targetSize?: object, meleeWeapon?: boolean}} o
 */
export function forcedDistance(o) {
  let n = Math.max(0, Math.floor(Number(o.distance) || 0));
  if (o.meleeWeapon && o.moverSize && o.targetSize && sizeRank(o.moverSize) > sizeRank(o.targetSize)) n += 1;
  if (!o.ignoresStability) n -= Math.max(0, Math.floor(Number(o.stability) || 0));
  return Math.max(0, n);
}

/** The squares a creature covers with its top-left square at c. */
export function footprint(c, w = 1) {
  const out = [];
  for (let di = 0; di < w; di++) for (let dj = 0; dj < w; dj++) out.push({ i: c.i + di, j: c.j + dj });
  return out;
}

/** Squares between two creatures: nearest squares, a diagonal counts one. */
export function gap(a, aw, b, bw) {
  const di = Math.max(0, b.i - (a.i + aw - 1), a.i - (b.i + bw - 1));
  const dj = Math.max(0, b.j - (a.j + aw - 1), a.j - (b.j + bw - 1));
  return Math.max(di, dj);
}

/** The damage of running into something with `left` squares still to go. */
export function slamDamage(stop) {
  if (!stop) return { target: 0, other: 0 };
  if (stop.type === 'creature') return { target: stop.left, other: stop.left };
  return { target: 2 + stop.left, other: 0 };
}

/**
 * What stops one square of movement, if anything: the map's edge or a wall
 * (`wall`), an object (`object`) or a creature (`creature`) in a square the
 * creature would cover. The source never counts as something to slam into.
 */
function blockAt(world, target, from, to, sourceId) {
  const was = footprint(from, target.w), now = footprint(to, target.w);
  for (let k = 0; k < now.length; k++) {
    if (!world.inBounds(now[k])) return { type: 'wall' };
    if (world.wallBetween?.(was[k], now[k])) return { type: 'wall' };
  }
  for (const c of now) {
    const who = world.occupant?.(c, target.id);
    if (!who) continue;
    if (who.id === sourceId) return { type: 'source' };
    return { type: who.type === 'object' ? 'object' : 'creature', id: who.id };
  }
  return null;
}

function fallsAt(world, target, c) {
  if (target.flies || !world.drop) return 0;
  const drops = footprint(c, target.w).map((s) => Math.max(0, Number(world.drop(s)) || 0));
  return drops.every((d) => d > 0) ? Math.min(...drops) : 0;
}

/**
 * Every place the rules let the creature end up, with the path to it.
 * Each end: `{ end, path, stop, fall }`: `stop` is what it ran into with the
 * squares left (`{type, id?, left}`) or null, and `fall` the squares it drops.
 * A push or pull ends only after its full distance unless something stops it
 * (or `allowShort`); a slide may stop on any square within reach.
 * @param {{kind: string, n: number, source: {i:number,j:number,w?:number,id?:string},
 *   target: {i:number,j:number,w?:number,id?:string,flies?:boolean}, world: object, allowShort?: boolean}} o
 */
export function forcedEnds(o) {
  const { kind, world } = o;
  const n = Math.max(0, Math.floor(Number(o.n) || 0));
  const source = { ...o.source, w: o.source.w || 1 }, target = { ...o.target, w: o.target.w || 1 };
  if (!FORCED_KINDS.has(kind) || !n) return [];
  const start = { i: target.i, j: target.j };
  const out = [];
  const add = (path, stop) => {
    const end = path.length ? path[path.length - 1] : start;
    out.push({ end, path, stop, fall: fallsAt(world, target, end) });
  };
  if (kind === 'slide') {
    const seen = new Map([[`${start.i},${start.j}`, null]]);
    let front = [start];
    for (let k = 1; k <= n && front.length; k++) {
      const next = [];
      for (const c of front) for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
        if (!di && !dj) continue;
        const d = { i: c.i + di, j: c.j + dj }, key = `${d.i},${d.j}`;
        if (seen.has(key) || blockAt(world, target, c, d, source.id)) continue;
        seen.set(key, c); next.push(d);
        const path = [d];
        for (let p = c; p && (p.i !== start.i || p.j !== start.j); p = seen.get(`${p.i},${p.j}`)) path.unshift(p);
        add(path, null);
      }
      front = next;
    }
    return out;
  }
  for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
    if (!di && !dj) continue;
    const path = [];
    let cur = start, stop = null, ok = true;
    for (let k = 1; k <= n; k++) {
      const nx = { i: cur.i + di, j: cur.j + dj };
      const before = gap(source, source.w, cur, target.w), after = gap(source, source.w, nx, target.w);
      if (kind === 'push' ? after <= before : after >= before) { ok = false; break; }
      const block = blockAt(world, target, cur, nx, source.id);
      // A pull ends beside the source rather than in it.
      if (block?.type === 'source') { ok = kind === 'pull' && path.length > 0; break; }
      if (block) { stop = { ...block, left: n - k + 1 }; break; }
      path.push(nx); cur = nx;
      if (o.allowShort && k < n) add([...path], null);
    }
    if (stop) add(path, stop);
    else if (ok) add(path, null);
  }
  return out;
}
