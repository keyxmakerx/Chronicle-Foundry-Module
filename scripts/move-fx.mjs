/**
 * Plays a move (_move-fx-plays.mjs) on the board. Unlike the spells' canvas,
 * which lies over everything, a move is drawn inside Foundry's own picture of
 * the scene: cracks and shadows under the tokens, dust and blades over them,
 * all of it hidden by the same darkness and fog as the map. So a move shows
 * nobody a place they can't see.
 *
 * It lifts, turns and darkens the tokens' pictures while it plays and hands
 * them back at the end; no token document changes. Each part Foundry can't
 * draw is simply missing. Nothing is kept running between moves.
 */

import { MODULE_ID } from './constants.mjs';
import { AIMED_MOVES, FOLLOWING, MORE_MOVES, MOVE_LENGTH } from './_move-fx.mjs';
import { playMove } from './_move-fx-plays.mjs';
import { RIPPLE_FRAG, SPRITE_FRAG, SPRITE_VERT } from './_move-fx-shader.mjs';
import { eo, mix, sg } from './_move-fx-parts.mjs';
import { textureUrl } from './_spell-fx-textures.mjs';

const PICTURES = ['marks-a', 'marks-b', 'area-a', 'area-b', 'level-one', 'painted-c', 'painted-d', 'moves-a', 'moves-b', 'moves-c', 'moves-d', 'moves-e'];
/** The sheet whose green channel is the uneven grain everything is torn by. */
const NOISE = 'painted-a';
/** How long a move waits for its pictures the first time. */
const PICTURE_WAIT_MS = 900;
/** The most targets one move is drawn on, the nearest first: a crowd past it would slow the map. */
const MOST_TARGETS = 12;
/** Points along a stroke. */
const STEPS = 26;
const CHANNEL = { r: [1, 0, 0, 0], g: [0, 1, 0, 0], b: [0, 0, 1, 0], a: [0, 0, 0, 1] };
/** Between Foundry placing the tokens for this frame and drawing it. */
const PRIORITY = -10;

let pictures = null;

function picture(name) {
  const P = globalThis.PIXI;
  const base = P.BaseTexture.from(textureUrl(`${name}.png`, MODULE_ID), { wrapMode: P.WRAP_MODES.REPEAT, mipmap: P.MIPMAP_MODES.ON });
  const ready = new Promise((resolve) => {
    if (base.valid) return resolve(true);
    base.once('loaded', () => resolve(true));
    base.once('error', () => resolve(false));
  });
  return { texture: new P.Texture(base), ready };
}

/** Load the moves' pictures once; false when one is missing or slow. */
export async function loadPictures() {
  pictures ??= Object.fromEntries([NOISE, ...PICTURES].map((n) => [n, picture(n)]));
  const all = Promise.all(Object.values(pictures).map((p) => p.ready)).then((r) => r.every(Boolean));
  return Promise.race([all, new Promise((r) => { globalThis.setTimeout(() => r(false), PICTURE_WAIT_MS); })]);
}

/** The sprites of one layer, reused from frame to frame. */
export class Layer {
  constructor(sortLayer, elevation) {
    const P = globalThis.PIXI;
    this.root = new P.Container();
    // What Foundry sorts the scene's pictures by: height, then kind.
    Object.assign(this.root, { elevation, sortLayer, sort: 1e6, eventMode: 'none' });
    this.pool = [];
    this.used = 0;
    canvas.primary.addChild(this.root);
  }

  mesh(path) {
    const P = globalThis.PIXI;
    // Sprites and strokes keep to the order they are asked for, so a pooled one is only reused for its own kind.
    let m = this.pool[this.used];
    if (!m || m.isPath !== path) {
      const spare = this.pool.findIndex((x, i) => i > this.used && x.isPath === path);
      if (spare > 0) [m] = this.pool.splice(spare, 1);
      else m = makeMesh(path);
      this.pool.splice(this.used, 0, m);
      this.root.addChildAt(m, this.used);
    }
    this.used += 1;
    m.visible = true;
    m.blendMode = P.BLEND_MODES.NORMAL;
    return m;
  }

