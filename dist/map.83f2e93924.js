/* Leonida Intel · The map.
   Leonida's real geography (coast, water, roads, rails and buildings from the Open GTA 6 Map data,
   CC BY 4.0) drawn in neon on a plain 2D canvas, in 3D or flat 2D: no libraries, no CDN, no WebGL, so it
   keeps working for years in any browser. First paint reads window.LEONIDA_PINS (data/pins.<hash>.js,
   built from content/map/ by tools/build-map.mjs): pin fields, filters and the light outline. Place
   cards (steps, sources, summary, photos) load from data/details.<hash>.js when a pin opens.
   window.LEONIDA_MAP (data/map.js) is the full file /list and the home page still read. The latest
   patch and fresh leads (data/feed.js) and exploration pins (data/challenges.js) load after the first
   picture, so they do not hold it up. The full city is decoded in world-worker.js, base first and then
   the area nearest the camera, so the page stays responsive.
   Every string from the data is set with textContent, never parsed as HTML.
   Renders only when something changes (no idle animation loop), so it is light on phones.
   A mouse or trackpad drag slides the current picture with a CSS transform on a wrapper (never on the
   canvas itself: Safari drops the bitmap when the canvas element is transformed, which hid every pin).
   A finger redraws the 3D view, at a lower pixel ratio while it is down, so the world and the pins
   follow the finger. The full-resolution picture is painted when the finger lifts. */
(() => {
'use strict';
const MAP = window.LEONIDA_PINS || window.LEONIDA_MAP;
let FEED = window.LEONIDA_FEED || {};
const $ = (s, r = document) => r.querySelector(s);
const el = (id) => document.getElementById(id);
const h = (tag, attrs = {}, ...kids) => { const n = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) { if (v == null || v === false) continue; if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v; else if (k === 'style') n.style.cssText = v; else n.setAttribute(k, v); } n.append(...kids.filter((x) => x != null && x !== false)); return n; };
const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
const safe = (u) => /^https?:\/\//.test(u || '') ? u : null;
// Same rule as tools/build-map.mjs pinMedia: a pin photo is a local /img path, never a URL.
const LOCAL_IMG = /^\/img\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.(?:webp|png|jpe?g|avif|gif)$/;
if (!MAP || !MAP.places) { el('count').textContent = 'Map data did not load.'; return; }

const CATS = {
  weapon: { label: 'Weapons', color: '#ff2e7e' },
  vehicle: { label: 'Vehicles', color: '#19e3d0' },
  secret: { label: 'Secrets', color: '#ffd23f' },
  meditation: { label: 'Meditation', color: '#b57bff' },   // purple, like the game's own meditation icon
  money: { label: 'Money', color: '#4dff88' },
  mission: { label: 'Missions', color: '#ff8a1f' },
  landmark: { label: 'Landmarks', color: '#fff3e4' },
  service: { label: 'Shops', color: '#7ab8ff' },
  watch: { label: 'Watches', one: 'Watch', color: '#e5a823' },   // gold, like the golden watch icon in the game
  // Exploration challenges. Electric indigo, and a circle, so it is not the purple meditation diamond or the sky shop pin.
  challenge: { label: 'Challenges', color: '#6c5ce7' },
};
/* map-state start */
// Hash and found-progress helpers. No DOM, so tools/test-map.mjs runs this block on its own.
// A shared link is #p=<id>&cats=weapon,vehicle&region=<id>&q=<text>&hf=1&v=2d&x=&y=&z=&yaw=&pitch=
// #p=<id> on its own still opens that place. The progress code is L1. plus the sorted ids.
const MAP_CATS = ['weapon', 'vehicle', 'secret', 'meditation', 'money', 'mission', 'landmark', 'service', 'watch'];
function decodeSafe(s) { try { return decodeURIComponent(String(s).replace(/\+/g, ' ')); } catch (e) { return ''; } }
function parseMapHash(hash, opt) {
  const allowCat = new Set((opt && opt.cats) || MAP_CATS);
  const allowReg = opt && opt.regions ? new Set(opt.regions) : null;
  const out = { p: '', c: '', cats: null, region: '', q: '', hf: false, v: '', cam: null, cl: true };
  const raw = String(hash || '').replace(/^#/, '');
  if (!raw) return out;
  const kv = new Map();
  for (const part of raw.split('&')) {
    if (!part) continue;
    const i = part.indexOf('=');
    kv.set(decodeSafe(i < 0 ? part : part.slice(0, i)), decodeSafe(i < 0 ? '' : part.slice(i + 1)));
  }
  const p = kv.get('p') || '';
  if (/^[a-z0-9]+(-[a-z0-9]+)*$/.test(p)) out.p = p;
  const c = kv.get('c') || '';
  if (/^[a-z0-9]+(-[a-z0-9]+)*$/.test(c)) out.c = c;
  if (kv.get('cl') === '0') out.cl = false;
  if (kv.has('cats')) out.cats = [...new Set(kv.get('cats').split(',').filter((id) => allowCat.has(id)))];
  const region = kv.get('region') || '';
  if (region && (!allowReg || allowReg.has(region))) out.region = region;
  out.q = (kv.get('q') || '').slice(0, 80);
  out.hf = kv.get('hf') === '1';
  if (kv.get('v') === '2d' || kv.get('v') === '3d') out.v = kv.get('v');
  const num = (k) => { const n = Number(kv.get(k)); return Number.isFinite(n) ? n : null; };
  const x = num('x'), y = num('y'), z = num('z'), yaw = num('yaw'), pitch = num('pitch');
  if (x != null && y != null && z != null && yaw != null && pitch != null && z >= 0.06 && z <= 70 && pitch >= 0 && pitch <= 1.2 && Math.abs(x) < 40 && Math.abs(y) < 40 && Math.abs(yaw) < 80) {
    out.cam = { x, y, dist: z, yaw, pitch };
  }
  return out;
}
function formatMapHash(s) {
  const parts = [];
  if (s.p) parts.push('p=' + s.p);
  if (s.c) parts.push('c=' + s.c);
  if (s.cl === false) parts.push('cl=0');
  if (s.cats) {
    const all = s.allCats || MAP_CATS;
    const has = typeof s.cats.has === 'function' ? (id) => s.cats.has(id) : (id) => s.cats.includes(id);
    const on = all.filter(has);
    if (on.length !== all.length) parts.push('cats=' + on.join(','));
  }
  if (s.region) parts.push('region=' + encodeURIComponent(s.region));
  if (s.q) parts.push('q=' + encodeURIComponent(s.q));
  if (s.hf) parts.push('hf=1');
  if (s.v === '2d' || s.v === '3d') parts.push('v=' + s.v);
  if (s.cam) {
    const c = s.cam, r = (n) => String(Math.round(n * 10000) / 10000);
    parts.push('x=' + r(c.x), 'y=' + r(c.y), 'z=' + r(c.dist), 'yaw=' + r(c.yaw), 'pitch=' + r(c.pitch));
  }
  return parts.length ? '#' + parts.join('&') : '';
}
function encodeFound(ids) {
  const body = [...ids].filter((id) => typeof id === 'string' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)).sort().join(',');
  return 'L1.' + btoa(body).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function decodeFound(code) {
  const m = String(code || '').trim().match(/^L1\.([A-Za-z0-9_-]*)$/);
  if (!m) return null;
  let s = m[1].replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  let body = '';
  try { body = atob(s); } catch (e) { return null; }
  if (body && !/^[a-z0-9,-]*$/.test(body)) return null;
  const ids = body ? body.split(',').filter(Boolean) : [];
  if (ids.some((id) => !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id))) return null;
  return ids;
}
/* map-state end */
const REG = Object.fromEntries(MAP.regions.map((r) => [r.id, r]));
// Bigger places win when names would collide.
const KIND_RANK = { county: 0, town: 1, key: 2, lake: 3, park: 4, island: 5, district: 6 };
const AREAS_BY_RANK = [...MAP.areas].sort((a, b) => (KIND_RANK[a.kind] ?? 9) - (KIND_RANK[b.kind] ?? 9));
const dateFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const D = (v) => new Date(/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v + 'T12:00:00' : v);

/* ---------- world coordinates: km on the game map, north up ---------- */
// Positions are Open GTA 6 Map units (0 to 1024 across the map, y grows south; 1 unit = 32 m in game),
// the same numbers as that project's data, so any pin can be checked against it. The page works in km.
const U = 0.032, MX0 = 400, MY0 = 488, QK = 1 / (MAP.world.q || 20);
const W = ([x, y]) => [(x - MX0) * U, (MY0 - y) * U];
/** A delta-encoded ring or line (integers in 1/q unit) as a flat km array, with its bounding box. */
function decodeLine(a) {
  const n = a.length >> 1, o = new Float32Array(n * 2); let X = 0, Y = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    X += a[2 * i]; Y += a[2 * i + 1];
    const x = (X * QK - MX0) * U, y = (MY0 - Y * QK) * U;
    o[2 * i] = x; o[2 * i + 1] = y;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  // Bounding box, so a frame can skip a shape far from the view without projecting any of its points.
  o.bb = [x0, y0, x1, y1];
  return o;
}
/** Polygons: an outer ring, then holes (lakes in the land, islands in the shallows). */
const decodePolys = (list) => (list || []).map((poly) => { const rings = poly.map(decodeLine); rings.bb = rings[0].bb; return rings; });
const coarse = decodePolys(MAP.world.coarse);
const [mbx0, mby0, mbx1, mby1] = MAP.world.bbox;
const bx0 = (mbx0 - MX0) * U, bx1 = (mbx1 - MX0) * U, by0 = (MY0 - mby1) * U, by1 = (MY0 - mby0) * U;
const places = MAP.places.map((p) => ({ ...p, w: p.pos ? W(p.pos) : null, mw: (p.more || []).map((m) => ({ label: m.label, w: W(m.pos) })) }));
const hay = (p) => [p.name, p.area, ...(p.aka || []), p.summary, p.reward, p.challengeName, REG[p.region]?.name].filter(Boolean).join(' ').toLowerCase();
const placed = places.filter((p) => p.w);
const byId = new Map(places.map((p) => [p.id, p]));
const FOUND_KEY = 'leonida-found-v1';
function readStoredIds() {
  const LF = window.LeonidaFound;
  const key = LF ? LF.KEY : FOUND_KEY;
  try {
    const raw = localStorage.getItem(key);
    if (LF) return LF.parseFound(raw);
    const data = JSON.parse(raw || '[]');
    return Array.isArray(data) ? data.filter((id) => typeof id === 'string') : [];
  } catch (e) { return []; }
}
function loadFound() {
  return new Set(readStoredIds().filter((id) => byId.has(id)));
}
function saveFound() {
  try {
    const LF = window.LeonidaFound;
    if (!LF) { localStorage.setItem(FOUND_KEY, JSON.stringify([...found].sort())); return; }
    // Keep ids this map does not list, and write the same sorted JSON array the guide pages use.
    LF.writeFound(localStorage, LF.replaceKnown(readStoredIds(), places.map((p) => p.id), found));
  } catch (e) { /* storage blocked: the ticks last for this visit only */ }
}
let found = loadFound();
const EXACT = { spot: 1, mapped: 1 };
// Exploration pins from content/challenges/, built by tools/build-challenges.mjs. The file loads after
// the first picture (see loadChallenges). Missing data just means no layer yet.
const challengePins = [];
const challengeById = new Map();
function ingestChallenges() {
  const CHAL = window.LEONIDA_CHALLENGES;
  if (!CHAL || challengePins.length) return;
  for (const ch of CHAL.challenges || []) {
    for (const loc of ch.locations || []) {
      if (!loc.pos) continue;
      const pin = {
        id: loc.id, name: loc.name, layer: 'challenge', cat: 'challenge', region: loc.region || null, area: loc.area || '',
        w: W(loc.pos), precision: loc.precision || 'mapped', status: 'Reported', summary: loc.note || ch.description,
        how: ch.how || [], reward: '', needs: '', sources: loc.sources?.length ? loc.sources : (ch.sources || []),
        mapRef: loc.mapRef || null, mw: [], image: loc.image || ch.image || '', challengeName: ch.name,
      };
      challengePins.push(pin);
      challengeById.set(pin.id, pin);
    }
  }
}

/* ---------- the full map: land, water, roads, rails and buildings, loaded after first paint ---------- */
// The full map is a base file plus one file per area (tools/build-map.mjs). The light outline draws first,
// the base fades in, then buildings and streets area by area, nearest the camera first.
let WORLD = null, cityFade = 0, cityT0 = 0;
function decodeWorld(c) {
  const L = (list) => (list || []).map(decodeLine);
  const bld = [];
  for (const list of [c.bld, c.blk]) for (const [hm, a] of list || []) {
    let pts = decodeLine(a); const n = pts.length >> 1;
    if (n < 3) continue;
    let ar = 0, cx = 0, cy = 0;
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; ar += pts[2 * i] * pts[2 * j + 1] - pts[2 * j] * pts[2 * i + 1]; cx += pts[2 * i]; cy += pts[2 * i + 1]; }
    if (ar < 0) { const r = new Float32Array(pts.length); for (let i = 0; i < n; i++) { r[2 * i] = pts[2 * (n - 1 - i)]; r[2 * i + 1] = pts[2 * (n - 1 - i) + 1]; } r.bb = pts.bb; pts = r; }
    cx /= n; cy /= n; let r = 0;
    for (let i = 0; i < n; i++) r = Math.max(r, Math.hypot(pts[2 * i] - cx, pts[2 * i + 1] - cy));
    bld.push({ h: hm / 1000, pts, n, cx, cy, r, cls: hm >= 120 ? 2 : hm >= 40 ? 1 : 0, dep: 0 });
  }
  const R = c.roads || {};
  return { land: decodePolys(c.land), shallow: decodePolys(c.shallow), park: decodePolys(c.park), sand: decodePolys(c.sand),
    urban: decodePolys(c.urban), paved: decodePolys(c.paved), hw: L(R.highway), main: L(R.main), st: L(R.street), minor: L(R.minor),
    rail: L(c.rail), road: decodePolys(c.road), bld };
}
function unpackLines(pack) {
  const out = new Array(pack.off.length);
  let p = 0;
  for (let i = 0; i < pack.off.length; i++) {
    const n = pack.off[i], a = pack.pts.subarray(p, p + n);
    a.bb = [pack.bb[i * 4], pack.bb[i * 4 + 1], pack.bb[i * 4 + 2], pack.bb[i * 4 + 3]];
    out[i] = a; p += n;
  }
  return out;
}
function unpackPolys(pack) {
  const out = new Array(pack.rings.length);
  let p = 0, ri = 0;
  for (let i = 0; i < pack.rings.length; i++) {
    const nr = pack.rings[i], rings = new Array(nr);
    for (let k = 0; k < nr; k++) {
      const n = pack.off[ri], a = pack.pts.subarray(p, p + n);
      a.bb = [pack.bb[ri * 4], pack.bb[ri * 4 + 1], pack.bb[ri * 4 + 2], pack.bb[ri * 4 + 3]];
      rings[k] = a; p += n; ri++;
    }
    rings.bb = rings[0].bb;
    out[i] = rings;
  }
  return out;
}
function unpackWorld(msg) {
  const world = { bld: new Array(msg.bld.off.length) };
  let p = 0;
  for (let i = 0; i < msg.bld.off.length; i++) {
    const n = msg.bld.off[i], pts = msg.bld.pts.subarray(p, p + n);
    pts.bb = [msg.bld.bb[i * 4], msg.bld.bb[i * 4 + 1], msg.bld.bb[i * 4 + 2], msg.bld.bb[i * 4 + 3]];
    world.bld[i] = { h: msg.bld.h[i], pts, n: n >> 1, cx: msg.bld.cx[i], cy: msg.bld.cy[i], r: msg.bld.r[i], cls: msg.bld.cls[i], dep: 0 };
    p += n;
  }
  for (const k of ['land', 'shallow', 'park', 'sand', 'urban', 'paved', 'road']) world[k] = unpackPolys(msg.polys[k]);
  for (const k of ['hw', 'main', 'st', 'minor', 'rail']) world[k] = unpackLines(msg.lines[k]);
  return world;
}
// The world comes in pieces (see world-worker.js): the base first, then one area at a time. Each area's
// shapes are appended to WORLD. A new picture is drawn once per batch of areas that are actually on
// screen, not once per file, so the second pass does not pile long tasks onto the main thread.
const WORLD_KEYS = ['land', 'shallow', 'park', 'sand', 'urban', 'paved', 'road', 'hw', 'main', 'st', 'minor', 'rail', 'bld'];
const LW = window.__leonidaWorld || null;
let worldAsked = false, worldRedraw = 0, worldVer = 0;
const tilesIn = new Set();   // area files that have arrived (or failed for good)
function addArea(part, bb) {
  if (!WORLD) return;
  for (const k of WORLD_KEYS) { const add = part[k]; if (add && add.length) for (let i = 0; i < add.length; i++) WORLD[k].push(add[i]); }
  // A new picture only when the area is on screen (its shapes are drawn closer than 12 km). While other
  // on-screen areas are still on their way, wait a short beat so they share one picture.
  if (!bb || cam.dist >= 12) return;
  setViewRadius();
  if (!nearView({ bb })) return;
  const near = (b) => Math.hypot(Math.max(b[0] - cam.x, 0, cam.x - b[2]), Math.max(b[1] - cam.y, 0, cam.y - b[3])) < Math.max(1, cam.dist);
  const waiting = (LW && LW.tiles || []).filter((t) => !tilesIn.has(t[0]) && nearView({ bb: t.slice(1, 5) }));
  if (!waiting.length) { clearTimeout(worldRedraw); worldRedraw = 0; worldVer++; draw(); }
  // A short beat so a burst of area files becomes one picture. Long enough to group them, short
  // enough that streets and blocks show up while the rest are still on the way.
  else if (near(bb) && !worldRedraw) worldRedraw = setTimeout(() => { worldRedraw = 0; worldVer++; draw(); }, waiting.some((t) => near(t.slice(1, 5))) ? 280 : 0);
}
function showWorld() { try { performance.mark('map-world'); } catch (e) { /* old browser */ } cityT0 = performance.now(); cityFade = RM ? 1 : 0; draw(); }
/** No worker (or it failed): the same files as plain scripts, the base and then each area in turn. */
function loadWorldFallback() {
  if (worldAsked) return;
  worldAsked = true;
  if (LW) LW.stop();
  const href = document.getElementById('world-src')?.getAttribute('href');
  if (!href) return;
  let tiles = (LW && LW.tiles) || [];
  const script = (src, done) => { const s = document.createElement('script'); s.src = src; s.async = true; s.onload = done; s.onerror = done; document.body.append(s); };
  const next = () => {
    const t = tiles.find((x) => !tilesIn.has(x[0]));
    if (!t) return;
    script(t[0], () => { const c = window.LEONIDA_TILE; window.LEONIDA_TILE = null; tilesIn.add(t[0]); if (c) addArea(decodeWorld(c), t.slice(1, 5)); next(); });
  };
  if (WORLD) { next(); return; }
  script(href, () => {
    if (!window.LEONIDA_WORLD || WORLD) return;
    WORLD = decodeWorld(window.LEONIDA_WORLD); window.LEONIDA_WORLD = null; showWorld();
    tiles = tiles.slice().sort((a, b) => Math.hypot((a[1] + a[3]) / 2 - cam.x, (a[2] + a[4]) / 2 - cam.y) - Math.hypot((b[1] + b[3]) / 2 - cam.x, (b[2] + b[4]) / 2 - cam.y));
    next();
  });
}
function onWorldMsg(msg) {
  if (!msg) return;
  if (msg.kind === 'tile') {
    if (worldAsked) return;
    tilesIn.add(msg.url);
    if (!msg.ok) return;   // a missing area just stays empty; the rest of the map still works
    try { addArea(unpackWorld(msg), msg.bb); } catch (e) { /* a broken area file: leave it out */ }
    return;
  }
  if (msg.kind === 'done') { if (LW) LW.stop(); return; }
  if (!msg.ok) { loadWorldFallback(); return; }
  if (WORLD) return;
  try { WORLD = unpackWorld(msg); } catch (e) { WORLD = null; loadWorldFallback(); return; }
  showWorld();
}
// The worker re-orders the areas still waiting by the camera (centre and a radius that covers the view).
let sentView = '';
function sendView() {
  if (!LW || !LW.worker || worldAsked) return;
  const v = [Math.round(cam.x * 100) / 100, Math.round(cam.y * 100) / 100, Math.round(Math.max(1.5, cam.dist * 1.5) * 100) / 100];
  const k = v.join();
  if (k !== sentView) { sentView = k; LW.view(v); }
}
function loadWorld() {
  if (LW && LW.start) LW.start();
  if (!LW || !LW.worker) { loadWorldFallback(); return; }
  sendView();
  // a short beat so the pins and names get the first frames
  const held = [];
  let ready = false;
  LW.listen((m) => { if (ready) onWorldMsg(m); else held.push(m); });
  setTimeout(() => { ready = true; for (const m of held.splice(0)) onWorldMsg(m); }, 60);
}

