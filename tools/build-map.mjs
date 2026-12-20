#!/usr/bin/env node
// Builds the Leonida map data. No dependencies, Node 18+.
//
//   node tools/build-map.mjs          validate content/map/*.json and write dist/data/map.js (full, for /list and
//                                     the home page), the pins index and place-details files the map page
//                                     loads, the world files (dist/data/leonida.<hash>.js plus one
//                                     leonida.x<col>y<row>.<hash>.js per area), a content-hashed copy of the
//                                     map renderer, and the file names in dist/map.html
//   node tools/build-map.mjs --check  validate only, and fail if any of those is out of date (used in CI)
//
// /list and the home page read window.LEONIDA_MAP from dist/data/map.js (a classic script, so it also works
// from file://). /map first paint reads the lighter window.LEONIDA_PINS file and fetches place details
// when a pin opens. Everything here is hand-curated; the rules below are what keep it honest for years of small edits.
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clean, safeUrl, STATUSES } from './lib/intel.mjs';

export const SCHEMA = 2;
export const CATS = ['weapon', 'vehicle', 'secret', 'meditation', 'money', 'mission', 'landmark', 'service', 'watch'];
export const PRECISION = ['spot', 'mapped', 'near', 'area', 'region'];
export const AREA_KINDS = ['county', 'town', 'district', 'island', 'key', 'park', 'lake'];
// Box around Leonida in Open GTA 6 Map units (0-1024, y grows south). A pin outside it is a typo,
// or a longitude/latitude pair left over from the old stand-in map.
const BOX = { x0: 150, x1: 850, y0: 150, y1: 850 };
const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function validate(data, world) {
  const errs = [];
  const e = (where, msg) => errs.push(`${where}: ${msg}`);
  if (data.schema !== SCHEMA) e('places.json', `schema must be ${SCHEMA} (found ${data.schema}); bump SCHEMA in tools/build-map.mjs and the page together`);
  const regionIds = new Set();
  for (const r of data.regions || []) {
    if (!ID.test(r.id || '')) e(`region ${r.id}`, 'id must be lower-case-with-dashes');
    if (regionIds.has(r.id)) e(`region ${r.id}`, 'duplicate id');
    regionIds.add(r.id);
    if (!inBox(r.anchor)) e(`region ${r.id}`, 'anchor must be [x, y] inside the map');
  }
  const ids = new Set();
  for (const [i, p] of (data.places || []).entries()) {
    const w = `place ${p.id || '#' + i}`;
    if (!ID.test(p.id || '')) e(w, 'id must be lower-case-with-dashes');
    if (ids.has(p.id)) e(w, 'duplicate id');
    ids.add(p.id);
    if (!p.name) e(w, 'name missing');
    if (!CATS.includes(p.cat)) e(w, `cat must be one of ${CATS.join(', ')}`);
    if (!STATUSES.includes(p.status)) e(w, `status must be one of ${STATUSES.join(', ')}`);
    if (!PRECISION.includes(p.precision)) e(w, `precision must be one of ${PRECISION.join(', ')}`);
    if (p.region !== null && !regionIds.has(p.region)) e(w, `region must be one of ${[...regionIds].join(', ')} or null`);
    if (p.pos !== null && !inBox(p.pos)) e(w, 'pos must be [x, y] inside the map (Open GTA 6 Map units), or null if no source says where');
    if (p.pos === null && p.precision !== 'region') e(w, "a place with no pin has precision 'region'");
    if ((p.precision === 'mapped' || p.precision === 'near') && !(p.mapRef && p.mapRef.id && p.mapRef.name)) e(w, `precision '${p.precision}' needs mapRef { id, name }: the community map record the pin was taken from`);
    if (p.more != null && (!Array.isArray(p.more) || p.more.some((m) => !inBox(m.pos) || !m.label))) e(w, 'more must be a list of { pos: [x, y], label }');
    if (p.precision === 'spot' && !(p.status === 'Tested' || p.status === 'Official')) e(w, "precision 'spot' is only for places we stood on ourselves (Tested) or Rockstar placed (Official)");
    if (!p.summary) e(w, 'summary missing');
    if (p.statusNote != null && (typeof p.statusNote !== 'string' || !p.statusNote.trim())) e(w, 'statusNote must be a sentence saying why the label is what it is');
    if (!Array.isArray(p.sources) || !p.sources.length) e(w, 'needs at least one source');
    for (const s of p.sources || []) {
      if (!s.publisher) e(w, 'every source needs a publisher');
      if (!safeUrl(s.url)) e(w, `source url must be http(s): ${s.url}`);
      if (s.read && !/^\d{4}-\d{2}-\d{2}$/.test(s.read)) e(w, 'source read date must be YYYY-MM-DD');
    }
    if (p.status === 'Official' && !(p.sources || []).some((s) => /(^|\.)rockstargames\.com$/.test(host(s.url)))) e(w, 'Official needs a rockstargames.com source');
    if (p.status === 'Tested' && !(p.checked?.on && p.checked?.version && p.checked?.platform)) e(w, 'Tested needs checked.on, checked.version and checked.platform');
  }
  for (const a of data.areas || []) {
    if (!a.name) e('area', 'name missing');
    if (!inBox(a.pos)) e(`area ${a.name}`, 'pos must be [x, y] inside the map');
    if (a.kind && !AREA_KINDS.includes(a.kind)) e(`area ${a.name}`, `kind must be one of ${AREA_KINDS.join(', ')}`);
  }
  if (!world?.land?.length || !world?.coarse?.length) e('leonida.json', 'land shapes missing; run tools/map/import-leonida.py');
  return errs;
}
const host = (u) => { try { return new URL(u).hostname; } catch { return ''; } };
const inBox = (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && p[0] >= BOX.x0 && p[0] <= BOX.x1 && p[1] >= BOX.y0 && p[1] <= BOX.y1;
// A pin photo is a site path only. No scheme, no query, no "..", so the popup can set img.src safely.
const LOCAL_IMG = /^\/img\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.(?:webp|png|jpe?g|avif|gif)$/;

/** The first photo on a guide, reduced to the two short strings a map pin is allowed to carry. */
export function pinMedia(media) {
  const m = Array.isArray(media) ? media[0] : null;
  if (!m || typeof m !== 'object') return null;
  const img = String(m.src || '').trim();
  if (!LOCAL_IMG.test(img)) return null;
  const alt = clean(typeof m.alt === 'string' ? m.alt : '', 180);
  return alt ? { img, alt } : { img };
}

/** Place id -> { img, alt? } from content/intel/overrides.json (or its guides object). */
export function indexShots(overrides) {
  const guides = overrides && typeof overrides === 'object' && !Array.isArray(overrides) ? (overrides.guides || overrides) : null;
  const out = new Map();
  if (!guides || typeof guides !== 'object' || Array.isArray(guides)) return out;
  for (const [id, g] of Object.entries(guides)) {
    if (!ID.test(id)) continue;
    const shot = pinMedia(g && g.media);
    if (shot) out.set(id, shot);
  }
  return out;
}

/** The page payload: text cleaned and capped, so a slip in the JSON can never inject markup.
 *  shots is an optional Map from indexShots. Pins with no photo omit img and alt entirely. */
export function build(data, world, shots = null) {
  const t = (s, n) => clean(s || '', n);
  const media = shots instanceof Map ? shots : new Map();
  return {
    schema: SCHEMA,
    updated: data.updated || '',
    // the light outline for the first paint; the full map (data/leonida.<hash>.js) loads after it
    world: { source: world.source, changes: world.changes, q: world.q, bbox: world.bbox, coarse: world.coarse },
    regions: data.regions.map((r) => ({ id: r.id, name: t(r.name, 40), anchor: r.anchor, blurb: t(r.blurb, 200) })),
    areas: (data.areas || []).map((a) => ({ name: t(a.name, 40), pos: a.pos, kind: AREA_KINDS.includes(a.kind) ? a.kind : 'town' })),
    places: data.places.map((p) => {
      const o = {
        id: p.id, name: t(p.name, 80), region: p.region, area: t(p.area, 80), cat: p.cat, pos: p.pos, precision: p.precision, status: p.status,
        summary: t(p.summary, 400), how: (p.how || []).map((x) => t(x, 300)), reward: t(p.reward, 160), needs: t(p.needs, 200),
        sources: p.sources.map((s) => ({ publisher: t(s.publisher, 60), url: safeUrl(s.url), read: s.read || '' })),
      };
      if (p.mapRef) o.mapRef = { id: t(p.mapRef.id, 40), name: t(p.mapRef.name, 80) };
      if (p.more) o.more = p.more.map((m) => ({ pos: m.pos, label: t(m.label, 60) }));
      if (p.statusNote) o.statusNote = t(p.statusNote, 200);
      if (p.checked) o.checked = { on: t(p.checked.on, 12), version: t(p.checked.version, 20), platform: t(p.checked.platform, 40), clip: safeUrl(p.checked.clip) };
      const shot = media.get(p.id);
      if (shot) { o.img = shot.img; if (shot.alt) o.alt = shot.alt; }
      if (Array.isArray(p.aliases)) {
        const aka = [];
        for (const a of p.aliases) {
          const s = t(typeof a === 'string' ? a : '', 40);
          if (s && aka.length < 6) aka.push(s);
        }
        if (aka.length) o.aka = aka;
      }
      return o;
    }),
  };
}

/** First-paint pins: only what the map needs to draw pins, filters, search and the list headers.
 *  Steps, sources, summary, photos and the rest live in placeDetails and load when a pin opens. */
export function pinIndex(built) {
  return {
    schema: built.schema,
    updated: built.updated,
    world: built.world,
    regions: built.regions,
    areas: built.areas,
    places: built.places.map((p) => {
      const o = {
        id: p.id, name: p.name, region: p.region, area: p.area, cat: p.cat,
        pos: p.pos, precision: p.precision, status: p.status,
      };
      if (p.aka) o.aka = p.aka;
      return o;
    }),
  };
}

/** Full card text, keyed by place id. The map page fetches this file when a pin opens or a search needs it. */
export function placeDetails(built) {
  const out = {};
  for (const p of built.places) {
    const d = { summary: p.summary, how: p.how, sources: p.sources };
    if (p.reward) d.reward = p.reward;
    if (p.needs) d.needs = p.needs;
    if (p.mapRef) d.mapRef = p.mapRef;
    if (p.more) d.more = p.more;
    if (p.statusNote) d.statusNote = p.statusNote;
    if (p.checked) d.checked = p.checked;
    if (p.img) d.img = p.img;
    if (p.alt) d.alt = p.alt;
    out[p.id] = d;
  }
  return out;
}

/* ---------- the world file, split by area ----------
   The full map (land, water, roads, buildings) used to be one 2.2 MB file that had to arrive in full before a
   single building showed. Now it is a light base file plus one file per area:
   - base: everything the map draws when zoomed out (land and coast, water, beaches, parks, built-up ground,
     highways, main roads, rail). It loads first, so the map looks right straight away.
   - tiles: buildings, street surfaces, streets and lanes (only drawn when zoomed in), cut into squares of
     TILE map units. A feature goes to the square its box centre is in; the index keeps each tile's real
     bounds (the union of its features), so a feature that pokes over the edge is still found.
   Every file's name carries its own content hash, so each is cached for a year (netlify.toml) and an edit
   in one area only changes that area's file. */
export const TILE = 64;   // map units, about 2 km
const U = 0.032, MX0 = 400, MY0 = 488;   // map units -> km on the page; keep in step with map.js
/** Box of one delta-encoded line, in map units. */
export function lineBox(a, q) {
  let X = 0, Y = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i + 1 < a.length; i += 2) {
    X += a[i]; Y += a[i + 1];
    const x = X / q, y = Y / q;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return [x0, y0, x1, y1];
}
/** Splits the full world into a base layer and area tiles. Pure; the order of features is kept. */
export function splitWorld(world, size = TILE) {
  const q = world.q || 20;
  const { coarse, bld, blk, road, roads = {}, ...rest } = world;
  const { street = [], minor = [], ...bigRoads } = roads;
  const base = { ...rest, roads: bigRoads };
  const tiles = new Map();
  const put = (box, kind, item) => {
    const cx = Math.floor((box[0] + box[2]) / 2 / size), cy = Math.floor((box[1] + box[3]) / 2 / size);
    const key = `x${cx}y${cy}`;
    let t = tiles.get(key);
    if (!t) tiles.set(key, t = { key, cx, cy, bb: [Infinity, Infinity, -Infinity, -Infinity], bld: [], road: [], street: [], minor: [] });
    t[kind].push(item);
    t.bb = [Math.min(t.bb[0], box[0]), Math.min(t.bb[1], box[1]), Math.max(t.bb[2], box[2]), Math.max(t.bb[3], box[3])];
  };
  for (const b of [...(bld || []), ...(blk || [])]) put(lineBox(b[1], q), 'bld', b);
  for (const r of road || []) put(lineBox(r[0], q), 'road', r);
  for (const a of street) put(lineBox(a, q), 'street', a);
  for (const a of minor) put(lineBox(a, q), 'minor', a);
  const list = [...tiles.values()].sort((a, b) => a.cy - b.cy || a.cx - b.cx).map((t) => {
    const tile = { q };
    if (t.bld.length) tile.bld = t.bld;
    if (t.road.length) tile.road = t.road;
    if (t.street.length || t.minor.length) tile.roads = { street: t.street, minor: t.minor };
    return { key: t.key, bb: t.bb, data: tile };
  });
  return { base, tiles: list };
}
/** A tile's bounds in page kilometres [x0, y0, x1, y1] (y grows north on the page, south in map units). */
export const tileKm = (bb) => [(bb[0] - MX0) * U, (MY0 - bb[3]) * U, (bb[2] - MX0) * U, (MY0 - bb[1]) * U].map((v) => Math.round(v * 1000) / 1000);
const hash10 = (text) => createHash('sha256').update(text).digest('hex').slice(0, 10);
/** Every world file the page loads: { name, text } for the base and each tile, plus the index for map.html. */
export function worldFiles(world) {
  const { base, tiles } = splitWorld(world);
  const baseText = `/* written by tools/build-map.mjs from content/map/leonida.json. ${world.source}. ${world.changes} */\nwindow.LEONIDA_WORLD = ${JSON.stringify(base)};\n`;
  const files = [{ name: `leonida.${hash10(baseText)}.js`, text: baseText }];
  const index = [];
  for (const t of tiles) {
    // A short credit; the full source, licence and list of changes are in the base file and on the map page.
    const text = `/* written by tools/build-map.mjs from content/map/leonida.json, area ${t.key}. Open GTA 6 Map (fbritoferreira) and GTA VI Map Tiles (GTADB.ORG), CC BY 4.0; full credits in the base world file. */\nwindow.LEONIDA_TILE = ${JSON.stringify(t.data)};\n`;
    const name = `leonida.${t.key}.${hash10(text)}.js`;
    files.push({ name, text });
    index.push([`data/${name}`, ...tileKm(t.bb)]);
  }
  return { base: files[0].name, files, index };
}

// Run as a command only when called directly (tests import validate/build without side effects).
if (/build-map\.mjs$/.test(process.argv[1] || '')) {
  const root = process.env.LEONIDA_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..');
  const data = JSON.parse(readFileSync(join(root, 'content/map/places.json'), 'utf8'));
  const world = JSON.parse(readFileSync(join(root, 'content/map/leonida.json'), 'utf8'));
  const overrides = JSON.parse(readFileSync(join(root, 'content/intel/overrides.json'), 'utf8'));
  const errs = validate(data, world);
  for (const x of errs) console.log('ERROR ' + x);
  if (errs.length) { console.log(`${errs.length} problem(s); nothing written`); process.exit(1); }
  const built = build(data, world, indexShots(overrides));
  const out = join(root, 'dist/data/map.js');
  const text = `/* written by tools/build-map.mjs from content/map/; do not edit by hand */\nwindow.LEONIDA_MAP = ${JSON.stringify(built)};\n`;
  const pinsBody = pinIndex(built);
  const detailsBody = placeDetails(built);
  const pinsText = `/* written by tools/build-map.mjs from content/map/; pins for /map first paint. Do not edit by hand. */\nwindow.LEONIDA_PINS = ${JSON.stringify(pinsBody)};\n`;
  const detailsText = `/* written by tools/build-map.mjs from content/map/; place cards, loaded when a pin opens. Do not edit by hand. */\nwindow.LEONIDA_DETAILS = ${JSON.stringify(detailsBody)};\n`;
  const pinsName = `pins.${hash10(pinsText)}.js`;
  const detailsName = `details.${hash10(detailsText)}.js`;
  const placed = data.places.filter((p) => p.pos).length;
  // The full map (without the first-paint outline, which is in the pins file) as a base file plus one file
  // per area, each named by its content hash so Netlify can cache it for a year (see netlify.toml).
  const W = worldFiles(world);
  const names = new Set(W.files.map((f) => f.name));
  const dataDir = join(root, 'dist/data');
  const htmlPath = join(root, 'dist/map.html');
  const distDir = join(root, 'dist');
  const rendererPath = join(distDir, 'map.js');
  const rendererText = existsSync(rendererPath) ? readFileSync(rendererPath, 'utf8').replace(/\r\n/g, '\n') : '';
  const rendererName = `map.${hash10(rendererText)}.js`;
  const worldName = (f) => /^leonida(?:\.[0-9a-z]+)*\.js$/.test(f);
  const pinsNameRe = /^pins\.[0-9a-f]{10}\.js$/;
  const detailsNameRe = /^details\.[0-9a-f]{10}\.js$/;
  const rendererNameRe = /^map\.[0-9a-f]{10}\.js$/;
  // The GPU map (dist/map-gl.js, MapLibre on vector tiles) gets the same content-hashed copy; map.js stays the
  // fallback for browsers without WebGL2 (the head script in map.html picks one).
  const glPath = join(distDir, 'map-gl.js');
  const glText = existsSync(glPath) ? readFileSync(glPath, 'utf8').replace(/\r\n/g, '\n') : '';
  const glName = `map-gl.${hash10(glText)}.js`;
  const glNameRe = /^map-gl\.[0-9a-f]{10}\.js$/;
  const indexTag = `<script type="application/json" id="world-tiles">${JSON.stringify(W.index)}</script>`;
  const attr = (html, id, value) => html.replace(new RegExp(`(<[^>]*\\bid="${id}"[^>]*\\b(?:href|src)=")[^"]*(")`), `$1${value}$2`);
  const pointHtml = (html) => {
    let next = attr(html, 'world-src', `data/${W.base}`);
    next = attr(next, 'pins-src', `data/${pinsName}`);
    next = attr(next, 'details-src', `data/${detailsName}`);
    next = attr(next, 'map-src', rendererName);
    if (glText) next = attr(next, 'map-gl-src', glName);
    if (/<script type="application\/json" id="world-tiles">[^<]*<\/script>/.test(next)) next = next.replace(/<script type="application\/json" id="world-tiles">[^<]*<\/script>/, () => indexTag);
    else next = next.replace(/(<link id="world-src" href="[^"]*">)/, (m) => `${m}\n${indexTag}`);
    return next;
  };
  const same = (p, want) => (existsSync(p) ? readFileSync(p, 'utf8').replace(/\r\n/g, '\n') : '') === want;
  const fail = (msg) => { console.log(msg); process.exit(1); };
  if (process.argv.includes('--check')) {
    if (!same(out, text)) fail('ERROR dist/data/map.js is out of date: run node tools/build-map.mjs and commit it');
    if (!same(join(dataDir, pinsName), pinsText)) fail(`ERROR dist/data/${pinsName} is out of date: run node tools/build-map.mjs and commit it`);
    if (!same(join(dataDir, detailsName), detailsText)) fail(`ERROR dist/data/${detailsName} is out of date: run node tools/build-map.mjs and commit it`);
    if (!rendererText) fail('ERROR dist/map.js is missing');
    if (!same(join(distDir, rendererName), rendererText)) fail(`ERROR dist/${rendererName} is out of date: run node tools/build-map.mjs and commit it`);
    if (glText && !same(join(distDir, glName), glText)) fail(`ERROR dist/${glName} is out of date: run node tools/build-map.mjs and commit it`);
    for (const f of W.files) if (!same(join(dataDir, f.name), f.text)) fail(`ERROR dist/data/${f.name} is out of date: run node tools/build-map.mjs and commit it`);
    const html = readFileSync(htmlPath, 'utf8');
    if (glText && !html.includes(`src="${glName}"`)) fail(`ERROR dist/map.html does not point at the current GPU map ${glName}`);
    if (!html.includes(`data/${W.base}`) || !html.includes(indexTag) || !html.includes(`data/${pinsName}`) || !html.includes(`data/${detailsName}`) || !html.includes(`id="map-src" href="${rendererName}"`) || pointHtml(html) !== html) {
      fail(`ERROR dist/map.html does not point at the current map files (data/${W.base}, data/${pinsName}, ${rendererName})`);
    }
    const staleWorld = readdirSync(dataDir).filter((f) => worldName(f) && !names.has(f));
    const stalePins = readdirSync(dataDir).filter((f) => pinsNameRe.test(f) && f !== pinsName);
    const staleDetails = readdirSync(dataDir).filter((f) => detailsNameRe.test(f) && f !== detailsName);
    const staleRenderer = readdirSync(distDir).filter((f) => (rendererNameRe.test(f) && f !== rendererName) || (glNameRe.test(f) && f !== glName));
    const stale = [...staleWorld, ...stalePins, ...staleDetails, ...staleRenderer];
    if (stale.length) fail('ERROR stale map file(s): ' + stale.join(', '));
    console.log(`map OK: ${data.places.length} places (${placed} placed), world ${W.base} + ${W.index.length} area files, pins ${pinsName}, renderer ${rendererName}`);
  } else {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(out, text);
    writeFileSync(join(dataDir, pinsName), pinsText);
    writeFileSync(join(dataDir, detailsName), detailsText);
    if (!rendererText) fail('ERROR dist/map.js is missing');
    writeFileSync(join(distDir, rendererName), rendererText);
    if (glText) writeFileSync(join(distDir, glName), glText);
    for (const f of W.files) writeFileSync(join(dataDir, f.name), f.text);
    for (const f of readdirSync(dataDir)) {
      if (worldName(f) && !names.has(f)) unlinkSync(join(dataDir, f));
      if (pinsNameRe.test(f) && f !== pinsName) unlinkSync(join(dataDir, f));
      if (detailsNameRe.test(f) && f !== detailsName) unlinkSync(join(dataDir, f));
    }
    for (const f of readdirSync(distDir)) if ((rendererNameRe.test(f) && f !== rendererName) || (glNameRe.test(f) && f !== glName)) unlinkSync(join(distDir, f));
    const html = readFileSync(htmlPath, 'utf8');
    const next = pointHtml(html);
    if (!next.includes(`data/${W.base}`) || !next.includes(indexTag) || !next.includes(`id="pins-src"`) || !next.includes(`id="map-src"`)) fail('ERROR dist/map.html has no map file URL to update');
    if (next !== html) writeFileSync(htmlPath, next);
    const size = (s) => Buffer.byteLength(s);
    const tileBytes = W.files.slice(1).map((f) => size(f.text));
    console.log(`wrote dist/data/map.js: ${data.places.length} places (${placed} placed); pins dist/data/${pinsName} (${Math.round(size(pinsText) / 1024)} KB); details dist/data/${detailsName} (${Math.round(size(detailsText) / 1024)} KB); renderer dist/${rendererName}${glText ? `, GPU map dist/${glName}` : ''}`);
    console.log(`world: dist/data/${W.base} (${Math.round(size(W.files[0].text) / 1024)} KB, ${world.land.length} land shapes) + ${W.index.length} area files (${world.bld.length + world.blk.length} buildings, ${Math.round(tileBytes.reduce((a, b) => a + b, 0) / 1024)} KB, largest ${Math.round(Math.max(...tileBytes) / 1024)} KB)`);
  }
}