  end() {
    for (let i = this.used; i < this.pool.length; i++) this.pool[i].visible = false;
    this.used = 0;
  }

  destroy() { this.root.destroy({ children: true }); }
}

function makeMesh(path) {
  const P = globalThis.PIXI;
  const geometry = new P.Geometry();
  if (path) {
    const buffer = new P.Buffer(new Float32Array((STEPS + 1) * 8), false, false);
    geometry.addAttribute('aPos', buffer, 2, false, P.TYPES.FLOAT, 16, 0).addAttribute('aUv', buffer, 2, false, P.TYPES.FLOAT, 16, 8);
  } else {
    geometry.addAttribute('aPos', [-1, -1, 1, -1, -1, 1, 1, 1], 2).addAttribute('aUv', [0, 0, 1, 0, 0, 1, 1, 1], 2);
  }
  const shader = P.Shader.from(SPRITE_VERT, SPRITE_FRAG, {
    uTex: P.Texture.WHITE, uNoise: pictures[NOISE].texture, uFloor: P.Texture.WHITE, uFloorAt: [0, 0, 1, 1], uCell: [0, 0, 1, 1], uCh: [1, 0, 0, 0], uTint: [1, 1, 1], uTint2: [1, 1, 1],
    uAt: [0, 0], uHalf: [1, 1], uTurn: 0, uPath: path ? 1 : 0, uGrid: 100, uA: 1, uE: 0, uSoft: 0.25, uAdd: 0, uLo: 0.25, uKind: 0, uMode: 0, uF1: 0, uF2: 0, uF3: 0, uF4: 0,
  });
  const mesh = new P.Mesh(geometry, shader, P.State.for2d(), P.DRAW_MODES.TRIANGLE_STRIP);
  mesh.isPath = path;
  mesh.cullable = false;
  // The shader places it, so it has no bounds of its own to measure.
  mesh.calculateBounds = () => {};
  return mesh;
}

/** A stroke `wide` squares across along a path, painted from `tail` to `head` (0..1 of its length). */
function strip(data, pts, wide, head, tail) {
  const n = pts.length;
  const at = (u) => { const f = Math.max(0, Math.min(1, u)) * (n - 1), i = Math.min(n - 2, Math.floor(f)), k = f - i; return [mix(pts[i][0], pts[i + 1][0], k), mix(pts[i][1], pts[i + 1][1], k)]; };
  for (let i = 0; i <= STEPS; i++) {
    const q = i / STEPS, u = mix(tail, head, q), p = at(u), a = at(u - 0.02), b = at(u + 0.02);
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, w = wide * 0.5 * Math.min(1, 0.25 + q * 1.3);
    data.set([p[0] - (dy / l) * w, p[1] + (dx / l) * w, q, 0, p[0] + (dy / l) * w, p[1] - (dx / l) * w, q, 1], i * 8);
  }
}

/**
 * The map's own picture and where it lies, in grid squares, so a move can
 * tear a piece of it up; null where there is none to copy (an empty scene, a
 * turned or mirrored map), and the move draws plain stone.
 */
export function floorPicture(grid, height = 0) {
  // A scene with levels keeps each floor's picture apart; the one underfoot is the highest not above the move.
  const level = (canvas.primary?.levelTextures ?? []).filter((m) => m?.visible !== false && m.texture?.baseTexture?.valid && (m.elevation ?? 0) <= height).at(-1);
  const map = level ?? canvas.primary?.background, texture = map?.texture;
  if (!texture?.baseTexture?.valid || texture === globalThis.PIXI.Texture.EMPTY || texture.rotate || map.rotation || !(map.width > 1) || !(map.height > 1) || !(map.scale?.x > 0) || !(map.scale?.y > 0)) return null;
  const { frame, baseTexture: b } = texture, w = (map.width / grid) * (b.width / frame.width), h = (map.height / grid) * (b.height / frame.height);
  const left = (map.position.x - (map.anchor?.x ?? 0) * map.width) / grid, top = (map.position.y - (map.anchor?.y ?? 0) * map.height) / grid;
  return { texture, at: [left - (frame.x / b.width) * w, top - (frame.y / b.height) * h, w, h] };
}

