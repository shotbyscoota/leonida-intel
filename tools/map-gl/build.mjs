#!/usr/bin/env node
// The GPU map's files: vector tiles cut from content/map/leonida.json, and the MapLibre runtime.
//
//   cd tools/map-gl && npm ci --ignore-scripts      once, for the tiler and the runtime copy
//   node tools/map-gl/build.mjs                      write dist/tiles/v<hash>/{z}/{x}/{y}.pbf, copy MapLibre
//                                                    into dist/vendor/, point dist/map.html at both
//   node tools/map-gl/build.mjs --check              no packages needed: fail when the tiles are older than
//                                                    leonida.json, or map.html points somewhere else (CI)
//
// The map page draws these tiles on the GPU (dist/map-gl.js), so a pan or a zoom redraws the whole map
// every frame instead of sliding an old picture. Only the tiles in view load, and at street level that
// is a handful of small files. Coordinates: Open GTA 6 Map units -> km (the same numbers dist/map.js
// uses) -> a stand-in longitude/latitude on the equator, 1 degree = K km, where Web Mercator keeps
// distances and shapes true to well under 1% over the whole state.
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, rmSync, copyFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const dist = join(root, 'dist');
const htmlPath = join(dist, 'map.html');
const srcPath = join(root, 'content', 'map', 'leonida.json');

// Bump when the tile layout or properties change, so --check asks for a rebuild.
export const TILER = 'vt-7';
export const K = 111.32;                 // km per stand-in degree (must match dist/map-gl.js)
export const U = 0.032, MX0 = 400, MY0 = 488;
const OPT = { minZoom: 8, maxZoom: 16, extent: 4096, buffer: 128, tolerance: 2.5 };
// The first tile zoom each layer is in: below it the page does not draw that layer, so the far-out tiles
// stay small. Keep in step with the minzoom of the layers in dist/map-gl.js.
const MINZ = { bld: 13, bldBig: 13, road: 14, paved: 11, rail: 11, park: 10, sand: 10, urban: 10 };
const ROADZ = { hw: 0, main: 10, st: 12, minor: 14 };
const MAPLIBRE = '6.22.0';
const VENDOR_FILES = ['maplibre-gl.mjs', 'maplibre-gl-worker.mjs', 'maplibre-gl.css', 'LICENSE.txt'];

const sha = (s) => createHash('sha1').update(s).digest('hex');
const srcText = readFileSync(srcPath, 'utf8').replace(/\r\n/g, '\n');
const tileHash = sha(srcText + '\n' + TILER + '\n' + JSON.stringify([OPT, MINZ, ROADZ])).slice(0, 10);
const tileDir = `tiles/v${tileHash}`;
const vendorDir = `vendor/maplibre-gl-${MAPLIBRE}`;

/** Map units (delta-encoded integers in 1/q unit) -> [lon, lat] pairs. */
function decoder(q) {
  const QK = 1 / q;
  return (a) => {
    const out = []; let X = 0, Y = 0;
    for (let i = 0; i + 1 < a.length; i += 2) {
      X += a[i]; Y += a[i + 1];
      const kx = (X * QK - MX0) * U, ky = (MY0 - Y * QK) * U;
      out.push([+(kx / K).toFixed(7), +(ky / K).toFixed(7)]);
    }
    return out;
  };
}
const BIG_M2 = 1200;
/** Ground area of a [lon, lat] ring in square metres (stand-in degrees are K km each way). */
const areaM2 = (r) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]); return Math.abs(a / 2) * (K * 1000) ** 2; };
const closeRing = (r) => { if (r.length && (r[0][0] !== r[r.length - 1][0] || r[0][1] !== r[r.length - 1][1])) r.push(r[0]); return r; };

