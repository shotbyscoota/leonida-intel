/* GTADROPZ · The map, drawn on the GPU.
   The map page loads this file on every browser with WebGL2 (the head script in map.html decides, and
   ?map=legacy forces the old one); map.js, the plain 2D canvas map, is the fallback for the rest.
   This file and map.js share the page around the map word for word: the hash links (#p=..., x/y/z/yaw/pitch
   in km), the found progress, the filters, the card and the list. What is new is the drawing: MapLibre GL JS
   (dist/vendor, BSD-3-Clause) on vector tiles cut from content/map/leonida.json by tools/map-gl/build.mjs.
   Every frame is drawn from the map data itself, so there is no picture to slide, stretch or lose:
   a pan, a pinch or a zoom keeps every pin on its spot and every block standing, on phones too.
   First paint reads window.LEONIDA_PINS (data/pins.<hash>.js): pin fields, filters and the light
   outline. Place cards (steps, sources, summary, photos) load from data/details.<hash>.js when a pin
   opens; the latest patch (data/feed.js) and exploration pins (data/challenges.js) after the first frame.
   Every string from the data is set with textContent (or drawn into a picture), never parsed as HTML. */
(() => {
'use strict';
if (!window.__leonidaGL) return;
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

/* ---------- the GPU map ----------
   MapLibre GL JS (BSD-3-Clause, copied as published into dist/vendor by tools/map-gl/build.mjs) draws the
   whole map on the GPU every frame: land, water, roads, about 8,000 buildings as real 3D blocks, and every
   pin. Nothing is a cached picture, so a drag, a pinch or a wheel never shows a stretched or sliding
   snapshot, and the pins stay on their spots while the map moves. The map itself comes as vector tiles
   (dist/tiles/v<hash>/), cut from content/map/leonida.json: only the tiles in view load, and at street
   level that is a handful of small files. Text (pin names, places, regions) is drawn once into small
   images (the site's own fonts, no glyph server) and placed by MapLibre, which keeps names from piling up.
   Positions: km on the game map (as in map.js) <-> a stand-in longitude/latitude on the equator, K km per
   degree, where Web Mercator keeps shapes and distances true over the whole state. */
const VT = (() => { try { return JSON.parse(el('vtiles').textContent); } catch (e) { return null; } })();
const K = (VT && VT.K) || 111.32, DEG = 180 / Math.PI;
const LL = (w) => [w[0] / K, w[1] / K];
const stage = $('.stage');
const PITCH3D = 0.92, MIN_D = 0.06, MAX_D = 70;
const phoneMap = matchMedia('(max-width: 860px), (pointer: coarse)').matches;
let view = '3d';
// Phones open flat, as the canvas map's phones did (the owner's rule of 13 Dec); 3D is one tap away.
try {
  const saved = localStorage.getItem('leonida-map-view');
  if (saved === '2d' || saved === '3d') view = saved;
  else if (phoneMap) view = '2d';
} catch (e) { if (phoneMap) view = '2d'; }
let selected = null, hover = null;
let map = null, ready = false, canvas = null;
const focusMap = () => { if (canvas) canvas.focus({ preventScroll: true }); };

/* ---------- the free part of the map (not under the filter panel or the open card) ---------- */
// The camera centres and fits inside it (MapLibre "padding"), so a selected pin is never hidden by a panel.
let free = { l: 0, r: 0, t: 0, b: 0 }, cw = 0, ch = 0;
function measureFree() {
  const c = stage.getBoundingClientRect();
  cw = c.width; ch = c.height;
  const wide = cw > 860;
  const box = (e) => { const r = e.getBoundingClientRect(); return { l: r.left - c.left, r: r.right - c.left, t: r.top - c.top, b: r.bottom - c.top, w: r.width }; };
  free = { l: 0, r: cw, t: 0, b: ch };
  const hr = el('hud').getBoundingClientRect();
  if (wide) free.l = Math.min(cw * 0.45, hr.right - c.left + 12); else free.t = Math.min(ch * 0.5, hr.bottom - c.top + 8);
  if (!el('card').hidden) { const k = el('card').getBoundingClientRect(); if (wide) free.r = Math.max(free.l + 200, k.left - c.left - 12); else free.b = Math.max(free.t + 140, k.top - c.top - 8); }
  const ctrl = box($('.ctrl'));
  // phone with a card open: the buttons sit in a row along the top, not in a column on the right
  if (!wide) { if (ctrl.w > cw / 2) free.t = Math.max(free.t, ctrl.b + 6); else free.r = Math.min(cw - 58, ctrl.w ? ctrl.l - 6 : cw - 58); }
}
// MapLibre throws on a negative inset. A hidden panel measures 0 x 0, which made top negative on phones with a card open.
const pad = () => ({ left: Math.max(0, Math.round(free.l)), right: Math.round(Math.max(0, cw - free.r)), top: Math.max(0, Math.round(free.t)), bottom: Math.round(Math.max(0, ch - free.b)) });

/* ---------- camera: the old km camera <-> MapLibre ---------- */
// A shared link keeps the canvas map's numbers (#x=&y=&z=&yaw=&pitch=, z = camera distance in km). The
// canvas map showed F/dist pixels per km at the centre (F: its focal length); MapLibre shows
// 512 * 2^zoom / (360 K) pixels per km. Same picture scale, so the same link opens the same view.
const F = () => Math.max(200, Math.min(free.r - free.l, (free.b - free.t) * 1.25) * 1.05);
const zoomOf = (d) => Math.log2(F() * 360 * K / (512 * d));
const distOf = (z) => F() * 360 * K / (512 * 2 ** z);
const cam = { x: (bx0 + bx1) / 2, y: (by0 + by1) / 2, dist: 30, yaw: -0.18, pitch: PITCH3D };
function readCam() {
  if (!map) return;
  const c = map.getCenter();
  cam.x = c.lng * K; cam.y = c.lat * K; cam.dist = distOf(map.getZoom()); cam.yaw = map.getBearing() / DEG; cam.pitch = map.getPitch() / DEG;
}
function camOpts(to) {
  const o = {};
  if (to.x != null && to.y != null) o.center = [to.x / K, to.y / K];
  if (to.dist != null) o.zoom = zoomOf(Math.min(MAX_D, Math.max(MIN_D, to.dist)));
  if (to.yaw != null) o.bearing = to.yaw * DEG;
  if (to.pitch != null) o.pitch = Math.min(65, to.pitch * DEG);
  return o;
}
let pendingCam = null, pendingFit = null, padWait = false;
/** Fly the camera somewhere: a long trip lifts off and comes down (flyTo), a short one glides (easeTo). */
function fly(to, animate = true) {
  // before the map exists: remember it (a shared link fits the state first, then flies to the spot)
  if (!map) { pendingCam = { ...to, animate }; if (!pendingFit) Object.assign(cam, to); return; }
  const o = { ...camOpts(to), padding: pad() };
  if (!animate || RM) { map.jumpTo(o); return; }
  const dz = o.zoom != null ? Math.abs(o.zoom - map.getZoom()) : 0;
  let dpx = 0;
  if (o.center) { const a = map.project(map.getCenter()), b = map.project(o.center); dpx = Math.hypot(a.x - b.x, a.y - b.y); }
  if (dz > 1.6 || dpx > Math.max(cw, ch) * 1.2) map.flyTo({ ...o, essential: true, speed: 1.5, curve: 1.35, maxDuration: 2200 });
  else map.easeTo({ ...o, essential: true, duration: 700 });
}
/** Fit the camera to a set of pins (or, for the whole list, the whole state). */
function fitAll(list = placed, animate = true, pitch = view === '2d' ? 0 : PITCH3D) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  const add = ([x, y]) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); };
  for (const p of list) if (p.w) add(p.w);
  if (!list.length || list.length === placed.length) { add([bx0, by0]); add([bx1, by1]); }
  if (!isFinite(x0)) return;
  if (x1 - x0 < 0.6) { x0 -= 0.3; x1 += 0.3; }
  if (y1 - y0 < 0.6) { y0 -= 0.3; y1 += 0.3; }
  const b = [[x0 / K, y0 / K], [x1 / K, y1 / K]];
  if (!map) { pendingCam = null; pendingFit = { b, pitch }; return; }
  fitBox(b, pitch, animate);
}
function fitBox(b, pitch, animate) {
  map.setPadding(pad());
  const hintH = el('hint').hidden || getComputedStyle(el('hint')).display === 'none' ? 0 : 34;
  const m = 28, tilt = pitch > 0.1;
  map.fitBounds(b, {
    padding: { top: m + (tilt ? 46 : 0), bottom: m + hintH, left: m + 20, right: m + 20 },
    pitch: Math.min(65, pitch * DEG), bearing: view === '2d' ? 0 : map.getBearing(),
    duration: animate && !RM ? 1100 : 0, essential: true, maxZoom: zoomOf(0.9),
  });
}
/** Move the vanishing point into the free part of the map (after a panel opens, closes or resizes). */
function syncPadding(animate) {
  if (!map) return;
  const p = pad(), q = map.getPadding();
  if (p.left === q.left && p.right === q.right && p.top === q.top && p.bottom === q.bottom) return;
  // never fight a finger: wait for the gesture to end
  if (map.isMoving()) { padWait = true; return; }
  if (animate && !RM) map.easeTo({ padding: p, duration: 300 }); else map.setPadding(p);
}
// Quick taps add up: each step starts from where the last one is going, as on the canvas map.
let zoomGoal = null;
function zoomBy(k) {
  if (!map) return;
  const from = zoomGoal !== null && map.isZooming() ? zoomGoal : map.getZoom();
  zoomGoal = Math.min(map.getMaxZoom(), Math.max(map.getMinZoom(), from - Math.log2(k)));
  map.easeTo({ zoom: zoomGoal, duration: RM ? 0 : 320, padding: pad() });
}

