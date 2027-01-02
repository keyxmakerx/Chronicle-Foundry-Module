/**
 * Chronicle Sync - weather round the edges of the view.
 *
 * Draws the viewed scene's Chronicle weather (scene-weather.mjs) in a soft
 * frame round each person's screen, on a 2D canvas laid over Foundry's board.
 * The canvas never takes a click (pointer-events: none), never touches
 * Foundry's documents, vision or rolls, and its middle is masked clear by the
 * compositor, wherever the view scrolls. The look comes from Chronicle's own
 * sky recipes (`SkyLooks.resolve`, vendored), not Foundry's weather effects.
 *
 * Cost: the quality each person picks (Auto follows Foundry's performance
 * mode) sets resolution, frame rate and counts; Low draws a quarter of the
 * pixels at 20 frames a second. Nothing runs while the tab is hidden, the
 * weather is clear, a roof covers the followed point, or the setting is Off.
 * Off motion paints the tint alone, once.
 *
 * Weather comes and goes in its own way under full motion (lifeProgress):
 * rain stops falling and the last drops land, snow thins as it settles, dust
 * and fog blow on downwind. Calm motion fades; Off motion just switches.
 */

import { changeSignal, coveredAt, edgeMask, edgePlan, effectiveQuality, flashLimiter, nextStrike, QUALITY, reachInner, weatherKey } from './_edge-weather.mjs';
import { BOLT_S, drawEdge, drawStorm, LIFE_S, lifeDone, preparePlan } from './_edge-weather-draw.mjs';
import { readSpot, splitStorm, spotOnScreen, STORM_FLAG } from './_storm-spot.mjs';
import { currentMotion } from './motion.mjs';
import { sceneReading } from './scene-weather.mjs';
import { loadVendored } from './vendor-chronicle.mjs';
import { getSetting, setSetting } from './settings.mjs';
import { FLAG_SCOPE, MODULE_ID } from './constants.mjs';

const LOOK_FILES = ['sky_world.js', 'sky_looks.js'];
/** How long the weather, or a roof coming over, takes to fade in or out. */
const FADE_MS = 1500;
/**
 * How long the old weather gets to clear before a new one begins: rain has
 * fallen out of view by then and snow and dust have mostly gone.
 */
const SWAP_MS = 1400;
/** Hook the weather icon listens to: `{signal: 'ring'|'dot', reading}` when the day's weather changes on this scene. */
export const WEATHER_CHANGE_HOOK = 'chronicleSyncWeatherChange';

/** The level being viewed, through whichever v14 surface this build has. */
function viewedLevelId() {
  const c = globalThis.canvas;
  const id = c?.level?.id ?? c?.level?._id ?? c?._viewOptions?.level ?? game.user?.viewedLevel;
  return typeof id === 'string' ? id : (id?.id ?? null);
}

/** The point the weather follows: the person's controlled token, else the middle of their view. */
function followedPoint() {
  const c = globalThis.canvas;
  const tok = c?.tokens?.controlled?.[0];
  if (tok?.center) return { x: tok.center.x, y: tok.center.y, elevation: tok.document?.elevation ?? 0 };
  const p = c?.stage?.pivot;
  return p ? { x: p.x, y: p.y } : null;
}

/**
 * Where tokens sit on screen, in CSS pixels, so drops are not drawn over the
 * ones near the edge. Only tokens this person can see.
 */
function tokenHoles() {
  const c = globalThis.canvas;
  const m = c?.stage?.worldTransform;
  if (!m?.apply) return [];
  const k = Math.abs(c.stage.scale?.x || 1);
  const out = [];
  for (const t of c.tokens?.placeables ?? []) {
    if (!t?.visible || !t.center) continue;
    const p = m.apply(t.center);
    out.push([p.x, p.y, (Math.max(t.w || 0, t.h || 0) / 2) * k * 1.4]);
    if (out.length >= 64) break;
  }
  return out;
}

/** The scene's regions as `coveredAt` reads them. */
function regionsOf(scene) {
  const out = [];
  for (const r of scene?.regions ?? []) {
    const behaviors = r.behaviors?.contents ?? [...(r.behaviors ?? [])];
    if (!behaviors.some((b) => b?.type === 'suppressWeather')) continue;
    const lv = r.levels;
    const levels = (lv ? [...(lv.values?.() ?? lv)] : []).map((l) => (typeof l === 'string' ? l : l?.id ?? l?._id)).filter(Boolean);
    out.push({
      levels,
      behaviors,
      // The floor is decided by levels; the shape test is flat where this build allows.
      contains: (p) => (r.polygonTree?.testPoint ? r.polygonTree.testPoint(p) : r.testPoint(p, p.elevation)),
    });
  }
  return out;
}