/** leonida.json -> one GeoJSON FeatureCollection per tile layer. */
export function worldLayers(world) {
  const dec = decoder(world.q || 20);
  const polys = (list) => (list || []).map((poly) => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: poly.map((r) => closeRing(dec(r))).filter((r) => r.length >= 4) } }))
    .filter((f) => f.geometry.coordinates.length);
  const L = {};
  for (const k of ['land', 'shallow', 'park', 'sand', 'urban', 'paved', 'road']) L[k] = polys(world[k]);
  // The coast (outer rings of the land) and the shore of lakes, rivers and canals (its holes), as lines,
  // so the neon glow is a line layer with no seams along tile edges.
  // The holes are lakes, rivers and canals: filled with shallow-water blue under the land (left empty,
  // the page behind would show through, as on the sea).
  L.coast = []; L.shore = []; L.lake = [];
  for (const poly of world.land || []) poly.forEach((r, i) => {
    const pts = closeRing(dec(r));
    if (pts.length < 4) return;
    (i ? L.shore : L.coast).push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: pts } });
    if (i) L.lake.push({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [pts] } });
  });
  const R = world.roads || {};
  L.roads = [];
  for (const [k, list] of [['minor', R.minor], ['st', R.street], ['main', R.main], ['hw', R.highway]]) {
    for (const a of list || []) { const pts = dec(a); if (pts.length >= 2) L.roads.push({ type: 'Feature', properties: { k }, geometry: { type: 'LineString', coordinates: pts } }); }
  }
  L.rail = (world.rail || []).map((a) => dec(a)).filter((p) => p.length >= 2).map((coordinates) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates } }));
  // Buildings: [height in metres, ring]. Heights are illustrative; the page stretches them 1.5x as the
  // canvas map did (EXH) so blocks read from a tilted camera. bldBig (towers, mid-rises and footprints of
  // BIG_M2 or more) is all the z13 tiles carry: from that far out a house is a pixel or two, and leaving
  // the 7,000 houses to z14 keeps the city-wide tiles small.
  L.bld = []; L.bldBig = [];
  for (const list of [world.bld, world.blk]) for (const item of list || []) {
    const [hm, a] = item; const ring = closeRing(dec(a));
    if (ring.length < 4) continue;
    const c = hm >= 120 ? 2 : hm >= 40 ? 1 : 0;
    // b = 1 marks the z13 set, so the page can raise those blocks first and the rest one zoom later
    const big = c > 0 || areaM2(ring) >= BIG_M2;
    const f = { type: 'Feature', properties: { h: Math.round(hm * 1.5 * 10) / 10, c, b: big ? 1 : 0 }, geometry: { type: 'Polygon', coordinates: [ring] } };
    L.bld.push(f);
    if (big) L.bldBig.push(f);
  }
  return L;
}

function bboxOf(layers) {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const fc of Object.values(layers)) for (const f of fc) {
    const g = f.geometry, rings = g.type === 'Polygon' ? g.coordinates : [g.coordinates];
    for (const r of rings) for (const [x, y] of r) { if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y; }
  }
  return [w, s, e, n].map((v) => +v.toFixed(6));
}
const lon2x = (lon, z) => Math.floor((lon + 180) / 360 * 2 ** z);
const lat2y = (lat, z) => { const r = lat * Math.PI / 180; return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z); };

function pointHtml(html, manifest) {
  const tag = `<script type="application/json" id="vtiles">${JSON.stringify(manifest)}</script>`;
  return /<script type="application\/json" id="vtiles">[^<]*<\/script>/.test(html)
    ? html.replace(/<script type="application\/json" id="vtiles">[^<]*<\/script>/, () => tag)
    : html;
}

const world = JSON.parse(srcText);
const check = process.argv.includes('--check');
const fail = (m) => { console.log(m); process.exit(1); };

if (check) {
  const html = readFileSync(htmlPath, 'utf8');
  const m = html.match(/<script type="application\/json" id="vtiles">([^<]*)<\/script>/);
  if (!m) fail('ERROR dist/map.html has no vtiles manifest: run node tools/map-gl/build.mjs');
  const man = JSON.parse(m[1]);
  if (man.dir !== tileDir) fail(`ERROR vector tiles are out of date (map.html points at ${man.dir}, leonida.json needs ${tileDir}): run node tools/map-gl/build.mjs and commit dist/tiles`);
  if (!existsSync(join(dist, tileDir, 'index.json'))) fail(`ERROR dist/${tileDir} is missing: run node tools/map-gl/build.mjs`);
  const idx = JSON.parse(readFileSync(join(dist, tileDir, 'index.json'), 'utf8'));
  for (const t of idx.tiles) if (!existsSync(join(dist, tileDir, t + '.pbf'))) fail(`ERROR dist/${tileDir}/${t}.pbf is missing`);
  for (const f of VENDOR_FILES) if (!existsSync(join(dist, vendorDir, f))) fail(`ERROR dist/${vendorDir}/${f} is missing: run node tools/map-gl/build.mjs`);
  if (man.vendor !== vendorDir) fail(`ERROR map.html points at ${man.vendor}, expected ${vendorDir}`);
  const stale = readdirSync(join(dist, 'tiles')).filter((d) => /^v[0-9a-f]{10}$/.test(d) && d !== 'v' + tileHash);
  if (stale.length) fail('ERROR stale vector tile folder(s): ' + stale.join(', '));
  console.log(`vector tiles OK: ${tileDir} (${idx.tiles.length} tiles), ${vendorDir}`);
  process.exit(0);
}