/** Whether this person can see a token right now. */
const inSight = (t) => !!t && t.visible !== false && !t.document?.isSecret;

let bending = null;
/**
 * The filter that bends the map, or null when this computer can't build it.
 * A filter that fails would blank the whole scene, so it is tried on its own
 * first.
 */
function rippleFilter() {
  if (bending !== null) return bending || null;
  bending = false;
  try {
    const P = globalThis.PIXI, filter = new P.Filter(undefined, RIPPLE_FRAG, { uRing: new Float32Array(16), uPower: new Float32Array(4) });
    const gl = canvas.app.renderer.gl, program = gl.createProgram();
    const shaders = [[gl.VERTEX_SHADER, filter.program.vertexSrc], [gl.FRAGMENT_SHADER, filter.program.fragmentSrc]].map(([type, source]) => {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(program, shader);
      return shader;
    });
    gl.linkProgram(program);
    if (gl.getProgramParameter(program, gl.LINK_STATUS)) bending = filter;
    shaders.forEach((shader) => gl.deleteShader(shader));
    gl.deleteProgram(program);
  } catch { /* the map stays flat */ }
  return bending || null;
}

const words = new Map();
/** Words as a picture, in the look of an old book's heading. */
function lettering(text) {
  if (!words.has(text)) {
    const c = document.createElement('canvas'), g = c.getContext('2d'), font = '120px "Modesto Condensed", "Signika", Georgia, serif';
    g.font = font;
    c.width = Math.min(2048, Math.ceil(g.measureText(text).width) + 60);
    c.height = 160;
    g.font = font; g.fillStyle = '#fff'; g.textBaseline = 'middle';
    g.fillText(text, 30, 84, c.width - 60);
    words.set(text, { texture: globalThis.PIXI.Texture.from(c), wide: c.width / 160 });
  }
  return words.get(text);
}

/** Somewhere to draw sprites and strokes: the layer now drawn on, in the scene's grid squares. */
export class Easel {
  constructor() { this.grid = canvas.grid?.size ?? 100; this.layer = null; }

  d = (o) => {
    const a = o.a ?? 1;
    if (!(a > 0.003)) return;
    const m = this.layer.mesh(!!o.pts), u = m.shader.uniforms, half = o.s ?? 1, gain = o.mode === 'gain' ? 1 : o.mode === 'dark' ? 2 : 0;
    if (gain) m.blendMode = globalThis.PIXI.BLEND_MODES.MULTIPLY;
    u.uTex = o.texture ?? pictures[o.t]?.texture ?? globalThis.PIXI.Texture.WHITE;
    u.uGrid = this.grid; u.uAt = [o.x ?? 0, o.y ?? 0]; u.uHalf = [o.w ?? half, o.h ?? half]; u.uTurn = o.r ?? 0;
    u.uCell = o.rc ?? [0, 0, 1, 1]; u.uCh = CHANNEL[o.ch ?? 'r']; u.uTint = o.c ?? [1, 1, 1]; u.uTint2 = o.c2 ?? o.c ?? [1, 1, 1];
    u.uA = a; u.uE = o.e ?? 0; u.uSoft = o.soft ?? 0.25; u.uAdd = o.add ?? 0; u.uLo = o.lo ?? 0.25; u.uKind = o.k ?? 0; u.uMode = gain;
    u.uF1 = o.f1 ?? 0; u.uF2 = o.f2 ?? 0; u.uF3 = o.f3 ?? 0; u.uF4 = o.f4 ?? 0;
    if (o.k === 8 && this.floor) { u.uFloor = this.floor.texture; u.uFloorAt = this.floor.at; }
    if (o.pts) { const b = m.geometry.getBuffer('aPos'); strip(b.data, o.pts, o.wide, o.head, o.tail); b.update(); }
  };