/** Where the open view ends on each side: past the scene controls and before the sidebar. */
function openSides() {
  const box = (...ids) => {
    for (const id of ids) {
      const b = document.getElementById(id)?.getBoundingClientRect?.();
      if (b && b.width) return b;
    }
    return null;
  };
  const side = box('ui-right', 'sidebar');
  const tools = box('scene-controls', 'controls');
  const W = window.innerWidth;
  return { left: tools && tools.right < W / 2 ? tools.right : 0, right: side && side.left > W / 2 ? side.left : W };
}

class EdgeWeatherLayer {
  constructor(sceneWeather) {
    this.sw = sceneWeather;
    this.el = null;
    this.g = null;
    this.P = null;
    this.quality = 'off';
    this.covered = false;
    this.raf = 0;
    this.last = 0;
    this.t0 = performance.now();
    this.key = '';
    this.strikes = [];
    this.flashOk = flashLimiter(3);
    // When the bolt now on screen first struck (performance.now()), 0 for none.
    this.boltAt = 0;
    this.looks = null;
    this.loading = null;
    this._onResize = () => this.resize();
    this._coverTimer = 0;
    this.inner = reachInner('medium');
    // The weather last seen on the viewed scene, for the icon's flash.
    this.seen = { scene: null, key: undefined };
    this.wxKey = null;
    this.swap = 0;
    // The weather starting or stopping ({on, at} in drawEdge's seconds), null when steady.
    this.life = null;
    // The Director's pinned spot for the funnel on the viewed scene (scene pixels), null to wander the edges.
    this.spot = null;
    this.sel = null;
    this.sg = null;
    this.stormDrawn = false;
  }

  /** Re-read the pinned funnel spot from the viewed scene. */
  readSpot() {
    const c = globalThis.canvas;
    try {
      this.spot = readSpot(c?.scene?.getFlag?.(FLAG_SCOPE, STORM_FLAG), c?.dimensions ?? {});
    } catch {
      this.spot = null;
    }
    this.splitPlan();
  }

  /** Take a pinned funnel out of the edge frame, to be drawn on its spot instead. */
  splitPlan() {
    if (!this.P) { this.Pedge = null; this.storm = null; return; }
    const { edge, storm } = splitStorm(this.P.shapes, !!this.spot);
    this.storm = storm;
    this.Pedge = storm ? { ...this.P, shapes: edge } : this.P;
  }

  /** Seconds on the clock drawEdge and the life envelope share. */
  clock(now = performance.now()) {
    return (now - this.t0) / 1000;
  }

  /** Whether the weather on screen can end in its own way, rather than fade or switch off. */
  lively() {
    return !!this.plan && !this.covered && this.el?.style.opacity === '1' && this.raf !== 0
      && currentMotion() === 'full' && this.quality !== 'still' && !!QUALITY[this.quality];
  }

  /** Today's reading for the viewed scene: the GM's own view, else the players' one. */
  reading() {
    return sceneReading(globalThis.canvas?.scene ?? null, this.sw);
  }

  async loadLooks() {
    if (this.looks) return this.looks;
    this.loading ||= loadVendored(LOOK_FILES).then(() => { this.looks = globalThis.SkyLooks || null; return this.looks; })
      .catch((err) => { console.warn('Chronicle Sync | edge weather: Chronicle\'s weather looks did not load', err?.message); this.loading = null; return null; });
    return this.loading;
  }

  /** Work out what to draw from scratch; cheap when nothing changed. */
  async update() {
    const reading = this.reading();
    let perf = 1;
    try { perf = game.settings.get('core', 'performanceMode'); } catch { /* older core: Medium */ }
    const on = getSetting('edgeWeatherOn') !== false;
    const quality = on ? effectiveQuality(getSetting('edgeWeather'), perf, currentMotion()) : 'off';
    const inner = reachInner(getSetting('edgeWeatherReach'));
    const sceneId = globalThis.canvas?.scene?.id ?? null;
    this.noticeChange(sceneId, reading);
    const key = JSON.stringify([reading, quality, sceneId, inner]);
    if (key === this.key) return;
    this.covered = this.roofed();
    this.key = key;
    this.inner = inner;
    if (!reading || quality === 'off') { this.hide(); return; }
    const L = await this.loadLooks();
    if (key !== this.key) return;
    // A failed load is tried again on the next look rather than held as done.
    if (!L) { this.key = ''; return; }
    let R = null;
    try { R = L.resolve(L.spec(reading)); } catch { R = null; }
    const plan = edgePlan(R, reading, quality);
    if (plan.empty) { this.hide(); return; }
    this.show(plan, weatherKey(reading), quality);
  }