/* ---------- pictures: pins, name tags and place names, drawn once with the site's fonts ---------- */
const PR = 2;                                   // image pixel ratio (crisp on phones, cheap on GPUs)
const STEM = { '3d': 44, '2d': 18 };            // stem from the ground dot to the head, px at full size
const NEON = 0.75;                              // the softer neon of the canvas map (about a quarter less glow)
const TAG_FONT = '700 12px "DM Sans", system-ui, sans-serif';
function pic(w, hh, draw) {
  const cv = document.createElement('canvas');
  cv.width = Math.ceil(w * PR); cv.height = Math.ceil(hh * PR);
  const c = cv.getContext('2d', { willReadFrequently: true });
  c.scale(PR, PR);
  draw(c);
  const data = c.getImageData(0, 0, cv.width, cv.height);
  cv.width = 0; cv.height = 0;
  return data;
}
function headShape(c, cat, x, y, r) {
  c.beginPath();
  if (cat === 'challenge') c.arc(x, y, r, 0, Math.PI * 2);
  else { c.moveTo(x, y - r); c.lineTo(x + r, y); c.lineTo(x, y + r); c.lineTo(x - r, y); c.closePath(); }
}
function tickAt(c, x, y, s) {
  c.save(); c.translate(x, y); c.scale(s / 16, s / 16);
  c.fillStyle = '#4dff88'; c.beginPath(); c.arc(8, 8, 7, 0, Math.PI * 2); c.fill();
  c.strokeStyle = '#0b0a0c'; c.lineWidth = 1.2; c.stroke();
  c.strokeStyle = '#fff6ee'; c.lineWidth = 1.8; c.lineCap = 'round'; c.lineJoin = 'round';
  c.beginPath(); c.moveTo(4.3, 8.3); c.lineTo(7, 11); c.lineTo(11.7, 5.1); c.stroke();
  c.restore();
}
/** A pin: dark plate, glowing stem, the ground dot on the exact spot (solid pins only), the head. */
function pinPic(v, cat, solid, got) {
  const col = CATS[cat].color, S = STEM[v], W = 40, H = 20 + S + 8, x = 20, hy = 20, gy = 20 + S;
  return pic(W, H, (c) => {
    for (const [w, a] of [[14, 0.09], [7, 0.21], [1.6, 0.95]]) { c.globalAlpha = a; c.fillStyle = col; c.fillRect(x - w / 2, hy, w, gy - hy); }
    c.globalAlpha = 0.92; c.fillStyle = 'rgba(11,10,12,0.9)'; c.beginPath(); c.arc(x, hy, 10, 0, Math.PI * 2); c.fill();
    if (solid) {
      c.globalAlpha = 1;
      c.fillStyle = 'rgba(11,10,12,0.85)'; c.beginPath(); c.arc(x, gy, 5.6, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#fff3e4'; c.beginPath(); c.arc(x, gy, 4.4, 0, Math.PI * 2); c.fill();
      c.fillStyle = col; c.beginPath(); c.arc(x, gy, 2.8, 0, Math.PI * 2); c.fill();
    }
    c.fillStyle = col; c.strokeStyle = col;
    c.globalAlpha = solid ? 0.09 : 0.08; c.beginPath(); c.arc(x, hy, 19.2, 0, Math.PI * 2); c.fill();
    c.globalAlpha = solid ? 0.19 : 0.16; c.beginPath(); c.arc(x, hy, 12.4, 0, Math.PI * 2); c.fill();
    c.globalAlpha = 1;
    if (solid) { headShape(c, cat, x, hy, 8); c.fill(); c.fillStyle = '#fff6ee'; c.globalAlpha = 0.92; headShape(c, cat, x, hy, 3.1); c.fill(); }
    else { c.lineWidth = 2.2; headShape(c, cat, x, hy, 7); c.stroke(); c.strokeStyle = '#fff6ee'; c.globalAlpha = 0.85; c.lineWidth = 1.3; headShape(c, cat, x, hy, 3.1); c.stroke(); }
    c.globalAlpha = 1;
    if (got) tickAt(c, x + 5, hy + 5, 14);
  });
}
/** The selected or hovered pin: full size, a brighter stem, and for the selected one a crosshair on its spot. */
function selPic(v, cat, solid, isSel, got) {
  const col = CATS[cat].color, S = STEM[v], W = 56, H = 28 + S + 18, x = 28, hy = 28, gy = 28 + S, r = 11;
  return pic(W, H, (c) => {
    const stems = isSel ? [[14, 0.1], [6, 0.28], [2, 1]] : [[8, 0.08], [3.2, 0.24], [1.45, 0.95]];
    for (const [w, a] of stems) { c.globalAlpha = a * (a < 0.5 ? NEON : 1); c.fillStyle = col; c.fillRect(x - w / 2, hy, w, gy - hy); }
    if (isSel) {
      c.globalAlpha = 0.9; c.strokeStyle = '#fff3e4'; c.lineWidth = 1.5;
      c.beginPath(); c.arc(x, gy, 7, 0, Math.PI * 2); c.stroke();
      c.beginPath(); for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { c.moveTo(x + dx * 10, gy + dy * 10); c.lineTo(x + dx * 17, gy + dy * 17); } c.stroke();
    }
    if (solid) {
      c.globalAlpha = 1;
      c.fillStyle = 'rgba(11,10,12,0.85)'; c.beginPath(); c.arc(x, gy, 6.6, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#fff3e4'; c.beginPath(); c.arc(x, gy, 5.2, 0, Math.PI * 2); c.fill();
      c.fillStyle = col; c.beginPath(); c.arc(x, gy, 3.3, 0, Math.PI * 2); c.fill();
    }
    c.globalAlpha = isSel ? 0.21 : 0.12; c.fillStyle = col; c.beginPath(); c.arc(x, hy, r * 2.2, 0, Math.PI * 2); c.fill();
    c.globalAlpha = 1; c.fillStyle = 'rgba(11,10,12,0.92)'; c.beginPath(); c.arc(x, hy, r + 3, 0, Math.PI * 2); c.fill();
    c.globalAlpha = 0.95;
    if (solid) { c.fillStyle = col; headShape(c, cat, x, hy, r); c.fill(); c.fillStyle = '#fff6ee'; c.globalAlpha = 0.9; headShape(c, cat, x, hy, r * 0.38); c.fill(); }
    else { c.strokeStyle = col; c.lineWidth = 2.4; headShape(c, cat, x, hy, r); c.stroke(); c.strokeStyle = '#fff6ee'; c.globalAlpha = 0.9; c.lineWidth = 1.3; headShape(c, cat, x, hy, r * 0.38); c.stroke(); }
    c.globalAlpha = 1;
    if (got) tickAt(c, x + r * 0.3, hy + r * 0.3, r * 0.9);
  });
}
let TAGM = null;
/** A name tag: dark box, the category colour down its left edge, the name. */
// One small canvas measures every label: iOS counts canvas memory, and the Dec 13 black map was canvases piling up.
let tagMc = null;
const measurer = () => tagMc || (tagMc = document.createElement('canvas').getContext('2d'));
/** A tag's label (long names cut) and its size in CSS px; the same numbers place it on the map. */
function tagSize(text) {
  measurer().font = TAG_FONT;
  if (!TAGM) { const m = tagMc.measureText('HÑgjpy()'); TAGM = { asc: Math.ceil(m.actualBoundingBoxAscent || 10), desc: Math.ceil(m.actualBoundingBoxDescent || 3) }; }
  const label = text.length > 34 ? text.slice(0, 32) + '…' : text;
  return { label, w: Math.ceil(tagMc.measureText(label).width) + 17, th: TAGM.asc + TAGM.desc + 9 };
}
function tagPic(text, col, textCol) {
  const { label, w, th } = tagSize(text);
  return pic(w, th, (c) => {
    c.fillStyle = 'rgba(11,10,12,0.9)'; c.fillRect(0, 0, w, th);
    c.fillStyle = col; c.fillRect(0, 0, 3, th);
    c.font = TAG_FONT; c.textBaseline = 'alphabetic'; c.fillStyle = textCol; c.fillText(label, 10, 5 + TAGM.asc);
  });
}
/** A place name: small caps with a dark outline, the canvas map's colours (water blue, parks green). */
function areaPic(a) {
  const name = a.name.toUpperCase(), font = '700 11px "DM Sans", system-ui, sans-serif';
  const mc = measurer(); mc.font = font;
  if ('letterSpacing' in mc) mc.letterSpacing = '1px';
  const w = Math.ceil(mc.measureText(name).width) + 12, hh = 20;
  if ('letterSpacing' in mc) mc.letterSpacing = '0px';
  return pic(w, hh, (c) => {
    c.font = font; c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineJoin = 'round';
    if ('letterSpacing' in c) c.letterSpacing = '1px';
    c.strokeStyle = 'rgba(11,10,12,0.85)'; c.lineWidth = 3; c.strokeText(name, w / 2, hh / 2);
    c.fillStyle = a.kind === 'lake' ? '#7ab8ff' : a.kind === 'park' ? '#4dff88' : '#fff3e4'; c.fillText(name, w / 2, hh / 2);
  });
}
/** A region name: the poster font, sunset gradient, pink glow (34 px; MapLibre scales it by zoom). */
function regionPic(name) {
  const size = 34, font = `400 ${size}px Anton, Impact, sans-serif`;
  const mc = measurer(); mc.font = font;
  const m = mc.measureText(name), tw = Math.ceil(m.width);
  const asc = Math.ceil(m.actualBoundingBoxAscent || size * 0.75), desc = Math.ceil(m.actualBoundingBoxDescent || 0);
  const padx = Math.ceil(size * 0.6) + 4, w = tw + padx * 2, hh = asc + desc + padx * 2;
  return pic(w, hh, (c) => {
    c.font = font; c.textAlign = 'center'; c.textBaseline = 'alphabetic'; c.lineJoin = 'round';
    const bx = w / 2, by = padx + asc;
    c.shadowColor = 'rgba(255,46,126,0.6)'; c.shadowBlur = Math.max(4, size * 0.34);
    c.lineWidth = Math.max(3, size * 0.14); c.strokeStyle = 'rgba(11,10,12,0.92)'; c.strokeText(name, bx, by);
    c.shadowBlur = 0;
    const gr = c.createLinearGradient(bx - tw / 2, 0, bx + tw / 2, 0); gr.addColorStop(0, '#ff2e7e'); gr.addColorStop(1, '#ff8a1f');
    c.fillStyle = gr; c.fillText(name, bx, by);
  });
}
function numPic(cat, n) {
  return pic(22, 22, (c) => {
    c.beginPath(); c.arc(11, 11, 9, 0, Math.PI * 2); c.fillStyle = 'rgba(11,10,12,0.9)'; c.fill();
    c.lineWidth = 2; c.strokeStyle = CATS[cat].color; c.stroke();
    c.fillStyle = '#fff3e4'; c.font = '700 10px "DM Sans", system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(String(n), 11, 11.5);
  });
}
const placeOf = (id) => byId.get(id) || challengeById.get(id) || null;
/** MapLibre asks for each picture the first time a layer needs it (styleimagemissing). */
function makePic(id) {
  const [kind, a, b, c2, d] = id.split('|');
  if (kind === 'pin') return pinPic(a, b, c2 === 'e', d === 'f');
  if (kind === 'psel') return selPic(a, b, c2 === 'e', d === 's', id.endsWith('|f'));
  if (kind === 'tag' || kind === 'tagsel') { const p = placeOf(a); return p ? tagPic(p.layer === 'challenge' ? p.name : p.name, CATS[p.cat].color, kind === 'tagsel' ? '#ffd23f' : '#fff3e4') : null; }
  if (kind === 'mtag') { const p = placeOf(a), m = p && p.mw[+b]; return m ? tagPic(m.label, CATS[p.cat].color, '#fff3e4') : null; }
  if (kind === 'num') return numPic(a, +b);
  if (kind === 'area') { const ar = AREAS_BY_RANK[+a]; return ar ? areaPic(ar) : null; }
  if (kind === 'reg') { const r = REG[a]; return r ? regionPic(r.name.toUpperCase()) : null; }
  return null;
}

/* ---------- the style: layers in the canvas map's colours ---------- */
// Widths and fades follow the canvas map's formulas, which were written against the camera distance d
// (km); each becomes a zoom curve sampled every half zoom level.
const ZS = []; for (let z = 8; z <= 20.01; z += 0.5) ZS.push(z);
const byD = (fn) => ['interpolate', ['linear'], ['zoom'], ...ZS.flatMap((z) => [z, +fn(distOf(z)).toFixed(4)])];
const ZL = (stops) => ['interpolate', ['linear'], ['zoom'], ...stops.flat()];
const pxPerM = (z) => 512 * 2 ** z / (360 * K * 1000);
const metres = (m) => ['interpolate', ['exponential', 2], ['zoom'], 8, m * pxPerM(8), 22, m * pxPerM(22)];
const zk = (d) => Math.min(3, Math.max(0.7, 2.4 / d));
const ROAD = '#33284a';
function buildStyle() {
  const tileUrl = new URL(VT.dir + '/', document.baseURI).href + '{z}/{x}/{y}.pbf';
  const vt = (id, layer, type, extra) => ({ id, type, source: 'vt', 'source-layer': layer, ...extra });
  const fill = (id, layer, color, opacity, extra = {}) => vt(id, layer, 'fill', { ...extra, paint: { 'fill-color': color, 'fill-opacity': opacity, 'fill-antialias': true } });
  const line = (id, layer, extra) => vt(id, layer, 'line', { layout: { 'line-join': 'round', 'line-cap': 'round' }, ...extra });
  // A glow is a few strokes of one line, wide and faint under thin and bright. w is px, or a function of
  // the camera distance (a zoom curve: MapLibre only allows those at the top of an expression).
  const glowLines = (id, layer, color, widths, filter, extra = {}) => widths.map(([w, a], i) => line(`${id}-${i}`, layer, {
    ...extra, ...(filter ? { filter } : {}),
    paint: {
      'line-color': color, 'line-opacity': a,
      'line-width': typeof w === 'function' ? byD(w) : w,
      ...(i < widths.length - 1 ? { 'line-blur': typeof w === 'function' ? byD((d) => w(d) * 0.5) : w * 0.5 } : {}),
    },
  }));
  const k = (kind) => ['==', ['get', 'k'], kind];
  const Z = (d) => +zoomOf(d).toFixed(2);
  // sea grid every 2 km, like the canvas map
  const grid = [];
  const g0x = Math.floor((bx0 - 10) / 2) * 2, g1x = bx1 + 10, g0y = Math.floor((by0 - 8) / 2) * 2, g1y = by1 + 8;
  for (let x = g0x; x <= g1x; x += 2) grid.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [LL([x, g0y]), LL([x, g1y])] } });
  for (let y = g0y; y <= g1y; y += 2) grid.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [LL([g0x, y]), LL([g1x, y])] } });
  const empty = { type: 'FeatureCollection', features: [] };
  const SHOW = { county: 40, town: 16, key: 9, park: 8, lake: 12, island: 6, district: 5 };
  const areaLayers = Object.entries(SHOW).map(([kind, lim]) => ({
    id: 'area-' + kind, type: 'symbol', source: 'areas', filter: ['==', ['get', 'kind'], kind],
    minzoom: Z(lim), ...(kind === 'district' || kind === 'island' ? { maxzoom: Z(3.5) } : {}),
    layout: { 'icon-image': ['get', 'img'], 'icon-allow-overlap': false, 'icon-padding': 4, 'symbol-sort-key': ['get', 'rank'], 'icon-pitch-alignment': 'viewport', 'icon-rotation-alignment': 'viewport' },
    paint: { 'icon-opacity': ZL([[Z(lim), 0], [Z(lim * 0.6), 0.85]]) },
  }));
  const ringLayer = (prec, maxD, alpha) => ({
    id: 'ring-' + prec, type: 'circle', source: 'pins', minzoom: Z(20), maxzoom: Z(maxD), filter: ['==', ['get', 'prec'], prec],
    paint: {
      'circle-radius': ['interpolate', ['exponential', 2], ['zoom'], 8, ['*', ['get', 'rm'], pxPerM(8)], 22, ['*', ['get', 'rm'], pxPerM(22)]],
      'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': ['get', 'col'], 'circle-stroke-width': 1.2,
      'circle-stroke-opacity': ZL([[Z(20), 0], [Z(15), alpha]]), 'circle-pitch-alignment': 'map', 'circle-pitch-scale': 'map',
    },
  });
  const S = STEM[view];
  return {
    version: 8,
    light: { anchor: 'viewport', color: '#ffffff', intensity: 0.68, position: [1.5, 210, 25] },
    sources: {
      vt: { type: 'vector', tiles: [tileUrl], minzoom: VT.minzoom, maxzoom: VT.maxzoom, bounds: VT.bounds },
      grid: { type: 'geojson', data: { type: 'FeatureCollection', features: grid } },
      areas: { type: 'geojson', data: empty }, regions: { type: 'geojson', data: empty },
      pins: { type: 'geojson', data: empty, buffer: 64 }, sel: { type: 'geojson', data: empty }, more: { type: 'geojson', data: empty }, tagsrc: { type: 'geojson', data: empty, buffer: 0 },
    },
    layers: [
      { id: 'grid', type: 'line', source: 'grid', paint: { 'line-color': '#19e3d0', 'line-width': 1, 'line-opacity': 0.06 } },
      fill('lake', 'lake', '#0c2a33', 1),
      fill('land', 'land', '#171021', 1),
      fill('shallow', 'shallow', '#0f3a44', 0.55),
      fill('sand', 'sand', '#e8c98a', 0.13),
      fill('park', 'park', '#4dff88', 0.09),
      fill('urban', 'urban', '#fff3e4', 0.045),
      fill('paved', 'paved', '#fff3e4', 0.12),
      fill('road-surface', 'road', ROAD, byD((d) => Math.min(1, Math.max(0, (7 - d) / 2.5))), { minzoom: 14 }),
      line('hw-asphalt', 'roads', { filter: k('hw'), minzoom: 13, paint: { 'line-color': ROAD, 'line-width': metres(28), 'line-opacity': byD((d) => Math.min(1, Math.max(0, (7 - d) / 2.5))) } }),
      line('rail', 'rail', { minzoom: 11, paint: { 'line-color': '#19e3d0', 'line-width': byD((d) => Math.max(0.8, zk(d) * 0.6)), 'line-opacity': byD((d) => 0.3 * Math.min(1, Math.max(0, (16 - d) / 8))) } }),
      ...[['minor', 0.3, 6, 3, 0.7, 0.5, 1.8, 2.6], ['st', 0.45, 12, 6, 0.85, 0.75, 2.4, 2.8], ['main', 0.62, 24, 10, 1.05, 1.05, 3.2, 3]].flatMap(([kind, A, d0, dd, wmin, wk, smin, sk]) => {
        const a = (d) => A * Math.min(1, Math.max(0, (d0 - d) / dd)), w = (d) => Math.max(wmin, zk(d) * wk);
        return [
          line(`${kind}-soft`, 'roads', { filter: k(kind), paint: { 'line-color': '#fff3e4', 'line-width': byD((d) => Math.max(smin, w(d) * sk)), 'line-opacity': byD((d) => a(d) * 0.4), 'line-blur': byD((d) => Math.max(smin, w(d) * sk) * 0.4) } }),
          line(`${kind}-core`, 'roads', { filter: k(kind), paint: { 'line-color': '#fff3e4', 'line-width': byD(w), 'line-opacity': byD(a) } }),
        ];
      }),
      ...glowLines('hw', 'roads', '#ffb547', [[(d) => Math.max(5, zk(d) * 6), 0.07 * NEON * 1.6], [(d) => Math.max(1.25, zk(d) * 1.35), 0.92 * NEON]], k('hw')),
      ...glowLines('shore', 'shore', '#19e3d0', [[4.5, 0.07 * NEON * 1.5], [1.25, 0.62 * NEON]]),
      ...glowLines('coast', 'coast', '#ff2e7e', [[8, 0.055 * NEON * 1.6], [3.6, 0.16 * NEON * 1.4], [1.45, 0.95 * NEON]]),
      // 3D: blocks rise out of the ground as the camera comes in (the big ones from z13, the rest at z14,
      // when their tiles arrive) instead of popping in. A constant opacity of 1 lets MapLibre draw them
      // in one pass; anything less costs a second pass every frame.
      vt('bld', 'bld', 'fill-extrusion', {
        minzoom: 13, layout: { visibility: view === '3d' ? 'visible' : 'none' },
        paint: {
          'fill-extrusion-color': '#4a3860',
          'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 13, 0, 13.5, ['*', ['get', 'h'], ['get', 'b']], 14, ['*', ['get', 'h'], ['get', 'b']], 14.5, ['get', 'h']],
          'fill-extrusion-base': 0, 'fill-extrusion-opacity': 1, 'fill-extrusion-vertical-gradient': true,
        },
      }),
      // 2D: flat footprints, roof colour, the neon outline by class (cyan, pink mid-rise, orange tower)
      vt('bld-flat', 'bld', 'fill', {
        minzoom: 13, layout: { visibility: view === '2d' ? 'visible' : 'none' },
        paint: { 'fill-color': ZL([[13, '#4b3b66'], [15, '#6a5288']]), 'fill-opacity': ZL([[13, 0], [13.3, 1]]) },
      }),
      vt('bld-edge', 'bld', 'line', {
        minzoom: 13, layout: { visibility: view === '2d' ? 'visible' : 'none', 'line-join': 'miter' },
        paint: {
          'line-color': ['match', ['get', 'c'], 1, '#ff2e7e', 2, '#ffb547', '#19e3d0'],
          'line-width': ['interpolate', ['linear'], ['zoom'], 13, 0.6, 15, ['match', ['get', 'c'], 0, 1, 1.3], 17, ['match', ['get', 'c'], 0, 1.2, 1.6]],
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 13, 0, 13.3, ['match', ['get', 'c'], 0, 0.8, 1]],
        },
      }),
      ringLayer('region', 2, 0.18), ringLayer('area', 0.45, 0.28), ringLayer('near', 0.06, 0.28),
      ...areaLayers,
      {
        id: 'regions', type: 'symbol', source: 'regions',
        layout: {
          'icon-image': ['get', 'img'], 'icon-allow-overlap': false, 'icon-padding': 2, 'icon-pitch-alignment': 'viewport', 'icon-rotation-alignment': 'viewport',
          'icon-size': byD((d) => Math.max(11, Math.min(34, 0.75 * F() / d)) / 34),
        },
        paint: { 'icon-opacity': ['interpolate', ['linear'], ['zoom'], ...ZS.flatMap((z) => [z, ['*', +Math.min(1, Math.max(0.3, (distOf(z) - 3) / 12)).toFixed(3), ['case', ['get', 'dim'], 0.25, 1]]])] },
      },
      {
        id: 'pins', type: 'symbol', source: 'pins',
        layout: {
          'icon-image': ['get', 'img'], 'icon-anchor': 'bottom', 'icon-offset': [0, 8], 'icon-size': pinSize(),
          'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-pitch-alignment': 'viewport', 'icon-rotation-alignment': 'viewport', 'symbol-z-order': 'viewport-y',
        },
        paint: { 'icon-opacity': ['case', ['==', ['get', 'got'], 1], 0.72, 1] },
      },
      {
        id: 'tags', type: 'symbol', source: 'tagsrc', minzoom: Z(4),
        layout: {
          'icon-image': ['concat', 'tag|', ['get', 'id']], 'icon-anchor': ['match', ['get', 'side'], 'l', 'right', 'left'], 'icon-offset': tagOffset(S),
          'icon-allow-overlap': false, 'icon-padding': 0, 'icon-pitch-alignment': 'viewport', 'icon-rotation-alignment': 'viewport', 'symbol-sort-key': ['get', 'rank'],
        },
        paint: { 'icon-opacity': ZL([[Z(4), 0], [Z(3.2), 1]]) },
      },
      { id: 'more-dots', type: 'symbol', source: 'more', layout: { 'icon-image': ['get', 'img'], 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-pitch-alignment': 'viewport' } },
      { id: 'more-tags', type: 'symbol', source: 'more', layout: { 'icon-image': ['get', 'tag'], 'icon-anchor': 'left', 'icon-offset': [14, 0], 'icon-allow-overlap': false, 'icon-pitch-alignment': 'viewport', 'icon-rotation-alignment': 'viewport' } },
      {
        id: 'sel-pin', type: 'symbol', source: 'sel',
        layout: { 'icon-image': ['get', 'img'], 'icon-anchor': 'bottom', 'icon-offset': [0, 18], 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-pitch-alignment': 'viewport', 'icon-rotation-alignment': 'viewport' },
      },
      {
        id: 'sel-tag', type: 'symbol', source: 'sel', filter: ['==', ['get', 'sel'], 1],
        layout: { 'icon-image': ['concat', 'tagsel|', ['get', 'id']], 'icon-anchor': 'left', 'icon-offset': [17, -S], 'icon-allow-overlap': true, 'icon-pitch-alignment': 'viewport', 'icon-rotation-alignment': 'viewport' },
      },
    ],
  };
}
// Pins grow as the camera comes down, like the canvas map's (0.5625 x its zoom factor, full size by 10 km).
function pinScale(d) { return Math.min(1, Math.max(0.36, 0.5625 * Math.min(1.6, Math.max(0.6, 16 / d)) + (d < 6 ? 0.1 * (6 - Math.max(3, d)) / 3 : 0))); }
function pinSize() { return byD(pinScale); }

/* ---------- what the layers show: pins, the selected one, its extra spots ---------- */
const RINGM = { region: 3000, area: 600, near: 130 };
let pinsKey = '', selKey = '', moreKey = '', regKey = '';
function pinFeature(p) {
  const solid = !!EXACT[p.precision] || p.precision === 'near', got = found.has(p.id);
  return {
    type: 'Feature', geometry: { type: 'Point', coordinates: LL(p.w) },
    properties: { id: p.id, cat: p.cat, img: `pin|${view}|${p.cat}|${solid ? 'e' : 'h'}|${got ? 'f' : ''}`, got: got ? 1 : 0, prec: p.precision, rm: RINGM[p.precision] || 0, col: CATS[p.cat].color, sk: p.layer === 'challenge' ? 1 : 0 },
  };
}
function setAreas() {
  map.getSource('areas').setData({ type: 'FeatureCollection', features: AREAS_BY_RANK.map((a, i) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: LL(a.w || (a.w = W(a.pos))) }, properties: { kind: a.kind, img: 'area|' + i, rank: i } })) });
}
function updateSources() {
  const list = placed.concat(challengePins).filter((p) => p.w && shown(p));
  const pk = view + '|' + list.map((p) => p.id + (found.has(p.id) ? '+' : '')).join(',');
  if (pk !== pinsKey) { pinsKey = pk; map.getSource('pins').setData({ type: 'FeatureCollection', features: list.map(pinFeature) }); }
  const sel = [];
  for (const [p, isSel] of [[hover, false], [selected, true]]) {
    if (!p || !p.w || (isSel ? false : p === selected) || !shown(p)) continue;
    const solid = !!EXACT[p.precision] || p.precision === 'near';
    sel.push({ type: 'Feature', geometry: { type: 'Point', coordinates: LL(p.w) }, properties: { id: p.id, sel: isSel ? 1 : 0, img: `psel|${view}|${p.cat}|${solid ? 'e' : 'h'}|${isSel ? 's' : 'o'}${found.has(p.id) ? '|f' : ''}` } });
  }
  const sk = view + '|' + sel.map((f) => f.properties.img + f.properties.id).join(',');
  if (sk !== selKey) {
    selKey = sk;
    map.getSource('sel').setData({ type: 'FeatureCollection', features: sel });
    tagKey = null; pickTags();
  }
  const more = selected && selected.mw.length && visible(selected)
    ? selected.mw.map((m, i) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: LL(m.w) }, properties: { img: `num|${selected.cat}|${i + 2}`, tag: `mtag|${selected.id}|${i}` } }))
    : [];
  const mk = selected ? selected.id + more.length : '';
  if (mk !== moreKey) { moreKey = mk; map.getSource('more').setData({ type: 'FeatureCollection', features: more }); }
  const rk = state.region;
  if (rk !== regKey) {
    regKey = rk;
    map.getSource('regions').setData({ type: 'FeatureCollection', features: MAP.regions.map((r) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: LL(W(r.anchor)) }, properties: { img: 'reg|' + r.id, dim: !!(state.region && state.region !== r.id) } })) });
  }
}
/* ---------- name tags: the pins nearest the middle, as on the canvas map ---------- */
// Closer than 4 km, the ten pins nearest the middle of the free area get a name tag (six on a phone).
// The set is picked again a few times a second while the map moves; MapLibre fades tags in and out and
// never lets two overlap, so tags stay beside their pins instead of jumping.
let tagKey = null, tagAt = 0, tagTimer = 0;
const tagOffset = (stem) => ['match', ['get', 'side'], 'l', ['literal', [-13, -stem]], ['literal', [13, -stem]]];
function pickTags() {
  clearTimeout(tagTimer); tagTimer = 0; tagAt = performance.now();
  if (!ready) return;
  const out = [];
  if (map.getZoom() >= zoomOf(4) - 0.05) {
    const c = map.getCenter(), cp = map.project(c), reach = cam.dist * 2.2, stem = STEM[view] * pinScale(cam.dist);
    const near = [];
    for (const p of placed.concat(challengePins)) {
      if (!p.w || p === selected || !shown(p)) continue;
      const ll = LL(p.w), gx = (ll[0] - c.lng) * K, gy = (ll[1] - c.lat) * K;
      if (gx * gx + gy * gy > reach * reach) continue; // far back in a tilted view
      const q = map.project(ll);
      if (q.x < free.l + 4 || q.x > free.r - 4 || q.y < free.t + 4 || q.y > free.b - 4) continue; // under a panel
      near.push({ p, x: q.x, y: q.y - stem, d: (q.x - cp.x) ** 2 + (q.y - cp.y) ** 2 });
    }
    near.sort((a, b) => a.d - b.d);
    // boxes already on screen: the selected pin's yellow tag and its numbered spots
    const taken = [];
    if (selected && selected.w && shown(selected)) {
      const q = map.project(LL(selected.w)), z = tagSize(selected.name);
      taken.push([q.x - 14, q.y - STEM[view] - 30, z.w + 34, 44]);
    }
    const hit = (b) => taken.some((r) => b[0] < r[0] + r[2] && b[0] + b[2] > r[0] && b[1] < r[1] + r[3] && b[1] + b[3] > r[1]);
    const inside = (b) => b[0] >= free.l + 2 && b[0] + b[2] <= free.r - 2 && b[1] >= free.t + 2 && b[1] + b[3] <= free.b - 2;
    for (const n of near) {
      if (out.length >= (phoneMap ? 6 : 10)) break;
      const z = tagSize(n.p.name), right = [n.x + 13, n.y - z.th / 2, z.w, z.th], left = [n.x - 13 - z.w, n.y - z.th / 2, z.w, z.th];
      const side = !hit(right) && inside(right) ? 'r' : !hit(left) && inside(left) ? 'l' : '';
      if (!side) continue;
      taken.push(side === 'r' ? right : left);
      out.push({ type: 'Feature', geometry: { type: 'Point', coordinates: LL(n.p.w) }, properties: { id: n.p.id, side, rank: out.length } });
    }
  }
  const key = out.map((ft) => ft.properties.id + ft.properties.side).join(',');
  if (key === tagKey) return;
  tagKey = key;
  map.getSource('tagsrc').setData({ type: 'FeatureCollection', features: out });
}
function tagsSoon() { if (!tagTimer) tagTimer = setTimeout(pickTags, Math.max(0, 280 - (performance.now() - tagAt))); }
let drawQ = 0;
/** Something on the page changed (filters, found, selection, a panel): refresh the map's sources. */
function draw() {
  if (drawQ) return;
  drawQ = requestAnimationFrame(() => { drawQ = 0; if (!ready) return; updateSources(); syncPadding(true); });
}

