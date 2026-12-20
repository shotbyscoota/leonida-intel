#!/usr/bin/env node
// Builds the Challenges pages from content/challenges/*.json.
//
//   node tools/build-challenges.mjs          validate and write dist/data/challenges.js and dist/challenges.html
//   node tools/build-challenges.mjs --check  validate only, and fail if those files are stale
//
// One JSON file per category. Exploration is the first. A later category is another file in the same shape.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clean, safeUrl } from './lib/intel.mjs';
import { analyticsSnippet } from './lib/analytics.mjs';
import { backToTopBlock } from './lib/backtotop.mjs';
import { pwaHead, pwaBoot } from './lib/pwa.mjs';

export const SCHEMA = 1;
const REGIONS = ['vice-city', 'leonida-keys', 'grassrivers', 'port-gellhorn', 'ambrosia', 'mount-kalaga', 'all'];
const REGION_NAME = {
  'vice-city': 'Vice City',
  'leonida-keys': 'Leonida Keys',
  grassrivers: 'Grassrivers',
  'port-gellhorn': 'Port Gellhorn',
  ambrosia: 'Ambrosia',
  'mount-kalaga': 'Mount Kalaga',
  all: 'All of Leonida',
};
const BOX = { x0: 150, x1: 850, y0: 150, y1: 850 };
const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const IMAGE = /^img\/challenges\/[a-z0-9-]+\.(webp|avif|jpe?g|png)$/;

const inBox = (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && p[0] >= BOX.x0 && p[0] <= BOX.x1 && p[1] >= BOX.y0 && p[1] <= BOX.y1;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const siteOrigin = () => {
  const cfg = JSON.parse(readFileSync(join(ROOT, 'content/config.json'), 'utf8'));
  const site = String(cfg.siteUrl || '').replace(/\/+$/, '');
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(site)) throw new Error('content/config.json siteUrl must be an https origin');
  return site;
};

export function loadChallenges(root) {
  const dir = join(root, 'content/challenges');
  const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  return files.map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));
}

export function validate(files, root) {
  const errs = [];
  const e = (where, msg) => errs.push(`${where}: ${msg}`);
  const ids = new Set();
  const cats = new Set();
  for (const data of files) {
    if (data.schema !== SCHEMA) e('challenges', `schema must be ${SCHEMA}`);
    for (const c of data.categories || []) {
      if (!ID.test(c.id || '')) e(`category ${c.id}`, 'id must be lower-case-with-dashes');
      if (cats.has(c.id)) e(`category ${c.id}`, 'duplicate id');
      cats.add(c.id);
      if (!c.name) e(`category ${c.id}`, 'name missing');
    }
    for (const ch of data.challenges || []) {
      const w = `challenge ${ch.id || '?'}`;
      if (!ID.test(ch.id || '')) e(w, 'id must be lower-case-with-dashes');
      if (ids.has(ch.id)) e(w, 'duplicate id');
      ids.add(ch.id);
      if (!cats.has(ch.category)) e(w, 'category is not listed');
      if (!ch.name || !ch.description) e(w, 'name and description required');
      if (!Array.isArray(ch.how) || !ch.how.length) e(w, 'how must be the steps');
      if (!REGIONS.includes(ch.region)) e(w, `region must be one of ${REGIONS.join(', ')}`);
      if (typeof ch.gaps !== 'string') e(w, 'gaps must say what was left unpinned, or be empty');
      checkImage(e, w, ch.image, root);
      checkSources(e, w, ch.sources);
      for (const loc of ch.locations || []) {
        const lw = `${w} location ${loc.id || '?'}`;
        if (!ID.test(loc.id || '')) e(lw, 'id must be lower-case-with-dashes');
        if (ids.has(loc.id)) e(lw, 'duplicate id');
        ids.add(loc.id);
        if (!loc.name) e(lw, 'name missing');
        if (loc.region != null && !REGIONS.includes(loc.region)) e(lw, 'region is not a map region');
        if (!inBox(loc.pos)) e(lw, 'pos must be [x, y] inside the map (Open GTA 6 Map units)');
        if (loc.precision !== 'mapped' && loc.precision !== 'near' && loc.precision !== 'area') e(lw, 'precision must be mapped, near or area');
        if ((loc.precision === 'mapped' || loc.precision === 'near') && !(loc.mapRef && loc.mapRef.id && loc.mapRef.name)) e(lw, 'needs mapRef { id, name }');
        checkImage(e, lw, loc.image, root);
        checkSources(e, lw, loc.sources);
      }
    }
  }
  if (!cats.has('exploration')) e('challenges', 'exploration category missing');
  return errs;
}