const { default: GeoJSONVT } = await import('geojson-vt');
const { createRequire } = await import('node:module');
const vtpbf = createRequire(import.meta.url)('vt-pbf');

const layers = worldLayers(world);
const bounds = bboxOf(layers);
const indexes = Object.fromEntries(Object.entries(layers).map(([k, features]) => [k, new GeoJSONVT({ type: 'FeatureCollection', features }, { maxZoom: OPT.maxZoom, extent: OPT.extent, buffer: OPT.buffer, tolerance: OPT.tolerance, indexMaxZoom: 6, indexMaxPoints: 0 })]));

const outDir = join(dist, tileDir);
rmSync(outDir, { recursive: true, force: true });
const tiles = [];
let bytes = 0, biggest = 0, empty = 0;
for (let z = OPT.minZoom; z <= OPT.maxZoom; z++) {
  const x0 = lon2x(bounds[0], z), x1 = lon2x(bounds[2], z), y0 = lat2y(bounds[3], z), y1 = lat2y(bounds[1], z);
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
    const got = {};
    for (const [k, idx] of Object.entries(indexes)) {
      if (z < (MINZ[k] ?? 0)) continue;
      if (k === 'bldBig' || (k === 'bld' && z < 14)) continue;
      const t = idx.getTile(z, x, y);
      if (!t || !t.features.length) continue;
      // roads: the smaller kinds only from the zoom where the page starts drawing them
      const features = k === 'roads' ? t.features.filter((f) => z >= ROADZ[f.tags.k]) : t.features;
      if (features.length) got[k] = features === t.features ? t : { ...t, features };
    }
    // z13: only the big buildings, under the same layer name
    if (z === 13) { const t = indexes.bldBig.getTile(z, x, y); if (t && t.features.length) got.bld = t; }
    const buf = Object.keys(got).length ? Buffer.from(vtpbf.fromGeojsonVt(got, { version: 2, extent: OPT.extent })) : Buffer.alloc(0);
    if (!buf.length) empty++;
    mkdirSync(join(outDir, String(z), String(x)), { recursive: true });
    writeFileSync(join(outDir, String(z), String(x), y + '.pbf'), buf);
    tiles.push(`${z}/${x}/${y}`); bytes += buf.length; biggest = Math.max(biggest, buf.length);
  }
}
writeFileSync(join(outDir, 'index.json'), JSON.stringify({ tiler: TILER, source: 'content/map/leonida.json', opt: OPT, bounds, tiles }) + '\n');
for (const d of readdirSync(join(dist, 'tiles'))) if (/^v[0-9a-f]{10}$/.test(d) && d !== 'v' + tileHash) rmSync(join(dist, 'tiles', d), { recursive: true, force: true });

// the runtime: MapLibre GL JS, BSD-3-Clause, copied as published (no CDN)
const pkg = join(here, 'node_modules', 'maplibre-gl');
const ver = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8')).version;
if (ver !== MAPLIBRE) fail(`ERROR tools/map-gl has maplibre-gl ${ver}, build.mjs expects ${MAPLIBRE}: run npm ci --ignore-scripts in tools/map-gl`);
mkdirSync(join(dist, vendorDir), { recursive: true });
for (const f of VENDOR_FILES) copyFileSync(join(pkg, f === 'LICENSE.txt' ? f : join('dist', f)), join(dist, vendorDir, f));
for (const d of readdirSync(join(dist, 'vendor'))) if (/^maplibre-gl-/.test(d) && d !== `maplibre-gl-${MAPLIBRE}`) rmSync(join(dist, 'vendor', d), { recursive: true, force: true });

const manifest = { dir: tileDir, minzoom: OPT.minZoom, maxzoom: OPT.maxZoom, bounds, K, vendor: vendorDir };
const html = readFileSync(htmlPath, 'utf8'), next = pointHtml(html, manifest);
if (next !== html) writeFileSync(htmlPath, next);
const kb = (n) => (n / 1024).toFixed(0) + ' KB';
console.log(`vector tiles: ${tiles.length} files (${empty} empty) in dist/${tileDir}, ${kb(bytes)} total, biggest ${kb(biggest)}; features ${Object.entries(layers).map(([k, v]) => k + ' ' + v.length).join(', ')}`);
console.log(`runtime: dist/${vendorDir} (${VENDOR_FILES.map((f) => f + ' ' + kb(statSync(join(dist, vendorDir, f)).size)).join(', ')})`);
if (!html.includes('id="vtiles"')) console.log('NOTE dist/map.html has no <script type="application/json" id="vtiles"> yet; add one so the page finds the tiles');
