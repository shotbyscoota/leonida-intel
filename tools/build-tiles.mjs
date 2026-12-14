#!/usr/bin/env node
// Paints the 2D map into a WebP tile pyramid under dist/tiles/<version>/.
//   node tools/build-tiles.mjs
//   node tools/build-tiles.mjs --check
// The version folder is a content hash, so Netlify can cache the tiles for a year.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
const playwright = await import('playwright').catch(async () => {
  const m = await import('/home/ubuntu/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.js');
  return { default: m.default };
});
const { chromium } = playwright.default || playwright;
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const TILE = 512;
const MAX_Z = 4;
// Square that contains the Leonida bbox (about -6.0..6.0 km east and -8.7..8.7 km north).
export const BOUNDS = { x0: -6.4, y0: -9.2, span: 18.4 };

function worldBase() {
  const name = readdirSync(join(dist, 'data')).find((f) => /^leonida\.[0-9a-f]{10}\.js$/.test(f));
  if (!name) throw new Error('world base file missing; run tools/build-map.mjs');
  return name;
}
function areaFiles() {
  return readdirSync(join(dist, 'data')).filter((f) => /^leonida\.x\d+y\d+\.[0-9a-f]{10}\.js$/.test(f)).sort();
}
function versionOf() {
  const h = createHash('sha256');
  h.update(readFileSync(join(root, 'tools/tiles/paint.html')));
  h.update(worldBase());
  h.update(JSON.stringify(BOUNDS));
  h.update(String(MAX_Z));
  for (const f of areaFiles()) h.update(f);
  return h.digest('hex').slice(0, 10);
}

function expectedCount() {
  let n = 0;
  for (let z = 0; z <= MAX_Z; z++) n += (1 << z) * (1 << z);
  return n;
}

function check() {
  const v = versionOf();
  const dir = join(dist, 'tiles', v);
  const manPath = join(dist, 'tiles', 'manifest.js');
  if (!existsSync(manPath)) throw new Error('dist/tiles/manifest.js missing; run node tools/build-tiles.mjs');
  const man = readFileSync(manPath, 'utf8');
  if (!man.includes(`"v":"${v}"`) && !man.includes(`v:"${v}"`)) throw new Error('tile manifest is stale; run node tools/build-tiles.mjs');
  const want = expectedCount();
  let got = 0;
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.webp')) got++;
    }
  };
  if (!existsSync(dir)) throw new Error('tile folder missing: ' + v);
  walk(dir);
  if (got !== want) throw new Error(`tile count ${got} != ${want}`);
  console.log(`tiles OK: ${got} webp, version ${v}`);
}

if (process.argv.includes('--check')) {
  try { check(); } catch (e) { console.log('ERROR ' + e.message); process.exit(1); }
  process.exit(0);
}

const v = versionOf();
const outDir = join(dist, 'tiles', v);
rmSync(join(dist, 'tiles'), { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
let written = 0, bytes = 0;
const server = spawn('python3', ['-m', 'http.server', '8771', '--bind', '127.0.0.1'], { cwd: root, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 300));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
page.on('pageerror', (e) => console.log('PAGE', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', m.text()); });
await page.exposeFunction('emitTile', (z, x, y, b64) => {
  const buf = Buffer.from(b64, 'base64');
  const dir = join(outDir, String(z), String(x));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, y + '.webp'), buf);
  written++; bytes += buf.length;
  if (written % 25 === 0) console.log(`  ${written} tiles, ${Math.round(bytes / 1024)} KB`);
});
await page.exposeFunction('tileProgress', (row, n) => console.log(`row ${row + 1}/${n}`));
await page.goto('http://127.0.0.1:8771/tools/tiles/paint.html', { waitUntil: 'domcontentloaded' });
const base = '/dist/data/' + worldBase();
const areas = areaFiles().map((f) => '/dist/data/' + f);
console.log('painting', areas.length, 'areas into', v);
await page.evaluate(async (job) => window.paintTiles(job), {
  base, areas, bounds: BOUNDS, tile: TILE, maxZ: MAX_Z,
});
await browser.close();
server.kill();
const manifest = `/* written by tools/build-tiles.mjs */\nwindow.LEONIDA_TILES=${JSON.stringify({
  v, tile: TILE, maxZ: MAX_Z, x0: BOUNDS.x0, y0: BOUNDS.y0, span: BOUNDS.span,
})};\n`;
writeFileSync(join(dist, 'tiles', 'manifest.js'), manifest);
// The zoomed-out tiles, preloaded only on the canvas map (the head script in map.html adds the links when
// the browser has no WebGL2); the GPU map draws vector tiles instead and must not wait behind these.
const first = [`tiles/${v}/0/0/0.webp`];
for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) first.push(`tiles/${v}/1/${x}/${y}.webp`);
const preload = ['<!-- tile-preload: the zoomed-out map, so a phone on the canvas map paints the island before the script finishes. tools/build-tiles.mjs rewrites this block. -->'];
preload.push(`<script type="application/json" id="tile-preload">${JSON.stringify(first)}</script>`);
preload.push('<!-- /tile-preload -->');
const htmlPath = join(dist, 'map.html');
const html = readFileSync(htmlPath, 'utf8').replace(/<!-- tile-preload:[\s\S]*?<!-- \/tile-preload -->/, preload.join('\n'));
writeFileSync(htmlPath, html);
console.log(`tiles: ${written} files, ${Math.round(bytes / 1024)} KB, version ${v}`);
if (written !== expectedCount()) {
  console.log('ERROR expected ' + expectedCount());
  process.exit(1);
}
