#!/usr/bin/env node
// Builds ALL LEONIDA INTEL (/intel) from the site's sources of truth.
//   node tools/intel/build.mjs           write dist/intel/**, dist/data/intel-index.json, dist/sitemap.xml, dist/_redirects
//   node tools/intel/build.mjs --check   build in memory, run the checks, write nothing (CI)
// Output is deterministic (no build timestamps), so a rebuild with no content change changes no file.
import fs from 'node:fs';
import path from 'node:path';
import { P, SITE, STATUSES, STATUS_ORDER, esc, stripTags, clip, niceDate, buildModel, loadSources, searchDoc, readJSON } from './lib.mjs';

const CHECK = process.argv.includes('--check');
const src = loadSources();
const M = buildModel(src);
const site = readJSON(P('content/intel/site.json'), { socials: {}, spoilerCategories: [], stuck: [] });
const out = new Map(); // dist-relative path -> content
const problems = [];

const VERIFIED = new Set(['official', 'gameplay', 'corroborated']);
const UNCONF = new Set(['unverified', 'disputed']);
const byId = new Map(M.live.map((g) => [g.id, g]));
const catOf = (id) => M.catById[id];
const inCat = (c) => M.live.filter((g) => g.cat === c.id || g.also.includes(c.id));
const liveCats = M.cats.filter((c) => M.live.some((g) => g.cat === c.id));
const statusRank = (g) => STATUS_ORDER.indexOf(g.status);
const sortGuides = (a, b) => statusRank(a) - statusRank(b) || b.confidence - a.confidence || a.title.localeCompare(b.title);
const plural = (n, w, ws = w + 's') => `${n} ${n === 1 ? w : ws}`;

