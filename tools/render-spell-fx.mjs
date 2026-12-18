#!/usr/bin/env node
/**
 * Compiles the spell shader in headless Chromium and draws all 72 spells
 * (6 shapes x 4 elements x 3 looks) through the same engine, notes and
 * frame inputs the module uses, then checks each drew something and left
 * the corner of the canvas clear. Writes a contact sheet to the path given
 * (default /tmp/spell-fx-sheet.png). Needs Playwright; not part of
 * `node --test`.
 *   node tools/render-spell-fx.mjs [sheet.png]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { spellShader } from '../scripts/_spell-fx-shader.mjs';
import { ELEMENTS, LOOKS, SHAPES, partUniforms, spellScore } from '../scripts/_spell-fx.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = createRequire(import.meta.url)('playwright');
const read = (f) => readFileSync(resolve(ROOT, 'vendor/chronicle', f), 'utf8');
const out = process.argv[2] || '/tmp/spell-fx-sheet.png';

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 600, height: 400 } });
page.on('console', (m) => { if (process.env.DBG || m.type() === 'error') console.error('page:', m.text()); });
await page.setContent('<body style="margin:0;background:#3b4a3a"></body>');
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
await browser.close();
process.exit(blank.length ? 1 : 0);