/* ---------- picking and the tooltip ---------- */
/** The screen point of a pin's head (its ground point lifted by the stem at the current pin size). */
function headOf(p, full) {
  const g = map.project(LL(p.w)), s = full ? 1 : pinScale(cam.dist);
  return [g.x, g.y - STEM[view] * s];
}
function pickAt(pt, r) {
  if (!ready) return null;
  const layers = ['sel-pin', 'pins', 'more-dots'];
  const fs = map.queryRenderedFeatures([[pt.x - r, pt.y - r], [pt.x + r, pt.y + r]], { layers });
  let best = null, bd = Infinity;
  for (const f of fs) {
    if (f.layer.id === 'more-dots') { const g = map.project(f.geometry.coordinates), dd = Math.hypot(g.x - pt.x, g.y - pt.y); if (dd < bd) { bd = dd; best = selected; } continue; }
    const p = placeOf(f.properties.id);
    if (!p || !p.w) continue;
    const full = f.layer.id === 'sel-pin', h = headOf(p, full), g = map.project(LL(p.w));
    // nearest head or ground dot; a hit on the stem between them still counts, a little further away
    const dd = Math.min(Math.hypot(h[0] - pt.x, h[1] - pt.y), Math.hypot(g.x - pt.x, g.y - pt.y) + 4, Math.abs(h[0] - pt.x) + Math.max(0, pt.y - g.y, h[1] - pt.y) + 8);
    if (dd < bd) { bd = dd; best = p; }
  }
  return best;
}
const tip = el('tip');
const PRECW = { spot: 'checked on the spot', mapped: 'exact spot', near: 'next to it', area: 'approximate', region: 'rough area' };
function showTip(p) {
  if (!p || !p.w || !map) { tip.hidden = true; return; }
  tip.textContent = p.name + ' · ' + PRECW[p.precision]; tip.hidden = false;
  const [x, y] = headOf(p, true);
  tip.style.left = x + 'px'; tip.style.top = (y - 8) + 'px';
  tip.style.borderColor = CATS[p.cat].color;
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

/* ---------- the map engine: start, gestures, keys ---------- */
const MAP_LABEL = 'Map of Leonida, in 3D or 2D, with pins for weapons, vehicles, secrets and money spots on their in-game locations. Drag to move, scroll or pinch to zoom, right-drag or two fingers to turn and tilt, V to switch between 3D and 2D. Every pin is also in the list below the map.';
const madeText = new Set();
/** Back to the canvas map (map.js) when this browser cannot run the GPU map after all. */
function toLegacy(why) {
  try { sessionStorage.setItem('leonida-map-legacy', why); } catch (e) { /* the query string still says it */ }
  const u = new URL(location.href); u.searchParams.set('map', 'legacy');
  location.replace(u.href);
}
function applyViewLocks() {
  if (!map) return;
  if (view === '2d') { map.touchPitch.disable(); map.dragRotate.disable(); map.touchZoomRotate.disableRotation(); map.keyboard.disableRotation(); }
  else { map.setMaxPitch(65); map.touchPitch.enable(); map.dragRotate.enable(); map.touchZoomRotate.enableRotation(); map.keyboard.enableRotation(); }
}
async function startMap() {
  if (!VT) { toLegacy('tiles'); return; }
  const fonts = document.fonts
    ? Promise.race([Promise.all([document.fonts.load(TAG_FONT), document.fonts.load('400 34px Anton'), document.fonts.load('700 11px "DM Sans"')]), new Promise((r) => setTimeout(r, 1500))]).catch(() => {})
    : Promise.resolve();
  let ml;
  try { ml = await import(new URL(VT.vendor + '/maplibre-gl.mjs', document.baseURI).href); } catch (e) { toLegacy('engine'); return; }
  await fonts;
  const fontsLate = document.fonts && document.fonts.status !== 'loaded';
  measureFree();
  const host = h('div', { id: 'map', class: 'gl-map' });
  el('map-slide').replaceChildren(host);
  stage.classList.add('gl');
  const lim = { x0: (bx0 - 6) / K, x1: (bx1 + 6) / K, y0: (by0 - 6) / K, y1: (by1 + 6) / K };
  const zMin = Math.max(6, zoomOf(MAX_D)), zMax = Math.min(20, zoomOf(MIN_D));
  try {
    map = new ml.Map({
      container: host, style: buildStyle(), ...camOpts(cam),
      minZoom: zMin, maxZoom: zMax, maxPitch: view === '2d' ? 0 : 65,
      // The centre stays over the state (the canvas map's clampCam); the view itself may look past the coast.
      // A constrain of our own replaces MapLibre's, which is also what clamps the zoom, so it clamps it too.
      transformConstrain: (ll, z) => ({ center: new ml.LngLat(Math.min(lim.x1, Math.max(lim.x0, ll.lng)), Math.min(lim.y1, Math.max(lim.y0, ll.lat))), zoom: Math.min(zMax, Math.max(zMin, z)) }),
      renderWorldCopies: false, attributionControl: false, boxZoom: false,
      pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
      fadeDuration: RM ? 0 : 160,
      canvasContextAttributes: { antialias: !phoneMap },
      pitchWithRotate: true, maxTileCacheSize: phoneMap ? 160 : 500,
    });
  } catch (e) { toLegacy('webgl'); return; }
  window.__leonidaMap = map;
  canvas = map.getCanvas();
  canvas.setAttribute('aria-label', MAP_LABEL);
  canvas.setAttribute('role', 'img');
  map.setPadding(pad());
  if (pendingFit) { const f = pendingFit; pendingFit = null; fitBox(f.b, f.pitch, false); }
  applyViewLocks();
  // MapLibre waits for this before laying out a tile, so every picture is there on the first frame that
  // needs it (the 'styleimagemissing' event fires after layout, which left labels out of the first tiles).
  map.setMissingStyleImageResolver((id) => {
    const img = makePic(id);
    if (!img) return;
    map.addImage(id, img, { pixelRatio: PR });
    if (!/^(pin|psel|num)\|/.test(id)) madeText.add(id);
  });
  map.on('error', (e) => { if (e && e.error && !/AbortError|404/.test(String(e.error.message || e.error))) console.warn('map:', e.error.message || e.error); });
  map.on('load', () => {
    ready = true;
    try { performance.mark('map-world'); } catch (e) { /* old browser */ }
    setAreas();
    updateSources();
    if (pendingCam) { const c = pendingCam; pendingCam = null; fly(c, c.animate); }
    map.once('idle', () => { try { performance.mark('map-picture'); performance.mark('map-buildings'); } catch (e) { /* old browser */ } stage.dataset.ready = '1'; });
    // A name drawn before its font arrived is redrawn with it.
    // Tiles already laid out keep their old pictures, so every label source is sent again.
    if (fontsLate && document.fonts) document.fonts.ready.then(() => {
      TAGM = null;
      for (const id of madeText) if (map.hasImage(id)) map.removeImage(id);
      madeText.clear();
      pinsKey = selKey = moreKey = regKey = null;
      setAreas(); updateSources();
    });
  });
  map.on('idle', pickTags);
  map.on('move', () => { readCam(); tagsSoon(); el('needle').style.transform = `rotate(${-cam.yaw}rad)`; if (!tip.hidden) showTip(hover); });
  map.on('movestart', (e) => { if (e.originalEvent) { stage.classList.add('moving'); el('hint').hidden = true; } });
  map.on('moveend', (e) => {
    stage.classList.remove('moving');
    pickTags();
    if (view === '2d' && map.getPitch() < 0.5 && map.getMaxPitch() > 0) map.setMaxPitch(0);
    if (padWait) { padWait = false; syncPadding(true); }
    if (hashWrite && (e.originalEvent || !pendingDest)) noteView();
  });
  map.on('click', (e) => {
    const touch = e.originalEvent && (e.originalEvent.pointerType === 'touch' || (e.originalEvent.sourceCapabilities && e.originalEvent.sourceCapabilities.firesTouchEvents));
    select(pickAt(e.point, touch || phoneMap ? 22 : 14), true);
  });
  map.on('mousemove', (e) => {
    if (e.originalEvent.buttons) return;
    const p = pickAt(e.point, 12);
    if (p !== hover) { hover = p; canvas.style.cursor = p ? 'pointer' : ''; showTip(p); draw(); }
  });
  map.on('mouseout', () => { if (hover) { hover = null; showTip(null); draw(); } });
  map.on('resize', () => { measureFree(); syncPadding(false); });
  canvas.addEventListener('keydown', (e) => {
    const k = e.key;
    if (k === 'v' || k === 'V') setView(view === '3d' ? '2d' : '3d');
    else if (k === '[' || k === ']') map.easeTo({ bearing: map.getBearing() + (k === '[' ? -9 : 9), duration: 200 });
    else if (k === 'Escape') select(null);
    else return;
    e.preventDefault();
  });
  // iOS scrolls the installed app under a finger unless the touch is cancelled; MapLibre cancels its own
  // moves, this covers the first one before a gesture is recognised.
  host.addEventListener('touchmove', (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
}

/* ---------- buttons ---------- */
el('zin').addEventListener('click', () => zoomBy(0.6));
el('zout').addEventListener('click', () => zoomBy(1.6));
el('rot').addEventListener('click', () => { if (map) map.easeTo({ bearing: map.getBearing() + 45, duration: RM ? 0 : 500 }); });
el('compass').addEventListener('click', () => { if (map) map.easeTo({ bearing: 0, duration: RM ? 0 : 500 }); });
/** 3D: tilted, the buildings stand up. 2D: straight down and north up, like a paper map. */
function setView(v, animate = true) {
  view = v;
  for (const b of document.querySelectorAll('#view button')) b.setAttribute('aria-pressed', String(b.dataset.v === v));
  try { localStorage.setItem('leonida-map-view', v); } catch (e) { /* storage blocked: the switch still works */ }
  pendingDest = null;
  if (map) {
    pinsKey = ''; selKey = '';
    map.setLayoutProperty('tags', 'icon-offset', tagOffset(STEM[v]));
    map.setLayoutProperty('sel-tag', 'icon-offset', [17, -STEM[v]]);
    for (const [id, on] of [['bld', v === '3d'], ['bld-flat', v === '2d'], ['bld-edge', v === '2d']]) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
    applyViewLocks();
  }
  // Seen from far out, the flat view covers less ground than the tilted one: fit the state again.
  // Closer in, keep the same spot in the middle of the screen.
  if (cam.dist > 12 && !selected) fitAll(placed.filter(visible), animate, v === '2d' ? 0 : PITCH3D);
  else fly(v === '2d' ? { pitch: 0, yaw: 0 } : { pitch: PITCH3D }, animate);
  shareCam = true; syncHash(); draw();
}
for (const b of document.querySelectorAll('#view button')) b.addEventListener('click', () => { if (view !== b.dataset.v) setView(b.dataset.v); });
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
    if (on && !tick) b.querySelector('b').append(h('span', { class: 'tick', text: ' ✓' }));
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
el('card-x').addEventListener('click', () => { select(null); focusMap(); });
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
addEventListener('keydown', (e) => { if (e.key === 'Escape' && !card.hidden && document.activeElement !== canvas) { select(null); focusMap(); } });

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
measureFree();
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
  if (s.v && s.v !== view) setView(s.v, false);
  if (s.cam) { shareCam = true; pendingDest = null; Object.assign(cam, s.cam); if (map) map.jumpTo(camOpts(s.cam)); }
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
startMap();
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