  brush = (pts, wide, head, tail, o) => { if (head - tail > 0.01) this.d({ ...o, pts, wide, head, tail }); };
  line = (pts, wide, o) => this.brush(pts, wide * 2, 1, 0, { k: 2, soft: 0.7, ...o });
}

/** One playing of a move: its layers, the tokens it moves and where they belong. */
class Playing extends Easel {
  constructor(cast) {
    super();
    this.cast = cast;
    const height = Number(cast.caster.document?.elevation) || 0;
    this.under = new Layer(690, height);
    this.over = new Layer(710, height);
    this.layer = this.under;
    this.rings = [];
    this.tokens = new Map();
    const side = (token, centre) => this.token(token, centre);
    this.a = side(cast.caster, cast.to);
    const off = (t) => Math.hypot(t.center.x - cast.caster.center.x, t.center.y - cast.caster.center.y);
    this.bs = [...cast.targets].sort((a, b) => off(a) - off(b)).slice(0, MOST_TARGETS).map((t) => side(t));
    this.squad = (cast.squad ?? []).map((t) => side(t));
    this.foe = cast.foe ? side(cast.foe) : null;
    this.from = cast.from ? this.squares(cast.from) : this.a;
    this.to = cast.spot ? this.squares(cast.spot) : this.a;
    this.words = cast.words ?? '';
    Object.assign(this, { cells: cast.cells ?? [], swing: cast.swing ?? null, made: cast.made ?? null, kind: cast.kind, sun: cast.sun, way: cast.way ?? 0, vanish: !!cast.vanish });
    const some = (list) => [...(list ?? [])].sort((a, b) => off(a) - off(b)).slice(0, MOST_TARGETS).map((t) => side(t));
    this.foes = some(cast.foes);
    this.all = some(cast.all);
    this.floor = floorPicture(this.grid, height);
    this.gone = false;
    this.friend = cast.friend ? side(cast.friend) : null;
  }

  squares(p) { return { x: p.x / this.grid, y: p.y / this.grid }; }

  /** A token's own picture, or one of its seven pieces, drawn apart from the token. */
  face = (seen, o) => {
    const { mesh, token } = this.tokens.get(seen.id), texture = mesh?.destroyed ? null : mesh?.texture;
    if (!texture?.baseTexture) return;
    const { frame, baseTexture: b } = texture, grid = this.grid, half = ((token.h ?? grid) / grid) * 0.5 * (o.s ?? 1), wide = (token.w ?? grid) / (token.h || grid);
    this.d({ ...o, k: 7, texture, rc: [frame.x / b.width, frame.y / b.height, (frame.x + frame.width) / b.width, (frame.y + frame.height) / b.height], w: half * wide, h: half });
  };

  /** A token as the moves see it, with its picture's own place remembered so it can be given back. */
  token(token, centre = token.center) {
    const id = token.document?.id ?? token.id;
    if (this.tokens.has(id)) return this.tokens.get(id).seen;
    const mesh = token.mesh, wide = Math.max(token.w ?? this.grid, token.h ?? this.grid);
    const seen = { id, ...this.squares(centre), r: (wide / this.grid) * 0.46 };
    const rest = mesh?.position ? { x: centre.x, y: centre.y, sx: mesh.scale.x, sy: mesh.scale.y, r: mesh.rotation, a: mesh.alpha, tint: mesh.tint, sort: mesh.sort } : null;
    // A travelling user is drawn from where it lands; anyone else from wherever their token is by then.
    this.tokens.set(id, { seen, token, mesh, rest, pose: null, live: centre === token.center || (centre.x === token.center.x && centre.y === token.center.y) });
    return seen;
  }

  pose = (seen) => {
    const entry = this.tokens.get(seen.id);
    entry.pose ??= { x: 0, y: 0, z: 0, r: 0, q: 0, s: 1, a: 1, dk: 0, top: 0 };
    return entry.pose;
  };

