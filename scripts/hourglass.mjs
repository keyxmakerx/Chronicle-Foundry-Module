/**
 * Chronicle Sync - the hourglass calendar look
 *
 * A small hourglass: the clear glass, its sand and sky are 3D, drawn with
 * three.js (Chronicle's own copy, the one its dice use, vendored unchanged);
 * the walnut and brass frame round it is a painted picture laid over the
 * canvas by the calendar, and turned with the glass (`onAngle`).
 * Chronicle's sky, the same one the Sky Clock paints, shows in the top bulb;
 * the sand below is how much of the day has gone, and each of today's timed
 * events is a glowing stone in the sand where the surface was when it
 * happened. Hour marks etched on the upper bulb are where its flat sand
 * surface stands at each quarter and eighth of the day, so the sand line
 * passing them reads as the time. The glass holds one day and turns over at
 * midnight.
 *
 * One clock drives it: the hour shown moves along a queue of steps
 * (`planSteps`), and the sky, the sand in each bulb and the falling stream
 * are all read from that hour, so they cannot drift apart. Calm and Off
 * motion snap to the hour with no pour or turn. The arithmetic is in
 * `_hourglass.mjs`.
 */

import { loadVendored } from './vendor-chronicle.mjs';
import { SKY_FILES } from './sky-clock.mjs';
import { FPS, skyCalendar, skyEvents } from './_sky-clock.mjs';
import {
  L, NECK, SAND, THREE_FILE, TURN_MS, absoluteHour, coneZ, daySpan, fraction, hoursPerDay, momentsOf,
  pilePeak, planSteps, rAt, stepMs, stoneSpot, topSurface,
} from './_hourglass.mjs';

/** The sky is painted at this size, then cut to the bulb. */
const SKY_PX = 220;
/** Width of the sky picture in scene units, centred on the glass. */
const SKY_W = 3.6;
/** The camera's distance: the glass with its painted frame fills the canvas's height. */
const CAMERA_Z = 14.3;
/** How much wider than its profile the glass is drawn, to sit snugly between the frame's posts. */
const GLASS_WIDEN = 1.25;
/** Where the hour marks' arc starts round the bulb, in radians from its right side towards the viewer. */
const MARK_FROM = 0.69;
/** Between pours the sky moves on this often: rain or a comet needs more frames than drifting clouds. */
const SKY_MS = { 2: 1000 / FPS.falling, 1: 1000 / FPS.idle };
/** With nobody at the screen for this long, a few frames a second are enough. */
const REST_AFTER_MS = 60_000;
const REST_MS = 250;

let threeLoad = null;
/** three.js, loaded once from the module's own copy. */
function loadThree() {
  if (!threeLoad) {
    threeLoad = import(new URL(`../vendor/chronicle/${THREE_FILE}`, import.meta.url).href);
    threeLoad.catch(() => { threeLoad = null; });
  }
  return threeLoad;
}

