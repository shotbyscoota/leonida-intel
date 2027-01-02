#!/usr/bin/env node
// Builds ALL LEONIDA INTEL (/intel) from the site's sources of truth.
//   node tools/intel/build.mjs           write dist/intel/**, dist/about|privacy|contact|affiliate-disclosure, dist/data/intel-index.json, dist/sitemap.xml, dist/robots.txt, dist/_redirects
//   node tools/intel/build.mjs --check   build in memory, run the checks, write nothing (CI)
// Output is deterministic (no build timestamps), so a rebuild with no content change changes no file.
import fs from 'node:fs';
import path from 'node:path';
import { P, SITE, STATUSES, STATUS_ORDER, esc, stripTags, clip, niceDate, buildModel, loadSources, searchDoc, readJSON } from './lib.mjs';
import { readNetlifyToml, headersFile, redirectLines } from '../netlify-config.mjs';
import { seoDescProblem, metaDesc } from './lib.mjs';
import { analyticsSnippet, withAnalytics } from '../lib/analytics.mjs';
import { withBackToTop } from '../lib/backtotop.mjs';
import { alertsForm, alertsCss, withAlerts } from '../lib/alerts.mjs';
import { prerenderHome, readFeed, longDate } from '../lib/home.mjs';
import { CAT_NOUN, foundSentence } from '../lib/found.mjs';
import { placeWhere } from './where.mjs';
import { pwaHead, pwaBoot, withPwa, manifestText, offlineHtml, serviceWorkerText } from '../lib/pwa.mjs';

const CHECK = process.argv.includes('--check');
const src = loadSources();
const STEP_CLIPS = readJSON(P('content/intel/howto-clips.json'), { guides: {} }).guides || {};
const M = buildModel(src);
const site = readJSON(P('content/intel/site.json'), { socials: {}, spoilerCategories: [], stuck: [] });
const CFG = readJSON(P('content/config.json'));
const contactEmail = String(CFG.contactEmail || 'TODO').trim();
// The site's one public name, and who runs it. Both live in content/config.json (brand, team),
// so a later rename is one edit there plus a rebuild. URLs and folders never carry the name.
const BRAND = String(CFG.brand || 'GTADROPZ').trim();
const TEAM = String(CFG.team || 'Scotty Tukes / SX Exclusive').trim();
const AUTHOR = String(CFG.author || 'Scotty Tukes').trim();
const contactReady = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail);
const out = new Map(); // dist-relative path -> content
const problems = [];

const VERIFIED = new Set(['official', 'gameplay', 'corroborated']);
const UNCONF = new Set(['unverified', 'disputed']);
const byId = new Map(M.live.map((g) => [g.id, g]));
// A photo that already lives on its own place page. A catalog can link the thumbnail there
// instead of stacking the full image again. Two places sharing one file is ambiguous, so neither links.
const pageForShot = new Map();
{
  const seen = new Map();
  for (const g of M.live) {
    if (g.kind !== 'place') continue;
    const src = g.media?.[0]?.src;
    if (!src) continue;
    seen.set(src, seen.has(src) ? null : g);
  }
  for (const [src, g] of seen) if (g) pageForShot.set(src, g);
}
const catOf = (id) => M.catById[id];
const inCat = (c) => M.live.filter((g) => g.cat === c.id || g.also.includes(c.id));
const liveCats = M.cats.filter((c) => M.live.some((g) => g.cat === c.id));
const statusRank = (g) => STATUS_ORDER.indexOf(g.status);
const sortGuides = (a, b) => statusRank(a) - statusRank(b) || b.confidence - a.confidence || a.title.localeCompare(b.title);
const plural = (n, w, ws = w + 's') => `${n} ${n === 1 ? w : ws}`;

// Map pin ids by category, straight from content/map/places.json. The "x of y" totals
// on guide pages use these lists and nothing else.
const placeById = new Map(src.places.places.map((p) => [p.id, p]));
const idsByCat = {};
for (const p of src.places.places) {
  if (!p?.id || !p.cat) continue;
  (idsByCat[p.cat] ||= []).push(p.id);
}
for (const ids of Object.values(idsByCat)) ids.sort();

function pinOf(g) {
  const id = g?.location?.placeId;
  const cat = g?.location?.placeCat;
  const p = id && placeById.get(id);
  if (!p || p.cat !== cat) return null;
  return { id, cat };
}
function pinsInHtml(html) {
  const ids = [...String(html || '').matchAll(/\/map(?:\.html)?#p=([a-z0-9-]+)/g)].map((m) => {
    try { return decodeURIComponent(m[1]); } catch { return ''; }
  });
  return [...new Set(ids)].filter((id) => placeById.has(id));
}
// A set page (the luxury watches guide, and the same shape later) lists several pins of one category.
function soleCat(ids) {
  if (!ids || ids.length < 3) return '';
  const cats = new Set(ids.map((id) => placeById.get(id)?.cat).filter(Boolean));
  return cats.size === 1 ? [...cats][0] : '';
}
function foundBox({ pin = '', cat, name = '' } = {}) {
  const many = CAT_NOUN[cat]?.many;
  const total = (idsByCat[cat] || []).length;
  if (!many || !total) return '';
  const sentence = esc(foundSentence(0, total, many)).replace(/^0/, '<span data-found-n>0</span>');
  const btn = pin
    ? `<button class="btn found-toggle" type="button" data-found-toggle="${esc(pin)}"${name ? ` data-found-name="${esc(name)}"` : ''} aria-pressed="false" aria-describedby="found-count"${name ? ` aria-label="Mark found: ${esc(name)}"` : ''}>Mark found</button>`
    : '';
  return `<div class="foundbox glass" data-found-root data-found-cat="${esc(cat)}">${btn}<p id="found-count" class="found-count" data-found-count data-found-cat="${esc(cat)}" role="status" aria-live="polite">${sentence}</p><p class="found-note">Same list as the map. Saved in this browser.</p></div>`;
}
function annotateFoundRows(html) {
  return String(html || '').replace(/<li>([\s\S]*?)<\/li>/g, (full, inner) => {
    if (inner.includes('data-found-toggle') || /<button\b/i.test(inner)) return full;
    const ids = [...inner.matchAll(/\/map(?:\.html)?#p=([a-z0-9-]+)/g)].map((m) => {
      try { return decodeURIComponent(m[1]); } catch { return ''; }
    });
    const unique = [...new Set(ids)].filter((id) => placeById.has(id));
    if (unique.length !== 1) return full;
    const id = unique[0];
    const link = inner.match(/<a href="\/intel\/[^"]+">([\s\S]*?)<\/a>/);
    const name = stripTags(link ? link[1] : inner).replace(/\s+/g, ' ').trim().slice(0, 140);
    const label = name ? `Mark found: ${esc(name)}` : 'Mark found';
    return `<li data-found-pin="${esc(id)}">${inner}<button class="btn sm ghost found-mini" type="button" data-found-toggle="${esc(id)}"${name ? ` data-found-name="${esc(name)}"` : ''} aria-pressed="false" aria-label="${label}">Mark found</button></li>`;
  });
}
function foundSetsFile() {
  const cats = {};
  for (const cat of Object.keys(idsByCat).sort()) cats[cat] = idsByCat[cat];
  return `/* Generated by tools/intel/build.mjs from content/map/places.json. Do not edit. */\nwindow.LEONIDA_FOUND_SETS=${JSON.stringify({ v: 1, cats })};\n`;
}