/* ---------- pins first, details and the other lists after ---------- */
function loadScript(src) {
  return new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = src; s.async = true;
    s.onload = () => resolve(true);
    s.onerror = () => resolve(false);
    document.body.append(s);
  });
}
function applyDetails(bag) {
  if (!bag) return;
  for (const p of places) {
    const d = bag[p.id];
    if (!d) continue;
    Object.assign(p, d);
    if (d.more) p.mw = d.more.map((m) => ({ label: m.label, w: W(m.pos) }));
  }
}
let detailsP = null, chalP = null;
function loadDetails() {
  if (places.length && places.every((p) => p.summary != null)) return Promise.resolve();
  if (window.LEONIDA_DETAILS) { applyDetails(window.LEONIDA_DETAILS); window.LEONIDA_DETAILS = null; return Promise.resolve(); }
  if (detailsP) return detailsP;
  const href = document.getElementById('details-src')?.getAttribute('href');
  if (!href) return Promise.resolve();
  detailsP = loadScript(href).then(() => { applyDetails(window.LEONIDA_DETAILS); window.LEONIDA_DETAILS = null; });
  return detailsP;
}
function loadChallenges() {
  if (window.LEONIDA_CHALLENGES) { ingestChallenges(); return Promise.resolve(); }
  if (chalP) return chalP;
  chalP = loadScript('data/challenges.js').then(() => ingestChallenges());
  return chalP;
}
function loadFeed() {
  if (window.LEONIDA_FEED) { paintLeads(); return Promise.resolve(); }
  return loadScript('data/feed.js').then(() => paintLeads());
}

/* ---------- camera ---------- */
// ctx is the canvas being drawn on: the map itself, or for a moment the city cache (see below).
const canvas = el('map'); let ctx = canvas.getContext('2d');
let cw = 0, ch = 0, dpr = 1, dprFull = 1;
function applyDpr(next) {
  if (!cw || next === dpr) return;
  dpr = next;
  releasePins();
  canvas.width = Math.round(cw * dpr);
  canvas.height = Math.round(ch * dpr);
}
function phoneBudgetDpr(want) {
  const phone = matchMedia('(max-width: 860px), (pointer: coarse)').matches;
  if (!phone) return Math.min(2, want);
  const cache = Math.max(1, cw) * Math.max(1, ch) * 1.24 * 1.24;
  const fit = Math.sqrt(1000000 / cache);
  return Math.max(1, Math.min(2, want, fit));
}
const cam = { x: (bx0 + bx1) / 2, y: (by0 + by1) / 2, dist: 30, yaw: -0.18, pitch: 0.92 };
// 3D: tilted, buildings stand up. 2D: straight down, north up, flat like a paper map.
const PITCH3D = 0.92, MIN_D = 0.06, MAX_D = 70;
let view = '3d';
// Phones browse the flat tile map. 3D is a choice, not the thing that has to stay alive while you pan.
const phoneMap = matchMedia('(max-width: 860px), (pointer: coarse)').matches;
try {
  const saved = localStorage.getItem('leonida-map-view');
  if (saved === '2d' || saved === '3d') view = saved;
  else if (phoneMap) view = '2d';
} catch (e) { if (phoneMap) view = '2d'; }
// The free part of the canvas: not covered by the filter panel or the open card. The camera
// centres and fits inside it, so a selected pin is never hidden behind a panel.
let free = { l: 0, r: 0, t: 0, b: 0 }, blocks = [], freeVer = 0;
function measureFree() {
  const c = canvas.getBoundingClientRect(), wide = cw > 860;
  const box = (e) => { const r = e.getBoundingClientRect(); return { l: r.left - c.left, r: r.right - c.left, t: r.top - c.top, b: r.bottom - c.top, w: r.width }; };
  free = { l: 0, r: cw, t: 0, b: ch };
  const hr = el('hud').getBoundingClientRect();
  if (wide) free.l = Math.min(cw * 0.45, hr.right - c.left + 12); else free.t = Math.min(ch * 0.5, hr.bottom - c.top + 8);
  if (!el('card').hidden) { const k = el('card').getBoundingClientRect(); if (wide) free.r = Math.max(free.l + 200, k.left - c.left - 12); else free.b = Math.max(free.t + 140, k.top - c.top - 8); }
  const ctrl = box($('.ctrl'));
  if (!wide) free.r = Math.min(cw - 58, ctrl.w ? ctrl.l - 6 : cw - 58);
  // Panels and buttons that sit on top of the canvas. Names are never drawn under them, where a
  // button's edge would cut straight through the letters.
  blocks = [box(el('hud')), ctrl, box(el('compass')), box(el('credit')), ...(el('card').hidden ? [] : [box(el('card'))])].filter((b) => b.w > 0);
  freeVer++;
}
/** True when a label box is on the canvas and clear of every panel and button. */
function roomFor(x, y, w, hh) {
  if (x < 2 || y < 2 || x + w > cw - 2 || y + hh > ch - 2) return false;
  for (const b of blocks) if (x < b.r + 4 && x + w > b.l - 4 && y < b.b + 4 && y + hh > b.t - 4) return false;
  return true;
}
// Flat view: centred. Tilted: the ground plane sits a little lower, like a horizon.
// The camera's sines, cosines, focal length and centre are worked out once per camera change, not
// once per point: a city frame projects a few hundred thousand points.
const PJ = { x: NaN, y: NaN, dist: NaN, yaw: NaN, pitch: NaN, fv: -1, c: 1, s: 0, cp: 1, sp: 0, f: 1, cx: 0, cy: 0, near: 0 };
let PJ_OVR = null;
function pj() {
  if (PJ_OVR) return PJ_OVR;
  if (PJ.x !== cam.x || PJ.y !== cam.y || PJ.dist !== cam.dist || PJ.yaw !== cam.yaw || PJ.pitch !== cam.pitch || PJ.fv !== freeVer) {
    PJ.x = cam.x; PJ.y = cam.y; PJ.dist = cam.dist; PJ.yaw = cam.yaw; PJ.pitch = cam.pitch; PJ.fv = freeVer;
    PJ.c = Math.cos(cam.yaw); PJ.s = Math.sin(cam.yaw); PJ.cp = Math.cos(cam.pitch); PJ.sp = Math.sin(cam.pitch);
    PJ.cx = (free.l + free.r) / 2;
    PJ.cy = free.t + (free.b - free.t) * (0.5 + 0.06 * Math.min(1, cam.pitch / 0.92));
    PJ.f = Math.min(free.r - free.l, (free.b - free.t) * 1.25) * 1.05;
    PJ.near = cam.dist * 0.08;
  }
  return PJ;
}
const CX = () => pj().cx, CY = () => pj().cy, focal = () => pj().f;
function proj(x, y, z = 0) {
  const P = pj(), dx = x - P.x, dy = y - P.y;
  const xr = dx * P.c - dy * P.s, yr = dx * P.s + dy * P.c;
  const depth = P.dist + yr * P.sp - z * P.cp;
  if (depth < P.near) return null;
  const f = P.f / depth;
  return [P.cx + xr * f, P.cy - (yr * P.cp + z * P.sp) * f, depth];
}
/** Screen point → ground (z = 0) point, for panning and zooming under the cursor. */
function unproj(sx, sy) {
  const P = pj(), a = (sx - P.cx) / P.f, b = -(sy - P.cy) / P.f;
  const den = P.cp - b * P.sp;
  if (den <= 0.02) return null;
  const yr = b * P.dist / den, depth = P.dist + yr * P.sp, xr = a * depth;
  return [P.x + xr * P.c + yr * P.s, P.y - xr * P.s + yr * P.c];
}
function fitAll(list = placed, animate = true, pitch = view === '2d' ? 0 : PITCH3D) {
  // Exact fit: try camera distances and keep the closest one where every pin (base and beam top)
  // and, for the full view, the whole coastline land inside the free area with a margin.
  const pts = list.length ? list.map((p) => p.w) : [];
  const labelPts = new Set();
  if (!list.length || list.length === placed.length) { for (const poly of coarse) { const r = poly[0]; for (let i = 0; i < r.length; i += 16) pts.push([r[i], r[i + 1]]); } for (const r of MAP.regions) { const q = W(r.anchor); labelPts.add(q); pts.push(q); } }
  if (!pts.length) return;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const save = { ...cam }, m = 28;
  // The hint line only takes room when it is actually shown (it is hidden on phones).
  const hintH = el('hint').hidden || getComputedStyle(el('hint')).display === 'none' ? 0 : 34;
  Object.assign(cam, { x: (x0 + x1) / 2, y: (y0 + y1) / 2, pitch });
  const fits = (d) => {
    cam.dist = d;
    const beam = d * 0.075;
    for (const pt of pts) for (const z of [0, beam]) {
      const q = proj(pt[0], pt[1], z), mx = labelPts.has(pt) ? m + Math.min(64, (free.r - free.l) * 0.07) : m;
      if (!q || q[0] < free.l + mx || q[0] > free.r - mx || q[1] < free.t + m || q[1] > free.b - m - hintH) return false;
    }
    return true;
  };
  const search = () => { let lo = 0.3, hi = MAX_D; if (!fits(hi)) return hi; for (let k = 0; k < 22; k++) { const mid = (lo + hi) / 2; fits(mid) ? (hi = mid) : (lo = mid); } return hi; };
  // A tilted view squeezes the far side, so the fitted shape sits low. Centre its on-screen box, then fit again.
  for (let it = 0; it < 4; it++) {
    cam.dist = search();
    let sx0 = Infinity, sx1 = -Infinity, sy0 = Infinity, sy1 = -Infinity;
    for (const [x, y] of pts) for (const z of [0, cam.dist * 0.075]) { const q = proj(x, y, z); if (!q) continue; sx0 = Math.min(sx0, q[0]); sx1 = Math.max(sx1, q[0]); sy0 = Math.min(sy0, q[1]); sy1 = Math.max(sy1, q[1]); }
    const dx = (free.l + free.r) / 2 - (sx0 + sx1) / 2, dy = (free.t + free.b - hintH) / 2 - (sy0 + sy1) / 2;
    if (!isFinite(dx) || (Math.abs(dx) < 3 && Math.abs(dy) < 3)) break;
    const a = unproj(CX(), CY()), b = unproj(CX() - dx, CY() - dy);
    if (!a || !b) break;
    cam.x += b[0] - a[0]; cam.y += b[1] - a[1];
  }
  const to = { x: cam.x, y: cam.y, dist: search(), pitch };
  Object.assign(cam, save);
  fly(to, animate);
}

/* ---------- animation (only while something moves) ---------- */
let anim = null, dirty = true, raf = 0, zoomTo = null, lastT = 0;
// Screen-space slide of the current canvas. Set while a finger or the wheel moves the map,
// cleared when that picture is painted for real. Null means the bitmap matches the camera.
let preview = null;
// While the map moves, frames trade far detail for speed; one full-detail frame follows when it stops.
let busyUntil = 0, settleT = 0;
function busy() {
  busyUntil = performance.now() + 160;
  clearTimeout(settleT);
  // A preview is the bitmap sliding under the finger. A settle repaint would fight that slide.
  if (preview) return;
  settleT = setTimeout(draw, 200);
}
const stageNode = () => canvas.closest('.stage');
// The slide is a wrapper. Transforming the canvas element itself blanks it on iOS.
const slideNode = () => document.getElementById('map-slide') || canvas;
function showPreview() {
  const stage = stageNode(), slide = slideNode();
  if (!preview || (preview.dx === 0 && preview.dy === 0 && preview.scale === 1 && !preview.rot)) {
    slide.style.transform = '';
    stage.classList.remove('moving');
    return;
  }
  stage.classList.add('moving');
  slide.style.transformOrigin = preview.ox + 'px ' + preview.oy + 'px';
  const rot = preview.rot ? ` rotate(${preview.rot}rad)` : '';
  slide.style.transform = `translate3d(${preview.dx}px, ${preview.dy}px, 0)${rot} scale(${preview.scale})`;
}
function clearPreview() {
  preview = null;
  slideNode().style.transform = '';
  stageNode().classList.remove('moving');
}
function markMoving(on) { stageNode().classList.toggle('moving', !!on); }
/** Paint the camera into the canvas and drop any compositor slide, in this same frame. */
function bakeNow() {
  if (zoomTo) { zoomAt(zoomTo.at, zoomTo.dist / cam.dist); zoomTo = null; }
  if (anim) { Object.assign(cam, anim.to); anim = null; }
  clearPreview();
  dirty = false;
  render(performance.now());
  scheduleView();
  loop();
}
/** The sharper picture is ready mid-gesture: show it, and keep the finger's delta from there. */
function rebaseGesture() {
  const mode = drag && drag.mode, last = drag && drag.last && drag.last.slice(), mid = drag && drag.mid && drag.mid.slice();
  clearPreview();
  dirty = false;
  render(performance.now());
  if (!drag) return;
  if (mode === 'pinch' && mid) { drag.baseDist = cam.dist; drag.baseYaw = cam.yaw; drag.baseMid = mid; }
  else if (last) { drag.down = last; drag.baseDist = cam.dist; }
}
function fly(to, animate = true) {
  zoomTo = null;
  clearPreview();
  if (!animate || RM) { Object.assign(cam, to); anim = null; if (hashWrite) noteView(); draw(); return; }
  const from = { ...cam }, dest = { ...cam, ...to };
  anim = { from, to: dest, t0: performance.now(), dur: Math.min(1200, 600 + 70 * Math.abs(Math.log2(dest.dist / from.dist))) };
  loop();
}
/** Wheel and keys: the zoom eases toward a target. The picture scales on the compositor until it lands. */
function zoomBy(k, at) {
  const base = zoomTo ? zoomTo.dist : cam.dist;
  anim = null;
  const focal = at || [CX(), CY()];
  zoomTo = { dist: Math.min(MAX_D, Math.max(MIN_D, base * k)), at: focal };
  if (RM) { zoomAt(zoomTo.at, zoomTo.dist / cam.dist); zoomTo = null; clearPreview(); draw(); return; }
  // The flat tile map is a few image copies a frame, so the zoom paints the real tiles
  // (coarser level underneath, sharp level as it arrives) instead of stretching one bitmap.
  if (view === '2d' && window.LEONIDA_TILES) { clearPreview(); loop(); return; }
  if (!preview) preview = { dx: 0, dy: 0, scale: 1, rot: 0, ox: focal[0], oy: focal[1], baseDist: cam.dist };
  else { preview.ox = focal[0]; preview.oy = focal[1]; }
  loop();
}
function loop() { if (!raf) raf = requestAnimationFrame(frame); }
function frame(t) {
  raf = 0;
  const dt = lastT ? Math.min(48, Math.max(4, t - lastT)) : 16; lastT = t;
  if (anim) {
    const k = Math.min(1, (t - anim.t0) / anim.dur), e = 1 - Math.pow(1 - k, 3), A = anim.from, B = anim.to;
    for (const key of ['yaw', 'pitch']) cam[key] = A[key] + (B[key] - A[key]) * e;
    // Height moves on a log scale, so a flight from the whole state down to a street slows evenly. The
    // camera slides across in step with the height, so the target is in view early on the way down.
    const r = B.dist / A.dist, logz = Math.abs(Math.log(r)) > 0.05;
    cam.dist = logz ? A.dist * Math.pow(r, e) : A.dist + (B.dist - A.dist) * e;
    const pe = logz ? (cam.dist - A.dist) / (B.dist - A.dist) : e;
    cam.x = A.x + (B.x - A.x) * pe; cam.y = A.y + (B.y - A.y) * pe;
    if (k >= 1) { anim = null; Object.assign(cam, { x: B.x, y: B.y, dist: B.dist, yaw: B.yaw, pitch: B.pitch }); noteView(); }
    dirty = true;
  }
  if (zoomTo) {
    const left = Math.log(zoomTo.dist / cam.dist);
    if (Math.abs(left) < 0.004) { zoomAt(zoomTo.at, zoomTo.dist / cam.dist); zoomTo = null; noteView(); clearPreview(); dirty = true; }
    else {
      zoomAt(zoomTo.at, Math.exp(left * (1 - Math.exp(-dt / 70))));
      if (preview) { preview.scale = preview.baseDist / cam.dist; showPreview(); scheduleView(); }
      else dirty = true;
    }
  }
  if (WORLD && cityFade < 1) { cityFade = Math.min(1, (performance.now() - cityT0) / 700); dirty = true; }
  // A finger is down: the picture slides on the compositor. A zoom also builds the closer
  // picture in short slices, and swaps it in once, instead of repainting on every move.
  const sliding = preview && !anim;
  if (sliding && preview.scale > 1.12 && !job && cityDetailOn() && !(cache.ok && cacheFits() && cache.v === worldVer) && !closerPic()) startJob('live');
  if (job && !(sliding && job.dest === 'ahead')) {
    const dest = job.dest;
    const zooming = sliding && preview.scale > 1.12 && dest !== 'ahead';
    if (runJob(zooming ? 4 : dest === 'ahead' ? 10 : 8)) {
      if (zooming) rebaseGesture();
      else if (dest !== 'ahead') dirty = true;
    }
  }
  if (dirty && !sliding) { dirty = false; render(t); }
  if (!sliding && !anim && !zoomTo && !drag) maybeAhead();
  if (anim || zoomTo || (job && !sliding) || drag || dirty || (WORLD && cityFade < 1)) loop(); else lastT = 0;
}
let viewT = 0;
function scheduleView() {
  if (viewT) return;
  viewT = requestAnimationFrame(() => { viewT = 0; sendView(); });
}
function draw() { dirty = true; loop(); scheduleView(); }
/** While the map sits still, draw the next zoom in so a pinch finds it already sharp. */
function maybeAhead() {
  if (view === '2d' || job || preview || drag || anim || zoomTo || !WORLD) return;
  if (!cache.ok || cache.q !== 'full' || cache.v !== worldVer || cache.d !== dpr) return;
  if (cam.dist <= MIN_D * 4) return;
  const target = Math.max(MIN_D, cam.dist * 0.36);
  if (ahead.ok && ahead.v === worldVer && ahead.d === dpr && ahead.P && Math.abs(ahead.P.dist - target) < target * 0.12 && Math.hypot(ahead.P.x - cam.x, ahead.P.y - cam.y) < cam.dist * 0.2 && Math.abs(ahead.P.yaw - cam.yaw) < 0.05) return;
  startJob('full', { dist: target, dest: 'ahead' });
  loop();
}