/** Can this browser draw WebGL at all? Checked before three.js is fetched. */
export function canDraw3d() {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

const easeIO = (k) => 0.5 - 0.5 * Math.cos(Math.PI * k);
const easeTurn = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const hexNum = (c) => parseInt(c.slice(1).length === 3 ? c.slice(1).replace(/./g, '$&$&') : c.slice(1), 16);

export class Hourglass {
  /**
   * @param {HTMLCanvasElement} canvas - drawn into; its CSS size is the glass's size
   * @param {{size: number, motion?: () => string}} o
   */
  constructor(canvas, o) {
    this.canvas = canvas;
    this.o = o;
    this.size = o.size;
    this.view = null;
    this.H = 24;
    this.hour = null;
    this.shown = null;
    this.cur = null;
    this.queue = [];
    this.seg = null;
    this.moments = [];
    this.raf = 0;
    this.lastFrame = 0;
    this.lastF = -1;
    this.hold = {};
    this.dead = false;
  }

  /** Full motion pours and turns; Calm and Off snap. */
  still() {
    return (this.o.motion ? this.o.motion() : 'full') !== 'full';
  }

  /** Load three.js and the sky, and build the scene. Throws when either can't load, so the caller can fall back. */
  async start() {
    if (!canDraw3d()) throw new Error('WebGL is not available');
    const [T] = await Promise.all([loadThree(), loadVendored(SKY_FILES)]);
    if (this.dead) return;
    if (!window.SkyPane?.Scene || !window.SkyWorld) throw new Error('the sky did not load');
    this.T = T;
    this.S = window.SkyPane.Scene;
    this.build();
    this.onVisible = () => this.pace();
    this.lastInput = performance.now();
    this.onInput = () => { this.lastInput = performance.now(); };
    document.addEventListener('pointermove', this.onInput, { passive: true });
    document.addEventListener('keydown', this.onInput, { passive: true });
    document.addEventListener('visibilitychange', this.onVisible);
    if (this.view) this.show(this.view, true);
  }

  build() {
    const T = this.T;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const renderer = new T.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(dpr);
    renderer.setSize(this.size, this.size, false);
    renderer.toneMapping = T.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.outputColorSpace = T.SRGBColorSpace;
    this.renderer = renderer;
    const scene = new T.Scene();
    this.scene = scene;
    this.camera = new T.PerspectiveCamera(19, 1, 0.1, 50);
    this.camera.position.set(0, 0.55, CAMERA_Z);
    this.camera.lookAt(0, -0.02, 0);
    // Reflections come from a dim studio, built once and thrown away.
    const pmrem = new T.PMREMGenerator(renderer);
    const room = studio(T);
    this.envTex = pmrem.fromScene(room, 0.03).texture;
    scene.environment = this.envTex;
    room.traverse((obj) => { obj.geometry?.dispose?.(); obj.material?.dispose?.(); });
    pmrem.dispose();

    const g = new T.Group();
    scene.add(g);
    this.group = g;
    // A little wider than the bare profile, so the glass fills the painted frame between its posts.
    g.scale.set(GLASS_WIDEN, 1, GLASS_WIDEN);
    const brass = new T.MeshStandardMaterial({ color: 0xd2a75c, metalness: 1, roughness: 0.28, envMapIntensity: 1.25 });
    // Clear glass: transparent rather than transmissive, which renders milky at this size.
    // Thin where you look straight through it and denser at the curving edges, as real
    // glass is, so the bulbs read as round instead of a flat milky film. A bright
    // reflection stays bright, since a see-through film would otherwise dim it too.
    const glassMat = new T.MeshPhysicalMaterial({
      color: 0x2a323c, roughness: 0, opacity: 0.14, transparent: true, depthWrite: false,
      clearcoat: 1, clearcoatRoughness: 0, envMapIntensity: 2.6, side: T.DoubleSide,
    });
    glassMat.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <dithering_fragment>',
        'gl_FragColor.a = clamp(gl_FragColor.a * mix(0.5, 3.4, pow(1.0 - abs(dot(normal, geometryViewDir)), 2.0)), 0.0, 1.0);\n'
        + 'gl_FragColor.a = max(gl_FragColor.a, smoothstep(0.7, 1.4, max(gl_FragColor.r, max(gl_FragColor.g, gl_FragColor.b))));\n#include <dithering_fragment>');
    };
    const grain = grainTexture(T);
    this.sandMat = new T.MeshStandardMaterial({ color: 0xc9974c, roughness: 0.92, bumpMap: grain, bumpScale: 0.6, map: grain });
    this.topMat = new T.MeshStandardMaterial({ color: 0xe9dcc0, roughness: 0.9, bumpMap: grain, bumpScale: 0.6, map: grain });

    const pts = [];
    for (let i = 0; i <= 120; i++) { const y = -L + 2 * L * i / 120; pts.push(new T.Vector2(rAt(y), y)); }
    const glass = new T.Mesh(new T.LatheGeometry(pts, 72), glassMat); glass.renderOrder = 10; g.add(glass);
    const waist = new T.Mesh(new T.TorusGeometry(NECK + 0.012, 0.016, 10, 40), brass); waist.rotation.x = Math.PI / 2; g.add(waist);

    this.buildMarks();
    this.buildSky();
    this.buildSand();
    const key = new T.DirectionalLight(0xfff0dd, 2.4); key.position.set(-3, 4, 6); scene.add(key);
    const rim = new T.DirectionalLight(0xc8ccdd, 0.8); rim.position.set(4, 1, -3); scene.add(rim);
    // A warm bounce from the right, so the sand's shaded side stays sand-coloured, not blue.
    const fill = new T.DirectionalLight(0xffd6a0, 0.9); fill.position.set(5, 1.5, 4); scene.add(fill);
    scene.add(new T.HemisphereLight(0x9a90a0, 0x4a3420, 0.45));
  }

  /** The sky, painted by Chronicle's sky pane into a flat cut-out of the top bulb, with its light on the brass. */
  buildSky() {
    const T = this.T;
    this.skyCv = document.createElement('canvas');
    this.skyCv.width = this.skyCv.height = SKY_PX;
    this.sg = this.skyCv.getContext('2d', { willReadFrequently: true });
    const skyH = SKY_W;
    const horizon = -0.02;
    const shape = new T.Shape();
    const edge = [];
    for (let i = 0; i <= 60; i++) { const y = L * i / 60; edge.push([rAt(y) * 0.975, y]); }
    shape.moveTo(-edge[0][0], edge[0][1]);
    for (const [r, y] of edge) shape.lineTo(-r, y);
    for (let i = edge.length - 1; i >= 0; i--) shape.lineTo(edge[i][0], edge[i][1]);
    const geo = new T.ShapeGeometry(shape, 1);
    const pos = geo.attributes.position; const uv = geo.attributes.uv;
    for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / SKY_W + 0.5, (pos.getY(i) - horizon) / skyH);
    uv.needsUpdate = true;
    const tex = (rot) => {
      const t = new T.CanvasTexture(this.skyCv);
      t.colorSpace = T.SRGBColorSpace;
      t.center.set(0.5, (L / 2 - horizon) / skyH);
      t.rotation = rot;
      return t;
    };
    this.skyTex = tex(0);
    this.skyMesh = new T.Mesh(geo, new T.MeshBasicMaterial({ map: this.skyTex, toneMapped: false, transparent: true }));
    this.skyMesh.position.z = -0.02;
    // The same sky in the other bulb, faded in as the glass turns, so it arrives with the turn.
    this.skyTex2 = tex(Math.PI);
    this.skyMesh2 = new T.Mesh(geo, new T.MeshBasicMaterial({ map: this.skyTex2, toneMapped: false, transparent: true, opacity: 0 }));
    this.skyMesh2.rotation.z = Math.PI; this.skyMesh2.position.z = -0.02; this.skyMesh2.visible = false;
    this.skyLight = new T.PointLight(0xaaccff, 2.5, 3.2, 1.6);
    this.skyLight.position.set(0, 0.62, 0.25);
    this.group.add(this.skyMesh, this.skyMesh2, this.skyLight);
  }

  /** The sand in each bulb, the stream between them, and the slumped sand drawn mid-turn. */
  buildSand() {
    const T = this.T;
    const mesh = (mat) => { const m = new T.Mesh(new T.BufferGeometry(), mat); m.visible = false; this.group.add(m); return m; };
    this.topMesh = mesh(this.topMat);
    this.botMesh = mesh(this.sandMat);
    // Halfway through a turn the sand slumps against the neck: drawn in the lower
    // bulb as it will look in the upper one once the glass is upright.
    this.settleMesh = mesh(this.topMat);
    this.stream = mesh(new T.MeshStandardMaterial({ color: 0xe9dcc0, roughness: 0.8 }));
    this.stream.geometry = new T.CylinderGeometry(0.011, 0.011, 1, 8);
    this.glowTex = glowTexture(T);
    this.gems = [];
    this.apex = -L;
  }

  /** A solid of revolution from [radius, height] points, top first, facing out. */
  lathe(pts) {
    return new this.T.LatheGeometry(pts.slice().reverse().map(([r, y]) => new this.T.Vector2(Math.max(0, r), y)), 56);
  }

  /** Stones for today's moments; rebuilt only when the moments change. */
  setMoments(list) {
    const key = JSON.stringify(list);
    if (key === this.momentsKey) return;
    this.momentsKey = key;
    const T = this.T;
    for (const g of this.gems) {
      this.group.remove(g, g.userData.glow);
      g.geometry.dispose(); g.material.dispose(); g.userData.glow.material.dispose();
    }
    this.moments = list;
    this.gems = list.map((m) => {
      const c = hexNum(m.color);
      const g = new T.Mesh(new T.OctahedronGeometry(0.07, 0),
        new T.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 2.2, roughness: 0.2, metalness: 0.1, toneMapped: false }));
      // Buried by later sand, a stone's light still shows through.
      const glow = new T.Sprite(new T.SpriteMaterial({
        map: this.glowTex, color: c, transparent: true, depthTest: false, blending: T.AdditiveBlending, toneMapped: false,
      }));
      glow.scale.set(0.42, 0.42, 1);
      g.userData.glow = glow; g.userData.m = m;
      g.visible = glow.visible = false;
      this.group.add(g, glow);
      return g;
    });
    this.lastF = -1;
  }

  /** Take a new view: the sky's calendar and weather, the day's stones, and the hour to pour to. */
  show(view, fresh = false) {
    this.view = view;
    if (!this.T || this.dead) return;
    this.H = hoursPerDay(view.calendar);
    this.makeModel();
    this.setMoments(momentsOf(view));
    const to = absoluteHour(view.calendar, view.date);
    if (this.shown === null || fresh || this.still()) {
      this.snap(to);
    } else if (to !== this.hour) {
      // A new hour mid-pour plans from where the sand is now; a turn under way finishes first.
      if (this.seg?.turn) this.endTurn();
      const plan = planSteps(this.shown, to, this.H);
      if (plan.snap) this.snap(to);
      else { this.queue = plan.steps; this.seg = null; }
    }
    this.hour = to;
    this.pace(true);
  }

  snap(to) {
    this.shown = to; this.hour = to; this.cur = daySpan(to, this.H);
    this.queue = []; this.seg = null; this.lastF = -1; this.lightAt = 0;
    this.settleMesh.visible = false;
  }

  makeModel() {
    const cal = skyCalendar(this.view);
    if (!cal) { this.model = null; return; }
    const prev = this.model;
    const same = prev && prev.calendar.months === cal.months && JSON.stringify(prev.calendar.moons) === JSON.stringify(cal.moons);
    this.model = {
      calendar: cal,
      todayEvents: skyEvents(this.view, this.S.eventsToday ? (all) => this.S.eventsToday(cal, all) : null),
      dayWeather: cal.weather,
      skym: same ? prev.skym : window.SkyWorld.makeSkym(cal),
      landSeed: this.S.seed((cal.months || []).map((m) => m.name).join('|')),
      width: SKY_PX, height: SKY_PX, reduced: this.still(), glide: null,
    };
  }

  /** The moment whose stone is under the pointer, if any. */
  momentAt(clientX, clientY) {
    if (!this.camera || !this.moments.length) return null;
    const box = this.canvas.getBoundingClientRect();
    const v = new this.T.Vector3();
    let best = null; let bestD = 12;
    for (const g of this.gems) {
      const glow = g.userData.glow;
      if (!glow.visible) continue;
      v.copy(g.position).applyMatrix4(this.group.matrixWorld).project(this.camera);
      const x = box.left + (v.x + 1) / 2 * box.width; const y = box.top + (1 - v.y) / 2 * box.height;
      const d = Math.hypot(x - clientX, y - clientY);
      if (d < bestD) { bestD = d; best = g.userData.m; }
    }
    return best;
  }

  endTurn() {
    this.cur = this.seg.next; this.shown = this.cur[0];
    this.seg = null; this.lastF = -1; this.settleMesh.visible = false;
  }

  /** One frame: move the shown hour along its step, then read the sand, the turn and the sky from it. */
  frame(now) {
    const dt = Math.min(0.25, (now - (this.lastFrame || now)) / 1000); this.lastFrame = now;
    if (!this.seg && this.queue.length) {
      this.seg = this.queue.shift(); this.seg.t0 = now;
      this.seg.dur = this.seg.turn ? TURN_MS : stepMs(this.seg.to - this.seg.from);
    }
    let pouring = false; let ang = 0;
    const seg = this.seg;
    if (seg) {
      const k = Math.min(1, (now - seg.t0) / seg.dur);
      if (seg.turn) {
        const e = easeTurn(k); ang = Math.PI * e;
        if (!seg.settled && e > 0.55) { seg.settled = true; this.slump(); }
        if (k >= 1) { this.endTurn(); ang = 0; }
      } else {
        this.shown = seg.from + (seg.to - seg.from) * easeIO(k);
        pouring = !seg.back && fraction(this.shown, this.cur) < 1;
        if (k >= 1) { this.shown = seg.to; this.seg = null; }
      }
    }
    const f = fraction(this.shown, this.cur);
    if (Math.abs(f - this.lastF) > 1e-5 && !this.settleMesh.visible) {
      this.lastF = f;
      this.buildTop(SAND * (1 - f), pouring);
      this.buildBot(SAND * f);
    }
    this.stream.visible = pouring;
    if (pouring) { const yb = Math.max(this.apex, -L); this.stream.scale.y = Math.max(0.01, -yb); this.stream.position.y = yb / 2; }
    this.group.rotation.z = ang;
    if (ang !== this.lastAng) { this.lastAng = ang; this.o.onAngle?.(ang); }
    this.skyTex.rotation = -ang; this.skyTex2.rotation = Math.PI - ang;
    const fade = Math.max(0, Math.min(1, (ang / Math.PI - 0.5) / 0.45)); const e = fade * fade * (3 - 2 * fade);
    this.skyMesh.material.opacity = 1 - e; this.skyMesh2.material.opacity = e; this.skyMesh2.visible = e > 0;
    this.paintSky(now);
    if (!this.still()) for (const g of this.gems) if (g.visible) g.rotation.y += dt * 0.8;
    try {
      this.renderer.render(this.scene, this.camera);
    } catch (err) {
      console.debug('Chronicle Sync | hourglass frame failed', err?.message);
    }
  }

  /** Paint the sky at the hour shown, and let its colour fall on the brass. */
  paintSky(now) {
    const dt = this.skyAt ? Math.min(0.5, (now - this.skyAt) / 1000) : 0;
    this.skyAt = now;
    const g = this.sg;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, SKY_PX, SKY_PX);
    if (this.model) {
      const cal = this.model.calendar;
      const within = this.shown - this.cur[0];
      const mph = Number(this.view.calendar.minutes_per_hour) || 60;
      cal.current_hour = Math.min(this.H - 1, Math.floor(within));
      cal.current_minute = Math.min(mph - 1, Math.floor((within - cal.current_hour) * mph));
      try {
        const st = this.S.state(this.model, this.still() ? 0 : now / 1000, dt);
        this.S.paint(g, this.hold, st, 1, 0, true);
        this.skyPace = this.S.pace?.(st) ?? 0;
      } catch (err) {
        console.debug('Chronicle Sync | hourglass sky frame failed', err?.message);
      }
    }
    this.skyTex.needsUpdate = true;
    if (this.skyMesh2.visible) this.skyTex2.needsUpdate = true;
    // Reading pixels back stalls the GPU, so the light follows the sky about once a second.
    if (now - (this.lightAt || 0) < 1000) return;
    this.lightAt = now;
    const px = g.getImageData(60, 60, 1, 1).data;
    this.skyLight.color.setRGB(px[0] / 255, px[1] / 255, px[2] / 255).convertSRGBToLinear();
    this.skyLight.intensity = 1.2 + 3 * (px[0] + px[1] + px[2]) / 765;
  }

  /** Hour marks etched on the upper bulb, at each eighth of the day; the quarters are longer. */
  buildMarks() {
    const T = this.T;
    this.marks = new T.Group();
    this.group.add(this.marks);
    this.markMat = new T.MeshBasicMaterial({ color: 0xf4ecdc, transparent: true, opacity: 0.42, depthTest: false, toneMapped: false });
    this.marksFor = null;
  }

  /** Lay the marks for this calendar's day length; a day of 20 or 30 hours gets its own. */
  placeMarks() {
    if (!this.marks || this.marksFor === this.H) return;
    const T = this.T; this.marksFor = this.H;
    for (const c of [...this.marks.children]) { this.marks.remove(c); c.geometry.dispose(); }
    for (let k = 1; k < 8; k++) {
      // The flat surface stands here once k eighths of the day have poured.
      const ys = topSurface(SAND * (1 - k / 8));
      if (ys > L - 0.06 || ys < 0.1) continue;
      const major = k % 2 === 0; const arc = major ? 0.6 : 0.3;
      const m = new T.Mesh(new T.TorusGeometry(rAt(ys) + 0.004, major ? 0.016 : 0.01, 4, 24, arc), this.markMat);
      // Lying flat, on the front of the bulb, on the side the reading hangs.
      m.rotation.x = Math.PI / 2; m.rotation.z = MARK_FROM; m.position.y = ys; m.renderOrder = 12;
      this.marks.add(m);
    }
  }

  /** Put the marks on the right (1) or the left (-1) of the bulb, where the reading hangs. */
  markSide(side) {
    const x = side < 0 ? -1 : 1;
    // Drawn on the next frame, never from here: this is called while a frame lays out the sand.
    if (this.marks && this.marks.scale.x !== x) { this.marks.scale.x = x; queueMicrotask(() => this.pace()); }
  }

  /** A point on the glass's axis or wall, in CSS pixels from the canvas's top-left corner. */
  toPx(x, y) {
    // Before the first render the camera's matrices are still the identity.
    this.camera.updateMatrixWorld();
    this.group.updateMatrixWorld();
    const v = new this.T.Vector3(x, y, 0).applyMatrix4(this.group.matrixWorld).project(this.camera);
    return { x: (v.x + 1) / 2 * this.size, y: (1 - v.y) / 2 * this.size };
  }

  /** Where the neck is, and how many pixels one scene unit is, for laying the painted frame over the glass. */
  neckPx() {
    if (!this.camera) return null;
    const a = this.toPx(0, 0); const b = this.toPx(0, 1);
    return { x: a.x, y: a.y, unit: Math.hypot(a.x - b.x, a.y - b.y) };
  }

  /** Where the upper sand's surface meets the glass on one side, or null when that bulb is empty. */
  levelPx(side = 1) {
    if (!this.camera || this.topY == null) return null;
    return this.toPx(side * rAt(this.topY), this.topY);
  }

  /** The upper bulb's sand, dipped in the middle while it pours. */
  buildTop(v, pouring) {
    const m = this.topMesh;
    m.geometry.dispose();
    if (v < 0.002) { m.visible = false; m.geometry = new this.T.BufferGeometry(); this.topY = null; this.o.onLevel?.(); return; }
    const ys = topSurface(v); this.topY = ys; this.placeMarks(); this.o.onLevel?.();
    const dip = pouring ? Math.min(0.12, ys * 0.3) : 0.02; const r0 = rAt(ys) * 0.985;
    const pts = [];
    for (let i = 0; i <= 14; i++) { const r = r0 * i / 14; pts.push([r, ys - dip * Math.exp(-((r / 0.18) ** 2))]); }
    for (let i = 1; i <= 20; i++) { const y = ys - ys * i / 20; pts.push([rAt(y) * 0.985, y]); }
    pts.push([0, 0]);
    m.geometry = this.lathe(pts); m.visible = true;
  }

  /** The pile below, and each stone where the surface was when its moment came. */
  buildBot(v) {
    const m = this.botMesh;
    m.geometry.dispose();
    if (v < 0.002) {
      m.visible = false; m.geometry = new this.T.BufferGeometry(); this.apex = -L;
      for (const g of this.gems) g.visible = g.userData.glow.visible = false;
      return;
    }
    const hA = pilePeak(v); this.apex = hA;
    const pts = []; let contact = -L;
    for (let i = 0; i <= 30; i++) {
      const r = 0.7 * i / 30; const y = coneZ(hA, r);
      if (y < -L || r >= rAt(y) * 0.985) break;
      pts.push([r, y]); contact = y;
    }
    const y0 = Math.max(-L, contact);
    for (let i = 0; i <= 16; i++) { const y = y0 - (y0 + L) * i / 16; pts.push([rAt(y) * 0.985, y]); }
    pts.push([0, -L]);
    m.geometry = this.lathe(pts); m.visible = true;
    this.gems.forEach((g, i) => {
      const glow = g.userData.glow; const mo = g.userData.m;
      if (mo.hour > this.shown || mo.hour < this.cur[0]) { g.visible = glow.visible = false; return; }
      const at = pilePeak(SAND * fraction(mo.hour, this.cur)); const s = stoneSpot(i);
      const y = coneZ(at, s.r) + 0.02;
      g.position.set(s.x, y, s.z); glow.position.set(s.x, y, s.z + 0.25);
      const depth = Math.max(0, coneZ(hA, s.r) - y);
      g.visible = depth < 0.05; glow.visible = true;
      glow.material.opacity = 0.25 + 0.75 * Math.exp(-depth * 5);
    });
  }

  /** Mid-turn: all the sand slumped against the neck, in the lower bulb, as the new day starts. */
  slump() {
    const ys = -topSurface(SAND);
    const pts = [[0, 0], [rAt(-0.001) * 0.985, -0.001]];
    for (let i = 1; i <= 20; i++) { const y = ys * i / 20; pts.push([rAt(y) * 0.985, y]); }
    pts.push([0, ys]);
    this.settleMesh.geometry.dispose(); this.settleMesh.geometry = this.lathe(pts); this.settleMesh.visible = true;
    this.botMesh.visible = false; this.topMesh.visible = false;
    for (const g of this.gems) g.visible = g.userData.glow.visible = false;
  }

  /** Run a frame now, and keep running: every frame while sand moves, at the sky's own pace otherwise. */
  pace(now = false) {
    if (this.dead || !this.renderer) return;
    cancelAnimationFrame(this.raf); clearTimeout(this.idle);
    if (document.hidden) return;
    const tick = (t) => {
      this.frame(t);
      if (this.dead) return;
      if (this.seg || this.queue.length) this.raf = requestAnimationFrame(tick);
      else if (!this.still()) this.idle = setTimeout(() => { this.raf = requestAnimationFrame(tick); }, this.skyWait());
    };
    if (now) tick(performance.now()); else this.raf = requestAnimationFrame(tick);
  }

  /** How long the sky may wait for its next frame. */
  skyWait() {
    return performance.now() - this.lastInput > REST_AFTER_MS ? REST_MS : SKY_MS[this.skyPace] ?? REST_MS;
  }

  destroy() {
    this.dead = true;
    document.removeEventListener('pointermove', this.onInput);
    document.removeEventListener('keydown', this.onInput);
    cancelAnimationFrame(this.raf); clearTimeout(this.idle);
    if (this.onVisible) document.removeEventListener('visibilitychange', this.onVisible);
    this.scene?.traverse((obj) => {
      obj.geometry?.dispose?.();
      const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
      for (const m of mats) { m.map?.dispose?.(); m.bumpMap?.dispose?.(); m.dispose?.(); }
    });
    this.envTex?.dispose();
    this.renderer?.dispose();
    this.renderer?.forceContextLoss?.();
    this.renderer = null;
  }
}