// ---------- links inside how-to HTML (written for /howto.html, served from /intel/...) ----------
const howtoUrl = new Map(M.guides.filter((g) => g.kind === 'howto' && g.state === 'published').map((g) => [g.id.replace(/^howto-/, ''), g.url]));
function rewrite(html) {
  return String(html || '')
    .replace(/<div class="acts">[\s\S]*?<\/div>/g, '')
    .replace(/href="#([\w-]+)"/g, (m, id) => `href="${howtoUrl.get(id) || `/howto#${id}`}"`)
    .replace(/href="\.\/(#[^"]*)?"/g, (m, h) => `href="/${h || ''}"`)
    .replace(/href="(map|spots|howto|challenges)\.html/g, 'href="/$1')
    .replace(/href="index\.html/g, 'href="/')
    .replace(/(src|href)="img\//g, '$1="/img/');
}


function clipFigure(c) {
  const cap = esc(c.caption || '');
  const w = +c.w || 1280, h = +c.h || 720;
  const portrait = h > w ? ' clip-portrait' : '';
  return `<figure class="clip${portrait}"><video src="${esc(c.src)}" poster="${esc(c.poster)}" width="${w}" height="${h}" muted loop playsinline controls preload="none"${cap ? ` aria-label="${cap}"` : ''}></video>${cap ? `<figcaption>${cap}</figcaption>` : ''}</figure>`;
}
function clipsForStep(id, i) {
  const list = STEP_CLIPS[id]?.[String(i + 1)] || [];
  return list.map(clipFigure).join('');
}
// One map pin per step, when a guide lists several spots (the wrestling-cards set).
// The link uses the same /map#p=<id> hash as a card page's "Open on the map".
function stepMapLink(g, i) {
  const id = Array.isArray(g.stepPlaces) ? g.stepPlaces[i] : '';
  if (!id || !placeById.has(id)) return '';
  return ` <a class="step-map" href="/map#p=${encodeURIComponent(id)}" data-map-link="${esc(id)}">Show on map</a>`;
}

// ---------- small parts ----------
const ICON = {
  search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  warn: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 2 21h20L12 3z"/><path d="M12 10v5M12 18v.5"/></svg>',
  bm: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12v18l-6-4-6 4z"/></svg>',
};
const badge = (s, sm = false, long = false) => `<span class="st ${s}${sm ? ' sm' : ''}">${esc(long ? STATUSES[s].label : STATUSES[s].short)}</span>`;
const jsonld = (o) => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`;
const crumbsLd = (items) => ({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: items.map(([name, u], i) => ({ '@type': 'ListItem', position: i + 1, name, item: SITE + u })) });
const crumbs = (items) => `<nav class="crumbs" aria-label="Breadcrumb"><ol>${items.map(([n, u], i) => `<li>${i === items.length - 1 ? `<span aria-current="page">${esc(n)}</span>` : `<a href="${u}">${esc(n)}</a>`}</li>`).join('')}</ol></nav>`;
const HOME = [BRAND, '/'], HUB = ['All Intel', '/intel/'];

// map preview: an SVG window onto the cropped mini-map (render-minimap.py: x0 190, y0 195, 4 px per map unit)
function mini(pos, span = 320, label = '') {
  if (!pos) return '';
  const px = (pos[0] - 190) * 4, py = (pos[1] - 195) * 4;
  return `<div class="mini"${label ? ` role="img" aria-label="${esc(label)}"` : ' aria-hidden="true"'}><svg viewBox="${(px - span / 2).toFixed(0)} ${(py - span / 2).toFixed(0)} ${span} ${span}" preserveAspectRatio="xMidYMid slice" focusable="false"><image href="/intel/leonida-mini.webp" width="1680" height="2340"/></svg></div>`;
}

function searchBox(id, { big = false, value = '' } = {}) {
  return `<form class="sx" role="search" action="/intel/search/" method="get" data-sx>
  <label class="vh" for="${id}">Search all of ${esc(BRAND)}</label>
  <div class="sx-box">${ICON.search}<input id="${id}" name="q" type="search" value="${esc(value)}" autocomplete="off" spellcheck="false" maxlength="120" placeholder="${big ? 'Try “money glitch”, “bank vault” or “930.087.001”' : 'Search guides'}" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${id}-ac"><button class="btn" type="submit">Search</button></div>
  <ul class="sx-ac glass" id="${id}-ac" role="listbox" aria-label="Suggestions" hidden></ul>
</form>`;
}

function card(g, { pin = true, found = false } = {}) {
  const c = catOf(g.cat);
  const where = placeWhere(g.location);
  const hasPin = pin && g.location?.pos;
  const spot = found ? pinOf(g) : null;
  const foundBtn = spot ? `<button class="btn sm ghost found-mini" type="button" data-found-toggle="${esc(spot.id)}" data-found-name="${esc(g.title)}" aria-pressed="false" aria-label="Mark found: ${esc(g.title)}">Mark found</button>` : '';
  return `<li class="card glass rv${hasPin ? ' has-pin' : ''}" style="--c:${c.color}" data-id="${esc(g.id)}" data-st="${g.status}" data-t="${esc(g.title.toLowerCase())}">
  <div class="tp"><span>${esc(c.short)}</span><span>${badge(g.status, true)} <button class="bm" type="button" data-bm="${esc(g.id)}" aria-pressed="false" aria-label="Save ${esc(g.title)}">${ICON.bm}</button></span></div>
  <h3><a href="${g.url}">${esc(g.title)}</a></h3>
  <p>${esc(clip(stripTags(g.answer), 170))}</p>
  <div class="ft">${where ? `<span>${esc(where)}</span>` : ''}${g.lastVerified ? `<span>Checked ${esc(niceDate(g.lastVerified))}</span>` : ''}<span>${plural(g.sources.length, 'source')}</span>${foundBtn}</div>
  ${hasPin ? `<div class="pin">${mini(g.location.pos, 280)}</div>` : ''}
</li>`;
}

function listItem(g, extra = '') {
  const c = catOf(g.cat);
  return `<li><a href="${g.url}" style="--c:${c.color}"><i></i><span><b>${esc(g.title)}</b><small>${esc(c.short)}${extra ? ` · ${esc(extra)}` : ''}</small></span>${badge(g.status, true)}</a></li>`;
}

// ---------- page shell ----------
// A category's own share card (dist/og/<category>.jpg, made by tools/og/topics.mjs) when there is one.
const ogImage = (cat) => (fs.existsSync(P('dist', 'og', `${cat}.jpg`)) ? `/og/${cat}.jpg` : '/og.jpg');
function page({ url, title, desc, noindex = false, body, ld = [], og = 'website', main = 'main', here = '/intel/', checklist = false, image = '/og.jpg' }) {
  const socials = Object.entries(site.socials || {}).filter(([, u]) => u);
  const cur = (href) => href === here ? ' aria-current="page"' : '';
  const desk = '<a href="/about/">About</a><a href="/privacy/">Privacy</a><a href="/contact/">Contact</a><a href="/affiliate-disclosure/">Affiliate disclosure</a><a href="/legal/">Legal and takedowns</a>';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
${noindex ? '<meta name="robots" content="noindex,follow">\n' : '<meta name="robots" content="max-image-preview:large">\n'}<meta name="theme-color" content="#0b0a0c">
<link rel="canonical" href="${SITE}${url}">
<meta property="og:type" content="${og}">
<meta property="og:site_name" content="${esc(BRAND)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${SITE}${url}">
<meta property="og:image" content="${SITE}${image}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:url" content="${SITE}${url}">
<meta name="twitter:image" content="${SITE}${image}">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
${pwaHead()}
<link rel="preload" href="/fonts/anton-400.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/dm-sans-400.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/intel/intel.css">
<script>document.documentElement.classList.add("js")</script>
${checklist ? '<link rel="modulepreload" href="/found.mjs">\n<script src="/data/found-sets.js"></script>\n' : ''}<script type="module" src="/intel/intel.js"></script>
${ld.map(jsonld).join('\n')}
</head>
<body>
<a class="skip" href="#${main}">Skip to content</a>
<header class="top">
  <div class="wrap">
    <a class="brand" href="/"><b>${esc(BRAND)}</b><span class="vh"> home</span></a>
    <nav aria-label="Site">
      <a href="/intel/"${cur('/intel/')}>All Intel</a><a href="/intel/search/"${cur('/intel/search/')}>Search</a><a href="/#patches">Patches</a><a href="/map"${cur('/map')}>Map</a><a href="/spots"${cur('/spots')}>List</a><a href="/challenges"${cur('/challenges')}>Challenges</a><a href="/howto"${cur('/howto')}>How to</a><a href="/leonida#characters">Characters</a><a href="/#tv">SX TV</a><a href="/#wire">The Wire</a>
    </nav>
  </div>
</header>
<main id="main">
${body}
</main>
<footer>
  <div class="wrap">
    <div class="cols">${desk}<a href="/intel/how-we-verify/">How we verify</a><a href="/intel/submit/">Send a tip or a fix</a><a href="/intel/unconfirmed/">Unconfirmed leads</a>${socials.map(([n, u]) => `<a href="${esc(u)}" target="_blank" rel="me noopener">${esc(n)}</a>`).join('')}</div>
    <p>${esc(BRAND)} is an unofficial GTA VI fan site, run by ${esc(TEAM)}. Not made, approved or endorsed by Rockstar Games or Take-Two Interactive. Grand Theft Auto, GTA, GTA VI and Rockstar Games are trademarks of Take-Two Interactive Software, Inc. and its subsidiaries, who own the game, its names and its in-game art. <a href="/legal/">Legal notice and takedown contact</a>. Every guide links the outlet or test it comes from, with its status. Latest game update we know of: ${esc(M.latest)}. If a step no longer works, <a href="/intel/submit/?kind=correction">tell us</a>.</p>
  </div>
</footer>
<div class="toast" role="status" aria-live="polite" hidden></div>
${analyticsSnippet()}
${pwaBoot()}
</body>
</html>
`;
}

// A search result shows the <title> as one line. The branded form is used when the
// whole title stays within 60 decoded characters; past that, " | <brand>" is
// dropped. Every guide title names the game, and the decoded title stays within
// 65 characters. " (GTA 6)" is appended when that fits. When the suffix does not
// fit, "GTA 6 " is prefixed. When that still does not fit, the trailing
// parenthetical location is shortened until one of those forms fits. A title
// that already says GTA 6 or GTA VI is not given a second copy. A name that is
// still too long keeps a finished clause, cut at a comma, colon, question mark
// or similar break, never inside parentheses, so the title never shows an
// unclosed "(". It never ends on an ellipsis.
const TITLE_MAX = 60;
const GUIDE_MAX = 65;
const GAME_IN_TITLE = /GTA (6|VI)/i;
const GAME_SUFFIX = ' (GTA 6)';
const GAME_PREFIX = 'GTA 6 ';
const balancedParens = (s) => (s.match(/\(/g) || []).length === (s.match(/\)/g) || []).length;
// depth[i] = how many "(" are open just before character i
function parenDepths(t) {
  const d = []; let k = 0;
  for (const c of t) { d.push(k); if (c === '(') k++; else if (c === ')') k = Math.max(0, k - 1); }
  d.push(k);
  return d;
}
// Suffix when it fits in 65 decoded characters, otherwise the shorter prefix.
function withGame(t) {
  if (GAME_IN_TITLE.test(t)) return t.length <= GUIDE_MAX && balancedParens(t) ? t : '';
  const suffix = `${t}${GAME_SUFFIX}`;
  if (suffix.length <= GUIDE_MAX && balancedParens(suffix)) return suffix;
  const prefix = `${GAME_PREFIX}${t}`;
  if (prefix.length <= GUIDE_MAX && balancedParens(t)) return prefix;
  return '';
}
// Drop one trailing word at a time from the last parenthetical, then the whole group.
function shortenLocation(t) {
  const out = [];
  const m = /^(.*)\s\(([^()]*)\)$/.exec(t);
  if (!m) return out;
  const head = m[1];
  let inner = m[2];
  while (/\s/.test(inner)) {
    inner = inner.replace(/\s+\S+$/, '').replace(/[\s,;:]+$/g, '');
    if (!inner) break;
    out.push(`${head} (${inner})`);
  }
  if (head) out.push(head);
  return out;
}
function guideTitle(raw) {
  const t = String(raw || '').replace(/\s+/g, ' ').trim();
  const brand = ` | ${BRAND}`;
  const branded = (s) => (`${s}${brand}`.length <= TITLE_MAX ? `${s}${brand}` : s);
  if (GAME_IN_TITLE.test(t)) {
    if (`${t}${brand}`.length <= TITLE_MAX) return `${t}${brand}`;
    // Brand is already dropped. Keep the title up to 65 characters, the same cap
    // as every other guide title. Cutting here at 60 would drop the tail.
    if (t.length <= GUIDE_MAX && balancedParens(t)) return t;
    const short = clause(t, GUIDE_MAX);
    return short.length <= GUIDE_MAX ? short : clause(short, GUIDE_MAX);
  }
  const tagged = withGame(t);
  if (tagged) return branded(tagged);
  for (const s of shortenLocation(t)) {
    const next = withGame(s);
    if (next) return next;
  }
  const cut = clause(t, GUIDE_MAX - GAME_PREFIX.length);
  const next = withGame(cut) || withGame(clause(t, GUIDE_MAX - GAME_SUFFIX.length));
  if (next) return next;
  const forced = `${GAME_PREFIX}${cut}`.replace(/\s+/g, ' ').trim();
  return forced.length <= GUIDE_MAX ? forced : forced.slice(0, GUIDE_MAX).replace(/[\s,;:.–—\-|(/]+$/g, '').trim();
}
// Category hubs and fixed pages: "<name> | <brand>", without the brand past 60 characters.
const withBrand = (t) => `${t} | ${BRAND}`.length <= TITLE_MAX ? `${t} | ${BRAND}` : t;
const DANGLING = /(?:^|\s)(?:a|an|the|to|of|in|on|for|and|or|with|from|your|my|its|by|at|as)$/i;
const tidyClause = (s) => s.replace(/[\s,;:.–—\-|(/]+$/g, '').replace(/\s+/g, ' ').trim();
function clause(t, max) {
  const cuts = [];
  const dep = parenDepths(t);
  const take = (end) => {
    if (dep[end] !== 0) return; // never cut inside parentheses
    const s = tidyClause(t.slice(0, end));
    if (s.length >= 18 && s.length <= max && !DANGLING.test(s) && balancedParens(s)) cuts.push(s);
  };
  const span = t.slice(0, max);
  for (let i = 0; i < span.length; i++) {
    const c = span[i];
    if (c === '?' || c === '!') take(i + 1);
    else if (c === ',' || c === ';' || c === ':') take(i);
    else if (c === '(' && i > 0 && span[i - 1] === ' ') take(i);
    else if (c === ')') take(i + 1);
  }
  for (const m of span.matchAll(/\s+(?:and|or|but|which|while|from|including|before|after)\b/gi)) take(m.index);
  if (cuts.length) return cuts.sort((a, b) => b.length - a.length)[0];
  // no clean break: drop a trailing parenthetical, else cut at a word boundary outside parentheses
  const noTail = tidyClause(t.replace(/\s*\([^()]*\)\s*$/, ''));
  if (noTail !== tidyClause(t) && noTail.length >= 18 && noTail.length <= max && balancedParens(noTail)) return noTail;
  let s = tidyClause(span);
  if (t.length > max && !/\s/.test(t[max]) && !/\s$/.test(span)) s = tidyClause(s.slice(0, s.lastIndexOf(' '))); // don't end mid-word
  while ((DANGLING.test(s) || !balancedParens(s)) && s.includes(' ')) {
    if (!balancedParens(s) && s.lastIndexOf('(') > 0) { s = tidyClause(s.slice(0, s.lastIndexOf('('))); continue; }
    s = tidyClause(s.slice(0, s.lastIndexOf(' ')));
  }
  return s || tidyClause(span);
}

// Hand-written meta descriptions for thin guides, keyed by guide id. A guide's own
// seoDesc (content/intel/guides.json, or content/intel/overrides.json for a place,
// card or how-to) comes first; these are the older code-side ones.
const SEO_DESC = {
  'classic-controls': "Switch Control Scheme from Default to Classic in Settings to sprint on Cross / A again, the way GTA V played. Classic also moves melee and jump.",
  'earbuds': "Buy earbuds at an electronics store like Zeke's Gadgets (about $150) and the radio and podcasts follow you on foot. Hold Left on the D-pad for stations.",
  'flip-car': "The old wiggle-the-stick trick is gone. Get out, walk into the side of the upturned car, then press Square / X to shove it back onto its wheels.",
  'replay': "GTA VI has no mission replay, so your save slots are the replay. Keep a manual save at the start of each chapter and before big missions, then reload it.",
  'meditation-learn-together-port-gellhorn': "The make-up meditation if you skipped it at Jason's house. After 'Coffee Break' in Chapter 2, follow the purple marker to a hilltop east of Port Gellhorn.",
  'steal-atm': "Tow a wall-mounted ATM with a winch, swerve to break the cash canisters loose and sell the bills to a fence. Get the Dye Pack Jammer first.",
  'hauners-ridgway': "A free Hauners Ridgway tank you keep, at the end of the President Russo bunker trail. Follow Jose Bermudez's trail to the IAA Black Site hangar.",
  'key-cloner': "The best cars have no key. From Chapter 3, Randy puts the Key Cloner app on your phone, so you can clone a key at the door with no alarm.",
};

// Map precision is spot, mapped, near, area or region. There is no value "exact".
// mapped and spot are the exact pins the map draws with no ring. near and area
// are the approximate ring. region is region-only, including a guide with no pin.
function pinAccuracyLabel(precision) {
  if (precision === 'mapped' || precision === 'spot') return 'Exact spot';
  if (precision === 'region') return 'Region only';
  if (precision === 'near' || precision === 'area') return 'Approximate area';
  return '';
}
// placeWhere (the "Where" line) lives in ./where.mjs so the tests can check it.
// Steps are plain text. [[guide-id|label]] becomes a link to that guide.
function linkGuides(html) {
  return String(html || '').replace(/\[\[([a-z0-9-]+)(?:\|([^\]]+))?\]\]/g, (m, id, label) => {
    const g = byId.get(id);
    if (!g) return label || id;
    return `<a href="${esc(g.url)}">${label || esc(g.title)}</a>`;
  });
}

// ---------- guide page ----------
function guidePage(g) {
  const c = catOf(g.cat);
  const S = STATUSES[g.status];
  const spoil = (site.spoilerCategories || []).includes(g.cat);
  const sections = [];
  const sec = (id, label, html) => { if (html) sections.push([id, label, `<section id="${id}" aria-labelledby="${id}-h"><h2 id="${id}-h">${label}</h2>${html}</section>`]); };

  // facts
  const where = placeWhere(g.location);
  const pinAcc = g.location && (g.location.pos || g.location.precision === 'region') ? pinAccuracyLabel(g.location.precision) : '';
  const facts = [
    ['Category', `<a href="/intel/${c.id}/">${esc(c.name)}</a>`],
    ['Difficulty', esc(g.difficulty)], ['Time', esc(g.time)], ['You need', esc(g.progress)],
    ['Equipment', esc(Array.isArray(g.equipment) ? g.equipment.join(', ') : g.equipment)], ['Character', esc(g.character)],
    ['Where', esc(where)], ['Pin accuracy', esc(pinAcc)],
    ['Reward', esc(g.rewards)], ['Chapter', esc(g.chapter)],
    ['Platforms', esc(g.platforms.join(', '))], ['Game version', esc(g.version)],
    ['Missable', g.missable ? esc(g.missable === true ? 'Yes, you can miss it' : String(g.missable)) : ''],
    ['Last checked', esc(niceDate(g.lastVerified))],
  ].filter(([, v]) => v);
  const factsHtml = `<dl class="facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;

  // pictures: real captures only, never generated; a missing picture is a capture task.
  // One photo on a placed guide sits beside the location facts. A long catalog (the watches
  // guide, 31 photos) is a thumbnail grid that links each matched photo to its own page.
  // A how-to's own screenshots stay full size under that cutoff.
  const media = g.media || [];
  const gallery = media.length >= 24;
  const beside = !gallery && media.length === 1 && !!g.location;
  const shotImg = (m, loading) => `<img src="${esc(m.src)}" alt="${esc(m.alt)}" width="${+m.w || ''}" height="${+m.h || ''}" loading="${loading}" decoding="async">`;
  const shots = media.map((m, i) => {
    const marks = (m.marks || []).map((k) => k.r ? `<span class="ring" style="left:${+k.x}%;top:${+k.y}%;width:${+k.r * 2}%;aspect-ratio:1" aria-hidden="true"></span>` : `<span class="mk" style="left:${+k.x}%;top:${+k.y}%" aria-hidden="true">${esc(k.n ?? i + 1)}</span>`).join('');
    if (m.after) return `<figure class="shot"><div class="cmp" style="--x:50%"><img src="${esc(m.src)}" alt="${esc(m.alt)}" width="${+m.w || ''}" height="${+m.h || ''}" loading="lazy" decoding="async"><img class="after" src="${esc(m.after)}" alt="${esc(m.afterAlt || 'After')}" loading="lazy" decoding="async"><span class="hand"></span><input type="range" min="0" max="100" value="50" aria-label="Before and after: slide to compare"></div>${m.caption ? `<figcaption>${esc(m.caption)}</figcaption>` : ''}</figure>`;
    return `<figure class="shot"><button type="button" data-full="${esc(m.full || m.src)}" aria-label="Zoom: ${esc(m.alt)}">${shotImg(m, i ? 'lazy' : 'eager')}${marks}</button>${m.caption ? `<figcaption>${esc(m.caption)}</figcaption>` : ''}</figure>`;
  }).join('');
  const galleryItem = (m) => {
    const owner = pageForShot.get(m.src);
    const img = shotImg(m, 'lazy');
    if (owner && owner.id !== g.id) return `<li><a class="shot-link" href="${esc(owner.url)}"><span class="frame">${img}</span><span>${esc(owner.title)}</span></a></li>`;
    const cap = m.caption || m.alt || '';
    return `<li><figure class="shot"><button type="button" class="frame" data-full="${esc(m.full || m.src)}" aria-label="Zoom: ${esc(m.alt)}">${img}</button>${cap ? `<figcaption>${esc(cap)}</figcaption>` : ''}</figure></li>`;
  };
  const shotNote = g.id === 'gta-6-luxury-watches-all-locations'
    ? 'Each linked photo opens that watch on its own page. A photo with no link is one we have not matched to a single spot.'
    : 'Each linked photo opens its own page.';
  // No picture yet: no empty Pictures section and no contents link for it. The page still says so,
  // in the small capture request under the guide (tipHtml below), which links to the submit form.
  const picturesHtml = gallery
    ? `<ul class="shot-grid">${media.map(galleryItem).join('')}</ul><p class="shot-note">${esc(shotNote)}</p>`
    : (shots ? `<div class="shots${beside ? ' beside' : ''}">${shots}</div>` : '');

  // steps come first: on a phone the route is what a stuck player came for (step progress and
  // its intel:steps:<id> key are unchanged)
  if (g.steps.length) sec('steps', 'Step by step', `<ol class="steps" data-steps="${esc(g.id)}">${g.steps.map((s, i) => `<li>${linkGuides(rewrite(s))}${stepMapLink(g, i)}${clipsForStep(g.id, i)}<button class="tick" type="button" aria-pressed="false" aria-label="Mark step ${i + 1} done"></button></li>`).join('')}</ol>`);
  // "next": [guide ids] in content/intel/overrides.json is the reading path after the steps.
  const nextIds = (src.overrides[g.id]?.next || []).map(String);
  for (const id of nextIds) if (!byId.has(id)) problems.push(`${g.id}: next guide ${id} is not a live guide`);
  const nextUp = nextIds.map((id) => byId.get(id)).filter((r) => r && r.id !== g.id);
  sec('next', 'Next up', nextUp.length ? `<ul class="list g-next">${nextUp.map((r) => listItem(r).replace('<a ', `<a data-next-link="${esc(r.id)}" `)).join('')}</ul>` : '');
  if (shots && !gallery) sec('pictures', 'Pictures', picturesHtml);
  sec('facts', 'At a glance', factsHtml);
  if (gallery) sec('pictures', 'Pictures', picturesHtml);

  // details: full text, notes, extra how-to blocks
  const bodyText = g.kind === 'place' ? (stripTags(g.summary).length > stripTags(g.answer).length + 20 ? g.summary : '') : g.body;
  const paras = String(bodyText || '').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${esc(p)}</p>`).join('');
  // A "Common mistakes" or "Other ways" list with a single bullet is too thin to be its own section,
  // so that one line joins the notes under Good to know. Nothing is dropped.
  const lone = [g.mistakes, g.alternatives].filter((l) => l?.length === 1).map((l) => l[0]);
  const allNotes = [...g.notes, ...lone];
  const notes = allNotes.length ? `<ul class="notes">${allNotes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : '';
  const extra = g.extraHtml ? annotateFoundRows(rewrite(g.extraHtml)) : '';
  sec('details', g.steps.length ? 'Good to know' : 'The details', (paras || notes || extra) ? `<div class="g-body">${paras}${notes}${extra}</div>` : '');

  if (g.mistakes?.length > 1) sec('mistakes', 'Common mistakes', `<ul class="notes mist">${g.mistakes.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>`);
  if (g.alternatives?.length > 1) sec('alternatives', 'Other ways', `<ul class="notes alts">${g.alternatives.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>`);
  if (g.videos?.length) sec('videos', 'Videos', g.videos.filter((v) => /^[\w-]{6,20}$/.test(v.id || '')).map((v) => `<div class="vid"><button type="button" data-yt="${esc(v.id)}">▶ Play “${esc(v.title || 'video')}” <small>(loads YouTube)</small></button></div>`).join(''));

  // verification
  const originsTxt = g.origins.length ? `Independent origins counted: ${esc(g.origins.join(', '))}.` : 'No independent origin yet.';
  sec('verification', 'How sure are we?', `<div class="verify glass" style="--c:${S.color}">
  <h3>${badge(g.status, false, true)}</h3>
  <p>${esc(S.means)}</p>
  ${g.statusNote ? `<p>${esc(g.statusNote)}</p>` : ''}
  <div class="meter" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${g.confidence}" aria-label="Confidence"><span style="width:${g.confidence}%"></span></div>
  <p>Confidence ${g.confidence}/100. ${originsTxt}${g.tested?.on ? ` We checked it on ${esc(niceDate(g.tested.on))}${g.tested.platform ? ` on ${esc(g.tested.platform)}` : ''}${g.tested.version ? `, update ${esc(g.tested.version)}` : ''}.` : ''}</p>
  ${g.staleNote ? `<p>${esc(g.staleNote)}</p>` : ''}
  <p><a href="/intel/how-we-verify/">How we decide this</a></p>
</div>`);

  // sources, with quotes side by side when sources word it differently
  const quoted = g.sources.filter((s) => s.quote).length >= 2;
  sec('sources', `Sources <small>${g.sources.length}</small>`, g.sources.length ? `${quoted ? '<p>The sources word this differently. Their own lines are below so you can compare.</p>' : ''}<ol class="srcs">${g.sources.map((s, i) => `<li><span class="o">${i + 1}</span>${s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener nofollow">${esc(s.publisher || s.url)}</a>` : `<b>${esc(s.publisher)}</b>`}<small>${esc([s.title, niceDate(s.date)].filter(Boolean).join(' · '))}</small>${s.quote ? `<q>${esc(s.quote)}</q>` : ''}</li>`).join('')}</ol>` : '<p>No source on file yet.</p>');

  const rel = g.related.map((id) => byId.get(id)).filter(Boolean);
  sec('related', 'Related', rel.length ? `<ul class="list">${rel.map((r) => listItem(r)).join('')}</ul>` : '');

  // banners
  const banners = [];
  if (g.status === 'patched') banners.push(['red', `Patched or outdated. ${g.patchedIn ? `Rockstar changed this in ${esc(g.patchedIn)}. ` : ''}Kept here so you don’t waste time on it.`]);
  if (g.status === 'disputed') banners.push(['vio', `Disputed. ${esc(g.statusNote || 'Sources disagree.')} Both sides are below.`]);
  if (g.status === 'unverified') banners.push(['warn', 'Unverified lead. One source so far, or our own check did not repeat it. Treat it as a tip, not a fact.']);
  if (g.stale) banners.push(['warn', esc(g.staleNote)]);
  if (g.missable) banners.push(['warn', 'Missable: you can lose the chance to do this. Read the steps first.']);

  const spot = pinOf(g);
  const setCat = spot ? '' : soleCat(pinsInHtml(g.extraHtml || ''));
  const foundHtml = spot ? foundBox({ pin: spot.id, cat: spot.cat, name: g.title }) : (setCat ? foundBox({ cat: setCat }) : '');
  const toc = sections.map(([id, label]) => `<li><a href="#${id}">${stripTags(label).replace(/\s*\d+$/, '')}</a></li>`).join('');
  // A single photo sits with the location facts, above the map rail, so a phone
  // still shows the watch before the search box and the map preview.
  const leadIds = beside ? new Set(['pictures', 'facts']) : new Set();
  const hero = beside ? `<div class="place-hero">${sections.filter(([id]) => leadIds.has(id)).map((s) => s[2]).join('')}</div>` : '';
  const bodySections = sections.filter(([id]) => !leadIds.has(id));
  const mapAcc = g.location?.pos ? pinAccuracyLabel(g.location.precision) : '';
  const mapcard = g.location?.pos ? `<div class="mapcard glass">${mini(g.location.pos, 420, `Map preview of ${where || 'the spot'}`)}<div class="in"><b>${esc(where || 'On the map')}</b>${mapAcc ? `<small>${esc(mapAcc)}</small>` : ''}<a class="btn sm" href="${g.mapLink}">Open on the map</a></div></div>` : '';
  // Under the short answer: a jump to the steps and a small map link, so a phone shows the answer and
  // the way in before any progress button. Stable hooks for click counts: data-jump, data-map-link.
  const quick = [
    g.steps.length ? `<a class="btn sm g-jump-steps" href="#steps" data-jump="steps">Jump to the ${g.steps.length === 1 ? 'step' : `${g.steps.length} steps`}</a>` : '',
    g.location?.pos && g.mapLink ? `<a class="g-jump-map" href="${esc(g.mapLink)}" data-map-link="${esc(g.location.placeId || g.id)}">On the map: ${esc(where || 'the spot')}${mapAcc ? ` <small>(${esc(mapAcc.toLowerCase())})</small>` : ''}</a>` : '',
  ].filter(Boolean).join('');
  const quickHtml = quick ? `<nav class="g-jump" aria-label="Jump to">${quick}</nav>` : '';
  // "Mark found" is a progress action, so it follows the steps (or opens the guide body when there are none).
  const mainParts = bodySections.map((s) => s[2]);
  if (foundHtml) mainParts.splice(bodySections.findIndex(([id]) => id === 'steps') + 1, 0, foundHtml);
  const actions = `<div class="acts">
    <button class="btn sm ghost" type="button" data-bm="${esc(g.id)}" aria-pressed="false">Save</button>
    <button class="btn sm ghost" type="button" data-done="${esc(g.id)}" aria-pressed="false">Mark done</button>
    <button class="btn sm ghost" type="button" data-copy>Copy link</button>
    <a class="btn sm ghost" href="/intel/submit/?kind=correction&amp;guide=${encodeURIComponent(g.id)}">This is wrong</a>
  </div>`;
  // A discreet capture request below the useful content. With no picture it also says there is none yet.
  const tipHtml = `<p class="g-tip">${shots ? 'Took a screenshot or clip of this?' : '<b>No screenshot yet.</b> We only show real captures from the game, never made-up images. Took one?'} <a href="/intel/submit/?kind=screenshot&amp;guide=${encodeURIComponent(g.id)}" data-tip-link="screenshot">Send it in</a>.</p>`;

  const title = guideTitle(g.seoTitle || g.title);
  // A meta description under about 70 characters is thin, and one clipped from a
  // long answer ends on an ellipsis. A guide's own seoDesc, else SEO_DESC, gives a
  // hand-written one (facts already on the page, written in full, at most 160
  // characters; checked below). The visible short answer on the page does not change.
  const desc = g.seoDesc || SEO_DESC[g.id] || metaDesc(stripTags(g.answer));
  const ld = [crumbsLd([HOME, HUB, [c.name, `/intel/${c.id}/`], [g.title, g.url]])];
  // Article: the author is the person who runs the site; dates come only from the guide's own data
  // (published when the guide has one, last checked as the modified date). No date is made up.
  if (g.index) ld.push({ '@context': 'https://schema.org', '@type': 'Article', headline: clip(g.title, 110), description: desc, ...(g.published ? { datePublished: g.published.slice(0, 10) } : {}), ...(g.lastVerified ? { dateModified: g.lastVerified } : {}), mainEntityOfPage: SITE + g.url, author: { '@type': 'Person', name: AUTHOR, url: SITE + '/about/' }, publisher: { '@type': 'Organization', name: BRAND, url: SITE + '/' }, about: { '@type': 'VideoGame', name: 'Grand Theft Auto VI' }, ...(g.media?.[0] ? { image: SITE + g.media[0].src } : {}) });

  const body = `<div class="wrap">
${crumbs([HOME, HUB, [c.name, `/intel/${c.id}/`], [g.title, g.url]])}
<article class="g${spoil ? ' spoil' : ''}" style="--c:${c.color}" data-guide="${esc(g.id)}">
<header class="g-head">
  <div class="g-meta"><a class="catl" href="/intel/${c.id}/" style="--c:${c.color}"><i></i>${esc(c.name)}</a>${badge(g.status)}${g.published ? `<span>Published <time datetime="${esc(g.published.slice(0, 10))}">${esc(niceDate(g.published))}</time></span>` : ''}${g.lastVerified ? `<span>Last updated <time datetime="${esc(g.lastVerified)}">${esc(niceDate(g.lastVerified))}</time></span>` : ''}${g.version ? `<span>Update ${esc(g.version)}</span>` : ''}</div>
  <h1>${esc(g.title)}</h1>
  <div class="answer glass"><span class="k">Short answer</span><p>${esc(stripTags(g.answer))}</p></div>
  ${spoil ? '<button class="btn sm ghost spoil-btn" type="button" data-spoil aria-pressed="false">Show spoilers</button><noscript><style>.spoil .answer p,.spoil .g-body{filter:none}</style></noscript>' : ''}
  ${banners.map(([k, t]) => `<p class="banner glass ${k}" role="note">${ICON.warn}<span>${t}</span></p>`).join('')}${quickHtml ? `\n  ${quickHtml}` : ''}
</header>
${hero ? hero + '\n' : ''}<div class="g-grid">
  <div class="g-main g-body-wrap"><div class="g-body-host">${mainParts.join('\n')}</div>${actions}${tipHtml}</div>
  <aside class="rail" aria-label="On this page">
    ${searchBox('gq')}
    ${mapcard}
    <nav class="toc glass" aria-label="Sections"><b>On this page</b><ol>${toc}</ol></nav>
  </aside>
</div>
</article>
<div class="alerts-box">${alertsForm('guide')}</div>
</div>`;
  return page({ url: g.url, title, desc, noindex: !g.index, body, ld, og: 'article', image: ogImage(g.cat), checklist: !!(foundHtml || extra.includes('data-found-toggle')) });
}

// ---------- category page ----------
function catPage(c) {
  const all = inCat(c).sort(sortGuides);
  const ok = all.filter((g) => !UNCONF.has(g.status));
  const un = all.filter((g) => UNCONF.has(g.status));
  const counts = Object.fromEntries(STATUS_ORDER.map((s) => [s, all.filter((g) => g.status === s).length]));
  const url = `/intel/${c.id}/`;
  const pinGuides = all.filter((g) => pinOf(g));
  const pinCats = new Set(pinGuides.map((g) => pinOf(g).cat));
  const foundHtml = pinGuides.length >= 3 && pinCats.size === 1 ? foundBox({ cat: [...pinCats][0] }) : '';
  const chips = STATUS_ORDER.filter((s) => counts[s]).map((s) => `<button class="chip" type="button" data-f="${s}" aria-pressed="false" style="--c:${STATUSES[s].color}"><i></i>${esc(STATUSES[s].short)} ${counts[s]}</button>`).join('');
  const body = `<div class="wrap">
${crumbs([HOME, HUB, [c.name, url]])}
<section class="hero" aria-labelledby="h1" style="padding-bottom:24px">
  <h1 id="h1"><span class="s">${esc(c.q)}</span><span class="p">${esc(c.name)}</span></h1>
  <p class="lede">${esc(c.blurb)}</p>
  <p class="stamp"><span>${plural(ok.length, 'checked guide')}</span>${un.length ? `<span>${plural(un.length, 'unconfirmed lead')}</span>` : ''}<span>Update ${esc(M.latest)}</span></p>
  ${foundHtml ? `${foundHtml}\n  ` : ''}${searchBox('cq')}
</section>
<div class="res-bar" data-catfilter>
  <div class="row chips" role="group" aria-label="Filter by status">${chips}</div>
  <div class="row"><label class="vh" for="cf">Filter this list</label><input id="cf" class="chip" style="min-width:min(100%,280px);text-transform:none;letter-spacing:0;font-weight:400;font-size:15px" type="search" placeholder="Filter this list" data-text-filter></div>
  <p class="res-meta" data-count aria-live="polite"></p>
</div>
${ok.length ? `<h2 class="vh">Checked guides</h2><ul class="cards">${ok.map((g) => card(g, { found: true })).join('\n')}</ul>` : '<p class="noans glass">Nothing here is confirmed yet. The leads below are unconfirmed.</p>'}
${un.length ? `<section class="unconf" aria-labelledby="unc-h"><h2 id="unc-h">${ICON.warn.replace('<svg', '<svg width="28" height="28" style="stroke:currentColor;fill:none;stroke-width:2"')}Unconfirmed</h2><p>Leads we have not been able to confirm. One source so far, or reports disagree. They are not facts and search shows them last.</p><ul class="cards">${un.map((g) => card(g, { found: true })).join('\n')}</ul></section>` : ''}
</div>`;
  const idx = ok.some((g) => g.index);
  const ld = [crumbsLd([HOME, HUB, [c.name, url]]), { '@context': 'https://schema.org', '@type': 'CollectionPage', name: `${c.name} (GTA 6)`, description: c.blurb, url: SITE + url, mainEntity: { '@type': 'ItemList', itemListElement: ok.filter((g) => g.index).slice(0, 50).map((g, i) => ({ '@type': 'ListItem', position: i + 1, url: SITE + g.url, name: g.title })) } }];
  // seoTitle / seoLead are optional. The heading, the lede and the hub card stay name, q and blurb.
  const hubTitle = c.seoTitle || `${c.name}: GTA 6 guides`;
  const lead = c.seoLead || c.blurb;
  return page({ url, title: withBrand(hubTitle), desc: clip(`${lead} ${ok.length} checked guides with sources and status.`, 155), noindex: !idx, body, ld, image: ogImage(c.id), checklist: pinGuides.length > 0 });
}

// ---------- hub ----------
function hubPage() {
  const nVer = M.live.filter((g) => VERIFIED.has(g.status)).length;
  const nUn = M.live.filter((g) => UNCONF.has(g.status)).length;
  const nPat = M.live.filter((g) => g.status === 'patched').length;
  const recent = M.live.filter((g) => !UNCONF.has(g.status) && g.lastVerified).sort((a, b) => b.lastVerified.localeCompare(a.lastVerified) || b.confidence - a.confidence).slice(0, 8);
  const covered = M.live.filter((g) => g.index).sort((a, b) => b.origins.length - a.origins.length || b.sources.length - a.sources.length || b.confidence - a.confidence).slice(0, 8);
  const catCards = liveCats.map((c) => {
    const list = inCat(c);
    const ok = list.filter((g) => !UNCONF.has(g.status)).length;
    const bar = STATUS_ORDER.map((s) => [s, list.filter((g) => g.status === s).length]).filter(([, n]) => n).map(([s, n]) => `<span style="width:${(100 * n / list.length).toFixed(1)}%;background:${STATUSES[s].color}"></span>`).join('');
    return `<a class="cat glass rv" href="/intel/${c.id}/" style="--c:${c.color}"><span class="n">${list.length}</span><b>${esc(c.name)}</b><small>${esc(c.blurb)}</small><span class="q">${ok} checked${list.length - ok ? ` · ${list.length - ok} unconfirmed` : ''}</span><span class="bar" aria-hidden="true">${bar}</span></a>`;
  }).join('\n');
  const stuck = (site.stuck || []).map(([label, q]) => `<a class="chip" href="/intel/search/?q=${encodeURIComponent(q)}">${esc(label)}</a>`).join('');
  const legend = STATUS_ORDER.map((s) => `<div>${badge(s, false, true)}<span>${esc(STATUSES[s].means)}</span></div>`).join('');
  const body = `<section class="hero hub" aria-labelledby="h1">
  <div class="wrap">
    ${crumbs([HOME, HUB])}
    <h1 id="h1" class="hub-title"><span class="s">Every secret, sourced</span><span class="p">All ${esc(BRAND)} intel</span></h1>
    <p class="lede">Glitches, cheats, rare cars, safes, secrets and fixes for GTA VI. Each guide shows where it comes from and how sure we are, from Rockstar’s own word down to a single tip.</p>
    <p class="stamp"><span>${plural(M.live.length, 'guide')}</span><span>${nVer} confirmed</span><span>${nPat} patched</span><span>Update ${esc(M.latest)}</span></p>
    ${searchBox('hq', { big: true })}
    <p class="sx-hint">Try <button type="button" data-q="where is the tank">where is the tank</button>, <button type="button" data-q="money glitch">money glitch</button> or <button type="button" data-q="why cant i use cheats">why can’t I use cheats</button>.</p>
  </div>
  <div class="tape" aria-hidden="true"><span class="tag">Intel</span><p><span>${M.live.length} guides</span><span>${nVer} confirmed</span><span>Real screenshots only</span><span>Every claim sourced</span><span>Unconfirmed kept apart</span><span>Checked against ${esc(M.latest)}</span></p></div>
</section>
<div class="wrap">
<section class="sec" id="saved" aria-labelledby="saved-h" hidden><h2 id="saved-h">Saved <small>on this device</small></h2><ul class="cards" data-saved></ul></section>
<section class="sec cats-sec" aria-labelledby="cats-h"><h2 id="cats-h">Categories <small>${liveCats.length}</small></h2><p class="lead">Categories appear once they have a guide. Nothing is padded out.</p><div class="cats">${catCards}</div></section>
<section class="sec split">
  <div><h2 class="h2" id="rec-h">Recently checked</h2><ul class="list" aria-labelledby="rec-h">${recent.map((g) => listItem(g, niceDate(g.lastVerified))).join('')}</ul></div>
  <div><h2 class="h2" id="cov-h">Most covered</h2><ul class="list" aria-labelledby="cov-h">${covered.map((g) => listItem(g, plural(g.origins.length, 'independent source'))).join('')}</ul></div>
</section>
<section class="sec" aria-labelledby="leg-h"><h2 id="leg-h">How sure are we?</h2><p class="lead">Six labels, used the same way everywhere. Several sites repeating one story count as one source. <a href="/intel/how-we-verify/">Full rules</a>.</p><div class="legend">${legend}</div>
<p><a class="btn ghost" href="/intel/unconfirmed/">See the ${nUn} unconfirmed leads</a> <a class="btn" href="/intel/submit/">Send a tip</a></p></section>
<section class="sec stuck-sec" aria-labelledby="stuck-h"><div class="stuck glass"><h2 id="stuck-h">I’m stuck</h2><p>Start from the problem. These jump straight to the fix.</p><div class="stuck-row"><div class="chips">${stuck}<a class="chip" href="/intel/troubleshooting/">All fixes</a></div></div></div></section>
</div>`;
  const ld = [crumbsLd([HOME, HUB]), { '@context': 'https://schema.org', '@type': 'WebSite', name: BRAND, url: SITE + '/', potentialAction: { '@type': 'SearchAction', target: `${SITE}/intel/search/?q={q}`, 'query-input': 'required name=q' } }];
  return page({ url: '/intel/', title: clip(`All ${BRAND} intel: every GTA 6 secret, glitch and guide`, TITLE_MAX), desc: `${M.live.length} GTA VI guides with sources and a clear status on each: glitches, cheats, rare cars, safes, secrets and fixes, checked against update ${M.latest}.`, body, ld });
}

// ---------- search, submit, rules, unconfirmed ----------
function searchPage() {
  const opt = (list) => list.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
  const plats = [...new Set(M.live.flatMap((g) => g.platforms))].filter(Boolean).sort();
  const chapters = [...new Set(M.live.map((g) => g.chapter).filter(Boolean))].sort((a, b) => a - b);
  const body = `<div class="wrap">
${crumbs([HOME, HUB, ['Search', '/intel/search/']])}
<section class="hero" aria-labelledby="h1" style="padding-bottom:16px">
  <h1 id="h1"><span class="s">Ask the desk</span><span class="p">Search</span></h1>
  ${searchBox('sq', { big: true })}
</section>
<div class="res-bar">
  <div class="row">
    <label class="vh" for="f-cat">Category</label><select id="f-cat" data-f="cat"><option value="">All categories</option>${opt(liveCats.map((c) => [c.id, c.name]))}</select>
    <label class="vh" for="f-st">Status</label><select id="f-st" data-f="status"><option value="">Any status</option><option value="confirmed">Confirmed only</option>${opt(STATUS_ORDER.map((s) => [s, STATUSES[s].label]))}</select>
    ${plats.length ? `<label class="vh" for="f-pl">Platform</label><select id="f-pl" data-f="platform"><option value="">Any platform</option>${opt(plats.map((p) => [p, p]))}</select>` : ''}
    ${chapters.length ? `<label class="vh" for="f-ch">Chapter</label><select id="f-ch" data-f="chapter"><option value="">Any chapter</option>${opt(chapters.map((p) => [p, `Chapter ${p}`]))}</select>` : ''}
    <label class="vh" for="f-sort">Sort</label><select id="f-sort" data-f="sort"><option value="relevance">Best match</option><option value="verified">Most certain</option><option value="covered">Most covered</option><option value="newest">Recently checked</option></select>
  </div>
</div>
<p class="res-meta" id="res-meta" aria-live="polite">Type a question or a name.</p>
<div class="noans glass" id="noans" hidden><h2>No reliable answer yet</h2><p>We don’t have a checked guide for this. We log the search (just the words, nothing about you) so we know what to research next.</p><p id="dym" hidden></p><p><a class="btn sm" href="/intel/submit/?kind=tip">Know the answer? Send it</a></p></div>
<h2 class="vh">Results</h2><ul class="cards" id="results" aria-label="Results"></ul>
<form name="intel-miss" method="POST" data-netlify="true" netlify-honeypot="bot-field" hidden><input name="q"><input name="filters"><input name="bot-field"></form>
</div>`;
  return page({ url: '/intel/search/', title: withBrand('Search GTA 6 guides'), desc: `Search every ${BRAND} guide: glitches, cheats, rare cars, safes, secrets and fixes for GTA VI.`, noindex: true, body });
}

function submitPage() {
  const body = `<div class="wrap">
${crumbs([HOME, HUB, ['Send a tip or a fix', '/intel/submit/']])}
<section class="hero" aria-labelledby="h1" style="padding-bottom:16px">
  <h1 id="h1"><span class="s">Seen something?</span><span class="p">Send a tip or a fix</span></h1>
  <p class="lede">New find, a guide that’s wrong, a screenshot or a clip. A person reads every one before anything goes live, and we credit you if you want.</p>
</section>
<form class="form glass" style="padding:clamp(16px,3vw,28px)" name="intel-submit" method="POST" action="/intel/submit/thanks/" data-netlify="true" netlify-honeypot="company" data-submit>
  <input type="hidden" name="form-name" value="intel-submit">
  <label>What is it?<select name="kind" required><option value="tip">A new find</option><option value="correction">A guide is wrong or out of date</option><option value="screenshot">A screenshot for a guide</option><option value="video">A video for a guide</option><option value="other">Something else</option></select></label>
  <label>Which guide? <span class="help">Optional. Paste its link or leave it blank.</span><input name="guide" maxlength="160" inputmode="url"></label>
  <label>Short title<input name="title" required minlength="4" maxlength="120" placeholder="e.g. Safe code at the Vice Beach motel"></label>
  <label>What happened, step by step<textarea name="details" required minlength="20" maxlength="2000" placeholder="Where you were, what you did, what you got. Game update and platform help a lot."></textarea></label>
  <label>Platform<select name="platform"><option value="">Not sure</option><option>PS5</option><option>PS5 Pro</option><option>Xbox Series X</option><option>Xbox Series S</option></select></label>
  <label>Game update <span class="help">Settings shows it, e.g. 1.003.000</span><input name="version" maxlength="20" pattern="[0-9A-Za-z .\\-]{0,20}"></label>
  <label>Links to proof <span class="help">Video, clip or image links only. One per line. Please don’t upload files here.</span><textarea name="evidence" maxlength="600" style="min-height:90px"></textarea></label>
  <label>Credit me as <span class="help">Optional. Your handle, shown on the guide if it goes live.</span><input name="credit" maxlength="40" autocomplete="nickname"></label>
  <label class="hp" aria-hidden="true">Company<input name="company" tabindex="-1" autocomplete="off"></label>
  <label style="display:flex;gap:10px;align-items:flex-start;text-transform:none;letter-spacing:0;font-weight:400;font-size:15px;color:var(--bone)"><input type="checkbox" name="consent" value="yes" required style="min-height:auto;width:20px;height:20px">I made this or I’m allowed to share it, and I’m OK with ${esc(BRAND)} quoting it with credit.</label>
  <p class="help" style="margin:0;color:var(--mute);font-size:14px">We never ask for passwords, payment or your account details.</p>
  <div><button class="btn" type="submit">Send it</button></div>
</form>
</div>`;
  return page({ url: '/intel/submit/', title: withBrand('Send a GTA 6 tip or a correction'), desc: `Found a GTA VI secret, or a guide that no longer works? Send it to ${BRAND}. Every tip is read by a person before it goes live.`, body });
}

// Where Netlify sends someone after a patch-alerts signup (tools/lib/alerts.mjs).
function alertsThanksPage() {
  const patchCat = M.live.filter((g) => g.cat === 'updates-patches' && g.kind === 'editorial' && g.version === M.latest).sort((a, b) => (b.lastVerified || '').localeCompare(a.lastVerified || ''))[0]
    || M.live.filter((g) => g.cat === 'updates-patches').sort((a, b) => (b.lastVerified || '').localeCompare(a.lastVerified || ''))[0];
  const patchLink = patchCat ? patchCat.url : '/#patches';
  return page({ url: '/alerts/thanks/', title: withBrand('You’re on the patch alerts waitlist'), desc: `You joined the ${BRAND} patch alerts waitlist. Emails haven’t started yet. When they do, they’ll only cover patches and big GTA 6 news.`, noindex: true, here: '/alerts/thanks/', body: `<div class="wrap"><section class="hero"><h1><span class="s">You’re in</span><span class="p">Patch alerts</span></h1><p class="lede">You’re on the waitlist. Emails haven’t started yet. When they do, they’ll only cover patches and big GTA 6 news. To come off the list, email the address on the <a href="/contact/">contact page</a> and we delete it.</p><p class="lede">While you wait:</p><p><a class="btn" href="/map">Open the map</a> <a class="btn ghost" href="${patchLink}">Latest patch notes (${esc(M.latest)})</a></p></section></div>` });
}

const thanksPage = () => page({ url: '/intel/submit/thanks/', title: withBrand('Thanks, we got it'), desc: `Your tip reached the ${BRAND} desk.`, noindex: true, body: `<div class="wrap"><section class="hero"><h1><span class="s">Got it</span><span class="p">Thanks</span></h1><p class="lede">A person reads every tip. If it checks out it goes live with your credit. Nothing is published from a single tip without a check.</p><p><a class="btn" href="/intel/">Back to All Intel</a></p></section></div>` });

function rulesPage() {
  const legend = STATUS_ORDER.map((s) => `<div>${badge(s, false, true)}<span>${esc(STATUSES[s].means)}</span></div>`).join('');
  const body = `<div class="wrap">
${crumbs([HOME, HUB, ['How we verify', '/intel/how-we-verify/']])}
<section class="hero" aria-labelledby="h1" style="padding-bottom:16px"><h1 id="h1"><span class="s">The rules we work by</span><span class="p">How we verify</span></h1></section>
<div class="prose">
<h2>The six labels</h2><div class="legend">${legend}</div>
<h2>Copies count once</h2><p>When ten sites repeat one YouTuber’s video, that is one source. We count where a claim started, not how many places repeat it. A guide needs two independent starting points before it can be called corroborated.</p>
<h2>Confidence score</h2><p>Each guide gets a score out of 100 from its label: Rockstar’s own word 95, our own test 90, corroborated 60 plus 8 for every extra independent source (up to 88), a single tip 40. It drops by 15 when a glitch or cheat was checked on an older game update than the latest one, and by 10 when nobody has checked it for 30 days.</p>
<h2>Pictures</h2><p>We only use real captures from the game. We never make, edit or generate a screenshot to fill a gap. When a guide has no picture yet it says so, and the gap goes on our capture list.</p>
<h2>Unconfirmed leads stay apart</h2><p>Unverified and disputed guides sit in their own dashed box, search ranks them last, and search engines are asked not to list them. They graduate when a second independent source or our own test backs them up.</p>
<h2>Updates and patches</h2><p>Every guide shows the game update it was checked on. When Rockstar patches something, the guide stays up with a red Patched label so you don’t waste time.</p>
<h2>Fixes</h2><p>Every guide has a “This is wrong” button. A person reads every report. <a href="/intel/submit/?kind=correction">Report a problem</a>.</p>
<h2>Where research comes from</h2><p>Rockstar’s patch notes, Newswire and Support pages, outlets that test the game, and players who show their work. We respect every site’s rules for automated readers and never get around a login or a block.</p>
</div></div>`;
  return page({ url: '/intel/how-we-verify/', title: withBrand('How we verify GTA 6 guides'), desc: `The six labels ${BRAND} uses, why copies of one story count once, how the confidence score works and why we only use real screenshots.`, body, ld: [crumbsLd([HOME, HUB, ['How we verify', '/intel/how-we-verify/']])] });
}

function unconfPage() {
  const un = M.live.filter((g) => UNCONF.has(g.status));
  const groups = liveCats.map((c) => [c, un.filter((g) => g.cat === c.id).sort(sortGuides)]).filter(([, l]) => l.length);
  const body = `<div class="wrap">
${crumbs([HOME, HUB, ['Unconfirmed leads', '/intel/unconfirmed/']])}
<section class="hero" aria-labelledby="h1" style="padding-bottom:16px"><h1 id="h1"><span class="s">Not facts yet</span><span class="p">Unconfirmed leads</span></h1><p class="lede">${un.length} leads with one source so far, or reports that disagree. Use them as tips. If you can confirm one, <a href="/intel/submit/">send proof</a>.</p></section>
<div class="unconf" style="margin-top:0">${groups.map(([c, l]) => `<h2 style="margin-top:18px">${esc(c.name)} <small>${l.length}</small></h2><ul class="cards">${l.map((g) => card(g, { pin: false, found: true })).join('\n')}</ul>`).join('\n')}</div>
</div>`;
  return page({ url: '/intel/unconfirmed/', title: withBrand('Unconfirmed GTA 6 leads'), desc: 'GTA VI tips we have not been able to confirm yet, kept apart from the checked guides.', noindex: true, body, checklist: un.some((g) => pinOf(g)) });
}

// ---------- desk pages (about, privacy, contact, affiliate disclosure) ----------
function deskPage({ url, title, desc, script, poster, prose, noindex = false }) {
  const body = `<div class="wrap">
${crumbs([HOME, [poster, url]])}
<section class="hero" aria-labelledby="h1" style="padding-bottom:8px"><h1 id="h1"><span class="s">${esc(script)}</span><span class="p">${esc(poster)}</span></h1></section>
<div class="prose">
${prose}
</div></div>`;
  return page({ url, title, desc, noindex, here: url, body, ld: [crumbsLd([HOME, [poster, url]])] });
}

function legalPages() {
  if (!contactReady) {
    console.error(`\n*** LAUNCH BLOCKER: content/config.json contactEmail is still "${contactEmail}". Put the real desk email there and rebuild before merge. /contact/ stays noindex and out of the sitemap until then. ***\n`);
  }
  const emailBlock = contactReady
    ? `<p>Email the desk: <a href="mailto:${esc(contactEmail)}">${esc(contactEmail)}</a></p>`
    : `<!-- LAUNCH BLOCKER: contactEmail in content/config.json is TODO. Do not merge until this is a real address. -->
<p class="callout"><b>TODO for Scotty, before merge.</b> The desk email is not set. The word below is a placeholder, not an address. Open <code>content/config.json</code>, replace <code>contactEmail</code>, and rebuild. Do not merge while this box is on the page.</p>
<p>Email: <strong class="placeholder">TODO</strong></p>`;
  const about = deskPage({
    url: '/about/',
    title: `About ${BRAND}`,
    desc: `${BRAND} is Scotty’s unofficial GTA VI fan desk: patches, the map, and guides with a source on every card.`,
    script: 'The desk',
    poster: 'About',
    prose: `<p>${esc(BRAND)} is an unofficial GTA VI fan site, run by ${esc(TEAM)}. Scotty also streams as SCOOTA tha SHOOTA (@shotbyscoota), and SX Exclusive is his media team. Same people, one site.</p>
<ul>
<li>Twitch: <a href="https://www.twitch.tv/shotbyscoota">twitch.tv/shotbyscoota</a></li>
<li>TikTok: <a href="https://www.tiktok.com/@shotbyscoota">@shotbyscoota</a></li>
<li>YouTube: <a href="https://www.youtube.com/@SXExclusive">SX Exclusive</a>, the channel the SX TV strip on the home page pulls from</li>
</ul>
<h2>What the desk is for</h2>
<p>Patches, cheats, the Leonida map, and the things GTA VI never bothers to explain. Every card says where it came from and how sure we are. Official means Rockstar said it. Reported means a named outlet did. Unverified means one source so far, so treat it as a lead, not a fact.</p>
<h2>What it is not</h2>
<p>Not Rockstar. Not Take-Two. Not an official guide, and not a shop for accounts or modded money. Grand Theft Auto, GTA, GTA VI and Rockstar Games are trademarks of Take-Two Interactive Software, Inc. and its subsidiaries, who own the game, its names and its in-game art. <a href="/legal/">Legal notice and takedown contact</a>. We don't speak for them. To ask about anything on this site, use the <a href="/legal/">legal page</a>.</p>
<h2>The pictures and the map</h2>
<p>The night photos on the home page are stand-ins, not shots from the game. The map is drawn from open fan data, and the credit line on the map page names it. Some of that data was traced from Rockstar's own map art. What that means is spelled out on the <a href="/legal/">legal page</a>.</p>`,
  });
  const privacy = deskPage({
    url: '/privacy/',
    title: withBrand('Privacy'),
    desc: `What ${BRAND} stores on your device, what it sends, and what it does not collect. No ads today, and a visit counter that uses no cookies.`,
    script: 'Your data',
    poster: 'Privacy',
    prose: `<p>This is the honest list for ${esc(BRAND)} as of 20 December 2026. Checked against the code that ships the site, not a generic policy.</p>
<h2>What stays on your device</h2>
<p>The site writes a few notes in your browser’s localStorage so the page can remember you. Nothing in that list is sent to us:</p>
<ul>
<li><code>leonida-found-v1</code> — map pins and guide pages you mark as found</li>
<li><code>leonida-map-view</code> — whether the map is in 3D or 2D</li>
<li><code>li-kit2</code> — which boxes you ticked on the stay-patched checklist</li>
<li><code>li-platform</code> — PS5 or Xbox, so the checklist opens on the right console</li>
<li><code>intel:saved</code> — guides you saved</li>
<li><code>intel:done</code> — guides you marked done</li>
<li><code>intel:steps:…</code> — which steps you ticked on a guide</li>
<li><code>intel:recent</code> — your recent searches on this device</li>
</ul>
<p>One note lives in sessionStorage, and it lasts only until you close the tab: <code>intel:miss</code>, the searches already sent this visit, so the same dead search is not sent twice.</p>
<p>Clear it the usual way: your browser’s site data for gtadropz.com. We have no account to log out of, and no copy of those ticks on a server.</p>
<h2>What we actually receive</h2>
<p>Netlify hosts the site. Like any host, their servers see the ordinary request line: IP address, browser, and the page you asked for. This site counts visits with GoatCounter, which uses no cookies and collects no personal info. It also counts a few kinds of click, with no personal info: opening the map, pressing the patch alerts button, and following a link to Rockstar’s own site. On a guide page it notes which guide the click came from when you open the map, go to another guide, or play a video. That count holds the guide’s web address and the kind of click, nothing you typed and nothing about you. There is no Google Analytics, no pixel, and no ad tag on the site.</p>
<p>Three forms go to Netlify, because that is how the desk reads them:</p>
<ul>
<li><b>Patch alerts waitlist.</b> Your email address and which signup box you used. Alert emails haven’t started yet. Your email is kept only for them, and it is never sold or shared. To get off the list, email the address on the <a href="/contact/">contact page</a> and we delete it.</li>
<li><b>Send a tip or a fix</b> (<a href="/intel/submit/">the form</a>). It stores the kind of tip, an optional guide link, a title, what happened, platform, game update, proof links, the credit name you type, and a yes that we may quote you. It does not ask for your email, a password, or payment.</li>
<li><b>A search that finds nothing.</b> The words you typed, and any filters, so we can see the gaps. No name is attached.</li>
</ul>
<h2>Other sites the page calls</h2>
<p>Fonts and photos are files on this site. Pressing play on a clip loads it from YouTube’s privacy-enhanced player (youtube-nocookie.com). Until you press play, the player is not there. Thumbnail pictures for those clips are requested from i.ytimg.com when the home page draws the SX TV strip, so YouTube’s servers see that image request. Links out to Twitch, TikTok, YouTube and the outlets are ordinary links. They only see you if you follow them.</p>
<h2>Ads, later</h2>
<p class="callout"><b>Not live.</b> The site does not run ads today, and it sets no ad cookie. When that changes, the partners, what they store, and how to refuse them get named in this section before anything ships. Until a partner is named here, assume there is no ad cookie.</p>
<h2>Affiliate cookies, later</h2>
<p class="callout"><b>Not live.</b> The site does not use affiliate links or affiliate cookies today. An affiliate cookie is how a shop knows a visit came from here, so a commission can be paid if you buy. It is not required to read the guides. Partners and cookie names will be listed here before they go live. The <a href="/affiliate-disclosure/">affiliate disclosure</a> is the plain-language version of the same promise.</p>
<h2>Kids</h2>
<p>The desk is written for people who play GTA VI. We don't knowingly collect anything from children. The tip form is optional and asks for a credit name only if you want one.</p>`,
  });
  const contact = deskPage({
    url: '/contact/',
    title: withBrand('Contact'),
    desc: `How to reach the ${BRAND} desk by email, or send a wrong guide, a new find or a screenshot through the tip form. Scotty is also on Twitch and TikTok.`,
    script: 'Write in',
    poster: 'Contact',
    noindex: !contactReady,
    prose: `${emailBlock}
<p>For a wrong guide, a new find, or a screenshot, the faster path is <a href="/intel/submit/">the tip form</a>. A person reads it before anything goes on a card.</p>
<p>Scotty is also on <a href="https://www.twitch.tv/shotbyscoota">Twitch</a> and <a href="https://www.tiktok.com/@shotbyscoota">TikTok</a>. There is no postal address and no phone number on this page, on purpose.</p>`,
  });
  const disclosure = deskPage({
    url: '/affiliate-disclosure/',
    title: withBrand('Affiliate disclosure'),
    desc: `${BRAND} does not run affiliate links or ads today. This is the disclosure for when it does.`,
    script: 'The money',
    poster: 'Disclosure',
    prose: `<p class="callout"><b>Not live.</b> Right now the guides do not carry affiliate links, and the site does not run ads. Nothing you click today pays this desk a commission.</p>
<h2>When a link is an affiliate link</h2>
<p>Some links may later go to a shop. If you buy through one, the desk may earn a commission. The price you pay is the shop’s price either way. A commission does not decide what gets a card, what the label says, or whether a guide stays up. If a link is an affiliate link, the page will say so near it, not in a footnote three screens down.</p>
<h2>When an ad shows up</h2>
<p>Ads, if they come, are ads. They are not guides and they are not from Rockstar. An ad does not get a verification label. We don't sell the verdict on a card.</p>
<h2>Still not Rockstar</h2>
<p>${esc(BRAND)} is an unofficial fan desk run by Scotty. It is not made, approved or endorsed by Rockstar Games or Take-Two Interactive. Grand Theft Auto, GTA, GTA VI and Rockstar Games are trademarks of Take-Two Interactive Software, Inc. and its subsidiaries, who own the game, its names and its in-game art. <a href="/legal/">Legal notice and takedown contact</a>.</p>
<p>The cookie side of the same promise is on the <a href="/privacy/">privacy page</a>, including the marked sections for ads and affiliate cookies that are empty until a partner is named.</p>`,
  });

  const legalEmail = contactReady
    ? `<a href="mailto:${esc(contactEmail)}">${esc(contactEmail)}</a>`
    : 'the address on the <a href="/contact/">contact page</a>';
  const legal = deskPage({
    url: '/legal/',
    title: withBrand('Legal notice and takedowns'),
    desc: `${BRAND} is an unofficial GTA VI fan site. Trademarks, what comes from the game, and how Rockstar, Take-Two or anyone can ask for a takedown.`,
    script: 'The fine print',
    poster: 'Legal',
    prose: `<p class="callout"><b>Short version.</b> ${esc(BRAND)} is an unofficial fan site. We are not Rockstar Games or Take-Two Interactive, and nobody there has approved this site. If you own something here and want it changed or removed, email ${legalEmail} with the page address. Contact us and we'll review it promptly.</p>
<h2>Trademarks</h2>
<p>Grand Theft Auto, GTA, GTA VI and Rockstar Games are trademarks of Take-Two Interactive Software, Inc. and its subsidiaries. Names of places, characters, vehicles, weapons and items from the game belong to their owners. We use them only to say what is in the game. ${esc(BRAND)} is the name of this site. It is not a Take-Two or Rockstar product.</p>
<h2>What on this site comes from the game</h2>
<ul>
<li><b>Words.</b> Ours. Each card is a short summary of the outlets linked on it. We link the source and do not paste it. If a passage reads like a copy, tell us and we fix it.</li>
<li><b>Pictures.</b> The night photos on the home page are stand-ins from Pexels, credited on the home page. The site carries no Rockstar logo, wordmark or key art. Videos from Rockstar's channel and ours play in YouTube's own player with YouTube's thumbnails. We do not copy them here.</li>
<li><b>Clips.</b> A few guides carry short, muted clips of our own gameplay. The rule for clips is our own gameplay only: no cutscenes on their own, no endings, no leaked footage and no game files.</li>
<li><b>The map.</b> The coast, water, highways and rail lines come from <a href="https://github.com/fbritoferreira/gta6">Open GTA 6 Map</a>, which traced them from Rockstar's printable Leonida map. The buildings, street surfaces and parks are traced from <a href="https://map.gtadb.org">GTADB.ORG</a>'s tiles of the in-game map. Both projects publish under <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>. That licence covers what those projects made. It does not cover Rockstar's own map art, which stays Rockstar's and Take-Two's. We redrew everything in our own style and copy no map picture. If Rockstar or Take-Two contact us about it, we'll review it promptly.</li>
<li><b>Leaks.</b> We do not host leaked builds, leaked footage or game files, and we do not link to any of those.</li>
<li><b>Money.</b> No ads and no affiliate links today. If that changes, the <a href="/affiliate-disclosure/">disclosure page</a> changes first.</li>
</ul>
<h2>Asking for something to come down</h2>
<p>Email ${legalEmail}. Put in the page address, what you want removed or changed, and who you are. A plain email is enough. A person reads it. Contact us and we'll review it promptly.</p>
<p>Last updated 7 December 2026.</p>`,
  });
  return [
    ['about/index.html', about],
    ['privacy/index.html', privacy],
    ['contact/index.html', contact],
    ['affiliate-disclosure/index.html', disclosure],
    ['legal/index.html', legal],
  ];
}

// ---------- build everything ----------
const indexDocs = M.live.map((g) => searchDoc(g, catOf(g.cat)));
const indexJson = JSON.stringify({ v: 1, latest: M.latest, cats: liveCats.map(({ id, name, short, color, aliases }) => ({ id, name, short, color, aliases })), docs: indexDocs });
out.set('data/intel-index.json', indexJson);
out.set('intel/index.html', hubPage());
for (const c of liveCats) out.set(`intel/${c.id}/index.html`, catPage(c));
for (const g of M.live) out.set(`${g.url.slice(1)}index.html`, guidePage(g));
out.set('intel/search/index.html', searchPage());
out.set('intel/submit/index.html', submitPage());
out.set('intel/submit/thanks/index.html', thanksPage());
out.set('alerts/thanks/index.html', alertsThanksPage());
out.set('intel/how-we-verify/index.html', rulesPage());
out.set('intel/unconfirmed/index.html', unconfPage());
for (const [k, v] of legalPages()) out.set(k, v);

// sitemap: keep the hand-made entries, replace the /intel ones, and point every loc at siteUrl
const smPath = P('dist/sitemap.xml');
const oldSm = fs.readFileSync(smPath, 'utf8');
const publicHost = /https:\/\/gtadropz\.(?:netlify\.app|com)/g;
const cleanLoc = (block) => block.replace(publicHost, SITE).replace(/\/(map|howto|spots|challenges)\.html/g, '/$1');
const smUrl = (u, lastmod, freq) => `<url><loc>${SITE}${u}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}<changefreq>${freq}</changefreq></url>`;
// Core pages get a lastmod from the newest date in the content each one shows (no build clock, so a
// rebuild with no content change changes nothing).
const maxDay = (...ds) => ds.flat().map((d) => String(d || '').slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().pop() || '';
const FEED = readFeed(P('dist/data/feed.js'));
const guideDays = M.live.map((g) => g.lastVerified);
const homeDay = maxDay(FEED?.updated, (FEED?.patches || []).map((p) => p.date), guideDays);
const placesDay = maxDay(src.places.updated);
const challengesDay = maxDay(fs.readdirSync(P('content/challenges')).filter((f) => f.endsWith('.json')).map((f) => readJSON(P('content/challenges', f), {}).updated));
const howtoDay = maxDay(M.live.filter((g) => g.kind === 'howto').map((g) => g.lastVerified));
const CORE = [['/', homeDay, 'hourly'], ['/map', placesDay, 'weekly'], ['/spots', placesDay, 'weekly'], ['/howto', howtoDay, 'weekly'], ['/challenges', challengesDay, 'weekly'], ['/leonida', '', 'monthly']];
const coreLocs = new Set(CORE.map(([u]) => `${SITE}${u}`));
const keep = [...CORE.map(([u, d, f]) => smUrl(u, d, f)), ...[...oldSm.matchAll(/<url>[\s\S]*?<\/url>/g)].map((m) => cleanLoc(m[0])).filter((u) => !u.includes('/intel/') && !/\/(about|privacy|contact|affiliate-disclosure|legal|alerts)\//.test(u) && !coreLocs.has((u.match(/<loc>([^<]*)<\/loc>/) || [])[1]))];
const staticUrls = [['/about/', 'monthly'], ['/privacy/', 'monthly'], ['/affiliate-disclosure/', 'yearly'], ['/legal/', 'monthly']];
if (contactReady) staticUrls.push(['/contact/', 'yearly']);
const newest = M.live.map((g) => g.lastVerified).filter(Boolean).sort().pop() || '';
const intelUrls = [smUrl('/intel/', newest, 'daily'), smUrl('/intel/how-we-verify/', '', 'monthly'),
  ...liveCats.filter((c) => inCat(c).some((g) => g.index)).map((c) => smUrl(`/intel/${c.id}/`, inCat(c).map((g) => g.lastVerified).filter(Boolean).sort().pop(), 'daily')),
  ...M.live.filter((g) => g.index).sort((a, b) => a.url.localeCompare(b.url)).map((g) => smUrl(g.url, g.lastVerified, 'weekly'))];
out.set('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[...keep, ...staticUrls.map(([u, freq]) => smUrl(u, '', freq)), ...intelUrls].join('\n')}\n</urlset>\n`);
out.set('robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`);

// redirects: every URL a guide ever had keeps working
const paths = { ...src.paths };
const redirects = [];
for (const [u, id] of Object.entries(paths).sort()) {
  const g = byId.get(id);
  if (g && g.url === u) continue;
  const any = M.guides.find((x) => x.id === id);
  const to = g ? g.url : any && liveCats.some((c) => c.id === any.cat) ? `/intel/${any.cat}/` : '/intel/';
  redirects.push(`${u} ${to} 301`);
}
for (const g of M.live) if (!paths[g.url]) paths[g.url] = g.id;
// Netlify reads _redirects and _headers inside the published folder. netlify.toml at the repo root is
// not read when a deploy uploads dist/ on its own, so its rules are copied here. Order matters: the
// netlify.toml rules (domain redirect, clean URLs) go first, then the old guide URLs.
const nf = readNetlifyToml(P('netlify.toml'));
const tomlRedirects = redirectLines(nf);
out.set('_redirects', `# Made by tools/intel/build.mjs from netlify.toml and content/intel/paths.json. Do not edit by hand.\n${tomlRedirects.length ? `${tomlRedirects.join('\n')}\n` : ''}${redirects.length ? `\n# Old guide URLs keep working.\n${redirects.join('\n')}\n` : ''}`);
out.set('_headers', headersFile(nf));

out.set('manifest.webmanifest', manifestText());
out.set('sw.js', serviceWorkerText());
out.set('offline.html', offlineHtml());
out.set('found.mjs', fs.readFileSync(P('tools/lib/found.mjs'), 'utf8'));
out.set('data/found-sets.js', foundSetsFile());

// Keep generated HTML and metadata diff-friendly across Windows and Linux.
for (const [k, v] of out) out.set(k, v.replace(/[ \t]+$/gm, '').replace(/\n+$/, '') + '\n');

// ---------- checks ----------
const pages = [...out.keys()].filter((k) => k.endsWith('.html'));
const exists = (u) => { const clean = u.split('#')[0].split('?')[0]; if (!clean.startsWith('/intel/')) return true; return out.has(`${clean.slice(1)}${clean.endsWith('/') ? 'index.html' : ''}`) || fs.existsSync(P('dist', clean)); };
const placeIds = new Set(src.places.places.map((p) => p.id));
for (const k of pages) {
  const h = out.get(k);
  if (!/<title>[^<]{5,}<\/title>/.test(h)) problems.push(`${k}: no title`);
  if (/<title>[^<]*…/.test(h)) problems.push(`${k}: title is cut off`);
  if (!/<meta name="description" content="[^"]{20,}">/.test(h)) problems.push(`${k}: short description`);
  for (const m of h.matchAll(/href="(\/intel\/[^"]*)"/g)) if (!exists(m[1])) problems.push(`${k}: broken link ${m[1]}`);
  for (const m of h.matchAll(/href="\/map(?:\.html)?#p=([^"]+)"/g)) if (!placeIds.has(decodeURIComponent(m[1]))) problems.push(`${k}: unknown map pin ${m[1]}`);
  for (const m of h.matchAll(/data-found-toggle="([^"]+)"/g)) if (!placeIds.has(m[1])) problems.push(`${k}: found toggle for unknown pin ${m[1]}`);
  for (const cat of new Set([...h.matchAll(/data-found-cat="([^"]+)"/g)].map((m) => m[1]))) {
    const total = (idsByCat[cat] || []).length;
    const many = CAT_NOUN[cat]?.many;
    if (!total || !many) problems.push(`${k}: found category ${cat} is not a map category`);
    else if (!h.includes(`of ${total} ${many} found`)) problems.push(`${k}: found count for ${cat} does not match places.json (${total})`);
  }
  if ((h.includes('data-found-toggle=') || h.includes('data-found-count')) && !h.includes('src="/data/found-sets.js"')) problems.push(`${k}: checklist markup without the found-sets script`);
  for (const m of h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) { try { JSON.parse(m[1]); } catch { problems.push(`${k}: bad JSON-LD`); } }
  for (const m of h.matchAll(/<img [^>]*src="(\/[^"]+)"/g)) if (!fs.existsSync(P('dist', m[1]))) problems.push(`${k}: missing image ${m[1]}`);
  if (/<img (?![^>]*alt=")/.test(h)) problems.push(`${k}: image without alt`);
}
for (const g of M.live) {
  const h = out.get(`${g.url.slice(1)}index.html`);
  if (UNCONF.has(g.status) && !h.includes('noindex')) problems.push(`${g.id}: unconfirmed page is indexable`);
  const decoded = stripTags((/<title>([\s\S]*?)<\/title>/.exec(h) || [])[1] || '');
  if (!GAME_IN_TITLE.test(decoded)) problems.push(`${g.id}: guide title does not name GTA 6`);
  if (decoded.length > GUIDE_MAX) problems.push(`${g.id}: guide title is ${decoded.length} decoded characters`);
  if (g.stepPlaces != null) {
    if (!Array.isArray(g.stepPlaces) || g.stepPlaces.length !== g.steps.length) problems.push(`${g.id}: stepPlaces must list one map pin per step`);
    else for (const [i, id] of g.stepPlaces.entries()) if (!placeIds.has(id)) problems.push(`${g.id}: step ${i + 1} unknown map pin ${id}`);
  }
  const open = (decoded.match(/\(/g) || []).length;
  const close = (decoded.match(/\)/g) || []).length;
  if (open !== close) problems.push(`${g.id}: guide title has unbalanced parentheses`);
  // A hand-written description is shown whole: never cut, never a fragment.
  const sdBad = g.seoDesc !== undefined ? seoDescProblem(g.seoDesc) : '';
  if (sdBad) problems.push(`${g.id}: seoDesc ${sdBad}`);
}
const hidden = M.guides.filter((g) => g.problem);
for (const g of hidden) problems.push(`${g.id}: ${g.problem}`);

const onDisk = (u) => fs.existsSync(P('dist', String(u || '').replace(/^\//, '')));
for (const [id, steps] of Object.entries(STEP_CLIPS)) {
  const g = byId.get(id);
  if (!g) { problems.push(`howto-clips: unknown guide ${id}`); continue; }
  for (const [n, clips] of Object.entries(steps || {})) {
    if (!/^\d+$/.test(n) || +n < 1 || +n > g.steps.length) problems.push(`howto-clips: ${id} step ${n} is out of range`);
    for (const c of clips || []) {
      if (!onDisk(c.src)) problems.push(`howto-clips: ${id} step ${n} missing video ${c.src}`);
      if (!onDisk(c.poster)) problems.push(`howto-clips: ${id} step ${n} missing poster ${c.poster}`);
      if (!String(c.caption || '').trim()) problems.push(`howto-clips: ${id} step ${n} needs a caption`);
    }
  }
}


// ---------- write ----------
const KEEP = new Set(['intel.css', 'intel.js', 'search.mjs', 'leonida-mini.webp']);
let changed = 0;
const want = new Set([...out.keys()].map((k) => path.normalize(k)));
const existing = [];
const walk = (d) => { if (!fs.existsSync(d)) return; for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else existing.push(path.relative(P('dist'), f)); } };
walk(P('dist/intel'));
const stale = existing.filter((f) => !want.has(path.normalize(f)) && !(path.dirname(f) === 'intel' && KEEP.has(path.basename(f))));
// Every page in dist/ gets the "Back to top" button (tools/lib/backtotop.mjs), except the full-screen /map page.
{
  const all = [];
  const walkAll = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walkAll(f); else if (f.endsWith('.html')) all.push(path.relative(P('dist'), f).split(path.sep).join('/')); } };
  walkAll(P('dist'));
  for (const k of all) if (out.has(k)) out.set(k, withPwa(withBackToTop(out.get(k), k)));
}
for (const [k, v] of out) { const f = P('dist', k); if (!fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== v) { changed++; if (!CHECK) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, v); } } }
// Hand pages keep their own markup. The origin in their canonical, Open Graph and Twitter tags follows siteUrl.
// They also get the visitor counter snippet before </body> (tools/lib/analytics.mjs).
// The home page also gets its signup boxes, and a build-time copy of the desk counters, patch log,
// top story and "facts last checked" date (tools/lib/home.mjs), so the raw HTML is not empty.
const factsDay = maxDay(guideDays, (FEED?.patches || []).map((p) => p.date));
for (const name of ['index.html', 'map.html', 'howto.html', 'spots.html', '404.html', 'challenges.html', 'leonida.html']) {
  const cur = fs.readFileSync(P('dist', name), 'utf8');
  let next = withAlerts(cur.replace(/https:\/\/gtadropz\.(?:netlify\.app|com)/g, SITE));
  if (name === 'index.html') next = prerenderHome(next, FEED, { checked: factsDay });
  next = withAnalytics(next);
  next = withBackToTop(next, name);
  next = withPwa(next);
  if (next !== cur) { changed++; if (!CHECK) fs.writeFileSync(P('dist', name), next); }
}
if (!CHECK) {
  for (const f of stale) fs.rmSync(P('dist', f));
  // remove now-empty folders
  const prune = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) if (e.isDirectory()) prune(path.join(d, e.name)); if (d !== P('dist/intel') && !fs.readdirSync(d).length) fs.rmdirSync(d); };
  prune(P('dist/intel'));
  const pj = P('content/intel/paths.json');
  const before = readJSON(pj, { paths: {} });
  const next = { _help: before._help || 'Every URL a guide has had, mapped to its id. The build adds new ones; old ones become 301 redirects.', paths: Object.fromEntries(Object.entries(paths).sort()) };
  if (JSON.stringify(next) !== JSON.stringify(before)) fs.writeFileSync(pj, JSON.stringify(next, null, 2) + '\n');
}

const st = Object.fromEntries(STATUS_ORDER.map((s) => [s, M.live.filter((g) => g.status === s).length]));
console.log(`intel: ${M.live.length} live guides (${M.live.filter((g) => g.index).length} indexable) in ${liveCats.length} categories; ${pages.length} pages; index ${(indexJson.length / 1024).toFixed(0)} KB`);
console.log(`status: ${Object.entries(st).map(([k, v]) => `${k} ${v}`).join(', ')}; need a screenshot: ${M.live.filter((g) => g.needsVisual).length}`);
console.log(`${CHECK ? 'would change' : 'changed'} ${changed} files${stale.length ? `, ${CHECK ? 'would remove' : 'removed'} ${stale.length} old files` : ''}; ${redirects.length} redirects`);
if (problems.length) { console.error(`${problems.length} problems:\n  ${problems.slice(0, 40).join('\n  ')}`); process.exit(1); }
console.log('checks: ok');