/* ---------- filters ---------- */
const state = { cats: new Set(MAP_CATS), region: '', q: '', hideFound: false, showChallenges: true };
const challengeOn = (p) => state.showChallenges && (!state.region || p.region === state.region) &&
  (!state.q || hay(p).includes(state.q));
const shown = (p) => p.layer === 'challenge' ? challengeOn(p) : visible(p);
let shareCam = false, hashWrite = false, pendingDest = null;
const visible = (p) => state.cats.has(p.cat) && (!state.region || p.region === state.region) &&
  (!state.q || hay(p).includes(state.q)) &&
  (!state.hideFound || !found.has(p.id));

/* ---------- render ---------- */
let selected = null, hover = null, hitList = [];
/** Adds polygons near the view to the current path; which: 'all', 'outer' (coast) or 'holes' (lakes,
 * rivers, canals). True if any was added. Rings come wound one way and holes the other (see the
 * importer), so a nonzero fill cuts the holes out and overlapping shapes simply join. */
function addPolys(list, thin = 1, which = 'all') {
  let any = false;
  for (const poly of list) {
    if (!nearView(poly[0])) continue;
    for (let i = which === 'holes' ? 1 : 0, n = which === 'outer' ? 1 : poly.length; i < n; i++) if (line(poly[i], 0, true, thin)) any = true;
  }
  return any;
}
function fillPolys(list, color, a, thin = 1) {
  if (a <= 0.01) return;
  ctx.beginPath();
  if (addPolys(list, thin)) { ctx.globalAlpha = a; ctx.fillStyle = color; ctx.fill('nonzero'); ctx.globalAlpha = 1; }
}
// Coast, road and stem lights. 0.75 is a softer neon (about a quarter less glow) without a new palette.
const NEON = 0.75;
function glow(color, widths) {
  for (const [w, a] of widths) { const aa = a * NEON; if (aa < 0.012) continue; ctx.globalAlpha = aa; ctx.lineWidth = w; ctx.strokeStyle = color; ctx.stroke(); }
  ctx.globalAlpha = 1;
}
// thin: skip a point closer than this (squared, in px) to the last one drawn. Water, parks, streets and
// the shore use it: zoomed out, many of their points fall on the same pixel. Buildings keep every corner.
function line(pts, z = 0, close = false, thin = 0) {
  const P = pj(), n = pts.length >> 1, zs = z * P.sp, zc = z * P.cp, m = n + (close ? 1 : 0);
  let pen = false, any = false, lx = 0, ly = 0;
  for (let i = 0; i < m; i++) {
    const k = i < n ? i : 0, dx = pts[2 * k] - P.x, dy = pts[2 * k + 1] - P.y;
    const xr = dx * P.c - dy * P.s, yr = dx * P.s + dy * P.c, depth = P.dist + yr * P.sp - zc;
    if (depth < P.near) { pen = false; continue; }
    const f = P.f / depth, sx = P.cx + xr * f, sy = P.cy - (yr * P.cp + zs) * f;
    if (pen) { if (thin && i < m - 1 && (sx - lx) * (sx - lx) + (sy - ly) * (sy - ly) < thin) continue; ctx.lineTo(sx, sy); }
    else { ctx.moveTo(sx, sy); pen = true; }
    lx = sx; ly = sy; any = true;
  }
  return any;
}
const clamp01 = (v) => Math.max(0, Math.min(1, v));
// Pin pictures, per category, drawn once and stamped: a head (a diamond of radius 8 with a halo of 17.6)
// in a 40 x 40 box, the same head hollow (for a pin whose spot is only approximate), a beam strip 16 wide
// (outer glow 12, middle 6, core 1.3) and the ground dot that marks the exact spot (a bone ring around
// the category colour, 12 x 12). Remade if the pixel ratio changes.
let pinSpr = null, pinSprDpr = 0;
function releaseCanvas(cv) {
  if (cv && (cv.width || cv.height)) { cv.width = 0; cv.height = 0; }
}
function releasePins() {
  if (!pinSpr) return;
  for (const s of Object.values(pinSpr)) {
    if (!s) continue;
    if (s.width != null) releaseCanvas(s);
    else { releaseCanvas(s.head); releaseCanvas(s.hollow); releaseCanvas(s.beam); releaseCanvas(s.dot); }
  }
  pinSpr = null;
}
function canvasHasPaint(cv) {
  if (!cv || cv.width < 4 || cv.height < 4) return false;
  try {
    const p = cv.getContext('2d').getImageData(Math.floor(cv.width / 2), Math.floor(cv.height / 2), 1, 1).data;
    return p[3] > 0 || p[0] + p[1] + p[2] > 0;
  } catch (e) { return false; }
}
function pinSprites() {
  if (pinSpr && pinSprDpr === dpr && canvasHasPaint(pinSpr.tick)) return pinSpr;
  releasePins();
  pinSpr = {}; pinSprDpr = dpr;
  const cv = (w, hh) => { const c = document.createElement('canvas'); c.width = Math.ceil(w * dpr); c.height = Math.ceil(hh * dpr); const c2 = c.getContext('2d'); c2.scale(dpr, dpr); return [c, c2]; };
  const diamond = (c2, r) => { c2.beginPath(); c2.moveTo(20, 20 - r); c2.lineTo(20 + r, 20); c2.lineTo(20, 20 + r); c2.lineTo(20 - r, 20); c2.closePath(); };
  for (const [id, c] of Object.entries(CATS)) {
    const [head, h2] = cv(40, 40); h2.fillStyle = c.color;
    // Two halo rings and a bright core, drawn once per category. No blur on the live frame.
    // Challenge pins are circles. Every other category stays a diamond.
    const mark = (g, r, fill) => { g.beginPath(); if (id === 'challenge') g.arc(20, 20, r, 0, Math.PI * 2); else diamond(g, r); if (fill) g.fill(); else g.stroke(); };
    h2.globalAlpha = 0.09; h2.beginPath(); h2.arc(20, 20, 19.2, 0, Math.PI * 2); h2.fill();
    h2.globalAlpha = 0.19; h2.beginPath(); h2.arc(20, 20, 12.4, 0, Math.PI * 2); h2.fill();
    h2.globalAlpha = 1; mark(h2, 8, true);
    h2.fillStyle = '#fff6ee'; h2.globalAlpha = 0.92; mark(h2, 3.1, true);
    const [hollow, o2] = cv(40, 40); o2.fillStyle = c.color; o2.strokeStyle = c.color;
    o2.globalAlpha = 0.08; o2.beginPath(); o2.arc(20, 20, 19.2, 0, Math.PI * 2); o2.fill();
    o2.globalAlpha = 0.16; o2.beginPath(); o2.arc(20, 20, 12.4, 0, Math.PI * 2); o2.fill();
    o2.globalAlpha = 1; o2.lineWidth = 2.2; mark(o2, 7, false);
    o2.strokeStyle = '#fff6ee'; o2.globalAlpha = 0.85; o2.lineWidth = 1.3; mark(o2, 3.1, false);
    const [beam, b2] = cv(16, 4); b2.fillStyle = c.color;
    for (const [w, a] of [[14, 0.09], [7, 0.21], [1.6, 0.95]]) { b2.globalAlpha = a; b2.fillRect(8 - w / 2, 0, w, 4); }
    const [dot, d2] = cv(12, 12);
    d2.fillStyle = 'rgba(11,10,12,0.85)'; d2.beginPath(); d2.arc(6, 6, 5.6, 0, Math.PI * 2); d2.fill();
    d2.fillStyle = '#fff3e4'; d2.beginPath(); d2.arc(6, 6, 4.4, 0, Math.PI * 2); d2.fill();
    d2.fillStyle = c.color; d2.beginPath(); d2.arc(6, 6, 2.8, 0, Math.PI * 2); d2.fill();
    pinSpr[id] = { head, hollow, beam, dot };
  }
  // One tick for every found pin. Stamped, so a collected spot costs the same as any other.
  const [tick, t2] = cv(16, 16);
  t2.fillStyle = '#4dff88'; t2.beginPath(); t2.arc(8, 8, 7, 0, Math.PI * 2); t2.fill();
  t2.strokeStyle = '#0b0a0c'; t2.lineWidth = 1.2; t2.stroke();
  t2.strokeStyle = '#fff6ee'; t2.lineWidth = 1.8; t2.lineCap = 'round'; t2.lineJoin = 'round';
  t2.beginPath(); t2.moveTo(4.3, 8.3); t2.lineTo(7, 11); t2.lineTo(11.7, 5.1); t2.stroke();
  pinSpr.tick = tick;
  return pinSpr;
}
const RING = Array.from({ length: 29 }, (_, i) => [Math.cos(i / 28 * Math.PI * 2), Math.sin(i / 28 * Math.PI * 2)]);
/** Adds a pin's certainty ring to the current path (a new sub-path after any gap behind the camera). */
// km: next to a named landmark ~130 m, a town or district ~600 m, a region ~3 km. An exact pin has none.
const ringRad = (p) => p.precision === 'region' ? 3 : p.precision === 'area' ? 0.6 : p.precision === 'near' ? 0.13 : 0;
/** A ring is only worth drawing when it reads on screen: a few px across, and not wider than the view
 * (a 22 km ring seen from street level is just a curve far off screen, and costly to stroke). */
const ringFits = (p, base) => { const r = ringRad(p) * pj().f / base[2]; return r >= 4 && r <= Math.max(cw, ch) * 0.7; };
function pinRing(p) {
  const rad = ringRad(p);
  let pen = false, any = false;
  for (const [c, sn] of RING) { const q = proj(p.w[0] + c * rad, p.w[1] + sn * rad); if (!q) { pen = false; continue; } if (pen) ctx.lineTo(q[0], q[1]); else { ctx.moveTo(q[0], q[1]); pen = true; } any = true; }
  return any;
}
// How far from the point the camera looks at anything can show: wider when tilted towards the horizon.
let VR2 = 0;
let viewPlanes = [];
function setViewRadius() {
  const P = pj(), radius = cam.dist * (1.5 + 7 * P.sp * P.sp);
  VR2 = radius * radius;
  const v = PJ_OVR ? VIEW : { x0: 0, y0: 0, x1: cw, y1: ch };
  const plane = (across, along, depth) => [
    across * P.c + along * P.s, -across * P.s + along * P.c, depth * P.dist
  ];
  const left = P.cx - v.x0 + 12, right = v.x1 - P.cx + 12;
  const top = P.cy - v.y0 + 12, bottom = v.y1 - P.cy + 12;
  viewPlanes = [
    plane(P.f, left * P.sp, left), plane(-P.f, right * P.sp, right),
    plane(0, top * P.sp - P.f * P.cp, top), plane(0, bottom * P.sp + P.f * P.cp, bottom)
  ];
}
/** Cheap test from a line's bounding box: could any of it be in view? */
function nearView(pts) {
  const b = pts.bb; if (!b) return true;
  const dx = Math.max(b[0] - cam.x, 0, cam.x - b[2]), dy = Math.max(b[1] - cam.y, 0, cam.y - b[3]);
  if (dx * dx + dy * dy >= VR2) return false;
  // Cull whole features against the screen edges before projecting individual vertices.
  // A ground rectangle outside any one of these linear planes is entirely invisible.
  return !viewPlanes.some(([a, c, k]) =>
    a * ((a >= 0 ? b[2] : b[0]) - cam.x) + c * ((c >= 0 ? b[3] : b[1]) - cam.y) + k < 0);

}
function strokeLines(list, color, w, a, test = true, soft = 0) {
  if (a <= 0.01) return; ctx.beginPath(); let any = false;
  for (const pts of list) { if (test && !nearView(pts)) continue; if (line(pts, 0, false, 1)) any = true; }
  if (any) {
    ctx.strokeStyle = color;
    // A wide faint stroke under a thin bright one. Same path, so the extra pass does not re-project.
    if (soft > w) { ctx.globalAlpha = a * 0.4; ctx.lineWidth = soft; ctx.stroke(); }
    ctx.globalAlpha = a; ctx.lineWidth = w; ctx.stroke(); ctx.globalAlpha = 1;
  }
}
// Highways: the whole state, cheap, drawn live on every frame so they stay sharp while the map moves.
function drawRoadsLive() {
  if (!WORLD) return;
  const d = cam.dist, A = cityFade, zk = Math.min(3, Math.max(0.7, 2.4 / d));
  ctx.lineJoin = 'bevel'; ctx.lineCap = 'butt'; ctx.globalCompositeOperation = 'lighter';
  ctx.beginPath(); let anyH = false; for (const pts of WORLD.hw) { if (!nearView(pts)) continue; if (line(pts, 0, false, 1)) anyH = true; }
  if (anyH) glow('#ffb547', [[Math.max(5, zk * 6), 0.07 * A], [Math.max(1.25, zk * 1.35), 0.92 * A]]);
  ctx.globalAlpha = 1; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
}
// The detailed map, drawn into the hidden picture as separate steps (one layer or a few dozen shapes
// each), so a frame never has to carry all of it: shallow water, beaches, parks, built-up ground,
// runways, rails, main roads, streets and lanes. The current path carries over between steps: only the
// job draws on that canvas.
function worldSteps(S, later) {
  const d = cam.dist, zk = Math.min(3, Math.max(0.7, 2.4 / d));
  const setup = (op) => { setViewRadius(); ctx.lineJoin = 'bevel'; ctx.lineCap = 'butt'; ctx.globalCompositeOperation = op; };
  // a few dozen polygons per step: one path holding every shape forces the browser to tessellate
  // distant and overlapping shapes together
  const fills = (list, color, a) => {
    if (a <= 0.01) return;
    for (let i = 0; i < list.length; i += 30) S.push(heavy(2, () => { setup('source-over'); fillPolys(list.slice(i, i + 30), color, a, 2); }));
  };
  fills(WORLD.shallow, '#0f3a44', 0.55);
  fills(WORLD.sand, '#e8c98a', 0.13);
  fills(WORLD.park, '#4dff88', 0.09);
  fills(WORLD.urban, '#fff3e4', 0.045);
  fills(WORLD.paved, '#fff3e4', 0.12);
  // The street surfaces traced from the in-game map (every street, car park aisle and cul-de-sac),
  // as asphalt; the open data's centre lines glow on top of them further down.
  const surf = WORLD.road.length > 0;
  if (surf) fills(WORLD.road, ROAD, clamp01((7 - d) / 2.5));
  // Close in, roads get their real width (an asphalt band under the light centre line), so the street
  // grid reads like a street map; further out they stay hairlines. With the traced street surfaces only
  // the highways need it (the in-game map draws them in another colour, so they are not in the trace).
  const ppu = pj().f / d * 0.032;   // pixels per map unit (32 m) at the centre of the view
  for (const [list, metres] of surf ? [[WORLD.hw, 28]] : [[WORLD.minor, 8], [WORLD.st, 12], [WORLD.main, 18], [WORLD.hw, 28]]) {
    const w = metres / 32 * ppu; if (w < 2.2) continue;
    for (let i = 0; i < list.length; i += 1300) {
      const part = list.slice(i, i + 1300);
      S.push(heavy(2, () => { setup('source-over'); ctx.lineJoin = 'round'; ctx.lineCap = 'round'; strokeLines(part, ROAD, w, clamp01((w - 2.2) / 3)); }));
    }
  }
  // The coast glow is thousands of corners, three times over. It goes after the buildings (see
  // runJob) so a zoomed-in picture shows blocks and streets before that pass finishes.
  const coast = later || S;
  if (d < COAST_FAR) {
    let any = false, anyH = false;
    coast.push(heavy(2, () => { setup('lighter'); ctx.beginPath(); any = addPolys(WORLD.land, 1, 'outer'); }));
    for (const [w, a] of [[8, 0.055], [3.6, 0.16], [1.45, 0.95]]) coast.push(heavy(2, () => { if (any) { setup('lighter'); glow('#ff2e7e', [[w, a]]); } }));
    coast.push(heavy(2, () => { setup('lighter'); ctx.beginPath(); anyH = addPolys(WORLD.land, 1, 'holes'); if (anyH) glow('#19e3d0', [[4.5, 0.07]]); }));
    coast.push(heavy(2, () => { if (anyH) { setup('lighter'); glow('#19e3d0', [[1.25, 0.62]]); } }));
  }
  S.push(() => { setup('lighter'); strokeLines(WORLD.rail, '#19e3d0', Math.max(0.8, zk * 0.6), 0.3 * clamp01((16 - d) / 8)); });
  S.push(heavy(2, () => { setup('lighter'); const w = Math.max(1.05, zk * 1.05); strokeLines(WORLD.main, '#fff3e4', w, 0.5 * clamp01((24 - d) / 10), true, Math.max(3.2, w * 3)); }));
  S.push(heavy(2, () => { setup('lighter'); const w = Math.max(0.85, zk * 0.75); strokeLines(WORLD.st, '#fff3e4', w, 0.34 * clamp01((12 - d) / 6), true, Math.max(2.4, w * 2.8)); }));
  const minor = WORLD.minor;
  for (let i = 0; i < minor.length; i += 1300) S.push(heavy(2, () => { setup('lighter'); const w = Math.max(0.7, zk * 0.5); strokeLines(minor.slice(i, i + 1300), '#fff3e4', w, 0.22 * clamp01((6 - d) / 3), true, Math.max(1.8, w * 2.6)); }));
  S.push(() => { ctx.globalAlpha = 1; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.globalCompositeOperation = 'source-over'; });
}

