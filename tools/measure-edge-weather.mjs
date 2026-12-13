/**
 * Measures what one frame of edge weather costs to draw, at each quality,
 * against a stand-in for Foundry's own full-screen rain drawn the same way.
 * Run by hand (it needs Playwright's Chromium); it is a comparison, not a
 * verdict: a real Foundry world draws through WebGL, so the shipping check is
 * Foundry's own frame counter in a live world (TESTING.md, edge weather).
 *
 *   node tools/measure-edge-weather.mjs
 */
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';

/** Playwright from this checkout, else the machine's global install. */
async function playwright() {
  try {
    return await import('playwright');
  } catch {
    const globalRoot = execSync('npm root -g', { encoding: 'utf8' }).trim();
    return createRequire(path.join(globalRoot, '/'))('playwright');
  }
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.html': 'text/html' };

const PAGE = `<!DOCTYPE html><html><body style="margin:0;background:#4d5b34">
<canvas id="c"></canvas>
<script src="/vendor/chronicle/sky_world.js"></script>
<script src="/vendor/chronicle/sky_looks.js"></script>
<script type="module">
import { edgePlan, windDrift } from '/scripts/_edge-weather.mjs';
import { preparePlan, drawEdge } from '/scripts/_edge-weather-draw.mjs';
const W = 1920, H = 1080;
const c = document.getElementById('c');
const flush = (g) => g.getImageData(0, 0, 1, 1);
function time(n, fn) { for (let i = 0; i < 20; i++) fn(i); const t0 = performance.now(); for (let i = 0; i < n; i++) fn(i); return (performance.now() - t0) / n; }
const reading = (id) => ({ preset_id: id, wind: { direction_degrees: 270, speed_kph: 25 } });
window.measure = (id, quality) => {
  const R = SkyLooks.resolve(SkyLooks.spec(reading(id)));
  const plan = edgePlan(R, reading(id), quality);
  const scale = { high: 1, medium: 0.75, low: 0.5 }[quality];
  c.width = Math.round(W * scale); c.height = Math.round(H * scale);
  const g = c.getContext('2d', { willReadFrequently: false });
  const P = preparePlan(plan, W, H);
  return time(200, (i) => { drawEdge(g, P, i / 30, W, H, scale, 0); flush(g); });
};
// Foundry's rain drawn the same way: streaks over the whole screen at full resolution.
window.foundryRain = () => {
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const n = 420;
  const seeds = Array.from({ length: n * 3 }, (_, i) => { const x = Math.sin((i + 1) * 91.7) * 43758.5; return x - Math.floor(x); });
  return time(200, (f) => {
    const t = f / 30;
    g.clearRect(0, 0, W, H);
    g.strokeStyle = 'rgba(216,230,245,.45)'; g.lineWidth = 1.3; g.beginPath();
    for (let i = 0; i < n; i++) {
      const y = ((seeds[i * 3 + 1] * (H + 200) + 1300 * t) % (H + 200)) - 100;
      const x = ((seeds[i * 3] * (W + 300) + y * 0.25) % (W + 300)) - 150;
      g.moveTo(x, y); g.lineTo(x - 7.5, y - 30);
    }
    g.stroke(); flush(g);
  });
};
window.ready = true;
</script></body></html>`;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
  const file = path.join(ROOT, path.normalize(url.pathname));
  if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const { chromium } = await playwright();
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => window.ready === true);
  const rows = [];
  rows.push(['Foundry-style rain (whole screen)', await page.evaluate(() => window.foundryRain())]);
  for (const id of (process.env.KINDS || 'rain,thunderstorm,blizzard,fog').split(',')) {
    for (const q of ['high', 'medium', 'low']) rows.push([`${id} ${q}`, await page.evaluate(([a, b]) => window.measure(a, b), [id, q])]);
  }
  for (const [name, ms] of rows) console.log(`${name.padEnd(36)} ${ms.toFixed(2)} ms/frame`);
} finally {
  await browser.close();
  server.close();
}