  /**
   * Tell the weather icon when the day's weather on the viewed scene changes,
   * whether or not this person shows it at the edges. Opening a scene, or the
   * first reading after it opens, is not a change.
   */
  noticeChange(sceneId, reading) {
    const key = weatherKey(reading);
    const before = this.seen.scene === sceneId ? this.seen.key : undefined;
    this.seen = { scene: sceneId, key };
    const signal = changeSignal(before, key, { flash: getSetting('edgeWeatherFlash') !== false, motion: currentMotion() });
    if (signal) Hooks.callAll(WEATHER_CHANGE_HOOK, { signal, reading });
  }

  ensureElement() {
    if (this.el?.isConnected) return;
    const board = document.getElementById('board');
    if (!board) return;
    const el = document.createElement('canvas');
    el.id = 'cs-edge-weather';
    el.setAttribute('aria-hidden', 'true');
    Object.assign(el.style, {
      position: 'fixed', inset: '0', width: '100vw', height: '100vh', pointerEvents: 'none',
      opacity: '0', transition: `opacity ${FADE_MS}ms ease`,
    });
    // Just above the board and below Foundry's interface, which comes later in the page.
    const z = getComputedStyle(board).zIndex;
    if (z && z !== 'auto') el.style.zIndex = z;
    board.after(el);
    this.el = el;
    this.g = el.getContext('2d');
    // A pinned funnel stands on the map, so it gets a canvas without the clear middle.
    const sel = document.createElement('canvas');
    sel.id = 'cs-edge-storm';
    sel.setAttribute('aria-hidden', 'true');
    Object.assign(sel.style, {
      position: 'fixed', inset: '0', width: '100vw', height: '100vh', pointerEvents: 'none',
      opacity: '0', transition: `opacity ${FADE_MS}ms ease`,
    });
    if (z && z !== 'auto') sel.style.zIndex = z;
    el.after(sel);
    this.sel = sel;
    this.sg = sel.getContext('2d');
    window.addEventListener('resize', this._onResize);
  }

  /**
   * Draw a plan. A different weather replacing one on screen lets the old one
   * end first, so the frame never jumps from rain to snow.
   */
  show(plan, wxKey, quality) {
    this.ensureElement();
    if (!this.el) return;
    const token = ++this.swap;
    const changed = wxKey !== this.wxKey;
    const ending = this.life && !this.life.on;
    if (changed && !ending && this.lively()) {
      this.end();
      setTimeout(() => { if (token === this.swap) this.draw(plan, wxKey, quality, true); }, SWAP_MS);
      return;
    }
    this.draw(plan, wxKey, quality, changed);
  }

  draw(plan, wxKey, quality, entering) {
    if (!this.el) return;
    this.plan = plan;
    this.wxKey = wxKey;
    this.quality = quality;
    const mask = edgeMask(this.inner);
    this.el.style.maskImage = mask;
    this.el.style.webkitMaskImage = mask;
    const motion = currentMotion();
    const full = motion === 'full' && quality !== 'still';
    // A refresh of the same weather keeps its arrival going, so frost still creeping in doesn't jump.
    const arriving = !entering && full && this.life?.on ? this.life : null;
    this.life = entering && full ? { on: true, at: this.clock() } : arriving;
    const t = plan.tint;
    const tint = t ? `rgba(${t.rgb.join(',')},${t.a})` : 'transparent';
    if (this.life) {
      // The tint gathers as the weather does, from clear.
      if (this.el.style.opacity !== '1') {
        this.el.style.transition = 'none';
        this.el.style.backgroundColor = 'transparent';
        void this.el.offsetWidth;
      }
      this.el.style.transition = `opacity ${FADE_MS}ms ease, background-color ${LIFE_S}s ease`;
    } else {
      this.el.style.transition = motion === 'off' ? 'none' : `opacity ${FADE_MS}ms ease`;
    }
    this.el.style.backgroundColor = tint;
    this.resize();
    this.applyVisible();
  }

  /** Let the weather on screen end its own way; paint() finishes it once nothing is left. */
  end() {
    this.life = { on: false, at: this.clock() };
    this.el.style.transition = `opacity ${FADE_MS}ms ease, background-color ${LIFE_S}s ease`;
    this.el.style.backgroundColor = 'transparent';
  }