/* ---------- city cache ---------- */
// The dense part of the map (water, parks, the streets and about 6,000 buildings) is a
// picture in a canvas of its own. While the map moves, that picture is laid onto the new view in thin
// horizontal bands (within a band the ground plane is close to a flat, affine stretch), which costs a
// few image copies instead of redrawing the city. A fresh picture is drawn in a second, hidden canvas a
// few milliseconds per frame, so no single frame carries the whole city; when it is done the two swap.
// Pins, names, highways and the coast stay live and exact.
// A new picture fades in over the last one (FADE ms) instead of replacing it in one frame, and each
// picture's spare margin fades to nothing at its outer edge, so zooming out shows the city thinning
// at the edges instead of a hard-edged slab.
const mk = () => { const cv = document.createElement('canvas'); return { cv, c2: cv.getContext('2d') }; };
let front = mk(), back = mk(), prev = mk(), aheadBuf = mk(), job = null;
const FADE = 220, MARGIN = 0.12;
/** Marks a step as costly to paint (a frame takes at most three units). */
const heavy = (w, fn) => Object.assign(fn, { w });
const cache = { P: null, M: [0, 0], q: '', ok: false, d: 0, w: 0, h: 0, v: 0 };   // v: the world areas it was drawn with
const old = { P: null, M: [0, 0], q: '', ok: false, d: 0, w: 0, h: 0, t: 0 };   // the picture fading out
// A second picture, drawn while nothing is moving, at a closer zoom. Pinching in can use it
// straight away instead of stretching the current one until a new picture finishes.
const ahead = { P: null, M: [0, 0], q: '', ok: false, d: 0, w: 0, h: 0, v: 0 };
let VIEW = { x0: 0, y0: 0, x1: 0, y1: 0 };
const cityDetailOn = () => !!WORLD;
// Closer than this (km) the detailed coast is drawn in the picture; further out the light outline glows live.
const COAST_FAR = 14;
/** Starts a fresh city picture for the current camera ('full' at rest, 'live' = quicker, while moving).
 *  override.dest 'ahead' draws a closer zoom into its own canvas and does not replace the one on screen. */
function startJob(q, override) {
  const dest = (override && override.dest) || 'main';
  const mx = Math.round(cw * MARGIN), my = Math.round(ch * MARGIN), W = cw + 2 * mx, H = ch + 2 * my;
  const pw = Math.round(W * dpr), ph = Math.round(H * dpr);
  let B = dest === 'ahead' ? aheadBuf : back;
  if (!B || !B.c2) { B = mk(); if (dest === 'ahead') aheadBuf = B; else back = B; }
  if (B.cv.width !== pw || B.cv.height !== ph) { B.cv.width = pw; B.cv.height = ph; }
  B.c2.setTransform(1, 0, 0, 1, 0, 0); B.c2.clearRect(0, 0, pw, ph);
  B.c2.setTransform(dpr, 0, 0, dpr, mx * dpr, my * dpr);
  B.c2.lineJoin = 'round'; B.c2.lineCap = 'round';
  // While the wheel eases toward a known zoom, the quick picture is drawn for where the camera is going,
  // so it still fits when it is finished a few hundred milliseconds later.
  let jc = { x: cam.x, y: cam.y, dist: cam.dist, yaw: cam.yaw, pitch: cam.pitch }, P = { ...pj() };
  if (override && override.dist) {
    jc = { ...jc, dist: override.dist };
    const save = { x: cam.x, y: cam.y, dist: cam.dist, yaw: cam.yaw, pitch: cam.pitch };
    Object.assign(cam, jc); PJ.x = NaN; P = { ...pj() }; Object.assign(cam, save); PJ.x = NaN;
  } else if (q === 'live' && zoomTo && !preview) {
    zoomAt(zoomTo.at, zoomTo.dist / cam.dist);
    const tc = { x: cam.x, y: cam.y, dist: cam.dist, yaw: cam.yaw, pitch: cam.pitch }, tP = { ...pj() };
    Object.assign(cam, jc); jc = tc; P = tP;
  }
  job = { B, cam: jc, P, q, dest, M: [mx, my], v: worldVer,
    view: { x0: -mx, y0: -my, x1: cw + mx, y1: ch + my }, steps: null, i: 0, d: dpr, w: cw, h: ch, snap: false };
}
/** Draws the next steps of the hidden picture for up to `ms` milliseconds; true when it is finished. */
function runJob(ms) {
  const J = job, t = performance.now(), save = { x: cam.x, y: cam.y, dist: cam.dist, yaw: cam.yaw, pitch: cam.pitch }, main = ctx, view = VIEW;
  Object.assign(cam, J.cam); PJ_OVR = J.P; ctx = J.B.c2; VIEW = J.view; EXH = hk();
  try {
    if (!J.steps) {
      J.steps = [];
      const later = [];
      setViewRadius();
      worldSteps(J.steps, later);
      planBuildings(J);
      if (later.length) J.steps.push(...later);
    }
    let u = 0;
    while (J.i < J.steps.length) {
      const w = J.steps[J.i].w || 1;
      if (u && u + w > 3) break;
      J.steps[J.i++](); u += w;
      if (performance.now() - t > ms) break;
    }
  } finally { Object.assign(cam, save); PJ_OVR = null; ctx = main; VIEW = view; }
  if (J.i < J.steps.length) return false;
  feather(J);
  // for speed checks (Lighthouse user timings): the first finished map picture, and the first with buildings in it
  if (!performance.getEntriesByName('map-picture').length) try { performance.mark('map-picture'); } catch (e) { /* old browser */ }
  if (J.nb && !performance.getEntriesByName('map-buildings').length) try { performance.mark('map-buildings'); } catch (e) { /* old browser */ }
  if (J.dest === 'ahead') {
    Object.assign(ahead, { P: J.P, M: J.M, q: 'full', ok: true, d: J.d, w: J.w, h: J.h, v: J.v });
    try { performance.mark('map-ahead'); } catch (e) { /* old browser */ }
    job = null;
    return true;
  }
  // finished: the new picture goes on show and fades in over the last one, which is kept until then
  const spare = prev && prev.c2 ? prev : mk(); prev = front; front = J.B; back = spare;
  Object.assign(old, cache, { t: performance.now() });
  Object.assign(cache, { P: J.P, M: J.M, q: J.q, ok: true, d: J.d, w: J.w, h: J.h, v: J.v });
  job = null;
  return true;
}
/** The spare margin around a picture fades out toward its outer edge (only seen while zooming out). */
function feather(J) {
  const c = J.B.c2, [mx, my] = J.M, w = J.w, h = J.h;
  const g = (x0, y0, x1, y1) => { const gr = c.createLinearGradient(x0, y0, x1, y1); gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); return gr; };
  c.save(); c.globalCompositeOperation = 'destination-out'; c.globalAlpha = 1;
  c.fillStyle = g(-mx, 0, 0, 0); c.fillRect(-mx, -my, mx, h + 2 * my);
  c.fillStyle = g(w + mx, 0, w, 0); c.fillRect(w, -my, mx, h + 2 * my);
  c.fillStyle = g(0, -my, 0, 0); c.fillRect(0, -my, w, my);
  c.fillStyle = g(0, h + my, 0, h); c.fillRect(0, h, w, my);
  c.restore();
}
// A picture drawn at a higher pixel ratio still fits a low-resolution frame (the turn animation).
const picOk = (C) => C.ok && C.w === cw && C.h === ch && (C.d === dpr || (dpr === 1 && C.d > 0));
function blitPic(cv, C, a) {
  if (!cv || !cv.width || !cv.height) return;
  const [mx, my] = C.M;
  ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = a;
  ctx.drawImage(cv, -mx, -my, C.w + 2 * mx, C.h + 2 * my);
  ctx.globalAlpha = 1;
}
/** The closer picture, when the camera has zoomed in toward it and it still covers this view. */
function closerPic() {
  if (!ahead.ok || !ahead.P || ahead.v !== worldVer || ahead.w !== cw || ahead.h !== ch) return null;
  if (!(ahead.d === dpr || (dpr === 1 && ahead.d > 0))) return null;
  const z = ahead.P.dist / cam.dist;
  const mainZ = cache.P ? cache.P.dist / cam.dist : Infinity;
  const shift = Math.hypot(ahead.P.x - cam.x, ahead.P.y - cam.y);
  // Drawn at about a third of the distance, so a pinch of two to four times lands on it.
  // Past 1.8 it is soft enough that it is no longer worth preferring.
  if (z > 1.8 || z < 0.48 || z >= mainZ - 0.05) return null;
  // A pinch keeps the spot under the fingers still, so the camera centre moves. The closer
  // picture still covers that as long as the centre has not travelled off its margin.
  if (shift > cam.dist * 1.25) return null;
  if (Math.abs(ahead.P.pitch - cam.pitch) > 0.25 || Math.abs(ahead.P.yaw - cam.yaw) > 0.6) return null;
  return { cv: aheadBuf.cv, C: ahead };
}
/** The current city picture, plus the last one while it fades out. */
function drawPics(now) {
  if (cache.ok && !canvasHasPaint(front.cv)) { cache.ok = false; ahead.ok = false; old.ok = false; old.t = 0; }
  const k = old.t ? clamp01((now - old.t) / FADE) : 1;
  if (k < 1 && picOk(old)) { const a = cityFade * Math.min(1, 2 * (1 - k)); if (sameCam(old.P)) blitPic(prev.cv, old, a); else warpPic(prev.cv, old, a); }
  else old.t = 0;
  const near = closerPic();
  const cv = near ? near.cv : front.cv, C = near ? near.C : cache;
  if (!picOk(C)) return false;
  if (sameCam(C.P)) blitPic(cv, C, cityFade * k); else warpPic(cv, C, cityFade * k);
  return k < 1;
}
/** Puts the half-drawn city on screen so blocks show before the coast glow finishes.
 *  One canvas, reused: a new full-screen canvas on every zoom is what filled the phone until the map went black. */
