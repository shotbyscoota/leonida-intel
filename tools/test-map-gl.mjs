// The GPU map (dist/map-gl.js: MapLibre GL on vector tiles) and how the page, the worker and Netlify serve it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const html = read('dist/map.html');
const gl = read('dist/map-gl.js');

test('the page picks the GPU map with WebGL2 and the canvas map without', () => {
  assert.match(html, /getContext\('webgl2'/, 'the head script probes WebGL2');
  assert.match(html, /window\.__leonidaGL/);
  assert.match(html, /map=legacy/, '?map=legacy still opens the canvas map');
  const glSrc = html.match(/<script id="map-gl-src" type="module" src="(map-gl\.[0-9a-f]{10}\.js)"><\/script>/);
  assert.ok(glSrc, 'the GPU map loads as a module from its hashed name');
  assert.ok(existsSync(join(root, 'dist', glSrc[1])), `dist/${glSrc[1]} exists`);
  assert.equal(read('dist/' + glSrc[1]).replace(/\r\n/g, '\n'), gl.replace(/\r\n/g, '\n'), 'the hashed copy is the current map-gl.js');
  const canvasSrc = html.match(/<link id="map-src" href="(map\.[0-9a-f]{10}\.js)">/);
  assert.ok(canvasSrc && existsSync(join(root, 'dist', canvasSrc[1])), 'the canvas map stays as the fallback');
  assert.match(gl, /if \(!window\.__leonidaGL\) return;/, 'the GPU map stands down when the page chose the canvas map');
});

test('vector tiles: the manifest names a built folder and the engine is self-hosted', () => {
  const r = spawnSync(process.execPath, [join(root, 'tools/map-gl/build.mjs'), '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const vt = JSON.parse(html.match(/<script type="application\/json" id="vtiles">([^<]*)<\/script>/)[1]);
  assert.match(vt.dir, /^tiles\/v[0-9a-f]{10}$/);
  assert.ok(existsSync(join(root, 'dist', vt.dir, String(vt.minzoom))), 'the lowest zoom level is built');
  assert.ok(vt.minzoom <= 10 && vt.maxzoom >= 16, 'zoom range');
  assert.equal(vt.bounds.length, 4);
  for (const f of ['maplibre-gl.mjs', 'maplibre-gl-worker.mjs', 'maplibre-gl.css', 'LICENSE.txt']) assert.ok(existsSync(join(root, 'dist', vt.vendor, f)), `${vt.vendor}/${f}`);
  const stale = readdirSync(join(root, 'dist/tiles')).filter((d) => /^v[0-9a-f]{10}$/.test(d) && `tiles/${d}` !== vt.dir);
  assert.deepEqual(stale, [], 'no old tile folders left behind');
});

test('the GPU map keeps the fixes that make it smooth and complete', () => {
  // labels and pins are resolved before a tile is laid out, so the first tiles are not missing any
  assert.match(gl, /setMissingStyleImageResolver\(/);
  assert.doesNotMatch(gl, /on\('styleimagemissing'/);
  // our own camera constrain replaces MapLibre's, so it has to clamp the zoom as well
  assert.match(gl, /zoom: Math\.min\(zMax, Math\.max\(zMin, z\)\)/);
  // buildings at a constant opacity of 1 draw in one pass
  assert.match(gl, /'fill-extrusion-opacity': 1/);
  // phones open flat (owner's rule of 13 Dec); 2D swaps the blocks for flat footprints with the neon outline
  assert.match(gl, /else if \(phoneMap\) view = '2d'/);
  assert.match(gl, /\['bld', v === '3d'\], \['bld-flat', v === '2d'\], \['bld-edge', v === '2d'\]/);
  // name tags: the pins nearest the middle, placed right or left, from their own small source
  assert.match(gl, /source: 'tagsrc'/);
  assert.match(gl, /function pickTags\(\)/);
  // canvas memory on iOS: one measuring canvas, pictures released after use, at most 2x pixels
  assert.ok((gl.match(/createElement\('canvas'\)/g) || []).length <= 2, 'canvases are not created per label');
  assert.match(gl, /cv\.width = 0; cv\.height = 0;/);
  assert.match(gl, /pixelRatio: Math\.min\(window\.devicePixelRatio \|\| 1, 2\)/);
  // a failed engine load falls back to the canvas map instead of a blank page
  assert.match(gl, /toLegacy\(/);
});

test('the worker and Netlify cache the GPU map like the canvas map', () => {
  for (const sw of [read('tools/pwa/sw.js'), read('dist/sw.js')]) {
    assert.match(sw, /map\(\?:-gl\)\?\\\.\[0-9a-f\]\{10\}\\\.js/, 'both renderers are network-first map code');
    assert.match(sw, /webp\|pbf/, 'vector tiles share the tile cache');
    assert.match(sw, /vendor\\\/maplibre-gl-/, 'the engine is cached with the map data');
  }
  assert.match(read('tools/pwa/sw.js'), /const VERSION = '4'/);
  const toml = read('netlify.toml');
  assert.match(toml, /for = "\/map-gl\.\*\.js"[\s\S]*?max-age=31536000, immutable/);
  assert.match(toml, /for = "\/vendor\/\*"[\s\S]*?max-age=31536000, immutable/);
  const headers = read('dist/_headers');
  assert.match(headers, /\/map-gl\.\*\.js\s+Cache-Control: public, max-age=31536000, immutable/);
  assert.match(headers, /\/vendor\/\*\s+Cache-Control: public, max-age=31536000, immutable/);
});