  /**
   * Stop showing weather. Under full motion it ends its own way; `now` (a
   * scene closing) clears it at once.
   */
  hide({ now = false } = {}) {
    this.swap++;
    this.wxKey = null;
    if (!now && this.lively()) {
      if (!this.life || this.life.on) this.end();
      return;
    }
    this.finish();
  }

  finish() {
    this.plan = null;
    this.life = null;
    this.stop();
    if (this.el) this.el.style.opacity = '0';
    if (this.sel) this.sel.style.opacity = '0';
  }

  resize() {
    if (!this.el || !this.plan) return;
    const Q = QUALITY[this.quality] || QUALITY.low;
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.el.width = Math.max(1, Math.round(w * Q.scale));
    this.el.height = Math.max(1, Math.round(h * Q.scale));
    if (this.sel) {
      this.sel.width = this.el.width;
      this.sel.height = this.el.height;
    }
    this.P = preparePlan(this.plan, w, h, this.inner);
    this.readSpot();
    this.paint(performance.now());
  }

  /** Visible and moving only when there is weather, no roof over it, and the person allows motion. */
  applyVisible() {
    if (!this.el) return;
    const on = !!this.plan && !this.covered;
    this.el.style.opacity = on ? '1' : '0';
    if (this.sel) this.sel.style.opacity = on ? '1' : '0';
    if (on && this.quality !== 'still') this.start(); else this.stop();
    if (on) this.paint(performance.now());
  }

  start() {
    if (this.raf) return;
    const tick = (now) => {
      this.raf = requestAnimationFrame(tick);
      const Q = QUALITY[this.quality];
      if (!Q || document.hidden) return;
      this.followStorm();
      if (now - this.last < 1000 / Q.fps - 2) return;
      this.last = now;
      this.paint(now);
    };
    this.raf = requestAnimationFrame(tick);
  }

  stop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  paint(now) {
    if (!this.g || !this.P) return;
    const Q = QUALITY[this.quality] || QUALITY.low;
    const still = this.quality === 'still';
    let holes = [];
    try { holes = tokenHoles(); } catch { holes = []; }
    const ts = this.clock(now);
    if (lifeDone(this.life, ts)) {
      this.g.setTransform(1, 0, 0, 1, 0, 0);
      this.g.clearRect(0, 0, this.el.width, this.el.height);
      this.finish();
      return;
    }
    const flash = still ? 0 : this.flash(now);
    const age = this.boltAt ? (now - this.boltAt) / 1000 : -1;
    const bolt = !still && age >= 0 && age < BOLT_S ? { seed: this.boltAt, age, ...openSides() } : null;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const t = still ? 0 : ts;
    const life = still ? null : this.life;
    drawEdge(this.g, this.Pedge || this.P, t, w, h, Q.scale, flash, holes, life, bolt);
    this.paintStorm(t, w, h, Q.scale, life);
  }

  /** The pinned funnel, where its spot is on screen now; cleared once when there is none. */
  paintStorm(t, w, h, scale, life) {
    if (!this.sg) return;
    const c = globalThis.canvas;
    let at = null;
    if (this.storm && this.spot) {
      try { at = spotOnScreen(this.spot, c?.stage?.worldTransform, c?.dimensions?.size ?? c?.grid?.size, this.storm.w); } catch { at = null; }
    }
    if (!at && !this.stormDrawn) return;
    try {
      drawStorm(this.sg, at ? this.storm : null, at, t, w, h, scale, life);
    } catch (err) {
      console.debug('Chronicle Sync | pinned funnel', err?.message);
      at = null;
    }
    this.stormDrawn = !!at;
    this.stormAt = at;
    this.sel.style.transform = '';
  }

  /**
   * Between frames of the weather, keep a pinned funnel on its spot as the
   * map pans and zooms by moving and scaling its canvas, which costs nothing
   * to draw, so it never trails the map at the low frame rates.
   */
  followStorm() {
    const at0 = this.stormAt;
    if (!at0 || !this.sel) return;
    const c = globalThis.canvas;
    let at = null;
    try { at = spotOnScreen(this.spot, c?.stage?.worldTransform, c?.dimensions?.size ?? c?.grid?.size, this.storm?.w); } catch { at = null; }
    if (!at) return;
    const k = at.r / at0.r;
    this.sel.style.transformOrigin = `${at0.x}px ${at0.y}px`;
    this.sel.style.transform = `translate(${at.x - at0.x}px, ${at.y - at0.y}px) scale(${k})`;
  }