function checkImage(e, where, image, root) {
  if (image == null || image === '') return;
  if (!IMAGE.test(image)) e(where, 'image must be empty or img/challenges/<id>.webp (or avif, jpg, png)');
  else if (root) {
    try { readFileSync(join(root, 'dist', image)); }
    catch { e(where, `image file missing: dist/${image}`); }
  }
}
function checkSources(e, where, sources) {
  if (!Array.isArray(sources) || !sources.length) { e(where, 'needs at least one source'); return; }
  for (const s of sources) {
    if (!s.publisher) e(where, 'every source needs a publisher');
    if (!safeUrl(s.url)) e(where, `source url must be http(s): ${s.url}`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s.read || '')) e(where, 'source read date must be YYYY-MM-DD');
  }
}

const t = (s, n) => clean(s || '', n);
function publish(files) {
  const categories = [];
  const challenges = [];
  for (const data of files) {
    for (const c of data.categories || []) categories.push({ id: c.id, name: t(c.name, 40), blurb: t(c.blurb, 400) });
    for (const ch of data.challenges || []) {
      challenges.push({
        id: ch.id,
        category: ch.category,
        name: t(ch.name, 80),
        description: t(ch.description, 400),
        how: ch.how.map((x) => t(x, 500)),
        region: ch.region,
        image: ch.image || '',
        gaps: t(ch.gaps, 800),
        sources: ch.sources.map(src),
        locations: (ch.locations || []).map((loc) => ({
          id: loc.id,
          name: t(loc.name, 80),
          region: loc.region ?? null,
          area: t(loc.area, 80),
          pos: loc.pos,
          precision: loc.precision,
          mapRef: { id: t(loc.mapRef.id, 60), name: t(loc.mapRef.name, 80) },
          image: loc.image || '',
          note: t(loc.note, 500),
          sources: loc.sources.map(src),
        })),
      });
    }
  }
  return { schema: SCHEMA, updated: files.map((d) => d.updated || '').sort().pop() || '', categories, challenges };
}
const src = (s) => ({ publisher: t(s.publisher, 80), url: safeUrl(s.url), read: s.read, title: t(s.title, 160) });