// ---------- links inside how-to HTML (written for /howto.html, served from /intel/...) ----------
const howtoUrl = new Map(M.guides.filter((g) => g.kind === 'howto' && g.state === 'published').map((g) => [g.id.replace(/^howto-/, ''), g.url]));
function rewrite(html) {
  return String(html || '')
    .replace(/<div class="acts">[\s\S]*?<\/div>/g, '')
    .replace(/href="#([\w-]+)"/g, (m, id) => `href="${howtoUrl.get(id) || `/howto.html#${id}`}"`)
    .replace(/href="\.\/(#[^"]*)?"/g, (m, h) => `href="/${h || ''}"`)
    .replace(/href="(map|spots|howto|index)\.html/g, 'href="/$1.html')
    .replace(/(src|href)="img\//g, '$1="/img/');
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
const HOME = ['Leonida Intel', '/'], HUB = ['All Intel', '/intel/'];

// map preview: an SVG window onto the cropped mini-map (render-minimap.py: x0 190, y0 195, 4 px per map unit)
function mini(pos, span = 320, label = '') {
  if (!pos) return '';
  const px = (pos[0] - 190) * 4, py = (pos[1] - 195) * 4;
  return `<div class="mini"${label ? ` role="img" aria-label="${esc(label)}"` : ' aria-hidden="true"'}><svg viewBox="${(px - span / 2).toFixed(0)} ${(py - span / 2).toFixed(0)} ${span} ${span}" preserveAspectRatio="xMidYMid slice" focusable="false"><image href="/intel/leonida-mini.webp" width="1680" height="2340"/></svg></div>`;
}

function searchBox(id, { big = false, value = '' } = {}) {
  return `<form class="sx" role="search" action="/intel/search/" method="get" data-sx>
  <label class="vh" for="${id}">Search all Leonida Intel</label>
  <div class="sx-box">${ICON.search}<input id="${id}" name="q" type="search" value="${esc(value)}" autocomplete="off" spellcheck="false" maxlength="120" placeholder="${big ? 'Try “money glitch”, “bank vault” or “930.087.001”' : 'Search guides'}" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${id}-ac"><button class="btn" type="submit">Search</button></div>
  <ul class="sx-ac glass" id="${id}-ac" role="listbox" aria-label="Suggestions" hidden></ul>
</form>`;
}

function card(g, { pin = true } = {}) {
  const c = catOf(g.cat);
  const where = g.location ? [g.location.area, g.location.regionName].filter(Boolean).join(', ') : '';
  const hasPin = pin && g.location?.pos;
  return `<li class="card glass rv${hasPin ? ' has-pin' : ''}" style="--c:${c.color}" data-id="${esc(g.id)}" data-st="${g.status}" data-t="${esc(g.title.toLowerCase())}">
  <div class="tp"><span>${esc(c.short)}</span><span>${badge(g.status, true)} <button class="bm" type="button" data-bm="${esc(g.id)}" aria-pressed="false" aria-label="Save ${esc(g.title)}">${ICON.bm}</button></span></div>
  <h3><a href="${g.url}">${esc(g.title)}</a></h3>
  <p>${esc(clip(stripTags(g.answer), 170))}</p>
  <div class="ft">${where ? `<span>${esc(where)}</span>` : ''}${g.lastVerified ? `<span>Checked ${esc(niceDate(g.lastVerified))}</span>` : ''}<span>${plural(g.sources.length, 'source')}</span></div>
  ${hasPin ? `<div class="pin">${mini(g.location.pos, 280)}</div>` : ''}
</li>`;
}

function listItem(g, extra = '') {
  const c = catOf(g.cat);
  return `<li><a href="${g.url}" style="--c:${c.color}"><i></i><span><b>${esc(g.title)}</b><small>${esc(c.short)}${extra ? ` · ${esc(extra)}` : ''}</small></span>${badge(g.status, true)}</a></li>`;
}

// ---------- page shell ----------
function page({ url, title, desc, noindex = false, body, ld = [], og = 'website', main = 'main' }) {
  const socials = Object.entries(site.socials || {}).filter(([, u]) => u);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
${noindex ? '<meta name="robots" content="noindex,follow">\n' : ''}<meta name="theme-color" content="#0b0a0c">
<link rel="canonical" href="${SITE}${url}">
<meta property="og:type" content="${og}">
<meta property="og:site_name" content="Leonida Intel">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${SITE}${url}">
<meta property="og:image" content="${SITE}/og.jpg">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/fonts/anton-400.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/intel/intel.css">
<script>document.documentElement.classList.add("js")</script>
<script type="module" src="/intel/intel.js"></script>
${ld.map(jsonld).join('\n')}
</head>
<body>
<a class="skip" href="#${main}">Skip to content</a>
<header class="top">
  <div class="wrap">
    <a class="brand" href="/"><b>Leonida</b> <i>Intel</i><span class="vh"> home</span></a>
    <nav aria-label="Site">
      <a href="/intel/" aria-current="page">All Intel</a><a href="/intel/search/">Search</a><a href="/#patches">Patches</a><a href="/map.html">Map</a><a href="/spots.html">List</a><a href="/howto.html">How to</a><a href="/#characters">Characters</a><a href="/#tv">SX TV</a><a href="/#wire">The Wire</a>
    </nav>
  </div>
</header>
<main id="main">
${body}
</main>
<footer>
  <div class="wrap">
    <div class="cols"><a href="/intel/how-we-verify/">How we verify</a><a href="/intel/submit/">Send a tip or a fix</a><a href="/intel/unconfirmed/">Unconfirmed leads</a>${socials.map(([n, u]) => `<a href="${esc(u)}" target="_blank" rel="me noopener">${esc(n)}</a>`).join('')}</div>
    <p>Leonida Intel is an unofficial fan desk from SX Exclusive. Not made, approved or endorsed by Rockstar Games or Take-Two Interactive. Grand Theft Auto and GTA VI are their trademarks. Every guide links the outlet or test it comes from, with its status. Latest game update we know of: ${esc(M.latest)}. If a step no longer works, <a href="/intel/submit/?kind=correction">tell us</a>.</p>
  </div>
</footer>
<div class="toast" role="status" aria-live="polite" hidden></div>
</body>
</html>
`;
}

// ---------- guide page ----------
function guidePage(g) {
  const c = catOf(g.cat);
  const S = STATUSES[g.status];
  const spoil = (site.spoilerCategories || []).includes(g.cat);
  const sections = [];
  const sec = (id, label, html) => { if (html) sections.push([id, label, `<section id="${id}" aria-labelledby="${id}-h"><h2 id="${id}-h">${label}</h2>${html}</section>`]); };

  // facts
  const where = g.location ? [g.location.area, g.location.regionName].filter(Boolean).join(', ') : '';
  const facts = [
    ['Category', `<a href="/intel/${c.id}/">${esc(c.name)}</a>`],
    ['Difficulty', esc(g.difficulty)], ['Time', esc(g.time)], ['You need', esc(g.progress)],
    ['Equipment', esc(Array.isArray(g.equipment) ? g.equipment.join(', ') : g.equipment)], ['Character', esc(g.character)],
    ['Where', esc(where)], ['Pin accuracy', g.location?.pos ? esc(g.location.precision === 'exact' ? 'Exact spot' : 'Approximate area') : ''],
    ['Reward', esc(g.rewards)], ['Chapter', esc(g.chapter)],
    ['Platforms', esc(g.platforms.join(', '))], ['Game version', esc(g.version)],
    ['Missable', g.missable ? esc(g.missable === true ? 'Yes, you can miss it' : String(g.missable)) : ''],
    ['Last checked', esc(niceDate(g.lastVerified))],
  ].filter(([, v]) => v);
  sec('facts', 'At a glance', `<dl class="facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`);

  // pictures: real captures only, never generated; a missing picture is a capture task
  const media = g.media || [];
  const shots = media.map((m, i) => {
    const marks = (m.marks || []).map((k) => k.r ? `<span class="ring" style="left:${+k.x}%;top:${+k.y}%;width:${+k.r * 2}%;aspect-ratio:1" aria-hidden="true"></span>` : `<span class="mk" style="left:${+k.x}%;top:${+k.y}%" aria-hidden="true">${esc(k.n ?? i + 1)}</span>`).join('');
    if (m.after) return `<figure class="shot"><div class="cmp" style="--x:50%"><img src="${esc(m.src)}" alt="${esc(m.alt)}" width="${+m.w || ''}" height="${+m.h || ''}" loading="lazy" decoding="async"><img class="after" src="${esc(m.after)}" alt="${esc(m.afterAlt || 'After')}" loading="lazy" decoding="async"><span class="hand"></span><input type="range" min="0" max="100" value="50" aria-label="Before and after: slide to compare"></div>${m.caption ? `<figcaption>${esc(m.caption)}</figcaption>` : ''}</figure>`;
    return `<figure class="shot"><button type="button" data-full="${esc(m.full || m.src)}" aria-label="Zoom: ${esc(m.alt)}"><img src="${esc(m.src)}" alt="${esc(m.alt)}" width="${+m.w || ''}" height="${+m.h || ''}" loading="${i ? 'lazy' : 'eager'}" decoding="async">${marks}</button>${m.caption ? `<figcaption>${esc(m.caption)}</figcaption>` : ''}</figure>`;
  }).join('');
  sec('pictures', 'Pictures', shots ? `<div class="shots">${shots}</div>` : `<p class="nosh"><b>No screenshot yet.</b> We only show real captures from the game, never made-up images. Took one? <a href="/intel/submit/?kind=screenshot&amp;guide=${encodeURIComponent(g.id)}">Send it in</a> and we will mark it up.</p>`);

  // steps
  if (g.steps.length) sec('steps', 'Step by step', `<ol class="steps" data-steps="${esc(g.id)}">${g.steps.map((s, i) => `<li>${rewrite(s)}<button class="tick" type="button" aria-pressed="false" aria-label="Mark step ${i + 1} done"></button></li>`).join('')}</ol>`);

  // details: full text, notes, extra how-to blocks
  const bodyText = g.kind === 'place' ? (stripTags(g.summary).length > stripTags(g.answer).length + 20 ? g.summary : '') : g.body;
  const paras = String(bodyText || '').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${esc(p)}</p>`).join('');
  const notes = g.notes.length ? `<ul class="notes">${g.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : '';
  const extra = g.extraHtml ? rewrite(g.extraHtml) : '';
  sec('details', g.steps.length ? 'Good to know' : 'The details', (paras || notes || extra) ? `<div class="g-body">${paras}${notes}${extra}</div>` : '');

  if (g.mistakes?.length) sec('mistakes', 'Common mistakes', `<ul class="notes mist">${g.mistakes.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>`);
  if (g.alternatives?.length) sec('alternatives', 'Other ways', `<ul class="notes alts">${g.alternatives.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>`);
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

  const toc = sections.map(([id, label]) => `<li><a href="#${id}">${stripTags(label).replace(/\s*\d+$/, '')}</a></li>`).join('');
  const mapcard = g.location?.pos ? `<div class="mapcard glass">${mini(g.location.pos, 420, `Map preview of ${where || 'the spot'}`)}<div class="in"><b>${esc(where || 'On the map')}</b>${g.location.precision !== 'exact' ? '<small>Approximate area</small>' : ''}<a class="btn sm" href="${g.mapLink}">Open on the map</a></div></div>` : '';
  const actions = `<div class="acts">
    <button class="btn sm ghost" type="button" data-bm="${esc(g.id)}" aria-pressed="false">Save</button>
    <button class="btn sm ghost" type="button" data-done="${esc(g.id)}" aria-pressed="false">Mark done</button>
    <button class="btn sm ghost" type="button" data-copy>Copy link</button>
    <a class="btn sm ghost" href="/intel/submit/?kind=correction&amp;guide=${encodeURIComponent(g.id)}">This is wrong</a>
  </div>`;

  const t = g.seoTitle || g.title;
  const title = `${t} (GTA 6) | Leonida Intel`.length <= 70 ? `${t} (GTA 6) | Leonida Intel` : `${clip(t, 60)} (GTA 6)`;
  const desc = clip(stripTags(g.answer), 155);
  const ld = [crumbsLd([HOME, HUB, [c.name, `/intel/${c.id}/`], [g.title, g.url]])];
  if (g.index) ld.push({ '@context': 'https://schema.org', '@type': 'Article', headline: clip(g.title, 110), description: desc, dateModified: g.lastVerified || undefined, mainEntityOfPage: SITE + g.url, author: { '@type': 'Organization', name: 'Leonida Intel', url: SITE + '/' }, publisher: { '@type': 'Organization', name: 'Leonida Intel', url: SITE + '/' }, about: { '@type': 'VideoGame', name: 'Grand Theft Auto VI' }, ...(g.media?.[0] ? { image: SITE + g.media[0].src } : {}) });

  const body = `<div class="wrap">
${crumbs([HOME, HUB, [c.name, `/intel/${c.id}/`], [g.title, g.url]])}
<article class="g${spoil ? ' spoil' : ''}" style="--c:${c.color}" data-guide="${esc(g.id)}">
<header class="g-head">
  <div class="g-meta"><a class="catl" href="/intel/${c.id}/" style="--c:${c.color}"><i></i>${esc(c.name)}</a>${badge(g.status)}${g.lastVerified ? `<span>Checked ${esc(niceDate(g.lastVerified))}</span>` : ''}${g.version ? `<span>Update ${esc(g.version)}</span>` : ''}</div>
  <h1>${esc(g.title)}</h1>
  <div class="answer glass"><span class="k">Short answer</span><p>${esc(stripTags(g.answer))}</p></div>
  ${spoil ? '<button class="btn sm ghost spoil-btn" type="button" data-spoil aria-pressed="false">Show spoilers</button><noscript><style>.spoil .answer p,.spoil .g-body{filter:none}</style></noscript>' : ''}
  ${banners.map(([k, t]) => `<p class="banner glass ${k}" role="note">${ICON.warn}<span>${t}</span></p>`).join('')}
</header>
<div class="g-grid">
  <div class="g-main g-body-wrap"><div class="g-body-host">${sections.map((s) => s[2]).join('\n')}</div>${actions}</div>
  <aside class="rail" aria-label="On this page">
    ${searchBox('gq')}
    ${mapcard}
    <nav class="toc glass" aria-label="Sections"><b>On this page</b><ol>${toc}</ol></nav>
  </aside>
</div>
</article>
</div>`;
  return page({ url: g.url, title, desc, noindex: !g.index, body, ld, og: 'article' });
}

// ---------- category page ----------
function catPage(c) {
  const all = inCat(c).sort(sortGuides);
  const ok = all.filter((g) => !UNCONF.has(g.status));
  const un = all.filter((g) => UNCONF.has(g.status));
  const counts = Object.fromEntries(STATUS_ORDER.map((s) => [s, all.filter((g) => g.status === s).length]));
  const url = `/intel/${c.id}/`;
  const chips = STATUS_ORDER.filter((s) => counts[s]).map((s) => `<button class="chip" type="button" data-f="${s}" aria-pressed="false" style="--c:${STATUSES[s].color}"><i></i>${esc(STATUSES[s].short)} ${counts[s]}</button>`).join('');
  const body = `<div class="wrap">
${crumbs([HOME, HUB, [c.name, url]])}
<section class="hero" aria-labelledby="h1" style="padding-bottom:24px">
  <h1 id="h1"><span class="s">${esc(c.q)}</span><span class="p">${esc(c.name)}</span></h1>
  <p class="lede">${esc(c.blurb)}</p>
  <p class="stamp"><span>${plural(ok.length, 'checked guide')}</span>${un.length ? `<span>${plural(un.length, 'unconfirmed lead')}</span>` : ''}<span>Update ${esc(M.latest)}</span></p>
  ${searchBox('cq')}
</section>
<div class="res-bar" data-catfilter>
  <div class="row chips" role="group" aria-label="Filter by status">${chips}</div>
  <div class="row"><label class="vh" for="cf">Filter this list</label><input id="cf" class="chip" style="min-width:min(100%,280px);text-transform:none;letter-spacing:0;font-weight:400;font-size:15px" type="search" placeholder="Filter this list" data-text-filter></div>
  <p class="res-meta" data-count aria-live="polite"></p>
</div>
${ok.length ? `<h2 class="vh">Checked guides</h2><ul class="cards">${ok.map((g) => card(g)).join('\n')}</ul>` : '<p class="noans glass">Nothing here is confirmed yet. The leads below are unconfirmed.</p>'}
${un.length ? `<section class="unconf" aria-labelledby="unc-h"><h2 id="unc-h">${ICON.warn.replace('<svg', '<svg width="28" height="28" style="stroke:currentColor;fill:none;stroke-width:2"')}Unconfirmed</h2><p>Leads we have not been able to confirm. One source so far, or reports disagree. They are not facts and search shows them last.</p><ul class="cards">${un.map((g) => card(g)).join('\n')}</ul></section>` : ''}
</div>`;
  const idx = ok.some((g) => g.index);
  const ld = [crumbsLd([HOME, HUB, [c.name, url]]), { '@context': 'https://schema.org', '@type': 'CollectionPage', name: `${c.name} (GTA 6)`, description: c.blurb, url: SITE + url, mainEntity: { '@type': 'ItemList', itemListElement: ok.filter((g) => g.index).slice(0, 50).map((g, i) => ({ '@type': 'ListItem', position: i + 1, url: SITE + g.url, name: g.title })) } }];
  return page({ url, title: `${c.name}: GTA 6 guides | Leonida Intel`, desc: clip(`${c.blurb} ${ok.length} checked guides with sources and status.`, 155), noindex: !idx, body, ld });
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
  const body = `<section class="hero" aria-labelledby="h1">
  <div class="wrap">
    ${crumbs([HOME, HUB])}
    <h1 id="h1" style="margin-top:18px"><span class="s">Every secret, sourced</span><span class="p">All Leonida Intel</span></h1>
    <p class="lede">Glitches, cheats, rare cars, safes, secrets and fixes for GTA VI. Each guide shows where it comes from and how sure we are, from Rockstar’s own word down to a single tip.</p>
    <p class="stamp"><span>${plural(M.live.length, 'guide')}</span><span>${nVer} confirmed</span><span>${nPat} patched</span><span>Update ${esc(M.latest)}</span></p>
    ${searchBox('hq', { big: true })}
    <p class="sx-hint">Try <button type="button" data-q="where is the tank">where is the tank</button>, <button type="button" data-q="money glitch">money glitch</button> or <button type="button" data-q="why cant i use cheats">why can’t I use cheats</button>.</p>
  </div>
  <div class="tape" aria-hidden="true"><span class="tag">Intel</span><p><span>${M.live.length} guides</span><span>${nVer} confirmed</span><span>Real screenshots only</span><span>Every claim sourced</span><span>Unconfirmed kept apart</span><span>Checked against ${esc(M.latest)}</span></p></div>
</section>
<div class="wrap">
<section class="sec" aria-labelledby="stuck-h"><div class="stuck glass"><h2 id="stuck-h">I’m stuck</h2><p>Start from the problem. These jump straight to the fix.</p><div class="chips" style="flex-wrap:wrap">${stuck}<a class="chip" href="/intel/troubleshooting/">All fixes</a></div></div></section>
<section class="sec" id="saved" aria-labelledby="saved-h" hidden><h2 id="saved-h">Saved <small>on this device</small></h2><ul class="cards" data-saved></ul></section>
<section class="sec" aria-labelledby="cats-h"><h2 id="cats-h">Categories <small>${liveCats.length}</small></h2><p class="lead">Categories appear once they have a guide. Nothing is padded out.</p><div class="cats">${catCards}</div></section>
<section class="sec split">
  <div><h2 class="h2" id="rec-h">Recently checked</h2><ul class="list" aria-labelledby="rec-h">${recent.map((g) => listItem(g, niceDate(g.lastVerified))).join('')}</ul></div>
  <div><h2 class="h2" id="cov-h">Most covered</h2><ul class="list" aria-labelledby="cov-h">${covered.map((g) => listItem(g, plural(g.origins.length, 'independent source'))).join('')}</ul></div>
</section>
<section class="sec" aria-labelledby="leg-h"><h2 id="leg-h">How sure are we?</h2><p class="lead">Six labels, used the same way everywhere. Several sites repeating one story count as one source. <a href="/intel/how-we-verify/">Full rules</a>.</p><div class="legend">${legend}</div>
<p><a class="btn ghost" href="/intel/unconfirmed/">See the ${nUn} unconfirmed leads</a> <a class="btn" href="/intel/submit/">Send a tip</a></p></section>
</div>`;
  const ld = [crumbsLd([HOME, HUB]), { '@context': 'https://schema.org', '@type': 'WebSite', name: 'Leonida Intel', url: SITE + '/', potentialAction: { '@type': 'SearchAction', target: `${SITE}/intel/search/?q={q}`, 'query-input': 'required name=q' } }];
  return page({ url: '/intel/', title: 'All Leonida Intel: every GTA 6 secret, glitch and guide, sourced', desc: `${M.live.length} GTA VI guides with sources and a clear status on each: glitches, cheats, rare cars, safes, secrets and fixes, checked against update ${M.latest}.`, body, ld });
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
  return page({ url: '/intel/search/', title: 'Search GTA 6 guides | Leonida Intel', desc: 'Search every Leonida Intel guide: glitches, cheats, rare cars, safes, secrets and fixes for GTA VI.', noindex: true, body });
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
  <label style="display:flex;gap:10px;align-items:flex-start;text-transform:none;letter-spacing:0;font-weight:400;font-size:15px;color:var(--bone)"><input type="checkbox" name="consent" value="yes" required style="min-height:auto;width:20px;height:20px">I made this or I’m allowed to share it, and I’m OK with Leonida Intel quoting it with credit.</label>
  <p class="help" style="margin:0;color:var(--mute);font-size:14px">We never ask for passwords, payment or your account details.</p>
  <div><button class="btn" type="submit">Send it</button></div>
</form>
</div>`;
  return page({ url: '/intel/submit/', title: 'Send a GTA 6 tip or a correction | Leonida Intel', desc: 'Found a GTA VI secret, or a guide that no longer works? Send it to Leonida Intel. Every tip is read by a person before it goes live.', body });
}

const thanksPage = () => page({ url: '/intel/submit/thanks/', title: 'Thanks, we got it | Leonida Intel', desc: 'Your tip reached the Leonida Intel desk.', noindex: true, body: `<div class="wrap"><section class="hero"><h1><span class="s">Got it</span><span class="p">Thanks</span></h1><p class="lede">A person reads every tip. If it checks out it goes live with your credit. Nothing is published from a single tip without a check.</p><p><a class="btn" href="/intel/">Back to All Intel</a></p></section></div>` });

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
  return page({ url: '/intel/how-we-verify/', title: 'How we verify GTA 6 guides | Leonida Intel', desc: 'The six labels Leonida Intel uses, why copies of one story count once, how the confidence score works and why we only use real screenshots.', body, ld: [crumbsLd([HOME, HUB, ['How we verify', '/intel/how-we-verify/']])] });
}

function unconfPage() {
  const un = M.live.filter((g) => UNCONF.has(g.status));
  const groups = liveCats.map((c) => [c, un.filter((g) => g.cat === c.id).sort(sortGuides)]).filter(([, l]) => l.length);
  const body = `<div class="wrap">
${crumbs([HOME, HUB, ['Unconfirmed leads', '/intel/unconfirmed/']])}
<section class="hero" aria-labelledby="h1" style="padding-bottom:16px"><h1 id="h1"><span class="s">Not facts yet</span><span class="p">Unconfirmed leads</span></h1><p class="lede">${un.length} leads with one source so far, or reports that disagree. Use them as tips. If you can confirm one, <a href="/intel/submit/">send proof</a>.</p></section>
<div class="unconf" style="margin-top:0">${groups.map(([c, l]) => `<h2 style="margin-top:18px">${esc(c.name)} <small>${l.length}</small></h2><ul class="cards">${l.map((g) => card(g, { pin: false })).join('\n')}</ul>`).join('\n')}</div>
</div>`;
  return page({ url: '/intel/unconfirmed/', title: 'Unconfirmed GTA 6 leads | Leonida Intel', desc: 'GTA VI tips we have not been able to confirm yet, kept apart from the checked guides.', noindex: true, body });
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
out.set('intel/how-we-verify/index.html', rulesPage());
out.set('intel/unconfirmed/index.html', unconfPage());

// sitemap: keep the hand-made entries, replace the /intel ones
const smPath = P('dist/sitemap.xml');
const oldSm = fs.readFileSync(smPath, 'utf8');
const keep = [...oldSm.matchAll(/<url>[\s\S]*?<\/url>/g)].map((m) => m[0]).filter((u) => !u.includes('/intel/'));
const smUrl = (u, lastmod, freq) => `<url><loc>${SITE}${u}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}<changefreq>${freq}</changefreq></url>`;
const newest = M.live.map((g) => g.lastVerified).filter(Boolean).sort().pop() || '';
const intelUrls = [smUrl('/intel/', newest, 'daily'), smUrl('/intel/how-we-verify/', '', 'monthly'),
  ...liveCats.filter((c) => inCat(c).some((g) => g.index)).map((c) => smUrl(`/intel/${c.id}/`, inCat(c).map((g) => g.lastVerified).filter(Boolean).sort().pop(), 'daily')),
  ...M.live.filter((g) => g.index).sort((a, b) => a.url.localeCompare(b.url)).map((g) => smUrl(g.url, g.lastVerified, 'weekly'))];
out.set('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[...keep, ...intelUrls].join('\n')}\n</urlset>\n`);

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
out.set('_redirects', `# Made by tools/intel/build.mjs from content/intel/paths.json. Old guide URLs keep working.\n${redirects.length ? `${redirects.join('\n')}\n` : ''}`);

// Keep generated HTML and metadata diff-friendly across Windows and Linux.
for (const [k, v] of out) out.set(k, v.replace(/[ \t]+$/gm, '').replace(/\n+$/, '') + '\n');

// ---------- checks ----------
const pages = [...out.keys()].filter((k) => k.endsWith('.html'));
const exists = (u) => { const clean = u.split('#')[0].split('?')[0]; if (!clean.startsWith('/intel/')) return true; return out.has(`${clean.slice(1)}${clean.endsWith('/') ? 'index.html' : ''}`) || fs.existsSync(P('dist', clean)); };
const placeIds = new Set(src.places.places.map((p) => p.id));
for (const k of pages) {
  const h = out.get(k);
  if (!/<title>[^<]{5,}<\/title>/.test(h)) problems.push(`${k}: no title`);
  if (!/<meta name="description" content="[^"]{20,}">/.test(h)) problems.push(`${k}: short description`);
  for (const m of h.matchAll(/href="(\/intel\/[^"]*)"/g)) if (!exists(m[1])) problems.push(`${k}: broken link ${m[1]}`);
  for (const m of h.matchAll(/href="\/map\.html#p=([^"]+)"/g)) if (!placeIds.has(decodeURIComponent(m[1]))) problems.push(`${k}: unknown map pin ${m[1]}`);
  for (const m of h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) { try { JSON.parse(m[1]); } catch { problems.push(`${k}: bad JSON-LD`); } }
  for (const m of h.matchAll(/<img [^>]*src="(\/[^"]+)"/g)) if (!fs.existsSync(P('dist', m[1]))) problems.push(`${k}: missing image ${m[1]}`);
  if (/<img (?![^>]*alt=")/.test(h)) problems.push(`${k}: image without alt`);
}
for (const g of M.live) {
  const h = out.get(`${g.url.slice(1)}index.html`);
  if (UNCONF.has(g.status) && !h.includes('noindex')) problems.push(`${g.id}: unconfirmed page is indexable`);
}
const hidden = M.guides.filter((g) => g.problem);
for (const g of hidden) problems.push(`${g.id}: ${g.problem}`);

// ---------- write ----------
const KEEP = new Set(['intel.css', 'intel.js', 'search.mjs', 'leonida-mini.webp']);
let changed = 0;
const want = new Set([...out.keys()].map((k) => path.normalize(k)));
const existing = [];
const walk = (d) => { if (!fs.existsSync(d)) return; for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else existing.push(path.relative(P('dist'), f)); } };
walk(P('dist/intel'));
const stale = existing.filter((f) => !want.has(path.normalize(f)) && !(path.dirname(f) === 'intel' && KEEP.has(path.basename(f))));
for (const [k, v] of out) { const f = P('dist', k); if (!fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== v) { changed++; if (!CHECK) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, v); } } }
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