let partialCv = null;
function presentPartial(J) {
  if (preview || drag || J.dest === 'ahead') return;
  if (!partialCv) partialCv = document.createElement('canvas');
  if (partialCv.width !== J.B.cv.width || partialCv.height !== J.B.cv.height) {
    partialCv.width = J.B.cv.width; partialCv.height = J.B.cv.height;
  }
  partialCv.getContext('2d').drawImage(J.B.cv, 0, 0);
  if (front.cv !== partialCv) { prev = front; front = { cv: partialCv, c2: null }; }
  Object.assign(old, cache, { t: performance.now() });
  Object.assign(cache, { P: J.P, M: J.M, q: 'live', ok: true, d: J.d, w: J.w, h: J.h, v: J.v });
  dirty = true;
}
/** Ground point → screen, through a saved camera (the one the cache was drawn with). */
function projP(P, x, y) {
  const dx = x - P.x, dy = y - P.y, xr = dx * P.c - dy * P.s, yr = dx * P.s + dy * P.c, depth = P.dist + yr * P.sp;
  if (depth < P.near) return null;
  const f = P.f / depth;
  return [P.cx + xr * f, P.cy - yr * P.cp * f];
}
const sameCam = (A) => A.x === cam.x && A.y === cam.y && A.dist === cam.dist && A.yaw === cam.yaw && A.pitch === cam.pitch && A.fv === freeVer;
// Zooming in stretches the cached picture. Past STRETCH_IN it is already soft, so a crisp picture
// starts immediately instead of riding a blurry slab out to 2x. BLUR_AT is where that slab fades.
const STRETCH_IN = 1.28, BLUR_AT = 1.35, BLUR_GONE = 3.4;
/** Is the cached picture still close enough to lay onto the current view? */
function cacheFits() {
  const P0 = cache.P, P1 = pj(), zoom = P0.dist / P1.dist;
  if (zoom > STRETCH_IN || zoom < 0.8 || Math.abs(P0.pitch - P1.pitch) > 0.2) return false;
  const [mx, my] = cache.M;
  for (const [sx, sy] of [[0, ch], [cw, ch], [cw / 2, ch * 0.6]]) {
    const g = unproj(sx, sy); if (!g) return false;
    const q = projP(P0, g[0], g[1]); if (!q) return false;
    if (q[0] < -mx - 40 || q[0] > cw + mx + 40 || q[1] < -my - 40 || q[1] > ch + my + 40) return false;
  }
  return true;
}
/** Lays a cached city picture onto the current view, band by band from the horizon down. */
function warpPic(cv, C, alpha) {
  if (!cv || !cv.width || !cv.height) return;
  const P1 = pj(), P0 = C.P, [mx, my] = C.M, W = C.w + 2 * mx, H = C.h + 2 * my;
  const zoom = P0.dist / P1.dist;
  // Stretched past BLUR_AT, a picture drawn from further out turns to blurred blocks: it fades out
  // straight away, and the fresh picture (started at STRETCH_IN) fades in when it is ready.
  if (zoom > BLUR_AT) alpha *= clamp01((BLUR_GONE - zoom) / (BLUR_GONE - BLUR_AT));
  if (zoom > 6 || zoom < 0.2 || alpha <= 0.01) return;
  let top = 0;
  if (P1.sp > 0.02) top = Math.max(0, P1.cy - ((P1.cp - 0.04) / P1.sp) * P1.f);   // no ground above the horizon
  if (top >= ch - 1) return;
  // more, thinner bands when the picture is stretched far: each band is a flat (affine) stretch, and
  // the further from the camera it was drawn, the more its edges show as seams
  const K = Math.abs(Math.log(zoom)) > 0.3 ? 26 : 14;
  ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = alpha;
  let ya = Math.floor(top * dpr) / dpr;
  for (let k = 1; k <= K; k++) {
    const yb = k === K ? ch : Math.round((top + (ch - top) * Math.pow(k / K, 1.7)) * dpr) / dpr;
    if (yb <= ya) continue;
    const y0 = ya; ya = yb;
    const g0 = unproj(0, y0), g1 = unproj(cw, y0), g2 = unproj(0, yb);
    if (!g0 || !g1 || !g2) continue;
    const a = projP(P0, g0[0], g0[1]), b = projP(P0, g1[0], g1[1]), c = projP(P0, g2[0], g2[1]);
    if (!a || !b || !c) continue;
    // the affine map that takes cached points a, b, c to screen points (0, y0), (cw, y0), (0, yb)
    const du1 = b[0] - a[0], dv1 = b[1] - a[1], du2 = c[0] - a[0], dv2 = c[1] - a[1], D = du1 * dv2 - du2 * dv1;
    if (Math.abs(D) < 1e-9) continue;
    const A = (cw * dv2) / D, C = (-cw * du2) / D, B = (-(yb - y0) * dv1) / D, Dd = ((yb - y0) * du1) / D;
    const E = -A * a[0] - C * a[1], F = y0 - B * a[0] - Dd * a[1];
    ctx.save();
    ctx.beginPath(); ctx.rect(0, y0, cw, yb - y0); ctx.clip();
    ctx.setTransform(dpr * A, dpr * B, dpr * C, dpr * Dd, dpr * E, dpr * F);
    ctx.drawImage(cv, -mx, -my, W, H);
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}
// Buildings: extruded blocks, far to near, lit from one side; towers glow at the roof line.
// A building smaller than a pixel is skipped, small ones are flat roofs drawn in batches per colour,
// and only the nearest ones (FULL_BUDGET) get lit walls. Each batch is one step of the hidden picture.
const LIGHT = [Math.cos(0.9), Math.sin(0.9)];
const EDGE = ['#19e3d0', '#ff2e7e', '#ffb547'];
// Wall shades: the light falling on a wall, in eight steps from its dark side to its lit side. Roofs
// catch the most light (sky glow), so a block reads as a solid: bright top, a lit side, a dark side.
const SHADE = Array.from({ length: 8 }, (_, i) => { const lit = i / 7; return `rgb(${Math.round(20 + 74 * lit)},${Math.round(13 + 47 * lit)},${Math.round(36 + 86 * lit)})`; });
const ROOF = '#6a5288', ROOF_SMALL = '#4b3b66', BASE_SMALL = '#0d0816', SHADOW = 'rgba(4,0,12,0.5)';
const ROAD = '#33284a';   // asphalt, a step lighter than the land
// Shadows fall away from the light, half as long as the block is tall (in the drawn, exaggerated height).
const SH = [-LIGHT[0] * 0.5, -LIGHT[1] * 0.5];
// Window rows: a faint lit line along each floor of a tall wall, warm or cool by the block's class.
const WIN = ['rgba(255,214,150,', 'rgba(140,240,255,', 'rgba(255,150,200,'];
const FULL_BUDGET = 2600;
// While the map is moving, keep far more lit walls than the old 600 cap. The gap between 600 and
// 2,600 is what made blocks vanish and then pop back when the camera settled.
const MOVE_WALLS = 1600;
// Height scale: a little taller than life in 3D, so blocks read from above; nothing in 2D (flat footprints).
const hk = () => 1.5 * clamp01((cam.pitch - 0.1) / 0.5);
let EXH = 1.5;
let BX = new Float32Array(64), BY = new Float32Array(64), RX = new Float32Array(64), RY = new Float32Array(64);
/** Footprint plus the rise of the walls, so a tower just off the edge of the view is not dropped. */
function bldNear(b) {
  const box = b.pts && b.pts.bb;
  if (!box) return true;
  const pad = b.h * 1.6 + 0.04;
  return nearView({ bb: [box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad] });
}
function planBuildings(J) {
  if (!WORLD || cam.dist > 7) return;
  const fade = clamp01((7 - cam.dist) / 2.5), live = J.q === 'live';
  if (fade < 0.02) return;
  // The moving picture used to skip anything under 1.3 px and then the rest picture drew it. That
  // gap is what made blocks pop. Keep the cutoff close to the rest picture.
  const minR = live ? 0.75 : 0.6, big = [], small = [[], [], []], tiny = [[], [], []], S = J.steps, all = WORLD.bld;
  // A few hundred buildings per step, and a box test before any projection, so one frame stays short
  // even when every area file has arrived and the second picture draws the city.
  const sortN = 400;
  for (let i0 = 0; i0 < all.length; i0 += sortN) S.push(() => {
    setViewRadius();
    const P = pj();
    for (let i = i0, i1 = Math.min(all.length, i0 + sortN); i < i1; i++) {
      const b = all[i];
      if (!bldNear(b)) continue;
      const dx = b.cx - P.x, dy = b.cy - P.y;
      const xr = dx * P.c - dy * P.s, yr = dx * P.s + dy * P.c, depth = P.dist + yr * P.sp;
      if (depth < P.near * 2) continue;
      const f = P.f / depth, x = P.cx + xr * f, y = P.cy - yr * P.cp * f, rp = b.r * f, hp = b.h * EXH * f;
      if (x + rp < VIEW.x0 - 8 || x - rp > VIEW.x1 + 8 || y + rp < VIEW.y0 - 8 || y - rp - hp > VIEW.y1 + 8) continue;
      if (rp < minR && hp < minR * 3) continue;
      if (rp < 1.3 && hp < 3) tiny[b.cls].push(b);
      else if (rp < 2.2 && hp < 5) small[b.cls].push(b); else { b.dep = depth; big.push(b); }
    }
  });
  // then queue the drawing: tiny, small, and the nearest with walls, far to near
  S.push(() => {
    big.sort((a, b) => a.dep - b.dep);
    J.nb = big.length + tiny[0].length + tiny[1].length + tiny[2].length + small[0].length + small[1].length + small[2].length;
    const lim = live ? MOVE_WALLS : FULL_BUDGET;
    if (big.length > lim) { for (let i = lim; i < big.length; i++) small[big[i].cls].push(big[i]); big.length = lim; }
    // One batch per frame (heavy). A bigger batch is a long task, which is what raised TBT when the
    // area files triggered a second picture.
    // Splice in front of whatever is still queued (the coast glow), so blocks are on screen first.
    const drawSteps = [];
    const chunks = (list, n, fn) => { for (let i = 0; i < list.length; i += n) { const part = list.slice(i, i + n); drawSteps.push(heavy(3, () => fn(part))); } };
    // tiny and far: a dot of the edge colour, one fill per batch (an outline would be wider than the roof).
    // line(..., true) already returns to the first corner; closePath() on a path this big is very slow in Chrome.
    for (let k = 0; k < 3; k++) chunks(tiny[k], 220, (part) => {
      ctx.globalCompositeOperation = 'source-over'; ctx.beginPath();
      for (const b of part) line(b.pts, b.h * EXH, true);
      ctx.globalAlpha = fade * (k ? 0.75 : 0.42); ctx.fillStyle = EDGE[k]; ctx.fill(); ctx.globalAlpha = 1;
    });
    // small: a dark footprint on the ground under a lit roof, so even a small block stands up off the
    // street; one path for the footprints and one for the roofs per batch
    for (let k = 0; k < 3; k++) chunks(small[k], 120, (part) => {
      ctx.globalCompositeOperation = 'source-over'; ctx.lineJoin = 'miter'; ctx.beginPath();
      for (const b of part) line(b.pts, 0, true);
      ctx.globalAlpha = fade * 0.9; ctx.fillStyle = BASE_SMALL; ctx.fill();
      ctx.beginPath();
      for (const b of part) line(b.pts, b.h * EXH, true);
      ctx.globalAlpha = fade; ctx.fillStyle = ROOF_SMALL; ctx.fill();
      // One hairline on the real edge. A wider glow here is bigger than the roof and reads as a second building.
      ctx.strokeStyle = EDGE[k]; ctx.miterLimit = 2;
      ctx.globalAlpha = fade * (k ? 0.9 : 0.7); ctx.lineWidth = 1; ctx.stroke();
      ctx.globalAlpha = 1; ctx.lineJoin = 'round'; ctx.miterLimit = 10;
    });
    // near: lit walls and a roof, far to near, in batches from the far end
    const per = live ? 10 : 16;   // one short step per frame; a bigger batch is a long task on a phone
    for (let e = big.length; e > 0; e -= per) { const part = big.slice(Math.max(0, e - per), e); drawSteps.push(heavy(3, () => drawBlocks(part, fade, live))); }
    if (drawSteps.length && J.dest !== 'ahead' && !J.snap) { J.snap = true; drawSteps.push(() => presentPartial(J)); }
    if (drawSteps.length) J.steps.splice(J.i, 0, ...drawSteps);
  });
}
/** Ground shadows for a batch, one path: per block, the outline around its footprint and the same
 * footprint slid away from the light (a convex hull, so one simple shape each, cheap for the GPU). */
const HX = new Float64Array(256), HY = new Float64Array(256), HI = new Int32Array(256);
function drawShadows(list, fade) {
  const P = pj();
  ctx.beginPath();
  for (const b of list) {
    const n = Math.min(b.n, 120), Q = b.pts, H = b.h * EXH, ox = SH[0] * H, oy = SH[1] * H;
    let m = 0;
    for (let i = 0; i < n; i++) { HX[m] = Q[2 * i]; HY[m++] = Q[2 * i + 1]; HX[m] = Q[2 * i] + ox; HY[m++] = Q[2 * i + 1] + oy; }
    // monotone chain hull over the 2n ground points
    const idx = Array.from({ length: m }, (_, i) => i).sort((p, q) => HX[p] - HX[q] || HY[p] - HY[q]);
    const cr = (o, p, q) => (HX[p] - HX[o]) * (HY[q] - HY[o]) - (HY[p] - HY[o]) * (HX[q] - HX[o]);
    let k = 0;
    for (const i of idx) { while (k >= 2 && cr(HI[k - 2], HI[k - 1], i) <= 0) k--; HI[k++] = i; }
    for (let j = idx.length - 2, t = k + 1; j >= 0; j--) { const i = idx[j]; while (k >= t && cr(HI[k - 2], HI[k - 1], i) <= 0) k--; HI[k++] = i; }
    let first = true;
    for (let j = 0; j < k - 1; j++) {
      const dx = HX[HI[j]] - P.x, dy = HY[HI[j]] - P.y, xr = dx * P.c - dy * P.s, yr = dx * P.s + dy * P.c, depth = P.dist + yr * P.sp;
      if (depth < P.near) { first = true; continue; }
      const f = P.f / depth, sx = P.cx + xr * f, sy = P.cy - yr * P.cp * f;
      if (first) { ctx.moveTo(sx, sy); first = false; } else ctx.lineTo(sx, sy);
    }
  }
  ctx.globalAlpha = fade; ctx.fillStyle = SHADOW; ctx.fill(); ctx.globalAlpha = 1;
}
// a cheap, stable per-building number in [0, 1), so lit windows differ from block to block
const rnd = (b) => { const v = Math.sin(b.cx * 12.9898 + b.cy * 78.233) * 43758.5453; return v - Math.floor(v); };
// The quick picture made while moving leaves out shadows and windows (not seen in motion, and the
// costliest part for the GPU); the full picture at rest has them.
function drawBlocks(list, fade, quick = false) {
  const P = pj();
  if (!quick && EXH > 0.05) drawShadows(list, fade);
  ctx.globalCompositeOperation = 'source-over'; ctx.lineJoin = 'miter';
  for (let bi = list.length - 1; bi >= 0; bi--) {
    const b = list[bi], n = b.n, Q = b.pts, H = b.h * EXH;
    if (BX.length < n) { BX = new Float32Array(n * 2); BY = new Float32Array(n * 2); RX = new Float32Array(n * 2); RY = new Float32Array(n * 2); }
    let ok = true;
    for (let i = 0; i < n; i++) {
      const dx = Q[2 * i] - P.x, dy = Q[2 * i + 1] - P.y, xr = dx * P.c - dy * P.s, yr = dx * P.s + dy * P.c;
      const d0 = P.dist + yr * P.sp, d1 = d0 - H * P.cp;
      if (d0 < P.near || d1 < P.near) { ok = false; break; }
      const f0 = P.f / d0, f1 = P.f / d1, y2 = yr * P.cp;
      BX[i] = P.cx + xr * f0; BY[i] = P.cy - y2 * f0; RX[i] = P.cx + xr * f1; RY[i] = P.cy - (y2 + H * P.sp) * f1;
    }
    if (!ok) continue;
    ctx.globalAlpha = 0.96 * fade;
    for (let i = 0; i < n; i++) {
      const j = i + 1 === n ? 0 : i + 1;
      if ((BX[j] - BX[i]) * (RY[i] - BY[i]) - (BY[j] - BY[i]) * (RX[i] - BX[i]) <= 0) continue;   // wall faces away
      const ex2 = Q[2 * j] - Q[2 * i], ey2 = Q[2 * j + 1] - Q[2 * i + 1], L = Math.hypot(ex2, ey2) || 1;
      const lit = (ey2 / L) * LIGHT[0] - (ex2 / L) * LIGHT[1];
      ctx.beginPath(); ctx.moveTo(BX[i], BY[i]); ctx.lineTo(BX[j], BY[j]); ctx.lineTo(RX[j], RY[j]); ctx.lineTo(RX[i], RY[i]); ctx.closePath();
      ctx.fillStyle = SHADE[Math.round((lit + 1) * 3.5)]; ctx.fill();
      // window rows on a wall that is tall and wide enough on screen: one dashed line per floor
      const wh = Math.min(Math.hypot(RX[i] - BX[i], RY[i] - BY[i]), Math.hypot(RX[j] - BX[j], RY[j] - BY[j]));
      if (!quick && wh > 18 && Math.hypot(BX[j] - BX[i], BY[j] - BY[i]) > 8) {
        const floors = Math.min(Math.round(b.h * 1000 / 3.6), Math.floor(wh / 5), 28);
        if (floors >= 3) {
          const r = rnd(b), on = 0.16 + 0.3 * r + 0.18 * Math.max(0, lit);
          ctx.beginPath();
          for (let k = 1; k < floors; k++) {
            const tt = k / floors;
            ctx.moveTo(BX[i] + (RX[i] - BX[i]) * tt, BY[i] + (RY[i] - BY[i]) * tt);
            ctx.lineTo(BX[j] + (RX[j] - BX[j]) * tt, BY[j] + (RY[j] - BY[j]) * tt);
          }
          ctx.lineWidth = 1;
          ctx.strokeStyle = WIN[b.cls] + (on * fade).toFixed(3) + ')'; ctx.stroke();
          ctx.globalAlpha = 0.96 * fade;
        }
      }
    }
    ctx.beginPath(); ctx.moveTo(RX[0], RY[0]); for (let i = 1; i < n; i++) ctx.lineTo(RX[i], RY[i]); ctx.closePath();
    ctx.globalAlpha = fade; ctx.fillStyle = ROOF; ctx.fill();
    // The outline stays a fraction of the roof, at every zoom, so a fixed pixel glow cannot drift off the footprint.
    let span = 0;
    for (let i = 0; i < n; i++) { const j = i + 1 === n ? 0 : i + 1; span = Math.max(span, Math.hypot(RX[j] - RX[i], RY[j] - RY[i])); }
    const core = Math.max(0.8, Math.min(b.cls ? 1.5 : 1.15, span * 0.045));
    ctx.strokeStyle = EDGE[b.cls]; ctx.miterLimit = 2;
    ctx.globalAlpha = fade * (b.cls ? 1 : 0.8); ctx.lineWidth = core; ctx.stroke();
    ctx.miterLimit = 10;
  }
  ctx.globalAlpha = 1; ctx.lineJoin = 'round';
}
// Region names: drawn after the pins, with a dark outline, so beams never cover them. Each name is
// drawn once per size (glow, outline, gradient) into a small canvas and stamped every frame: a
// blurred glow on live text is one of the slowest things a 2D canvas can do.
const sprites = new Map();
function regionSprite(name, size) {
  const key = name + '|' + size + '|' + dpr;
  let sp = sprites.get(key); if (sp) return sp;
  const font = `400 ${size}px Anton, Impact, sans-serif`;
  ctx.font = font; ctx.textBaseline = 'alphabetic';
  const m = ctx.measureText(name), tw = Math.ceil(m.width);
  const asc = Math.ceil(m.actualBoundingBoxAscent || size * 0.75), desc = Math.ceil(m.actualBoundingBoxDescent || 0);
  const pad = Math.ceil(size * 0.6) + 4, w = tw + pad * 2, hh = asc + desc + pad * 2;
  const cv = document.createElement('canvas'); cv.width = Math.ceil(w * dpr); cv.height = Math.ceil(hh * dpr);
  const c = cv.getContext('2d'); c.scale(dpr, dpr);
  c.font = font; c.textAlign = 'center'; c.textBaseline = 'alphabetic'; c.lineJoin = 'round';
  const bx = w / 2, by = pad + asc;
  c.shadowColor = 'rgba(255,46,126,0.6)'; c.shadowBlur = Math.max(4, size * 0.34);
  c.lineWidth = Math.max(3, size * 0.14); c.strokeStyle = 'rgba(11,10,12,0.92)'; c.strokeText(name, bx, by);
  c.shadowBlur = 0;
  const gr = c.createLinearGradient(bx - tw / 2, 0, bx + tw / 2, 0); gr.addColorStop(0, '#ff2e7e'); gr.addColorStop(1, '#ff8a1f');
  c.fillStyle = gr; c.fillText(name, bx, by);
  sp = { cv, w, h: hh, tw, th: asc + desc };
  if (sprites.size > 80) {
    const k = sprites.keys().next().value;
    const gone = sprites.get(k);
    if (gone && gone.cv) { gone.cv.width = 0; gone.cv.height = 0; }
    sprites.delete(k);
  }
  sprites.set(key, sp);
  return sp;
}
const snap = (v) => Math.round(v * dpr) / dpr;
function drawRegionLabels() {
  ctx.globalCompositeOperation = 'source-over';
  // Region names never overlap: a name that would land on one already drawn moves down, then up, a line at a time.
  const regBoxes = [];
  for (const r of MAP.regions) {
    const p = proj(...W(r.anchor), 0.05); if (!p || p[2] > cam.dist * 2.4) continue;
    const size = Math.round(Math.max(11, Math.min(34, 0.75 * focal() / p[2])));
    const sp = regionSprite(r.name.toUpperCase(), size), tw = sp.tw, bh = size * 1.05;
    const hit = (x, y) => regBoxes.some((b) => Math.abs(b[0] - x) < (b[2] + tw) / 2 + 4 && Math.abs(b[1] - y) < (b[3] + bh) / 2);
    let at = null;
    // Try the anchor, then a line down or up; a name partly under a panel slides into the open map.
    const xs = [p[0], Math.min(Math.max(p[0], free.l + tw / 2 + 8), free.r - tw / 2 - 8)];
    for (const x of xs) {
      if (Math.abs(x - p[0]) > tw * 0.6) continue;
      for (const dy of [0, bh, -bh, 2 * bh, -2 * bh]) if (!hit(x, p[1] + dy) && roomFor(x - tw / 2, p[1] + dy - sp.th / 2, tw, sp.th)) { at = [x, p[1] + dy]; break; }
      if (at) break;
    }
    if (!at) continue;
    regBoxes.push([at[0], at[1], tw, bh]);
    const dim = state.region && state.region !== r.id;
    ctx.globalAlpha = (dim ? 0.25 : 1) * Math.min(1, Math.max(0.3, (cam.dist - 3) / 12)); // fade only when zoomed in close
    ctx.drawImage(sp.cv, snap(at[0] - sp.w / 2), snap(at[1] - sp.h / 2), sp.w, sp.h);
  }
  ctx.globalAlpha = 1;
}
/* ---------- raster tiles (the phone map) ----------
   The base map is a WebP pyramid painted by tools/build-tiles.mjs. A finger only
   moves the camera and stamps the tiles already in view, plus one ring around them.
   The next coarser level is drawn underneath, so a zoom is never a black hole. */
const TILE_CAP = 48;
const tileSlots = new Map();
let tileTick = 0, tileGen = 0;
function tileKey(z, x, y) { return z + '/' + x + '/' + y; }
function tileImage(z, x, y) {
  const T = window.LEONIDA_TILES;
  if (!T || z < 0 || z > T.maxZ) return null;
  const n = 1 << z;
  if (x < 0 || y < 0 || x >= n || y >= n) return null;
  const key = tileKey(z, x, y);
  let slot = tileSlots.get(key);
  if (!slot) {
    while (tileSlots.size >= TILE_CAP) {
      let oldest = null, oldKey = '';
      for (const [k, s] of tileSlots) {
        if (s.gen === tileGen || s.z <= 1) continue;
        if (!oldest || s.last < oldest.last) { oldest = s; oldKey = k; }
      }
      if (!oldest) break;
      oldest.img.onload = null; oldest.img.src = '';
      tileSlots.delete(oldKey);
    }
    if (tileSlots.size >= TILE_CAP) return null;
    const img = new Image();
    img.decoding = 'async';
    img.fetchPriority = z <= 1 || tileWant === 'high' ? 'high' : 'low';
    img.src = 'tiles/' + T.v + '/' + z + '/' + x + '/' + y + '.webp';
    img.onload = () => { if (!drag) draw(); };
    slot = { img, last: 0, gen: 0, z };
    tileSlots.set(key, slot);
  }
  slot.gen = tileGen;
  slot.last = ++tileTick;
  return slot.img.complete && slot.img.naturalWidth ? slot.img : null;
}
function prefetchMapTiles() {
  const T = window.LEONIDA_TILES;
  if (!T) return;
  for (let z = 0; z <= Math.min(1, T.maxZ); z++) {
    const n = 1 << z;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) tileImage(z, x, y);
  }
}
function tileZoom() {
  const T = window.LEONIDA_TILES;
  const ppk = pj().f / Math.max(cam.dist, MIN_D);
  const need = Math.log2(ppk * 0.7 * T.span / T.tile);
  return Math.max(0, Math.min(T.maxZ, Math.ceil(need)));
}
function tileRange(z, ring) {
  const T = window.LEONIDA_TILES;
  const n = 1 << z, cell = T.span / n;
  const corners = [[0, ch], [cw, ch], [0, 0], [cw, 0], [cw / 2, ch / 2]].map(([sx, sy]) => unproj(sx, sy)).filter(Boolean);
  if (!corners.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of corners) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  return {
    cell,
    tx0: Math.floor((x0 - T.x0) / cell) - ring, tx1: Math.floor((x1 - T.x0) / cell) + ring,
    ty0: Math.floor((y0 - T.y0) / cell) - ring, ty1: Math.floor((y1 - T.y0) / cell) + ring,
  };
}
function stampLevel(z, ring) {
  const range = tileRange(z, ring);
  if (!range) return;
  const { cell, tx0, tx1, ty0, ty1 } = range;
  const T = window.LEONIDA_TILES;
  for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
    const img = tileImage(z, tx, ty);
    if (!img) continue;
    const wx = T.x0 + tx * cell, wy = T.y0 + ty * cell;
    const a = proj(wx, wy), b = proj(wx + cell, wy + cell);
    if (!a || !b) continue;
    const left = Math.min(a[0], b[0]), top = Math.min(a[1], b[1]);
    ctx.drawImage(img, left, top, Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
  }
}
function levelReady(z) {
  const range = tileRange(z, 0);
  if (!range) return false;
  const n = 1 << z;
  let need = 0, got = 0;
  for (let ty = range.ty0; ty <= range.ty1; ty++) for (let tx = range.tx0; tx <= range.tx1; tx++) {
    if (tx < 0 || ty < 0 || tx >= n || ty >= n) continue;
    need++;
    const slot = tileSlots.get(tileKey(z, tx, ty));
    if (slot && slot.img.complete && slot.img.naturalWidth) got++;
  }
  return need > 0 && got === need;
}
let tileWant = 'auto';
function drawRasterTiles() {
  tileGen++;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#0b0a0c';
  ctx.fillRect(0, 0, cw, ch);
  const z = tileZoom();
  // Coarser levels first, then the tiles actually on screen. The ring and the next
  // zoom wait until those are decoded, so a 4G zoom is not stuck behind tiles the
  // user cannot see yet. A missing sharp tile still has the level under it.
  tileWant = 'high';
  for (let i = 0; i < z; i++) stampLevel(i, 0);
  stampLevel(z, 0);
  const sharp = levelReady(z);
  if (sharp) {
    // The next zoom's tiles, before the off-screen ring, so a zoom-in is not queued behind them.
    tileWant = 'high';
    if (z < window.LEONIDA_TILES.maxZ) stampLevel(z + 1, 0);
    tileWant = 'low';
    stampLevel(z, 1);
  }
  canvas.dataset.tilez = String(z);
  canvas.dataset.tileready = sharp ? '1' : '0';
}
function render(t) {
  // A 3D finger redraws at fewer pixels. Resizing for a 2D pinch or a view change
  // allocates another full-screen canvas, which is what iOS then drops.
  const finger = drag && drag.pointerType === 'touch' && view === '3d';
  applyDpr(finger ? 1 : dprFull);
  const t0 = performance.now(), live = t0 < busyUntil || !!anim || !!zoomTo || !!drag;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cw, ch);
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  const zoomK = Math.min(1.6, Math.max(0.6, 16 / cam.dist));
  setViewRadius();
  const useTiles = view === '2d' && window.LEONIDA_TILES && Math.abs(cam.yaw) < 0.02 && cam.pitch < 0.08;
  if (useTiles) {
    drawRasterTiles();
    if (job && job.dest === 'ahead') job = null;
  } else {
  // sea grid, 2 km. Left out while the picture is moving: it is a full-map stroke on every frame.
  if (!live) {
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = 'rgba(25,227,208,0.045)'; ctx.lineWidth = 1;
    const g0x = Math.floor((bx0 - 10) / 2) * 2, g1x = bx1 + 10, g0y = Math.floor((by0 - 8) / 2) * 2, g1y = by1 + 8;
    ctx.beginPath();
    for (let x = g0x; x <= g1x; x += 2) for (let y = g0y; y < g1y; y += 2) { const a = proj(x, y), b = proj(x, y + 2); if (a && b) { ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); } }
    for (let y = g0y; y <= g1y; y += 2) for (let x = g0x; x < g1x; x += 2) { const a = proj(x, y), b = proj(x + 2, y); if (a && b) { ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); } }
    ctx.stroke();
  }

  // land: a solid night fill (lakes cut out), in 3D a faint "floor" outline below sea level with struts,
  // then the neon coast. The light outline until the full map arrives, and when zoomed far out.
  // Close in, the detailed coast glows inside the map picture (see worldSteps): its thousands of
  // corners stroked three times over cost a frame on their own (measured), so only the land fill stays
  // live, with fewer corners while the map moves.
  const far = !WORLD || cam.dist >= COAST_FAR, shore = far ? coarse : WORLD.land, thinF = live ? 6 : 1;
  ctx.globalCompositeOperation = 'source-over';
  fillPolys(shore, '#171021', 1, thinF);
  // lakes and rivers get the shallow-water colour (left empty, the page behind would show through)
  ctx.beginPath();
  if (addPolys(shore, thinF, 'holes')) { ctx.fillStyle = '#0c2a33'; ctx.fill('nonzero'); }
  ctx.globalCompositeOperation = 'lighter';
  const tilt = clamp01((cam.pitch - 0.25) / 0.4);
  if (tilt > 0 && !live) {
    const wall = 0.16;
    ctx.beginPath(); let anyW = false;
    for (const poly of coarse) { if (!nearView(poly[0])) continue; if (line(poly[0], -wall, true, 2)) anyW = true; }
    if (anyW) glow('#19e3d0', [[3, 0.08 * tilt], [1, 0.3 * tilt]]);
    ctx.beginPath();
    for (const poly of coarse) { const r = poly[0], n = r.length >> 1; if (n < 24 || !nearView(r)) continue; for (let i = 0; i < n; i += 12) { const a = proj(r[2 * i], r[2 * i + 1], 0), b = proj(r[2 * i], r[2 * i + 1], -wall); if (a && b) { ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); } } }
    ctx.strokeStyle = `rgba(25,227,208,${0.16 * tilt})`; ctx.lineWidth = 1; ctx.stroke();
  }
  if (cityDetailOn()) {
    pj();
    const valid = picOk(cache), exact = valid && sameCam(cache.P);
    if (drawPics(t0)) dirty = true;
    // At rest: a full-detail picture for this exact view, redrawn when new areas land in it.
    // Moving: a quick one as soon as the cached slab would stretch past STRETCH_IN.
    if (!live) {
      const current = exact && cache.q === 'full' && cache.v === worldVer;
      const painting = job && job.dest !== 'ahead' && job.q === 'full' && job.d === dpr && sameCam(job.P) && job.v === worldVer;
      // A picture that has already started is allowed to finish. Throwing it away when the next
      // area file arrives is what kept the zoomed-in blocks from ever showing up on a slow phone.
      if (!current && !painting) {
        if (!(job && job.dest !== 'ahead' && job.q === 'full' && job.steps && job.i > 0)) {
          if (job) job = null;
          startJob('full');
        }
      }
    } else if (!preview && !job && !(valid && cacheFits() && cache.v === worldVer) && !closerPic()) startJob('live');
  } else job = null;
  setViewRadius();
  // far out: the light outline's coast glows live (the picture has none at that distance)
    if (far) {
    ctx.globalCompositeOperation = 'lighter';
    ctx.beginPath();
    if (addPolys(coarse, 1, 'outer')) glow('#ff2e7e', [[8, 0.055], [3.6, 0.16], [1.45, 0.95]]);
    // lakes, rivers and canals: a quieter water line, so the coast reads first
    ctx.beginPath();
    if (addPolys(coarse, 2, 'holes')) glow('#19e3d0', [[4.5, 0.07], [1.25, 0.62]]);
  }
  drawRoadsLive();
  }

  // pins, far to near. Every pin stands on its exact point: a ground dot marks the spot and a stem rises
  // to the head. In 2D the stem is a short needle on the screen with its tip on the spot. A pin whose
  // spot is only approximate has a hollow head and no dot; its ring shows how far off it may be.
  hitList = [];
  const pulse = selected && !RM ? (Math.sin((t || 0) / 260) + 1) / 2 : 0;
  const up = clamp01(cam.pitch / 0.5), beam = cam.dist * 0.075, NEEDLE = 24;
  const items = [];
  for (const p of placed.concat(challengePins)) {
    if (!shown(p)) continue;
    const base = proj(p.w[0], p.w[1], 0);
    if (!base) continue;
    const t3 = up > 0 ? proj(p.w[0], p.w[1], beam) : null;
    const top = t3 ? [base[0] + (t3[0] - base[0]) * up, base[1] - NEEDLE + (t3[1] - base[1] + NEEDLE) * up] : [base[0], base[1] - NEEDLE];
    if (Math.max(base[0], top[0]) < -30 || Math.min(base[0], top[0]) > cw + 30 || Math.max(base[1], top[1]) < -30 || Math.min(base[1], top[1]) > ch + 30) continue;
    items.push({ p, base, top, exact: !!EXACT[p.precision] || p.precision === 'near' });
  }
  items.sort((a, b) => b.base[2] - a.base[2]);
  for (const { p, base, top } of items) hitList.push({ p, x: top[0], y: top[1], bx: base[0], by: base[1] });
  // Pins are drawn in batches per colour and haze step: rings, then stems, ground dots and heads, each
  // stamped from a small pre-drawn picture (a GPU canvas copies pictures very cheaply, while a path
  // with hundreds of glowing shapes can cost a frame on its own).
  const batches = new Map(), solo = [];
  for (const it of items) {
    if (it.p === selected || it.p === hover) { solo.push(it); continue; }
    // far pins (towards the horizon when tilted) shrink and fade, so they do not pile into a glare
    const fog = Math.round(4 * Math.min(1, Math.max(0.25, 1.6 - it.base[2] / (cam.dist * 2.6)))) / 4;
    it.pk = Math.min(1, Math.max(0.45, cam.dist * 1.15 / it.base[2]));
    const got = found.has(it.p.id);
    const key = it.p.cat + fog + (got ? 'F' : '');
    let B = batches.get(key); if (!B) batches.set(key, B = { cat: it.p.cat, col: CATS[it.p.cat].color, fog, got, list: [] });
    B.list.push(it);
  }
  const PS = pinSprites(), dotK = Math.min(1.15, Math.max(0.7, zoomK * 0.8));
  ctx.globalCompositeOperation = 'source-over';
  for (const { cat, col, fog, got, list } of batches.values()) {
    const dim = got ? 0.7 : 1;
    // certainty rings on the ground, faint, left out while the map moves
    if (cam.dist < 20 && !live) {
      for (const dashed of [false, true]) {
        ctx.beginPath(); let any = false;
        for (const { p, base } of list) if ((p.precision === 'region') === dashed && ringRad(p) && ringFits(p, base) && pinRing(p)) any = true;
        if (any) { ctx.setLineDash(dashed ? [4, 5] : []); ctx.strokeStyle = col; ctx.globalAlpha = 0.28 * fog * dim; ctx.lineWidth = 1.2; ctx.stroke(); }
      }
      ctx.setLineDash([]);
    }
    const S = PS[cat], bw = 12 * Math.max(0.45, fog);
    // A dark plate under every head, drawn before the diamond, so a roof cannot hide the pin.
    ctx.globalCompositeOperation = 'source-over';
    ctx.beginPath();
    for (const { top, pk: k } of list) {
      const z = 4.5 * k * zoomK / 8;
      ctx.moveTo(top[0] + 10 * z, top[1]); ctx.arc(top[0], top[1], 10 * z, 0, Math.PI * 2);
    }
    ctx.fillStyle = 'rgba(11,10,12,0.9)'; ctx.globalAlpha = 0.92 * dim; ctx.fill();
    // stem: the glow strip stretched from the ground to the head
    ctx.globalAlpha = fog * dim;
    for (const { base, top } of list) {
      const vx = top[0] - base[0], vy = top[1] - base[1], len = Math.hypot(vx, vy) || 1, ux = vx / len, uy = vy / len, nx = -uy * bw / 16, ny = ux * bw / 16;
      ctx.setTransform(dpr * nx, dpr * ny, dpr * ux * len / 4, dpr * uy * len / 4, dpr * (base[0] - nx * 8), dpr * (base[1] - ny * 8));
      ctx.drawImage(S.beam, 0, 0, 16, 4);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // the ground dot on the exact spot
    ctx.globalAlpha = (0.5 + 0.5 * fog) * dim;
    for (const { base, exact } of list) if (exact) { const z = dotK * Math.max(0.6, fog); ctx.drawImage(S.dot, base[0] - 6 * z, base[1] - 6 * z, 12 * z, 12 * z); }
    // head: solid when the spot is known, hollow when it is approximate
    ctx.globalAlpha = (0.4 + 0.6 * fog) * dim;
    for (const { top, pk: k, exact } of list) { const z = 4.5 * k * zoomK / 8; ctx.drawImage(exact ? S.head : S.hollow, top[0] - 20 * z, top[1] - 20 * z, 40 * z, 40 * z); }
    if (got) {
      ctx.globalAlpha = 0.95;
      for (const { top, pk: k } of list) { const z = 4.5 * k * zoomK / 8; ctx.drawImage(PS.tick, top[0] + 5 * z, top[1] + 5 * z, 14 * z, 14 * z); }
    }
    ctx.globalAlpha = 1;
  }
  // the selected and hovered pins, full size and bright, on top; the selected one gets a crosshair on its spot.
  // The stem glows. The head is drawn solid (source-over) on a dark plate so it stays in front of any block.
  for (const { p, base, top, exact } of solo) {
    const col = CATS[p.cat].color, isSel = selected === p;
    ctx.globalCompositeOperation = 'lighter';
    ctx.beginPath();
    if (ringRad(p) && pinRing(p)) { ctx.setLineDash(p.precision === 'region' ? [4, 5] : []); ctx.strokeStyle = col; ctx.globalAlpha = isSel ? 0.6 : 0.3; ctx.lineWidth = 1.2; ctx.stroke(); ctx.setLineDash([]); }
    ctx.beginPath(); ctx.moveTo(base[0], base[1]); ctx.lineTo(top[0], top[1]);
    glow(col, isSel ? [[14, 0.1], [6, 0.28], [2, 1]] : [[8, 0.08], [3.2, 0.24], [1.45, 0.95]]);
    ctx.globalCompositeOperation = 'source-over';
    if (isSel) {
      const r0 = 7 + (exact ? pulse * 5 : 0);
      ctx.beginPath(); ctx.arc(base[0], base[1], r0, 0, Math.PI * 2); ctx.strokeStyle = '#fff3e4'; ctx.globalAlpha = 0.9; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.beginPath();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { ctx.moveTo(base[0] + dx * (r0 + 3), base[1] + dy * (r0 + 3)); ctx.lineTo(base[0] + dx * (r0 + 10), base[1] + dy * (r0 + 10)); }
      ctx.stroke(); ctx.globalAlpha = 1;
    }
    const r = (isSel ? 7 + pulse * 3 : 7) * zoomK;
    ctx.globalCompositeOperation = 'source-over';
    ctx.beginPath(); ctx.arc(top[0], top[1], r + 3, 0, Math.PI * 2); ctx.fillStyle = 'rgba(11,10,12,0.92)'; ctx.globalAlpha = 1; ctx.fill();
    ctx.beginPath();
    if (p.cat === 'challenge') ctx.arc(top[0], top[1], r, 0, Math.PI * 2);
    else { ctx.moveTo(top[0], top[1] - r); ctx.lineTo(top[0] + r, top[1]); ctx.lineTo(top[0], top[1] + r); ctx.lineTo(top[0] - r, top[1]); ctx.closePath(); }
    if (exact) { ctx.fillStyle = col; ctx.globalAlpha = 0.95; ctx.fill(); } else { ctx.strokeStyle = col; ctx.globalAlpha = 0.95; ctx.lineWidth = 2.4; ctx.stroke(); }
    const core = r * 0.38;
    ctx.beginPath();
    if (p.cat === 'challenge') ctx.arc(top[0], top[1], core, 0, Math.PI * 2);
    else { ctx.moveTo(top[0], top[1] - core); ctx.lineTo(top[0] + core, top[1]); ctx.lineTo(top[0], top[1] + core); ctx.lineTo(top[0] - core, top[1]); ctx.closePath(); }
    ctx.globalAlpha = 0.9; if (exact) { ctx.fillStyle = '#fff6ee'; ctx.fill(); } else { ctx.strokeStyle = '#fff6ee'; ctx.lineWidth = 1.3; ctx.stroke(); }
    ctx.beginPath(); ctx.arc(top[0], top[1], r * 2.2, 0, Math.PI * 2); ctx.fillStyle = col; ctx.globalAlpha = isSel ? 0.21 : 0.12; ctx.fill(); ctx.globalAlpha = 1;
    if (found.has(p.id)) { ctx.globalCompositeOperation = 'source-over'; ctx.drawImage(PS.tick, top[0] + r * 0.3, top[1] + r * 0.3, r * 0.9, r * 0.9); ctx.globalCompositeOperation = 'lighter'; }
    if (exact) { ctx.globalCompositeOperation = 'source-over'; ctx.drawImage(PS[p.cat].dot, base[0] - 7, base[1] - 7, 14, 14); ctx.globalCompositeOperation = 'lighter'; }
  }
  // the other spots of the selected entry (wrecks, labs, parts): numbered dots on their exact points
  moreHits = [];
  if (selected && selected.mw.length && visible(selected)) {
    const col = CATS[selected.cat].color;
    ctx.globalCompositeOperation = 'source-over'; ctx.font = '700 10px "DM Sans", system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    selected.mw.forEach((m, i) => {
      const q = proj(m.w[0], m.w[1], 0); if (!q || q[0] < -20 || q[0] > cw + 20 || q[1] < -20 || q[1] > ch + 20) return;
      ctx.beginPath(); ctx.arc(q[0], q[1], 9, 0, Math.PI * 2); ctx.fillStyle = 'rgba(11,10,12,0.9)'; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = col; ctx.stroke();
      ctx.fillStyle = '#fff3e4'; ctx.fillText(String(i + 2), q[0], q[1] + 0.5);
      moreHits.push({ label: m.label, x: q[0], y: q[1] });
      hitList.push({ p: selected, x: q[0], y: q[1], bx: q[0], by: q[1], more: true });
    });
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  }
  ctx.globalCompositeOperation = 'source-over';

  // area labels when zoomed in, drawn over the pins so a glow never washes a name out
  // place names fade in by size: towns first, then keys, parks and water, then districts and islands
  const SHOW = { county: 40, town: 16, key: 9, park: 8, lake: 12, island: 6, district: 5 };
  ctx.globalCompositeOperation = 'source-over'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = '700 11px "DM Sans", system-ui, sans-serif';
  const spaced = 'letterSpacing' in ctx; if (spaced) ctx.letterSpacing = '1px';
  const placedNames = []; nameBoxes = [];
  for (const a of AREAS_BY_RANK) {
    const lim = SHOW[a.kind] || 16; if (cam.dist > lim) continue;
    // Close in, district and island names sit on the pin tags. Towns, parks and water stay.
    if (cam.dist < 3.5 && (a.kind === 'district' || a.kind === 'island')) continue;
    const p = proj(...(a.w || (a.w = W(a.pos))), 0.05); if (!p || p[2] > cam.dist * 2.2 || p[0] < 0 || p[0] > cw || p[1] < 0 || p[1] > ch) continue;
    if (hitList.some((it) => (it.x - p[0]) * (it.x - p[0]) + (it.y - p[1]) * (it.y - p[1]) < 26 * 26)) continue;
    const tw = ctx.measureText(a.name.toUpperCase()).width + 8;
    if (!roomFor(p[0] - tw / 2, p[1] - 9, tw, 18)) continue;
    if (placedNames.some((b) => Math.abs(b[0] - p[0]) < (b[2] + tw) / 2 && Math.abs(b[1] - p[1]) < 15)) continue;
    placedNames.push([p[0], p[1], tw]); nameBoxes.push([p[0] - tw / 2, p[1] - 8, tw, 16]);
    ctx.globalAlpha = Math.min(0.85, (lim - cam.dist) / (lim * 0.4));
    ctx.fillStyle = a.kind === 'lake' ? '#7ab8ff' : a.kind === 'park' ? '#4dff88' : '#fff3e4';
    ctx.strokeStyle = 'rgba(11,10,12,0.85)'; ctx.lineWidth = 3;
    ctx.strokeText(a.name.toUpperCase(), p[0], p[1]); ctx.fillText(a.name.toUpperCase(), p[0], p[1]);
  }
  if (spaced) ctx.letterSpacing = '0px';
  ctx.globalAlpha = 1;

  ctx.globalCompositeOperation = 'source-over';
  drawRegionLabels();
  ctx.textAlign = 'left';
  // name tags for the selected pin and, when close, for every pin. Each tag is measured from the font,
  // sits beside its pin (right, or left when the right is covered), and never goes under a panel.
  ctx.font = '700 12px "DM Sans", system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  if (!TAGM) { const m = ctx.measureText('H\u00d1gjpy()'); TAGM = { asc: Math.ceil(m.actualBoundingBoxAscent || 10), desc: Math.ceil(m.actualBoundingBoxDescent || 3) }; }
  const near = cam.dist < 4 ? [...hitList].filter((it) => { const q = proj(it.p.w[0], it.p.w[1]); return q && q[2] < cam.dist * 2.2; }).sort((a, b) => (a.x - CX()) ** 2 + (a.y - CY()) ** 2 - (b.x - CX()) ** 2 - (b.y - CY()) ** 2).slice(0, 10) : [];
  const over = (x, y, w, hh) => (r) => x < r[0] + r[2] && x + w > r[0] && y < r[1] + r[3] && y + hh > r[1];
  const taken = [], free4 = (x, y, w, hh) => !taken.some(over(x, y, w, hh)) && !nameBoxes.some(over(x, y, w, hh));
  const selIt = hitList.find((it) => it.p === selected && !it.more);
  const tags = [...(selIt ? [selIt] : []), ...moreHits.map((m) => ({ p: selected, x: m.x + 2, y: m.y, label: m.label, more: true })), ...near.filter((it) => it.p !== selected)].slice(0, cw < 600 ? 8 : 14);
  const th = TAGM.asc + TAGM.desc + 9;
  for (const it of tags) {
    const isSel = it.p === selected;
    const text = it.label || it.p.name, label = text.length > 34 ? text.slice(0, 32) + '\u2026' : text, w = Math.ceil(ctx.measureText(label).width) + 17;
    const y = Math.round(it.y - th / 2);
    let x = null;
    for (const cx of [Math.round(it.x + 12), Math.round(it.x - 12 - w)]) if (roomFor(cx, y, w, th) && (isSel || free4(cx, y, w, th))) { x = cx; break; }
    if (x === null) continue;
    taken.push([x, y, w, th]);
    ctx.fillStyle = 'rgba(11,10,12,0.9)'; ctx.fillRect(x, y, w, th);
    ctx.fillStyle = CATS[it.p.cat].color; ctx.fillRect(x, y, 3, th);
    ctx.fillStyle = isSel && !it.more ? '#ffd23f' : '#fff3e4'; ctx.fillText(label, x + 10, y + 5 + TAGM.asc);
  }
  el('needle').style.transform = `rotate(${-cam.yaw}rad)`;
}
let TAGM = null, nameBoxes = [], moreHits = [];