const esc = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function page(data) {
  const byRegion = new Map(REGIONS.map((id) => [id, []]));
  for (const ch of data.challenges) byRegion.get(ch.region).push(ch);
  const sections = REGIONS.filter((id) => byRegion.get(id).length).map((id) => {
    const items = byRegion.get(id).slice().sort((a, b) => a.name.localeCompare(b.name));
    return `<section class="group" id="${esc(id)}" aria-labelledby="h-${esc(id)}">
      <h2 class="poster" id="h-${esc(id)}">${esc(REGION_NAME[id])}<small>${items.length} exploration</small></h2>
      <div class="stack">${items.map(card).join('\n')}</div>
    </section>`;
  }).join('\n');
  const nLoc = data.challenges.reduce((n, ch) => n + ch.locations.length, 0);
  const site = siteOrigin();
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>GTA 6 Challenges: every exploration task | GTADROPZ</title>
<meta name="description" content="GTA VI Exploration challenges for Leonida: what each one asks, how to finish it, and a map pin for every location a guide and the community map both name.">
<meta name="robots" content="max-image-preview:large">
<meta name="theme-color" content="#0b0a0c">
<meta property="og:type" content="website">
<meta property="og:title" content="GTA 6 Challenges: every exploration task | GTADROPZ">
<meta property="og:description" content="Ten Exploration challenges, with the route and every verified location. Unofficial fan guide.">
<meta property="og:url" content="${site}/challenges">
<meta property="og:image" content="${site}/og.jpg">
<meta property="og:site_name" content="GTADROPZ">
<link rel="canonical" href="${site}/challenges">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="GTA 6 Challenges: every exploration task | GTADROPZ">
<meta name="twitter:description" content="Ten Exploration challenges, with the route and every verified location. Unofficial fan guide.">
<meta name="twitter:url" content="${site}/challenges">
<meta name="twitter:image" content="${site}/og.jpg">
<link rel="icon" href="favicon.svg" type="image/svg+xml">
${pwaHead()}
<link rel="preload" href="fonts/anton-400.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="fonts/dm-sans-400.woff2" as="font" type="font/woff2" crossorigin>
<style>
@font-face{font-family:Anton;src:url(fonts/anton-400.woff2) format("woff2");font-display:swap}
@font-face{font-family:Dafoe;src:url(fonts/mr-dafoe-400.woff2) format("woff2");font-display:swap}
@font-face{font-family:"DM Sans";src:url(fonts/dm-sans-400.woff2) format("woff2");font-weight:400;font-display:swap}
@font-face{font-family:"DM Sans";src:url(fonts/dm-sans-500.woff2) format("woff2");font-weight:500;font-display:swap}
@font-face{font-family:"DM Sans";src:url(fonts/dm-sans-700.woff2) format("woff2");font-weight:700;font-display:swap}
:root{
  --ink:#0b0a0c; --ink-2:#151318; --line:#2a2630;
  --bone:#fff3e4; --mute:#b7aeb9;
  --pink:#ff2e7e; --orange:#ff8a1f; --yellow:#ffd23f; --teal:#19e3d0; --green:#4dff88;
  --indigo:#6c5ce7;
  --sunset:linear-gradient(100deg,#ff2e7e 0%,#ff5a4e 45%,#ff8a1f 100%);
  --side:max(16px,3.5vw); --max:1100px; --ease:cubic-bezier(.2,.75,.2,1);
  --poster:Anton,"Impact","Arial Narrow Bold",sans-serif; --script:Dafoe,"Brush Script MT",cursive; --body:"DM Sans",system-ui,-apple-system,"Segoe UI",sans-serif;
  --top:64px; color-scheme:dark;
}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;scroll-padding-top:calc(var(--top) + 16px)}
body{margin:0;background:var(--ink);color:var(--bone);font:400 16px/1.55 var(--body)}
a{color:inherit}
:focus-visible{outline:3px solid var(--yellow);outline-offset:3px}
.skip{position:absolute;left:-999px;top:8px;background:var(--yellow);color:var(--ink);padding:10px 14px;z-index:99;font-weight:700}
.skip:focus{left:8px}
.wrap{width:100%;max-width:var(--max);margin-inline:auto;padding-inline:var(--side)}
.vh{position:absolute!important;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.top{position:sticky;top:0;z-index:50;background:rgba(11,10,12,.92);backdrop-filter:blur(10px);border-bottom:1px solid var(--line);padding-top:env(safe-area-inset-top,0px)}
.top .wrap{display:flex;align-items:center;justify-content:space-between;gap:16px;height:var(--top)}
.brand{display:flex;align-items:baseline;gap:6px;text-decoration:none;white-space:nowrap}
.brand b{font:400 24px/1 var(--poster);text-transform:uppercase}
.brand i{font:400 32px/.6 var(--script);color:var(--pink);font-style:normal;text-shadow:0 0 14px rgba(255,46,126,.7)}
.top nav{display:flex;gap:4px;overflow-x:auto;scrollbar-width:none}
.top nav::-webkit-scrollbar{display:none}
.top nav a{font:700 12px/1 var(--body);letter-spacing:.12em;text-transform:uppercase;text-decoration:none;padding:12px 10px;white-space:nowrap}
.top nav a:hover{color:var(--pink)}
.top nav a[aria-current="page"]{color:var(--ink);background:var(--yellow)}
.hero{padding:clamp(36px,6vw,72px) 0 28px;background:radial-gradient(ellipse at 90% 0%,rgba(108,92,231,.35),transparent 55%),radial-gradient(ellipse at 0% 100%,rgba(255,46,126,.16),transparent 50%)}
.hero h1{margin:0;line-height:1}
.hero h1 .s{display:block;font:400 clamp(32px,4vw,46px)/1.1 var(--script);color:var(--pink);text-shadow:0 0 12px rgba(255,46,126,.75);transform:rotate(-3deg);transform-origin:left bottom;margin:0 0 10px 4px}
.hero h1 .p{display:block;font:400 clamp(3rem,8vw,6.2rem)/.88 var(--poster);text-transform:uppercase;background:var(--sunset);-webkit-background-clip:text;background-clip:text;color:transparent}
.lede{max-width:68ch;color:var(--mute);margin:14px 0}
.stamp{font:700 12px/1.4 var(--body);letter-spacing:.12em;text-transform:uppercase;color:var(--teal);margin:0 0 8px}
.jump{display:flex;flex-wrap:wrap;gap:8px;margin:18px 0 0}
.jump a{text-decoration:none;border:2px solid var(--line);padding:8px 12px;font:700 12px/1 var(--body);letter-spacing:.08em;text-transform:uppercase}
.jump a:hover{border-color:var(--indigo);color:#fff}
.group{padding:28px 0 8px}
.poster{margin:0 0 16px;font:400 clamp(32px,5vw,52px)/.95 var(--poster);text-transform:uppercase}
.poster small{display:block;margin-top:4px;font:700 12px/1.3 var(--body);letter-spacing:.14em;color:var(--mute)}
.card{border:2px solid var(--line);background:var(--ink-2);padding:18px 18px 16px;margin:0 0 16px}
.card h3{margin:0;font:400 28px/1 var(--poster);text-transform:uppercase}
.kicker{display:inline-block;margin:0 0 8px;font:700 12px/1 var(--body);letter-spacing:.14em;text-transform:uppercase;color:#fff;background:#3a2d96;padding:5px 8px}
.card p{margin:10px 0}
.card h4{margin:16px 0 0;font:700 12px/1 var(--body);letter-spacing:.16em;text-transform:uppercase;color:var(--mute)}
.card ol,.card ul{margin:8px 0 0;padding-left:20px}
.card li{margin:0 0 6px}
.places{list-style:none;padding:0;margin:12px 0 0;display:grid;gap:6px}
.places a{display:flex;justify-content:space-between;gap:12px;text-decoration:none;border-bottom:1px solid var(--line);padding:8px 0}
.places a:hover{color:var(--pink)}
.places small{color:var(--mute);white-space:nowrap}
.gaps{border:2px dashed var(--line);padding:10px 12px;color:var(--mute);font-size:14px}
.shot{margin:12px 0;background:#100e16;border:2px dashed #3a3358;min-height:96px;display:grid;place-items:center}
.shot img{width:100%;height:auto;max-height:280px;object-fit:cover;display:block}
.shot p{margin:0;padding:22px 12px;text-align:center;font:700 12px/1.4 var(--body);letter-spacing:.14em;text-transform:uppercase;color:#c4b6ff}
.src{list-style:none;padding:0;margin:8px 0 0;font-size:14px}
.src a{text-decoration-color:var(--pink);text-underline-offset:3px}
.later{padding:8px 0 36px;color:var(--mute)}
footer{background:#000;padding:28px 0 calc(24px + env(safe-area-inset-bottom,0px));font-size:13px;color:var(--mute)}
footer a:hover{color:var(--bone)}
@media (max-width:860px){
  .top nav{-webkit-mask-image:linear-gradient(90deg,transparent,#000 18px,#000 calc(100% - 18px),transparent);mask-image:linear-gradient(90deg,transparent,#000 18px,#000 calc(100% - 18px),transparent)}
}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}

small{font-size:max(12px,.84em)}
</style>
</head>
<body>
<a class="skip" href="#list">Skip to the challenges</a>
<header class="top">
  <div class="wrap">
    <a class="brand" href="./"><b>GTADROPZ</b><span class="vh"> home</span></a>
    <nav aria-label="Site">
      <a href="intel/">All Intel</a><a href="./#intel">Intel</a><a href="./#patches">Patches</a><a href="/map">Map</a><a href="/spots">List</a><a href="/challenges" aria-current="page">Challenges</a><a href="/howto">How to</a><a href="/leonida#characters">Characters</a><a href="./#tv">SX TV</a><a href="./#wire">The Wire</a>
    </nav>
  </div>
</header>
<main id="list">
  <section class="hero">
    <div class="wrap">
      <p class="stamp">Exploration · ${data.challenges.length} challenges · ${nLoc} verified pins</p>
      <h1><span class="s">Leonida</span><span class="p">Challenges</span></h1>
      <p class="lede">The ten Exploration challenges, the way to finish each one, and a pin for every location a written guide names and the community map places. Other challenge categories are not on this page yet. Screenshots are left blank for shots from our own game.</p>
      <div class="jump">${REGIONS.filter((id) => byRegion.get(id).length).map((id) => `<a href="#${esc(id)}">${esc(REGION_NAME[id])}</a>`).join('')}<a href="/map">Pins on the map</a></div>
    </div>
  </section>
  <div class="wrap">${sections}
    <p class="later">Room for the other seven categories, ten challenges each: Combat, Criminal, Fitness, Shopping, Sports, Survival and Vehicle. Add a JSON file beside content/challenges/exploration.json and run the challenges build. Nothing here is copied from another site's screenshots.</p>
  </div>
</main>
<footer>
  <div class="wrap">
    <p><a href="/about/">About</a> · <a href="/privacy/">Privacy</a> · <a href="/contact/">Contact</a> · <a href="/affiliate-disclosure/">Affiliate disclosure</a> · <a href="/legal/">Legal</a></p>
    <p>GTADROPZ is an unofficial GTA VI fan site, run by Scotty Tukes / SX Exclusive. Not made, approved or endorsed by Rockstar Games or Take-Two Interactive. Grand Theft Auto, GTA, GTA VI and Rockstar Games are trademarks of Take-Two Interactive Software, Inc. and its subsidiaries, who own the game, its names and its in-game art. <a href="/legal/">Legal notice and takedown contact</a>. Challenge text: the guides linked on each card, read 3 Dec 2026. Pins: Open GTA 6 Map (fbritoferreira), CC BY 4.0, only where a guide names the same place.</p>
  </div>
</footer>
<script>document.querySelector('.top nav [aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'center' });</script>
${analyticsSnippet()}
${backToTopBlock()}
${pwaBoot()}
</body>
</html>
`;
}

function shot(image, alt) {
  if (!image) return `<div class="shot"><p>Screenshot coming soon</p></div>`;
  return `<div class="shot"><img src="${esc(image)}" alt="${esc(alt)}" loading="lazy" decoding="async" width="960" height="540"></div>`;
}
function card(ch) {
  const cat = 'Exploration';
  const locs = ch.locations.length
    ? `<ul class="places">${ch.locations.slice().sort((a, b) => a.name.localeCompare(b.name)).map((loc) => `<li><a href="/map#c=${esc(loc.id)}">${esc(loc.name)}<small>${esc([loc.area, REGION_NAME[loc.region]].filter(Boolean).join(' · ') || 'On the map')}</small></a></li>`).join('')}</ul>`
    : `<p>No verified pin yet.</p>`;
  const sources = [...ch.sources, ...ch.locations.flatMap((loc) => loc.sources)];
  const seen = new Set();
  const uniq = sources.filter((s) => { const k = s.url; if (seen.has(k)) return false; seen.add(k); return true; });
  return `<article class="card" id="${esc(ch.id)}">
    <p class="kicker">${esc(cat)}</p>
    ${shot(ch.image, ch.name)}
    <h3>${esc(ch.name)}</h3>
    <p>${esc(ch.description)}</p>
    <h4>How to finish it</h4>
    <ol>${ch.how.map((step) => `<li>${esc(step)}</li>`).join('')}</ol>
    <h4>Locations</h4>
    ${locs}
    ${ch.gaps ? `<p class="gaps">${esc(ch.gaps)}</p>` : ''}
    <h4>Sources</h4>
    <ul class="src">${uniq.map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.publisher)}</a> <small>· read ${esc(s.read)}</small></li>`).join('')}</ul>
  </article>`;
}

function filesMatch(path, text) {
  try { return readFileSync(path, 'utf8').replace(/\r\n/g, '\n') === text; }
  catch { return false; }
}

if (/build-challenges\.mjs$/.test(process.argv[1] || '')) {
  const root = process.env.LEONIDA_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..');
  const raw = loadChallenges(root);
  const errs = validate(raw, root);
  for (const x of errs) console.log('ERROR ' + x);
  if (errs.length) { console.log(`${errs.length} problem(s); nothing written`); process.exit(1); }
  const data = publish(raw);
  const js = `/* written by tools/build-challenges.mjs from content/challenges/; do not edit by hand */\nwindow.LEONIDA_CHALLENGES = ${JSON.stringify(data)};\n`;
  const html = page(data);
  const jsPath = join(root, 'dist/data/challenges.js');
  const htmlPath = join(root, 'dist/challenges.html');
  const nLoc = data.challenges.reduce((n, ch) => n + ch.locations.length, 0);
  if (process.argv.includes('--check')) {
    if (!filesMatch(jsPath, js)) { console.log('ERROR dist/data/challenges.js is out of date: run node tools/build-challenges.mjs'); process.exit(1); }
    if (!filesMatch(htmlPath, html)) { console.log('ERROR dist/challenges.html is out of date: run node tools/build-challenges.mjs'); process.exit(1); }
    console.log(`challenges OK: ${data.challenges.length} challenges, ${nLoc} pins`);
  } else {
    writeFileSync(jsPath, js);
    writeFileSync(htmlPath, html);
    console.log(`wrote dist/data/challenges.js and dist/challenges.html: ${data.challenges.length} challenges, ${nLoc} pins`);
  }
}
