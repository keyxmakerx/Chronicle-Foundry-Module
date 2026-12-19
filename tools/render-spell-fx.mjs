#!/usr/bin/env node
/**
 * Compiles the spell shader in headless Chromium and draws all 72 spells
 * (6 shapes x 4 elements x 3 looks) through the same engine, notes and
 * frame inputs the module uses, then checks each drew something and left
 * the corner of the canvas clear. Writes a contact sheet to the path given
 * (default /tmp/spell-fx-sheet.png). Needs Playwright; not part of
 * `node --test`.
 *
 * Then the comet, the lance and the painted bolt (both fires) in fire, frost
 * and shadow, drawn by the module's own SpellStrike over a stand-in map with
 * two token discs: each must draw, stay off the far corner, and leave the map
 * clear at its end. The painted bolt's pictures are served from assets/fx at
 * the module's own URL, so its textured path is what gets drawn, and the run
 * fails if any of them doesn't load.
 * Their sheet is written beside the first (`-strike` before the extension),
 * and every frame on its own into a folder beside it.
 *
 * Then the nine weapon blows, the same way, with their pictures (which must
 * load) and once more without (their code-only stand-ins), each also aimed
 * up and to the left so a turned blow is seen; `-blow` sheet and frames.
 *   node tools/render-spell-fx.mjs [sheet.png]
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { MODULE_ID } from '../scripts/constants.mjs';
import { TEXTURE_DIR } from '../scripts/_spell-fx-textures.mjs';
import { spellShader } from '../scripts/_spell-fx-shader.mjs';
import { BLOWS, BLOW_LENGTH, RANGED_BLOWS, blowClock, blowFrame, blowHitAt, blowUniforms } from '../scripts/_spell-fx-blow.mjs';
import { BLOW_PREFIX } from '../scripts/_spell-fx-strike-shader.mjs';
import { ELEMENTS, LOOKS, SHAPES, STRIKE_ELEMENTS, STRIKE_LENGTH, STRIKE_LOOKS, partUniforms, spellGeometry, spellScore, strikeClock, strikeFrame } from '../scripts/_spell-fx.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = createRequire(import.meta.url)('playwright');
const read = (f) => readFileSync(resolve(ROOT, 'vendor/chronicle', f), 'utf8');
const out = process.argv[2] || '/tmp/spell-fx-sheet.png';

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 600, height: 400 } });
page.on('console', (m) => { if (process.env.DBG || m.type() === 'error') console.error('page:', m.text()); });
// The module's own files are served to the page, so it draws with the module's code, not a copy.
const ORIGIN = 'http://spell-fx.test';
const PICTURES = `/modules/${MODULE_ID}/${TEXTURE_DIR}/`;
await page.route(`${ORIGIN}/**`, (route) => {
  const path = new URL(route.request().url()).pathname;
  if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<body style="margin:0;background:#3b4a3a"></body>' });
  // The pictures as Foundry serves them, at modules/<id>/assets/fx/<name>; only plain names in that folder.
  if (path.startsWith(PICTURES)) {
    const name = path.slice(PICTURES.length);
    if (!/^[a-z0-9-]+\.(png|webp)$/.test(name)) return route.fulfill({ status: 404, body: '' });
    try { return route.fulfill({ contentType: name.endsWith('.png') ? 'image/png' : 'image/webp', body: readFileSync(resolve(ROOT, TEXTURE_DIR, name)) }); }
    catch { return route.fulfill({ status: 404, body: '' }); }
  }
  return route.fulfill({ contentType: 'text/javascript', body: readFileSync(resolve(ROOT, `.${path}`), 'utf8') });
});
await page.goto(`${ORIGIN}/`);
await page.addScriptTag({ content: read('core.js') });
await page.addScriptTag({ content: read('score.js') });

const only = (process.env.SPELLS || '').split(',').filter(Boolean); // e.g. SPELLS=bolt/fire/matter,ring/frost/sigil
const scaleDiv = only.length ? 1 : 4;
const cases = [];
for (const shape of SHAPES) for (const element of ELEMENTS) for (const look of LOOKS) {
  const notes = spellScore(shape, look);
  const length = notes.reduce((m, n) => Math.max(m, n.at + (n.for || 0)), 0);
  if (!only.length || only.includes(`${shape}/${element}/${look}`)) cases.push({ shape, element, look, notes, length });
}
// The frame inputs are worked out here with the module's own code, then drawn in the page.
const frames = (c) => {
  const probe = { clock: 0 };
  const times = [0.18, 0.33, 0.5, 0.7].map((f) => f * c.length);
  return times.map((t) => ({ t, uniforms: stepTo(c, t) }));
};
function stepTo(c, target) {
  // Mirrors FXPlayer without the browser: which notes sound at time target.
  const sounding = [];
  c.notes.forEach((n) => {
    if (!n.for || n.do === 'hold') return;
    const age = target - n.at;
    if (age >= 0 && age < n.for) sounding.push({ note: n, k: age / n.for, age });
  });
  return partUniforms(sounding);
}

if (process.env.DBG) await page.evaluate(() => { globalThis.__dbg = 1; });
const result = await page.evaluate(async ({ shader, jobs, div, cols: colsN }) => {
  const W = 640, H = 360, canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const fx = new FX(canvas, { alpha: true, keep: true });
  if (!fx.float) throw new Error('no float render targets');
  const prog = fx.prog(shader), hdr = fx.target(W, H);
  const ppu = 100 * 0.5 / 2 / 0.085; // a 100px grid at half zoom
  const sheet = document.createElement('canvas');
  const cols = colsN; sheet.width = cols * W / div; sheet.height = Math.ceil(jobs.length / cols) * H / div;
  const sctx = sheet.getContext('2d'); sctx.fillStyle = '#2d3a2c'; sctx.fillRect(0, 0, sheet.width, sheet.height);
  const report = [];
  jobs.forEach((job, i) => {
    let best = 0, corner = 0;
    job.frames.forEach((f, fi) => {
      const B = [0.55, 0];
      Object.assign(f.uniforms, { t: f.t, res: [W, H], uOrg: [120, H / 2], uPpu: ppu, A: [0, 0], B, BP: B, AP: job.shape === 'aura' ? [0, 0] : B, look: job.li, el: job.ei });
      fx.draw(prog, hdr, f.uniforms);
      fx.finish(hdr, { alpha: true, t: f.t, bloom: 0.12, vig: 0, grain: 0, fringe: 0 });
      const px = new Uint8Array(W * H * 4);
      const gl = fx.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let lit = 0; for (let p = 3; p < px.length; p += 16) if (px[p] > 24) lit++;
      best = Math.max(best, lit); if (globalThis.__dbg) console.log(job.shape, fi, lit, JSON.stringify(f.uniforms).slice(0,200));
      // the top-right corner is 6 units from the caster: nothing should reach it
      for (let y = H - 10; y < H; y++) for (let x = W - 10; x < W; x++) corner = Math.max(corner, px[(y * W + x) * 4 + 3]);
      if (fi === 1) {
        // Laid over the board's green the way the page's compositor would, from the pixels read back.
        const img = new ImageData(W, H), bg = [45, 58, 44];
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const a = px[((H - 1 - y) * W + x) * 4 + 3] / 255, o = (y * W + x) * 4;
          for (let c = 0; c < 3; c++) img.data[o + c] = Math.min(255, px[((H - 1 - y) * W + x) * 4 + c] + bg[c] * (1 - a));
          img.data[o + 3] = 255;
        }
        const tmp = document.createElement('canvas'); tmp.width = W; tmp.height = H; tmp.getContext('2d').putImageData(img, 0, 0);
        sctx.drawImage(tmp, (i % cols) * W / div, Math.floor(i / cols) * H / div, W / div, H / div);
      }
    });
    report.push({ name: `${job.shape}/${job.element}/${job.lookName}`, best, corner });
  });
  return { report, sheet: sheet.toDataURL('image/png') };
}, { div: scaleDiv, cols: only.length ? 2 : 12, shader: spellShader(await page.evaluate(() => FX.NOISE)), jobs: cases.map((c) => ({ shape: c.shape, ei: ELEMENTS.indexOf(c.element), li: LOOKS.indexOf(c.look), lookName: c.look, element: c.element, frames: frames(c) })) });

writeFileSync(out, Buffer.from(result.sheet.split(',')[1], 'base64'));
const blank = result.report.filter((r) => r.best < 20), leaky = result.report.filter((r) => r.corner > 12);
console.log(`${result.report.length} spells drawn; blank: ${blank.map((r) => r.name).join(', ') || 'none'}; reaching the far corner: ${leaky.map((r) => r.name).join(', ') || 'none'}; sheet ${out}`);

// The comet and the lance, at the approved page's own size: a 640x360 canvas, a token
// 68 pixels across, the caster and the target 300 pixels apart, so the frames compare.
const strikeOut = out.replace(/(\.png)?$/, '-strike.png');
const frameDir = out.replace(/(\.png)?$/, '-strike-frames');
mkdirSync(frameDir, { recursive: true });
const STRIKE_TIMES = [0.3, 0.62, 0.95, 1.2, 1.6, 2.2];
const geo = spellGeometry({ gridSize: 68, caster: { x: 170, y: 185 }, target: { x: 470, y: 185 }, stage: { a: 1, d: 1, tx: 0, ty: 0 }, view: { w: 640, h: 360 }, rect: { left: 0, top: 0, width: 640, height: 360 } });
const strikeJobs = [];
for (const look of STRIKE_LOOKS) for (const element of Object.keys(STRIKE_ELEMENTS)) {
  if (only.length && !only.includes(`${look}/${element}`)) continue;
  strikeJobs.push({ look, element, el: STRIKE_ELEMENTS[element], frame: strikeFrame(geo, 360), times: [...STRIKE_TIMES, STRIKE_LENGTH - 0.01].map((t) => ({ rt: t, t: strikeClock(look, t) })) });
}
await page.addScriptTag({ type: 'module', content: `import SpellStrike from '${ORIGIN}/scripts/spell-fx-strike.mjs'; globalThis.SpellStrike = SpellStrike; globalThis.strikeReady = true;` });
await page.waitForFunction(() => globalThis.strikeReady);
const strike = await page.evaluate(async ({ jobs }) => {
  const W = 640, H = 360, canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const fx = new FX(canvas, { alpha: true, keep: true });
  const strikes = new SpellStrike(fx, FX.NOISE), hdr = fx.target(W, H);
  // A stand-in map: mid-grey flagstones on a grid, and two token discs, drawn under the overlay.
  const map = document.createElement('canvas'); map.width = W; map.height = H;
  const m = map.getContext('2d'); m.fillStyle = '#6b665c'; m.fillRect(0, 0, W, H);
  m.strokeStyle = 'rgba(0,0,0,.35)'; for (let x = 0; x < W; x += 68) { m.beginPath(); m.moveTo(x + 0.5, 0); m.lineTo(x + 0.5, H); m.stroke(); } for (let y = 15; y < H; y += 68) { m.beginPath(); m.moveTo(0, y + 0.5); m.lineTo(W, y + 0.5); m.stroke(); }
  for (const [x, c] of [[170, '#4a5c84'], [470, '#6e463c']]) { m.fillStyle = c; m.beginPath(); m.arc(x, 185, 34, 0, 7); m.fill(); m.lineWidth = 5; m.strokeStyle = '#d8d2c4'; m.stroke(); }
  const base = m.getImageData(0, 0, W, H).data;
  const cols = 7, div = 2, sheet = document.createElement('canvas');
  sheet.width = cols * W / div; sheet.height = jobs.length * H / div;
  const sctx = sheet.getContext('2d');
  const report = [], frames = [], pictures = {};
  for (const look of new Set(jobs.map((j) => j.look))) {
    strikes.prepare(look);
    pictures[look] = await strikes.whenPicturesReady(look, 15000);
  }
  jobs.forEach((job, row) => {
    let best = 0, corner = 0, last = 0;
    const seed = 7.3;
    job.times.forEach((tm, i) => {
      strikes.draw(job.look, { ...job.frame, t: tm.t, rt: tm.rt, seed, el: job.el, res: [W, H] }, hdr);
      const gl = fx.gl, px = new Uint8Array(W * H * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let lit = 0; for (let p = 3; p < px.length; p += 16) if (px[p] > 24) lit++;
      if (i < job.times.length - 1) best = Math.max(best, lit); else last = lit;
      for (let y = H - 10; y < H; y++) for (let x = W - 10; x < W; x++) corner = Math.max(corner, px[(y * W + x) * 4 + 3]);
      // Laid over the stand-in map the way the page's compositor lays a premultiplied canvas.
      const img = new ImageData(W, H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const s = ((H - 1 - y) * W + x) * 4, o = (y * W + x) * 4, a = px[s + 3] / 255;
        for (let c = 0; c < 3; c++) img.data[o + c] = Math.min(255, px[s + c] + base[o + c] * (1 - a));
        img.data[o + 3] = 255;
      }
      const tmp = document.createElement('canvas'); tmp.width = W; tmp.height = H; tmp.getContext('2d').putImageData(img, 0, 0);
      sctx.drawImage(tmp, i * W / div, row * H / div, W / div, H / div);
      frames.push({ name: `${job.look}-${job.element}-${tm.rt.toFixed(2)}`, url: tmp.toDataURL('image/png') });
    });
    report.push({ name: `${job.look}/${job.element}`, best, corner, last });
  });
  strikes.free();
  return { report, frames, pictures, sheet: sheet.toDataURL('image/png') };
}, { jobs: strikeJobs });
writeFileSync(strikeOut, Buffer.from(strike.sheet.split(',')[1], 'base64'));
for (const f of strike.frames) writeFileSync(resolve(frameDir, `${f.name}.png`), Buffer.from(f.url.split(',')[1], 'base64'));
const sBlank = strike.report.filter((r) => r.best < 200), sLeaky = strike.report.filter((r) => r.corner > 12), sStays = strike.report.filter((r) => r.last > 20);
const noPictures = Object.entries(strike.pictures).filter(([, ok]) => !ok).map(([look]) => look);
console.log(`${strike.report.length} comets, lances and painted bolts drawn; blank: ${sBlank.map((r) => r.name).join(', ') || 'none'}; reaching the far corner: ${sLeaky.map((r) => r.name).join(', ') || 'none'}; left on the map at the end: ${sStays.map((r) => r.name).join(', ') || 'none'}; pictures missing: ${noPictures.join(', ') || 'none'}; sheet ${strikeOut}, frames ${frameDir}`);

// The weapon blows: struck beside the target one square away, or flown four squares.
const blowOut = out.replace(/(\.png)?$/, '-blow.png');
const blowDir = out.replace(/(\.png)?$/, '-blow-frames');
mkdirSync(blowDir, { recursive: true });
const blowJobs = [];
const place = (caster, target) => spellGeometry({ gridSize: 68, caster, target, stage: { a: 1, d: 1, tx: 0, ty: 0 }, view: { w: 640, h: 360 }, rect: { left: 0, top: 0, width: 640, height: 360 } });
for (const blow of BLOWS) {
  if (only.length && !only.includes(`blow/${blow}`)) continue;
  const ranged = RANGED_BLOWS.includes(blow);
  const TH = blowHitAt(blow);
  const times = [0.25, TH - 0.03, TH + 0.04, TH + 0.2, 1.0, 1.9, BLOW_LENGTH - 0.01];
  const aims = ranged
    ? [['right', { x: 140, y: 185 }, { x: 480, y: 185 }], ['turned', { x: 520, y: 300 }, { x: 230, y: 90 }]]
    : [['right', { x: 280, y: 185 }, { x: 348, y: 185 }], ['turned', { x: 360, y: 230 }, { x: 312, y: 182 }]];
  for (const [aim, caster, target] of aims) for (const pictures of [true, false]) {
    if (aim === 'turned' && !pictures) continue;
    const frame = blowFrame(place(caster, target), 360, {}, blow);
    blowJobs.push({ blow, aim, pictures, caster, target, look: `${BLOW_PREFIX}${blow}`, frames: times.map((rt) => ({ rt, u: blowUniforms(frame, blowClock(blow, rt)) })) });
  }
}
const blows = await page.evaluate(async ({ jobs }) => {
  const W = 640, H = 360, canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const fx = new FX(canvas, { alpha: true, keep: true });
  const withPics = new SpellStrike(fx, FX.NOISE), noPics = new SpellStrike(fx, FX.NOISE), hdr = fx.target(W, H);
  // The stand-in path: this one never loads a picture, so every slot reads as missing.
  noPics.loadPictures = (look) => { noPics.slots[look] = []; };
  const maps = new Map();
  const mapFor = (a, b) => {
    const key = `${a.x},${a.y},${b.x},${b.y}`;
    if (maps.has(key)) return maps.get(key);
    const map = document.createElement('canvas'); map.width = W; map.height = H;
    const m = map.getContext('2d'); m.fillStyle = '#6b665c'; m.fillRect(0, 0, W, H);
    m.strokeStyle = 'rgba(0,0,0,.35)'; for (let x = 0; x < W; x += 68) { m.beginPath(); m.moveTo(x + 0.5, 0); m.lineTo(x + 0.5, H); m.stroke(); } for (let y = 15; y < H; y += 68) { m.beginPath(); m.moveTo(0, y + 0.5); m.lineTo(W, y + 0.5); m.stroke(); }
    for (const [p, c] of [[a, '#4a5c84'], [b, '#6e463c']]) { m.fillStyle = c; m.beginPath(); m.arc(p.x, p.y, 34, 0, 7); m.fill(); m.lineWidth = 5; m.strokeStyle = '#d8d2c4'; m.stroke(); }
    const data = m.getImageData(0, 0, W, H).data;
    maps.set(key, data);
    return data;
  };
  const pictures = {};
  for (const look of new Set(jobs.map((j) => j.look))) {
    withPics.prepare(look); noPics.prepare(look);
    pictures[look] = await withPics.whenPicturesReady(look, 15000);
  }
  const cols = 7, div = 2, sheet = document.createElement('canvas');
  sheet.width = cols * W / div; sheet.height = jobs.length * H / div;
  const sctx = sheet.getContext('2d');
  const report = [], frames = [];
  jobs.forEach((job, row) => {
    const strikes = job.pictures ? withPics : noPics;
    const base = mapFor(job.caster, job.target);
    let best = 0, corner = 0, last = 0;
    job.frames.forEach((f, i) => {
      strikes.draw(job.look, { ...f.u, rt: f.rt, seed: 7.3, el: 0, res: [W, H] }, hdr);
      const gl = fx.gl, px = new Uint8Array(W * H * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let lit = 0; for (let p = 3; p < px.length; p += 16) if (px[p] > 24) lit++;
      if (i < job.frames.length - 1) best = Math.max(best, lit); else last = lit;
      for (let y = H - 10; y < H; y++) for (let x = W - 10; x < W; x++) corner = Math.max(corner, px[(y * W + x) * 4 + 3]);
      const img = new ImageData(W, H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const s = ((H - 1 - y) * W + x) * 4, o = (y * W + x) * 4, a = px[s + 3] / 255;
        for (let c = 0; c < 3; c++) img.data[o + c] = Math.min(255, px[s + c] + base[o + c] * (1 - a));
        img.data[o + 3] = 255;
      }
      const tmp = document.createElement('canvas'); tmp.width = W; tmp.height = H; tmp.getContext('2d').putImageData(img, 0, 0);
      sctx.drawImage(tmp, i * W / div, row * H / div, W / div, H / div);
      frames.push({ name: `${job.blow}-${job.aim}${job.pictures ? '' : '-code'}-${f.rt.toFixed(2)}`, url: tmp.toDataURL('image/png') });
    });
    report.push({ name: `${job.blow}/${job.aim}${job.pictures ? '' : '/code'}`, best, corner, last });
  });
  withPics.free(); noPics.free();
  return { report, frames, pictures, sheet: sheet.toDataURL('image/png') };
}, { jobs: blowJobs });
writeFileSync(blowOut, Buffer.from(blows.sheet.split(',')[1], 'base64'));
for (const f of blows.frames) writeFileSync(resolve(blowDir, `${f.name}.png`), Buffer.from(f.url.split(',')[1], 'base64'));
const bBlank = blows.report.filter((r) => r.best < 60), bLeaky = blows.report.filter((r) => r.corner > 12), bStays = blows.report.filter((r) => r.last > 20);
const bNoPictures = Object.entries(blows.pictures).filter(([, ok]) => !ok).map(([look]) => look);
console.log(`${blows.report.length} weapon blows drawn; blank: ${bBlank.map((r) => r.name).join(', ') || 'none'}; reaching the far corner: ${bLeaky.map((r) => r.name).join(', ') || 'none'}; left on the map at the end: ${bStays.map((r) => r.name).join(', ') || 'none'}; pictures missing: ${bNoPictures.join(', ') || 'none'}; sheet ${blowOut}, frames ${blowDir}`);
if (process.env.DBG) console.log(blows.report);
await browser.close();
process.exit(blank.length || sBlank.length || sLeaky.length || sStays.length || noPictures.length || bBlank.length || bLeaky.length || bStays.length || bNoPictures.length ? 1 : 0);