/** A dim room with two soft boxes and a warm floor bounce, for reflections on brass and glass. */
function studio(T) {
  const s = new T.Scene();
  s.add(new T.Mesh(new T.BoxGeometry(20, 20, 20), new T.MeshBasicMaterial({ color: 0x15161c, side: T.BackSide })));
  const box = (w, h, x, y, z, c) => {
    const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color: c, side: T.DoubleSide }));
    m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m);
  };
  box(6, 3, -6, 5, 5, 0xfff1dc);
  // A narrow bright window: the sharp streak of light down each bulb.
  box(0.9, 8, -4, 1, 8, 0xffffff);
  box(2, 8, 7, 1, 2, 0x9fb6ff);
  box(10, 2, 0, -6, 3, 0x6b4a2a);
  box(4, 4, 0, 6, -6, 0x5a5f70);
  return s;
}

// The textures use a fixed seed so the glass looks the same on every load.
function seeded(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

function grainTexture(T) {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
  const rnd = seeded(11);
  const d = g.createImageData(128, 128);
  for (let i = 0; i < d.data.length; i += 4) { const v = 170 + rnd() * 85; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255; }
  g.putImageData(d, 0, 0);
  const t = new T.CanvasTexture(c); t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.set(3, 3);
  return t;
}

function glowTexture(T) {
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new T.CanvasTexture(c);
}