  /** The viewed scene's pinned spot changed. */
  spotChanged() {
    this.readSpot();
    if (this.plan) this.paint(performance.now());
  }

  /** This frame's lightning: double flashes on a storm's own schedule, never more than three a second. */
  flash(now) {
    const k = this.P?.flash || 0;
    if (!k) return 0;
    if (!this.strikes.length) this.strikes = nextStrike(now, k, Math.random());
    if (now >= this.strikes[0]) {
      const at = this.strikes.shift();
      if (now - at < 90 && this.flashOk(now)) {
        // The second flash of a pair lights the same bolt again.
        if (!this.boltAt || at - this.boltAt > 1000) this.boltAt = at;
        return k;
      }
    }
    return 0;
  }

  /** Whether a roof covers the followed point now. */
  roofed() {
    try {
      return coveredAt(regionsOf(globalThis.canvas?.scene), followedPoint(), viewedLevelId());
    } catch {
      return false;
    }
  }

  /** Re-test the roof, at most a few times a second, and only while there is weather to hide. */
  checkCover() {
    if (this._coverTimer || !this.plan) return;
    this._coverTimer = setTimeout(() => {
      this._coverTimer = 0;
      const was = this.covered;
      this.covered = this.roofed();
      if (was !== this.covered) this.applyVisible();
    }, 200);
  }

  teardown() {
    this.stop();
    window.removeEventListener('resize', this._onResize);
    this.el?.remove();
    this.sel?.remove();
    this.el = null;
    this.sel = null;
    this.sg = null;
    this.g = null;
    this.key = '';
  }
}

let layer = null;

/** Start the layer on every client. Call once at ready. */
export function registerEdgeWeather(sceneWeather) {
  layer = new EdgeWeatherLayer(sceneWeather);
  const update = () => { layer.update().catch((err) => console.debug('Chronicle Sync | edge weather', err?.message)); };
  const cover = () => layer.checkCover();
  Hooks.on('canvasReady', () => { layer.key = ''; update(); });
  Hooks.on('canvasTearDown', () => layer.hide({ now: true }));
  Hooks.on('chronicleSyncSceneWeather', update);
  Hooks.on('updateScene', (scene, change) => {
    // Re-read on any of this module's flags: how a removed flag shows in the change differs between versions.
    if (scene === globalThis.canvas?.scene && change?.flags?.[FLAG_SCOPE]) layer.spotChanged();
  });
  Hooks.on('updateSetting', (s) => {
    const k = s?.key ?? '';
    if (k === 'core.performanceMode' || k === `${MODULE_ID}.motion` || k.startsWith(`${MODULE_ID}.edgeWeather`)) update();
  });
  for (const h of ['controlToken', 'refreshToken', 'canvasPan', 'createRegion', 'updateRegion', 'deleteRegion',
    'createRegionBehavior', 'updateRegionBehavior', 'deleteRegionBehavior', 'skyCoverChanged', 'daLevelChanged']) {
    Hooks.on(h, cover);
  }
  // The motion setting is a client setting, which updateSetting does not report.
  const root = document.documentElement;
  new MutationObserver(update).observe(root, { attributes: true, attributeFilter: ['data-cs-motion'] });
  // Foundry's performance mode is a client setting too; a slow look-again catches a change to it.
  setInterval(update, 5000);
  if (globalThis.canvas?.ready) update();
}

/** Turn this person's weather at the edges on or off; the icon and the shortcut call this. */
export function toggleEdgeWeather() {
  return setSetting('edgeWeatherOn', getSetting('edgeWeatherOn') === false);
}

/** For the weather icon: today's reading on the viewed scene (null on an unlinked or clear one) and whether it shows. */
export function edgeWeatherNow() {
  return { reading: layer?.reading() ?? null, on: getSetting('edgeWeatherOn') !== false };
}

/** For tests and the problem report: what the layer is doing now. */
export function edgeWeatherState() {
  if (!layer) return null;
  return { quality: layer.quality, covered: layer.covered, drawing: !!layer.raf, showing: !!layer.plan };
}

/**
 * For the weather window: the viewed scene's reading and what it draws, at
 * Medium, whether or not this person shows it at the edges.
 * @returns {Promise<{reading:object|null, plan:object|null}>}
 */
export async function weatherPlanNow() {
  const reading = layer?.reading() ?? null;
  if (!reading) return { reading: null, plan: null };
  const L = await layer.loadLooks();
  if (!L) return { reading, plan: null };
  let R = null;
  try { R = L.resolve(L.spec(reading)); } catch { R = null; }
  return { reading, plan: edgePlan(R, reading, 'medium') };
}