  over_ = (fn) => { const was = this.layer; this.layer = this.over; try { fn(); } finally { this.layer = was; } };
  dim = (a) => { const s = canvas.dimensions; this.d({ k: 5, x: s.width / 2 / this.grid, y: s.height / 2 / this.grid, w: s.width / 2 / this.grid, h: s.height / 2 / this.grid, c: [0.02, 0.022, 0.03], a, mode: 'dark' }); };
  ripple = (r) => { if (Math.abs(r.a) > 0.002 && this.rings.length < 4) this.rings.push(r); };

  type = (text, x, y, t, o) => {
    if (!text || t <= 0 || t > o.len) return;
    const w = lettering(text), out = sg(t, o.len - 0.45, o.len), base = { texture: w.texture, ch: 'a', x, y: y - out * 0.08, w: o.size * w.wide, h: o.size, r: -0.035, soft: 0.5, lo: 1, f2: sg(t, 0, o.in) * 1.25 + 0.001, e: out * 0.9, f4: 2.1 };
    this.d({ ...base, x: x + 0.03, y: base.y + 0.05, c: [0, 0, 0], a: 0.85 });
    this.d({ ...base, c: o.c });
  };

  /** Draw the moment t, then put the tokens' pictures where the move wants them. */
  draw(move, t, ending = 0) {
    this.rings.length = 0;
    for (const e of this.tokens.values()) {
      e.pose = null;
      if (e.live && FOLLOWING.includes(move)) Object.assign(e.seen, this.squares(e.token.center));
    }
    // Nothing is drawn on, aimed at or cast from a token that has gone out of this person's sight since the move began.
    const here = (seen) => inSight(this.tokens.get(seen.id).token), bs = this.bs.filter(here);
    if (MORE_MOVES.includes(move) && !here(this.a)) { if (move === 'cups') this.vanish = true; else this.gone = true; }
    if (this.bs.length && !bs.length && AIMED_MOVES.includes(move)) this.gone = true;
    if (this.gone) { this.bend(); this.under.end(); this.over.end(); return; }
    playMove(move, t, { a: this.a, bs, all: this.all.filter(here), foes: this.foes.filter(here), kind: this.kind, sun: this.sun, way: this.way, vanish: this.vanish, floor: !!this.floor, len: MOVE_LENGTH[move], squad: this.squad.filter(here), foe: this.foe && here(this.foe) ? this.foe : null, from: this.from, to: this.to, words: this.words, cells: this.cells, swing: this.swing, made: this.made, friend: this.friend, face: this.face, pose: this.pose, d: this.d, brush: this.brush, line: this.line, over: this.over_, dim: this.dim, ripple: this.ripple, type: this.type });
    for (const e of this.tokens.values()) this.place(e, ending);
    this.bend();
    this.under.end();
    this.over.end();
  }

  place({ seen, token, mesh, rest, pose, live }, ending) {
    if (!rest || !mesh || mesh.destroyed) return;
    const entry = this.tokens.get(seen.id);
    if (!pose) { if (entry.touched) this.giveBack(entry); return; }
    entry.touched = true;
    const k = 1 - ending, g = this.grid, lift = 1 + pose.z * 0.36;
    if (pose.z > 0.01) this.d({ k: 2, x: seen.x + pose.x + pose.z * 0.42, y: seen.y + pose.y + pose.z * 0.5, s: seen.r * (1.28 + pose.z * 0.22), c: [0, 0, 0], a: (0.8 * pose.a) / (1 + pose.z * 0.7), soft: 0.75 });
    // Someone really moved meanwhile, as a push or a drag is carried out, keeps their real place under the picture.
    const c = live ? token.center : rest;
    mesh.position.set(c.x + pose.x * g * k, c.y + (pose.y - pose.z * 0.42) * g * k);
    mesh.scale.set(rest.sx * mix(1, pose.s * lift * (1 + pose.q), k), rest.sy * mix(1, pose.s * lift * (1 - pose.q), k));
    mesh.rotation = rest.r + pose.r * k;
    mesh.alpha = rest.a * mix(1, pose.a, k);
    const light = Math.round(255 * (1 - pose.dk * 0.95 * k));
    if (rest.tint === 0xffffff) mesh.tint = (light << 16) | (light << 8) | light;
    if (rest.sort !== undefined) mesh.sort = rest.sort + (pose.z > 0.05 || pose.top ? 1e5 : 0);
    if (canvas.primary) canvas.primary.sortDirty = true;
    token.ring?.update?.();
  }