/* ---------- size ---------- */
function resize() {
  const r = stageNode().getBoundingClientRect();
  cw = r.width; ch = r.height;
  dprFull = phoneBudgetDpr(window.devicePixelRatio || 1);
  dpr = dprFull;
  measureFree();
  releasePins();
  canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr);
  clearPreview();
  draw();
}
new ResizeObserver(resize).observe(canvas);

/* ---------- picking ---------- */
function pick(sx, sy) {
  let best = null, bd = 24 * 24;
  for (const it of hitList) {
    for (const [x, y] of [[it.x, it.y], [it.bx, it.by]]) { const d = (x - sx) ** 2 + (y - sy) ** 2; if (d < bd) { bd = d; best = it.p; } }
  }
  return best;
}

/* ---------- pointer: drag pans, right-drag / shift-drag turns, wheel and pinch zoom ---------- */
const pointers = new Map();
let drag = null, moved = 0;
// Layout box of the stage, not a transformed wrapper: a CSS slide must not move the coordinate space.
const local = (e) => { const r = stageNode().getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
const pointOf = (e) => {
  if (!e) return [CX(), CY()];
  if (typeof e.clientX === 'number' && (e.clientX || e.clientY)) return local(e);
  const t = e.changedTouches && e.changedTouches[0];
  return t ? local(t) : [CX(), CY()];
};
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => {
  if (preview || zoomTo || anim) bakeNow();
  // iOS standalone throws if capture is refused. The drag still has to start.
  try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* keep the gesture */ }
  const pt = local(e);
  pointers.set(e.pointerId, pt);
  moved = 0; anim = null; zoomTo = null;
  const pointerType = e.pointerType || 'mouse';
  drag = { mode: (e.button === 2 || e.shiftKey) ? 'turn' : 'pan', last: pt, down: pt.slice(), baseDist: cam.dist, baseYaw: cam.yaw, baseMid: pt.slice(), pointerType };
  if (pointers.size === 2) {
    const info = pinchInfo();
    drag = { mode: 'pinch', ...info, down: info.mid.slice(), baseDist: cam.dist, baseYaw: cam.yaw, baseMid: info.mid.slice(), pointerType };
  }
  if (pointerType === 'touch') markMoving(true);
  canvas.classList.add('dragging');
  el('hint').hidden = true;
}, { passive: true });
function pinchInfo() { const [a, b] = [...pointers.values()]; return { d: Math.hypot(a[0] - b[0], a[1] - b[1]), ang: Math.atan2(b[1] - a[1], b[0] - a[0]), mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; }
canvas.addEventListener('pointermove', (e) => {
  const pt = local(e);
  if (!drag) { const p = pick(...pt); if (p !== hover) { hover = p; canvas.classList.toggle('over', !!p); showTip(p, pt); draw(); } else if (p) showTip(p, pt); return; }
  pointers.set(e.pointerId, pt);
  if (drag.mode === 'pinch' && pointers.size === 2) {
    const now = pinchInfo();
    zoomAt(now.mid, drag.d / Math.max(1, now.d));
    cam.yaw -= now.ang - drag.ang;
    panBy(drag.mid, now.mid);
    drag.d = now.d; drag.ang = now.ang; drag.mid = now.mid;
    moved += 10;
    // A finger has to move the 3D camera. A flat slide hides the pins and leaves a hole.
    if (drag.pointerType === 'touch') { markMoving(true); busy(); draw(); return; }
    preview = {
      dx: now.mid[0] - drag.baseMid[0], dy: now.mid[1] - drag.baseMid[1],
      scale: drag.baseDist / cam.dist, rot: cam.yaw - drag.baseYaw,
      ox: drag.baseMid[0], oy: drag.baseMid[1], baseDist: drag.baseDist,
    };
    showPreview(); scheduleView(); return;
  }
  const [lx, ly] = drag.last;
  moved += Math.abs(pt[0] - lx) + Math.abs(pt[1] - ly);
  if (drag.mode === 'turn') {
    cam.yaw += (pt[0] - lx) * 0.006;
    if (view === '3d') cam.pitch = Math.min(1.12, Math.max(0.35, cam.pitch + (pt[1] - ly) * 0.004));
    drag.last = pt; busy(); draw(); return;
  }
  panBy([lx, ly], pt);
  drag.last = pt;
  if (drag.pointerType === 'touch' || e.pointerType === 'touch') {
    drag.pointerType = 'touch';
    markMoving(true); busy(); draw(); return;
  }
  preview = { dx: pt[0] - drag.down[0], dy: pt[1] - drag.down[1], scale: 1, rot: 0, ox: drag.down[0], oy: drag.down[1], baseDist: cam.dist };
  showPreview(); scheduleView();
}, { passive: true });
// iOS will scroll the installed app unless the touch is cancelled. touch-action is not enough there.
canvas.addEventListener('touchmove', (e) => { if (drag) e.preventDefault(); }, { passive: false });
function endPointer(e) {
  if (e && e.pointerId != null) pointers.delete(e.pointerId);
  if (pointers.size === 1 && drag) {
    if (preview) bakeNow();
    const pt = [...pointers.values()][0];
    drag = { mode: 'pan', last: pt.slice(), down: pt.slice(), baseDist: cam.dist, baseYaw: cam.yaw, baseMid: pt.slice(), pointerType: drag.pointerType };
    if (drag.pointerType === 'touch') markMoving(true);
    return;
  }
  if (pointers.size) return;
  if (!drag && !preview) { canvas.classList.remove('dragging'); return; }
  canvas.classList.remove('dragging');
  const kind = e && e.type;
  const click = drag && moved < 6 && !preview && (kind === 'pointerup' || kind === 'touchend');
  const movedIt = moved >= 6 || !!preview || !!(drag && moved >= 6);
  const hadDrag = !!drag;
  drag = null;
  moved = 0;
  if (click) { clearPreview(); const p = pick(...pointOf(e)); select(p, true); }
  else if (movedIt || hadDrag) { noteView(); bakeNow(); }
  else clearPreview();
}
canvas.addEventListener('pointerup', endPointer, { passive: true });
canvas.addEventListener('pointercancel', endPointer, { passive: true });
// Standalone iOS often delivers the lift to the document, or only as touchend, and never to the canvas.
function endIfLost(e) {
  if (!drag && !preview) return;
  if (e && e.target === canvas) return;
  endPointer(e);
}
addEventListener('pointerup', endIfLost, { passive: true });
addEventListener('pointercancel', endIfLost, { passive: true });
addEventListener('touchend', (e) => { if (drag || preview) endPointer(e); }, { passive: true });
addEventListener('touchcancel', (e) => { if (drag || preview) endPointer(e); }, { passive: true });
canvas.addEventListener('pointerleave', () => { if (!drag && hover) { hover = null; showTip(null); draw(); } });
function panBy(from, to) {
  const a = unproj(...from), b = unproj(...to);
  if (!a || !b) return;
  cam.x += a[0] - b[0]; cam.y += a[1] - b[1];
  clampCam();
}
function zoomAt(pt, k) {
  const before = unproj(...pt);
  cam.dist = Math.min(MAX_D, Math.max(MIN_D, cam.dist * k));
  const after = unproj(...pt);
  if (before && after) { cam.x += before[0] - after[0]; cam.y += before[1] - after[1]; }
  clampCam();
}
function clampCam() { cam.x = Math.min(bx1 + 6, Math.max(bx0 - 6, cam.x)); cam.y = Math.min(by1 + 6, Math.max(by0 - 6, cam.y)); }
// A trackpad pinch arrives as a wheel event with ctrlKey and small steps, so it gets a stronger rate.
canvas.addEventListener('wheel', (e) => { e.preventDefault(); const rate = e.deltaMode === 1 ? 0.05 : e.deltaMode === 2 ? 0.5 : e.ctrlKey ? 0.012 : 0.0016; zoomBy(Math.exp(Math.max(-1, Math.min(1, e.deltaY * rate))), local(e)); }, { passive: false });
canvas.addEventListener('dblclick', (e) => { const pt = local(e), g = unproj(...pt); if (g) fly({ x: g[0], y: g[1], dist: Math.max(MIN_D, cam.dist * 0.45) }); });
canvas.addEventListener('keydown', (e) => {
  const step = cam.dist * 0.08, c = Math.cos(cam.yaw), s = Math.sin(cam.yaw);
  const move = (dx, dy) => { cam.x += dx * c + dy * s; cam.y += -dx * s + dy * c; clampCam(); };
  const k = e.key;
  if (k === 'ArrowLeft') move(-step, 0); else if (k === 'ArrowRight') move(step, 0);
  else if (k === 'ArrowUp') move(0, step); else if (k === 'ArrowDown') move(0, -step);
  else if (k === '+' || k === '=') { e.preventDefault(); zoomBy(0.8); return; }
  else if (k === '-' || k === '_') { e.preventDefault(); zoomBy(1.25); return; }
  else if (k === '[') cam.yaw -= 0.15; else if (k === ']') cam.yaw += 0.15;
  else if (k === 'Escape') { select(null); return; }
  else return;
  e.preventDefault(); noteView(); draw();
});

/* ---------- tooltip ---------- */
const tip = el('tip');
const PRECW = { spot: 'checked on the spot', mapped: 'exact spot', near: 'next to it', area: 'approximate', region: 'rough area' };
function showTip(p, pt) {
  if (!p || !pt) { tip.hidden = true; return; }
  tip.textContent = p.name + ' \u00b7 ' + PRECW[p.precision]; tip.hidden = false;
  const it = hitList.find((x) => x.p === p);
  tip.style.left = (it ? it.x : pt[0]) + 'px'; tip.style.top = (it ? it.y : pt[1]) + 'px';
  tip.style.borderColor = CATS[p.cat].color;
}

/* ---------- buttons ---------- */
el('zin').addEventListener('click', () => zoomBy(0.6));
el('zout').addEventListener('click', () => zoomBy(1.6));
el('rot').addEventListener('click', () => fly({ yaw: cam.yaw + Math.PI / 4 }));
el('compass').addEventListener('click', () => fly({ yaw: 0 }));
/** 3D: tilted, the buildings stand up. 2D: straight down and north up, like a paper map. */
function setView(v, animate = true) {
  view = v;
  for (const b of document.querySelectorAll('#view button')) b.setAttribute('aria-pressed', String(b.dataset.v === v));
  try { localStorage.setItem('leonida-map-view', v); } catch (e) { /* storage blocked: the switch still works */ }
  if (v === '3d') loadWorld();
  // Seen from far out, the flat view covers less ground than the tilted one: fit the state again.
  // Closer in, keep the same spot in the middle of the screen.
  pendingDest = null;
  if (cam.dist > 12 && !selected) fitAll(placed.filter(visible), animate, v === '2d' ? 0 : PITCH3D);
  else fly(v === '2d' ? { pitch: 0, yaw: 0 } : { pitch: PITCH3D }, animate);
  shareCam = true; syncHash(); draw();
}
for (const b of document.querySelectorAll('#view button')) b.addEventListener('click', () => { if (view !== b.dataset.v) setView(b.dataset.v); });
canvas.addEventListener('keydown', (e) => { if (e.key === 'v' || e.key === 'V') setView(view === '3d' ? '2d' : '3d'); });
el('home').addEventListener('click', () => fitAll(placed.filter(visible), true, view === '2d' ? 0 : PITCH3D));

/* ---------- latest patch, for staleness warnings ---------- */
let latest = FEED.latestPatch && FEED.latestPatch.version ? FEED.latestPatch : null;

/* ---------- detail card ---------- */
const card = el('card');
const PREC = {
  spot: () => 'Position: checked on the spot.',
  mapped: (p) => p.mapRef ? `Position: exact. Taken from the community map data (Open GTA 6 Map): "${p.mapRef.name}".` : 'Position: exact spot.',
  near: (p) => p.mapRef ? `Position: next to it. The pin is on "${p.mapRef.name}", right beside the spot.` : 'Position: next to it.',
  area: () => 'Position: approximate. Only the town or district is known, so the pin sits in its middle (the ring).',
  region: () => 'Position: rough. Only the region is known (dashed ring).',
};
function currentCam() { return { x: cam.x, y: cam.y, dist: cam.dist, yaw: cam.yaw, pitch: cam.pitch }; }
function syncHash(override) {
  if (override) { shareCam = true; pendingDest = override; }
  if (!hashWrite) return;
  const challenge = selected && selected.layer === 'challenge';
  const sharing = !!(selected || shareCam || state.region || state.q || state.hideFound || state.cats.size !== MAP_CATS.length || !state.showChallenges);
  const camOut = override || (shareCam ? (pendingDest || currentCam()) : null);
  const next = formatMapHash({
    p: challenge ? '' : (selected ? selected.id : ''), c: challenge ? selected.id : '', cl: state.showChallenges,
    cats: state.cats, region: state.region, q: state.q, hf: state.hideFound,
    v: sharing ? view : '', cam: camOut,
  });
  if ((location.hash || '') === next) return;
  history.replaceState(null, '', next || location.pathname + location.search);
}
function noteView() { shareCam = true; pendingDest = null; syncHash(); }
function setFoundButton(p) {
  const b = el('card-found');
  const on = !!(p && found.has(p.id));
  b.setAttribute('aria-pressed', String(on));
  b.textContent = on ? 'Found' : 'Mark found';
}
function paintFound() {
  const totals = {}, got = {};
  for (const id of MAP_CATS) { totals[id] = 0; got[id] = 0; }
  for (const p of places) { totals[p.cat]++; if (found.has(p.id)) got[p.cat]++; }
  for (const [id, b] of chipBtns) {
    b.lastChild.textContent = `${CATS[id].label} ${got[id]}/${totals[id]}`;
    b.setAttribute('aria-label', `${CATS[id].label}, ${got[id]} of ${totals[id]} found`);
  }
  for (const b of document.querySelectorAll('#plist button[data-id], #ulist button[data-id]')) {
    const on = found.has(b.dataset.id);
    const tick = b.querySelector('.tick');
    if (on && !tick) b.querySelector('b').append(h('span', { class: 'tick', text: ' \u2713' }));
    else if (!on && tick) tick.remove();
  }
  if (selected) setFoundButton(selected);
}
function paintShot(p) {
  const shot = el('card-shot');
  if (!shot) return;
  shot.replaceChildren();
  shot.classList.remove('photo');
  if (!p) { shot.hidden = true; return; }
  if (p.layer === 'challenge') {
    shot.hidden = false;
    if (p.image) shot.append(h('img', { src: p.image, alt: p.name + ', in-game screenshot', loading: 'lazy', decoding: 'async' }));
    else shot.append(h('p', { class: 'soon', text: 'Screenshot coming soon' }));
    return;
  }
  if (!LOCAL_IMG.test(p.img || '')) { shot.hidden = true; return; }
  shot.hidden = false;
  shot.classList.add('photo');
  shot.append(h('img', { src: p.img, alt: String(p.alt || p.name || '').slice(0, 180), loading: 'lazy', decoding: 'async' }));
}
function select(p, fromMap = false, focus = false) {
  selected = p || null;
  showTip(null);
  el('main').querySelector('.stage').classList.toggle('card-open', !!p);
  pendingDest = null;
  if (!p) { card.hidden = true; card.classList.remove('has-photo'); el('card-found').hidden = false; el('card-guide').hidden = true; paintShot(null); measureFree(); syncHash(); draw(); return; }
  const cat = CATS[p.cat];
  el('card-status').className = 'lab ' + p.status; el('card-status').textContent = p.status;
  el('card-cat').textContent = cat.one || cat.label.replace(/s$/, ''); el('card-cat').style.setProperty('--c', cat.color);
  el('card-name').textContent = p.layer === 'challenge' ? p.challengeName + ': ' + p.name : p.name;
  // Area, then region; when the area is the region itself (Vice City in Vice City) it is shown once.
  const where = [p.area, REG[p.region]?.name || (p.region === null ? 'region not confirmed' : '')].filter(Boolean);
  el('card-where').textContent = where.filter((t, i) => where.findIndex((u) => u.toLowerCase() === t.toLowerCase()) === i).join(' · ');
  paintShot(p);
  el('card-found').hidden = p.layer === 'challenge';
  el('card-prec').textContent = p.w ? PREC[p.precision](p) + (p.mw.length ? ` It has ${p.mw.length + 1} spots: numbered on the map while this card is open.` : '') : 'Not on the map yet: no source says exactly where.';
  el('card-summary').textContent = p.summary || '';
  const how = el('card-how'); how.replaceChildren();
  if (p.how?.length) how.append(h('h3', { text: 'How' }), h('ol', {}, ...p.how.map((x) => h('li', { text: x }))));
  const guide = el('card-guide');
  guide.replaceChildren();
  if (p.cat === 'watch') {
    guide.hidden = false;
    guide.append(h('a', { href: '/intel/collectibles/' + p.id + '/', text: 'Read the full guide' }), ' · ', h('a', { href: '/intel/collectibles/gta-6-luxury-watches-all-locations/', text: 'All luxury watches' }));
  } else guide.hidden = true;
  card.classList.toggle('has-photo', !!(el('card-shot') && !el('card-shot').hidden && el('card-shot').classList.contains('photo')));
  const dl = el('card-dl'); dl.replaceChildren();
  if (p.reward) dl.append(h('dt', { text: 'You get' }), h('dd', { text: p.reward }));
  if (p.needs) dl.append(h('dt', { text: 'Needs' }), h('dd', { text: p.needs }));
  if (p.checked) dl.append(h('dt', { text: 'Tested' }), h('dd', { text: `${p.checked.on} on ${p.checked.platform}, v${p.checked.version}` }));
  if (p.mw.length) dl.append(h('dt', { text: 'Spots' }), h('dd', {}, h('ol', {}, ...[p.mapRef?.name || p.name, ...p.mw.map((m) => m.label)].map((x) => h('li', { text: x })))));
  const sources = p.sources || [];
  const src = el('card-src'); src.replaceChildren(...sources.map((s) => h('li', {}, safe(s.url) ? h('a', { href: s.url, target: '_blank', rel: 'noopener', text: s.publisher }) : s.publisher, s.read ? h('small', { text: ' · read ' + dateFmt.format(D(s.read)) }) : null)));
  const lastRead = sources.map((s) => s.read).filter(Boolean).sort().pop();
  let warn = p.status === 'Tested' ? '' : 'Not tested by us yet.';
  if (latest && lastRead && D(latest.date) > D(lastRead) && !(p.checked && p.checked.version === latest.version)) warn = `Read before update ${latest.version} (${dateFmt.format(D(latest.date))}). It may have changed; check in game.`;
  el('card-warn').textContent = [p.statusNote ? 'Why ' + p.status + ': ' + p.statusNote : '', warn].filter(Boolean).join(' ');
  el('card-out').textContent = '';
  el('card-street').hidden = !p.w;
  setFoundButton(p);
  card.hidden = false;
  measureFree();
  if (p.w && !fromMap) {
    // close enough to see the spot among the streets; wide enough to show every numbered spot of the entry
    let x0 = p.w[0], x1 = p.w[0], y0 = p.w[1], y1 = p.w[1];
    for (const m of p.mw) { x0 = Math.min(x0, m.w[0]); x1 = Math.max(x1, m.w[0]); y0 = Math.min(y0, m.w[1]); y1 = Math.max(y1, m.w[1]); }
    const span = Math.max(x1 - x0, y1 - y0), near = p.precision === 'region' ? 8 : p.precision === 'area' ? 2.4 : 0.9;
    pendingDest = { x: span ? (x0 + x1) / 2 : p.w[0], y: span ? (y0 + y1) / 2 : p.w[1], dist: Math.max(near, span * 1.7), pitch: view === '2d' ? 0 : PITCH3D, yaw: view === '2d' ? 0 : cam.yaw };
    fly(pendingDest);
  } else draw();
  shareCam = true;
  syncHash(pendingDest);
  if (focus) card.focus({ preventScroll: true });
  // Steps, sources and the photo live in the details file. The header is already up; fill the card when it arrives.
  if (p.layer !== 'challenge' && p.summary == null) {
    const id = p.id;
    loadDetails().then(() => { if (selected && selected.id === id && selected.summary != null) select(selected, true, false); });
  }
}
el('card-x').addEventListener('click', () => { select(null); canvas.focus(); });
// Street level: fly right down onto the pin, tilted, so the blocks around it stand up.
el('card-street').addEventListener('click', () => {
  if (!selected || !selected.w) return;
  fly({ x: selected.w[0], y: selected.w[1], dist: 0.3, pitch: view === '2d' ? 0 : 1.02 });
});
el('card-big').addEventListener('click', () => {
  const on = !card.classList.contains('big');
  card.classList.toggle('big', on); el('card-big').setAttribute('aria-pressed', String(on));
  el('card-big').textContent = on ? 'Smaller card' : 'Enlarge card';
  measureFree(); draw();
});
el('card-share').addEventListener('click', async () => {
  shareCam = true; syncHash(pendingDest);
  const url = location.href;
  try { await navigator.clipboard.writeText(url); el('card-out').textContent = 'Link copied.'; } catch (e) { el('card-out').textContent = url; }
});
el('card-found').addEventListener('click', () => {
  if (!selected) return;
  if (found.has(selected.id)) found.delete(selected.id); else found.add(selected.id);
  saveFound();
  refresh();
});
addEventListener('keydown', (e) => { if (e.key === 'Escape' && !card.hidden && document.activeElement !== canvas) { select(null); canvas.focus(); } });

/* ---------- HUD: categories, region, search, found ---------- */
const boot = parseMapHash(location.hash, { regions: MAP.regions.map((r) => r.id) });
if (boot.cats) state.cats = new Set(boot.cats);
state.region = boot.region;
state.q = boot.q.trim().toLowerCase();
state.hideFound = boot.hf;
state.showChallenges = boot.c ? true : boot.cl;
if (boot.v) view = boot.v;
const catsBox = el('cats');
const chipBtns = new Map();
for (const [id, c] of Object.entries(CATS)) {
  const n = places.filter((p) => p.cat === id).length;
  if (!n) continue;
  const b = h('button', { class: 'chip', type: 'button', 'aria-pressed': String(state.cats.has(id)), style: `--c:${c.color}` }, h('i', { 'aria-hidden': 'true' }), `${c.label} 0/${n}`);
  b.addEventListener('click', () => { const on = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', String(on)); on ? state.cats.add(id) : state.cats.delete(id); refresh(); });
  chipBtns.set(id, b);
  catsBox.append(b);
}
const challengeChip = h('button', { class: 'chip', type: 'button', 'aria-pressed': String(state.showChallenges), style: '--c:#6c5ce7' }, h('i', { 'aria-hidden': 'true' }), 'Exploration');
challengeChip.addEventListener('click', () => {
  state.showChallenges = challengeChip.getAttribute('aria-pressed') !== 'true';
  challengeChip.setAttribute('aria-pressed', String(state.showChallenges));
  refresh();
});
catsBox.prepend(challengeChip);
const regSel = el('region');
for (const r of MAP.regions) regSel.append(h('option', { value: r.id, text: r.name }));
if (state.region) regSel.value = state.region;
regSel.addEventListener('change', () => { state.region = regSel.value; refresh(); const list = placed.filter(visible); if (list.length) fitAll(list); });
let qt = 0;
el('q').value = boot.q;
el('q').addEventListener('input', (e) => { clearTimeout(qt); qt = setTimeout(() => {
  state.q = e.target.value.trim().toLowerCase();
  const run = () => { refresh(); const list = placed.filter(visible); if (state.q && list.length) fitAll(list); };
  run();
  if (state.q && places.some((p) => p.summary == null)) loadDetails().then(run);
}, 160); });
el('hide-found').setAttribute('aria-pressed', String(state.hideFound));
el('hide-found').addEventListener('click', () => {
  state.hideFound = !state.hideFound;
  el('hide-found').setAttribute('aria-pressed', String(state.hideFound));
  refresh();
});
function sayProgress(text) { const out = el('prog-out'); out.hidden = false; out.textContent = text; }
el('export-found').addEventListener('click', async () => {
  const code = encodeFound(found);
  el('import-box').hidden = false;
  el('import-found').setAttribute('aria-expanded', 'true');
  el('import-code').value = code;
  try { await navigator.clipboard.writeText(code); sayProgress(`Copied ${found.size} found.`); }
  catch (e) { sayProgress('Select the code and copy it.'); el('import-code').focus(); el('import-code').select(); }
});
el('import-found').addEventListener('click', () => {
  const box = el('import-box');
  const open = box.hidden;
  box.hidden = !open;
  el('import-found').setAttribute('aria-expanded', String(open));
  if (open) el('import-code').focus();
});
el('import-go').addEventListener('click', () => {
  const ids = decodeFound(el('import-code').value);
  if (!ids) { sayProgress('That is not a progress code.'); return; }
  const keep = ids.filter((id) => byId.has(id));
  found = new Set(keep);
  saveFound();
  refresh();
  sayProgress(`Imported ${keep.length} found place${keep.length === 1 ? '' : 's'}.`);
});
const hud = el('hud'), tog = el('hud-toggle');
tog.addEventListener('click', () => { const o = hud.classList.toggle('open'); tog.setAttribute('aria-expanded', String(o)); measureFree(); draw(); });
function refresh() {
  const n = placed.filter(visible).length;
  const cn = challengePins.filter(challengeOn).length;
  el('count').textContent = `${n} of ${placed.length} spots on the map · ${cn} exploration pin${cn === 1 ? '' : 's'} · ${found.size} found · updated ${dateFmt.format(D(MAP.updated))}`;
  if (challengeChip) {
    challengeChip.lastChild.textContent = `Exploration ${cn}`;
    challengeChip.setAttribute('aria-pressed', String(state.showChallenges));
    challengeChip.setAttribute('aria-label', `Exploration challenges, ${cn} pins`);
  }
  if (selected && !shown(selected)) select(null);
  paintFound();
  applyList();
  syncHash();
  draw();
}
/** The list under the map follows the same search, category and region as the pins. */
function applyList() {
  const match = (p) => p.w ? visible(p) : (!state.q || hay(p).includes(state.q));
  for (const b of document.querySelectorAll('#plist button[data-id], #ulist button[data-id]')) {
    const p = byId.get(b.dataset.id);
    b.parentElement.hidden = !(p && match(p));
  }
  for (const g of document.querySelectorAll('#plist .reg, #ulist .reg')) {
    g.hidden = ![...g.querySelectorAll('li')].some((li) => !li.hidden);
  }
}

/* ---------- lists below the map ---------- */
function row(p) {
  const b = h('button', { type: 'button', 'data-id': p.id, style: `--c:${CATS[p.cat].color}` }, h('i', { 'aria-hidden': 'true' }), h('span', {}, h('b', { text: p.name }), h('small', { text: `${CATS[p.cat].one || CATS[p.cat].label.replace(/s$/, '')} · ${p.area}` })), h('span', { class: 'lab ' + p.status, text: p.status }));
  b.addEventListener('click', () => { el('main').scrollIntoView({ behavior: RM ? 'auto' : 'smooth' }); select(p, false, true); });
  return h('li', {}, b);
}
const plist = el('plist');
const groups = [...MAP.regions.map((r) => ({ name: r.name, blurb: r.blurb, items: placed.filter((p) => p.region === r.id) })), { name: 'Region not confirmed', blurb: 'Placed by the town a guide names; which official region it belongs to is not confirmed yet.', items: placed.filter((p) => p.region === null) }];
for (const g of groups) if (g.items.length) plist.append(h('div', { class: 'reg' }, h('h3', {}, g.name, h('small', { text: g.blurb })), h('ul', { class: 'plist' }, ...g.items.sort((a, b) => a.name.localeCompare(b.name)).map(row))));
const unplaced = places.filter((p) => !p.w);
const ulist = el('ulist');
if (unplaced.length) ulist.append(h('div', { class: 'reg' }, h('ul', { class: 'plist' }, ...unplaced.map(row)))); else el('unplaced').hidden = true;
function paintLeads() {
  FEED = window.LEONIDA_FEED || FEED;
  latest = FEED.latestPatch && FEED.latestPatch.version ? FEED.latestPatch : null;
  const leads = el('leads');
  if (!leads) return;
  const fresh = (FEED.intel || []).filter((i) => (i.cat === 'secret' || i.cat === 'cheat') && i.status !== 'Official' && safe(i.url)).slice(0, 8);
  leads.replaceChildren();
  for (const i of fresh) leads.append(h('div', { class: 'lead' }, h('span', { class: 'lab ' + i.status, text: i.status }), ' ', h('a', { href: i.url, target: '_blank', rel: 'noopener', text: i.title }), h('small', { text: i.publisher + (i.date ? ' · ' + dateFmt.format(D(i.date)) : '') })));
  const box = el('fresh'); if (box) box.hidden = !fresh.length;
  if (selected && selected.sources) select(selected, true, false);
}
if (el('fresh')) el('fresh').hidden = true;

/* ---------- start ---------- */
resize();
refresh();
const startPlace = boot.p ? places.find((p) => p.id === boot.p) : (boot.c ? challengeById.get(boot.c) || null : null);
// First view: downtown Vice City, tilted, close enough that the blocks stand up (or straight down in 2D).
// A shared link to a spot, with no camera of its own, starts from the whole state so the flight shows where it is.
const VC = W([496, 506]);
for (const b of document.querySelectorAll('#view button')) b.setAttribute('aria-pressed', String(b.dataset.v === view));
if (boot.cam) { shareCam = true; Object.assign(cam, boot.cam); }
else if (startPlace) fitAll(placed, false, view === '2d' ? 0 : PITCH3D);
else if ((boot.region || boot.q || (boot.cats && boot.cats.length !== MAP_CATS.length)) && placed.filter(visible).length) fitAll(placed.filter(visible), false, view === '2d' ? 0 : PITCH3D);
else Object.assign(cam, { x: VC[0], y: VC[1], dist: cw > 860 ? 3.2 : 2.6, yaw: view === '2d' ? 0 : -0.18, pitch: view === '2d' ? 0 : PITCH3D });
if (startPlace) select(startPlace, !!boot.cam);
hashWrite = true;
if (location.hash) syncHash(pendingDest || (shareCam ? currentCam() : null));
addEventListener('hashchange', () => {
  const s = parseMapHash(location.hash, { regions: MAP.regions.map((r) => r.id) });
  state.cats = new Set(s.cats || MAP_CATS);
  state.region = s.region;
  state.q = (s.q || '').trim().toLowerCase();
  state.hideFound = s.hf;
  state.showChallenges = s.c ? true : s.cl;
  for (const [id, b] of chipBtns) b.setAttribute('aria-pressed', String(state.cats.has(id)));
  regSel.value = state.region || '';
  el('q').value = s.q || '';
  el('hide-found').setAttribute('aria-pressed', String(state.hideFound));
  if (s.v && s.v !== view) {
    view = s.v;
    for (const b of document.querySelectorAll('#view button')) b.setAttribute('aria-pressed', String(b.dataset.v === view));
  }
  if (s.cam) { shareCam = true; pendingDest = null; Object.assign(cam, s.cam); anim = null; zoomTo = null; }
  const openHashed = () => {
    const p = s.p ? places.find((x) => x.id === s.p) || null : (s.c ? challengeById.get(s.c) || null : null);
    if (p !== selected) {
      const write = hashWrite; hashWrite = false; select(p, !!s.cam || !p); hashWrite = write;
    } else if (!s.cam && (s.region || s.q)) {
      const list = placed.filter(visible);
      if (list.length) fitAll(list);
    }
    refresh();
  };
  if (s.c && !challengeById.has(s.c)) { loadChallenges().then(openHashed); return; }
  if ((s.p || s.q) && places.some((p) => p.summary == null)) { loadDetails().then(openHashed); return; }
  openHashed();
});
if (document.fonts?.ready) document.fonts.ready.then(() => { sprites.clear(); TAGM = null; draw(); });
if (view !== '2d') loadWorld();
else prefetchMapTiles();
// Phones drop a canvas when the tab has used too much bitmap memory. Keep the
// flat map: throw away tile images, and if 3D was on, come back to 2D.
function dropCityBuffers() {
  cache.ok = false; ahead.ok = false; old.ok = false; old.t = 0;
  releasePins();
  for (const b of [front, back, prev, aheadBuf]) if (b) releaseCanvas(b.cv);
  releaseCanvas(partialCv);
  for (const sp of sprites.values()) releaseCanvas(sp.cv);
  sprites.clear();
  for (const s of tileSlots.values()) { s.img.onload = null; s.img.src = ''; }
  tileSlots.clear();
}
canvas.addEventListener('contextlost', (e) => {
  e.preventDefault();
  dropCityBuffers();
  if (view !== '2d') setView('2d', false);
});
canvas.addEventListener('contextrestored', () => {
  ctx = canvas.getContext('2d');
  prefetchMapTiles();
  draw();
});
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  dropCityBuffers();
  if (view !== '2d') setView('2d', false);
});
canvas.addEventListener('webglcontextrestored', () => { if (ctx) draw(); });
if (boot.p || boot.q) loadDetails().then(() => { if (boot.q) refresh(); if (selected && selected.summary != null) select(selected, true, false); });
if (boot.c) loadChallenges().then(() => { const p = challengeById.get(boot.c); if (p && (!selected || selected.id !== p.id)) select(p, !!boot.cam); refresh(); });
// Feed and exploration pins are not needed for the first picture. Load them on the next frame.
requestAnimationFrame(() => { loadFeed(); if (!boot.c) loadChallenges().then(() => refresh()); });
// Another tab (a guide page, or this map) writes the same leonida-found-v1 list.
// The storage event fires here, not in the tab that wrote it.
addEventListener('storage', (e) => {
  const key = window.LeonidaFound ? window.LeonidaFound.KEY : FOUND_KEY;
  if (e.key !== key && e.key != null) return;
  const next = loadFound();
  if (next.size === found.size && [...next].every((id) => found.has(id))) return;
  found = next;
  refresh();
});
})();