  /** Give a token's picture back as it was. */
  giveBack(entry) {
    const { token, mesh, rest } = entry;
    entry.touched = false;
    mesh.scale.set(rest.sx, rest.sy); mesh.rotation = rest.r; mesh.alpha = rest.a; mesh.tint = rest.tint;
    if (rest.sort !== undefined) mesh.sort = rest.sort;
    // Foundry places the picture again from the token, so a move made meanwhile wins.
    token.renderFlags?.set?.({ refreshPosition: true, refreshSize: true, refreshRotation: true, refreshState: true });
  }

  /** Bend the map under this moment's rings, when Foundry will take a filter there. */
  bend() {
    const layer = canvas.environment, filter = bending || (this.rings.length ? rippleFilter() : null);
    if (!layer || !filter) return;
    const on = (layer.filters ?? []).includes(filter);
    if (!this.rings.length) { if (on) layer.filters = layer.filters.filter((f) => f !== filter); return; }
    const m = canvas.stage.worldTransform, scale = Math.abs(m.a) * this.grid;
    const u = filter.uniforms;
    for (let i = 0; i < 4; i++) {
      const r = this.rings[i];
      u.uPower[i] = r ? r.a * scale : 0;
      if (r) u.uRing.set([(m.a * r.x * this.grid) + m.tx, (m.d * r.y * this.grid) + m.ty, r.r * scale, r.w * scale], i * 4);
    }
    layer.filterArea ??= canvas.app.renderer.screen;
    if (!on) layer.filters = [...(layer.filters ?? []), filter];
  }

  end() {
    this.rings.length = 0;
    try { this.bend(); } catch { /* the scene is already gone */ }
    for (const e of this.tokens.values()) if (e.rest && e.mesh && !e.mesh.destroyed) this.giveBack(e);
    this.under.destroy();
    this.over.destroy();
  }
}

/**
 * Set a move up without running its clock: `draw(t)` draws a moment, `end()`
 * puts everything back.
 */
export function stageMove(cast) {
  const p = new Playing(cast), length = MOVE_LENGTH[cast.move];
  // The last beat walks every picture home, so nothing snaps.
  return { length, draw: (t) => p.draw(cast.move, t, eo(sg(t, length - 0.35, length))), end: () => p.end(), get gone() { return p.gone; } };
}

/** Whether this Foundry can draw moves at all. */
export function movesPossible() {
  const P = globalThis.PIXI;
  return !!(P?.Mesh && P.Geometry && P.BaseTexture && P.Shader?.from && globalThis.canvas?.primary && globalThis.WebGL2RenderingContext && canvas.app?.renderer?.context?.webGLVersion !== 1);
}

/**
 * Play a move to its end. Resolves when it is over, or at once when its
 * pictures aren't there or the scene went away.
 * @param {{move: string, caster: object, targets: object[], squad?: object[], foe?: object|null, from?: object, to?: object, spot?: object, words?: string}} cast
 */
export async function playMoveCast(cast) {
  if (!movesPossible() || !(await loadPictures()) || !canvas.ready) return;
  const stage = stageMove(cast), ticker = canvas.app.ticker;
  let t = 0, last = performance.now();
  try {
    await new Promise((resolve, reject) => {
      const frame = () => {
        const now = performance.now();
        t += Math.min(0.05, (now - last) / 1000);
        last = now;
        if (!canvas.ready || t >= stage.length || stage.gone) { ticker.remove(frame); return resolve(); }
        try { stage.draw(t); } catch (err) { ticker.remove(frame); reject(err); }
      };
      ticker.add(frame, undefined, PRIORITY);
    });
  } finally {
    stage.end();
  }
}
