// ALL LEONIDA INTEL: one guide model built from the site's existing sources of truth.
//   content/map/places.json   spots (desk.py writes it)
//   content/intel.json        glitch / cheat / patch / secret cards (desk.py writes it)
//   dist/howto.html           the hand-written How to guides
//   content/intel/guides.json new editorial guides (full schema, review states)
//   content/intel/overrides.json per-guide extras (category, media, difficulty...)
//   content/intel/howto-clips.json muted step clips (rendered by the intel build)
// No dependencies. Used by build.mjs, pipeline.mjs, the admin server and the tests.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const P = (...a) => path.join(ROOT, ...a);

export const readJSON = (f, fallback) => {
  try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, '')); }
  catch (e) { if (fallback !== undefined && e.code === 'ENOENT') return fallback; throw new Error(`${path.relative(ROOT, f)}: ${e.message}`); }
};

const _siteCfg = readJSON(P('content/config.json'));
export const SITE = String(_siteCfg.siteUrl || '').replace(/\/+$/, '');
if (!/^https:\/\/[a-z0-9.-]+$/i.test(SITE)) throw new Error('content/config.json siteUrl must be an https origin with no path');

// ---------- the six verification statuses ----------
export const STATUSES = {
  official:     { label: 'Officially confirmed', short: 'Official',     rank: 6, color: 'var(--pink)',   index: true,
                  means: 'Rockstar said it: patch notes, the Newswire, Rockstar Support or the game’s own text.' },
  gameplay:     { label: 'Gameplay verified',    short: 'Verified',     rank: 5, color: 'var(--green)',  index: true,
                  means: 'We did it ourselves in the game, on the platform and version shown.' },
  corroborated: { label: 'Community corroborated', short: 'Corroborated', rank: 4, color: 'var(--teal)', index: true,
                  means: 'At least two independent outlets or players found it on their own. Copies of one story count once.' },
  unverified:   { label: 'Unverified',           short: 'Unverified',   rank: 2, color: 'var(--yellow)', index: false,
                  means: 'One outlet or player so far, or our own check failed to repeat it. Treat it as a lead, not a fact.' },
  disputed:     { label: 'Disputed',             short: 'Disputed',     rank: 1, color: '#b57bff',       index: false,
                  means: 'Sources disagree, or players report it does not work. Both sides are shown.' },
  patched:      { label: 'Patched or outdated',  short: 'Patched',      rank: 3, color: 'var(--red)',    index: true,
                  means: 'It worked once. A title update fixed or changed it. Kept so you know not to waste time.' },
};
export const STATUS_ORDER = ['official', 'gameplay', 'corroborated', 'patched', 'unverified', 'disputed'];

// ---------- small helpers ----------
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const stripTags = (h) => String(h ?? '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
export const slugify = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
// A stop that is not followed by a space stays inside the sentence, so "speed 8.2)" and
// "1.003.001" do not split it (the old pattern dropped everything before such a number).
export const sentences = (t) => String(t || '').replace(/\s+/g, ' ').match(/(?:[^.!?]|[.!?](?!\s|$))+(?:[.!?]+(?=\s|$)|$)/g)?.map((s) => s.trim()).filter(Boolean) || [];
export const clip = (t, n) => { t = String(t || '').trim(); if (t.length <= n) return t; const c = t.slice(0, n - 1); return c.slice(0, Math.max(c.lastIndexOf(' '), n * 0.6)).replace(/[\s,;:.–—-]+$/, '') + '…'; };
export const firstSentences = (t, max = 220) => { let out = ''; for (const s of sentences(t)) { if ((out + ' ' + s).trim().length > max && out) break; out = (out + ' ' + s).trim(); } return clip(out || t, max); };
// A meta description made from a guide's answer: whole sentences only, at most `max`
// characters, so search results show a finished thought instead of a cut-off one.
// When whole sentences cannot fill `min` characters (the first sentence alone is too
// long, or the fitting ones are too short), it falls back to clip(), which ends on "…".
export const metaDesc = (t, max = 158, min = 70) => {
  t = String(t || '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  let out = '';
  for (const s of sentences(t)) { const next = (out + ' ' + s).trim(); if (next.length > max) break; out = next; }
  return out.length >= min && /[.!?]$/.test(out) ? out : clip(t, 155);
};
// A hand-written meta description (seoDesc) is shown whole: 70 to 160 characters,
// a finished sentence, never cut. Returns '' when it is fine, else what is wrong.
export function seoDescProblem(d) {
  const s = String(d ?? '');
  if (s.length < 70 || s.length > 160) return `is ${s.length} characters; write 70 to 160`;
  if (/…|\.\.\./.test(s)) return 'has an ellipsis; write it in full';
  if (!/[.!?]$/.test(s)) return 'does not end on a full sentence';
  return '';
}
export const verCmp = (a, b) => { const A = String(a || '0').split('.').map(Number), B = String(b || '0').split('.').map(Number); for (let i = 0; i < Math.max(A.length, B.length); i++) { const d = (A[i] || 0) - (B[i] || 0); if (d) return d; } return 0; };
const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
export const isoDate = (s) => { if (!s) return ''; s = String(s).trim(); let m = s.match(/^(\d{4}-\d{2}-\d{2})/); if (m) return m[1]; m = s.match(/(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?\s+(\d{4})/); if (m && MON[m[2].toLowerCase()]) return `${m[3]}-${String(MON[m[2].toLowerCase()]).padStart(2, '0')}-${m[1].padStart(2, '0')}`; return ''; };
export const maxDate = (...ds) => ds.flat().map(isoDate).filter(Boolean).sort().pop() || '';
export const niceDate = (d) => { d = isoDate(d); if (!d) return ''; const [y, m, day] = d.split('-').map(Number); return `${day} ${Object.keys(MON)[m - 1].replace(/^./, (c) => c.toUpperCase())} ${y}`; };
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

// ---------- independent origins ----------
// The same story copied by five sites is one origin. We key an origin on the
// source's own `origin` field when the desk set one, else on its domain, else on
// the publisher name. Platform hosts (YouTube, Reddit, X...) hold many authors,
// so there the publisher name is the key instead of the domain.
const PLATFORM_HOSTS = /(^|\.)(youtube\.com|youtu\.be|reddit\.com|x\.com|twitter\.com|tiktok\.com|instagram\.com|facebook\.com|twitch\.tv|discord\.(gg|com)|bsky\.app|threads\.net)$/;
const PUB_ALIASES = { gamesradarplus: 'gamesradar', gamesradar: 'gamesradar', ign: 'ign', gamerant: 'gamerant', pushsquare: 'pushsquare', pcgamer: 'pcgamer', comicbookcom: 'comicbook', comicbook: 'comicbook', vice: 'vice', kotaku: 'kotaku', eurogamer: 'eurogamer', dexerto: 'dexerto', gamespot: 'gamespot', thegamer: 'thegamer', sportskeeda: 'sportskeeda', ourdesk: 'desk', leonidaintel: 'desk' };
export const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; } };
const regDomain = (h) => { const p = h.split('.'); return p.length > 2 && !/^(co|com|org|net)$/.test(p[p.length - 2]) ? p.slice(-2).join('.') : p.slice(-3).join('.').replace(/^[^.]+\.(?=[^.]+\.[^.]+$)/, ''); };
export const normPublisher = (name) => {
  const k = String(name || '').toLowerCase().replace(/\(.*?\)/g, '').replace(/\+/g, 'plus').replace(/[^a-z0-9]/g, '');
  return PUB_ALIASES[k] || PUB_ALIASES[k.replace(/plus$/, '')] || k;
};
export const isOfficialSource = (s) => /rockstargames\.com|rockstar\s*(games|support|newswire)|rockstar$/i.test(`${s.url || ''} ${s.publisher || ''}`);
export const originKey = (s) => {
  if (s.origin) return String(s.origin).toLowerCase();
  if (isOfficialSource(s)) return 'rockstar';
  const h = hostOf(s.url);
  if (h && !PLATFORM_HOSTS.test(h)) {
    // gamesradar.com -> gamesradar, the same key normPublisher('GamesRadar+') gives,
    // so a URL-backed source and a name-only mention of one outlet count once
    const label = regDomain(h).split('.')[0].replace(/[^a-z0-9]/g, '');
    return PUB_ALIASES[label] || label;
  }
  return normPublisher(s.publisher) || h;
};
export const countOrigins = (sources) => { const keys = new Set(); for (const s of sources || []) { if (s.unread) continue; const k = originKey(s); if (k && k !== 'desk') keys.add(k); } return [...keys]; };

// intel.json cards carry one URL and a publisher line such as
// "Game Rant + ComicBook.com, tested by our desk" or
// "Push Square + Game Rant (quoting Rockstar Support)".
export const splitPublisherLine = (line) => {
  const s = String(line || '');
  const quoting = /quoting\s+(rockstar[^)]*)/i.exec(s);
  const desk = /tested by our desk|our desk|desk check/i.test(s);
  const names = s.replace(/\(.*?\)/g, '').replace(/,?\s*tested by our desk/ig, '').split(/\s*(?:\+|,|\band\b|\/|;)\s*/).map((x) => x.trim()).filter((x) => x && !/^(our desk|desk|players?|reddit users?)$/i.test(x));
  return { names, quotingRockstar: !!quoting, desk };
};

// ---------- loaders ----------
export function loadSources() {
  const places = readJSON(P('content/map/places.json'));
  const intel = readJSON(P('content/intel.json'));
  const patches = readJSON(P('content/patches.json'), { patches: [] });
  const cats = readJSON(P('content/intel/categories.json')).categories;
  const editorial = readJSON(P('content/intel/guides.json'), { guides: [] });
  const overrides = readJSON(P('content/intel/overrides.json'), { guides: {} });
  const paths = readJSON(P('content/intel/paths.json'), { paths: {} });
  const howtoHtml = fs.readFileSync(P('dist/howto.html'), 'utf8');
  const sortedPatches = [...(patches.patches || [])].sort((a, b) => verCmp(b.version, a.version));
  return { places, intel, patches: sortedPatches, latest: sortedPatches[0]?.version || '', cats, editorial, overrides: overrides.guides || {}, paths: paths.paths || {}, howto: parseHowto(howtoHtml) };
}

// ---------- How to page parser (the page is generated by hand in a fixed shape) ----------
export function parseHowto(html) {
  const out = [];
  const secRe = /<section class="group" id="([a-z0-9-]+)"[^>]*>([\s\S]*?)<\/section>/g;
  let sm;
  while ((sm = secRe.exec(html))) {
    const group = sm[1], sec = sm[2];
    const gname = stripTags((/<h2[^>]*>([\s\S]*?)<small/.exec(sec) || [])[1] || group);
    const liRe = /<li id="([a-z0-9-]+)"><details>([\s\S]*?)<\/details><\/li>/g;
    let lm;
    while ((lm = liRe.exec(sec))) {
      const [, id, block] = lm;
      const title = stripTags((/<summary>[\s\S]*?<b>([\s\S]*?)<\/b>/.exec(block) || [])[1]);
      const summary = stripTags((/<summary>[\s\S]*?<small>([\s\S]*?)<\/small>/.exec(block) || [])[1]);
      const label = (/<span class="lab ([A-Za-z]+)">/.exec(block) || [])[1] || 'Reported';
      let body = (/<div class="body">([\s\S]*)<\/div>\s*$/.exec(block) || [])[1] || '';
      const sources = [];
      body = body.replace(/<h3>Sources?<\/h3>\s*<ul class="src">([\s\S]*?)<\/ul>/, (_, ul) => {
        const liS = /<li><a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>:?\s*([\s\S]*?)(?:<small>\s*·?\s*([^<]*)<\/small>)?\s*<\/li>/g;
        let m; while ((m = liS.exec(ul))) sources.push({ url: m[1], publisher: stripTags(m[2]), title: stripTags(m[3]).replace(/^:\s*/, ''), date: isoDate(m[4]) });
        return '';
      });
      body = body.replace(/<div class="acts">[\s\S]*?<\/div>/g, '');
      let steps = [];
      body = body.replace(/<h3>How to (?:do it|get it|fix it)<\/h3>\s*<ol>([\s\S]*?)<\/ol>/, (_, ol) => { steps = topLevelLis(ol); return ''; });
      const extra = body.replace(/^\s*<div>|<\/div>\s*$/g, '').replace(/<\/div>\s*<div>/g, '').replace(/\n\s+/g, '\n').trim();
      out.push({ id, group, groupName: gname, title, summary, label, steps, extra, sources });
    }
  }
  return out;
}
function topLevelLis(ol) {
  const items = []; let depth = 0, start = -1; const re = /<(\/?)(li|ol|ul)\b[^>]*>/g; let m;
  while ((m = re.exec(ol))) {
    const close = m[1] === '/', tag = m[2];
    if (tag === 'li' && !close && depth === 0) { start = re.lastIndex; }
    if (tag === 'li' && close && depth === 0 && start >= 0) { items.push(ol.slice(start, m.index).trim()); start = -1; }
    if (tag !== 'li') depth += close ? -1 : 1;
  }
  return items;
}

// ---------- category defaults ----------
const RULES = {
  mysteries: /skunk-ape|ufo|alien-rescue|ghost-ship|giant-crab|hyde-island|immortal-man|kraken|merman|mushroom|pet-cemetery|la-llorona|fountain-of-youth|beached-whale|warehouse-ritual|brainwashing|hell-hole/,
  'hidden-locations': /badger-tower|bunker|stone-hills-tower-shed|turnt-nipper-glider|kingfishers-|tiki-touchdown|meteorite/,
  collectibles: /stunt-jump|peewees-billboards|mixtape|book-swap/,
  'vaults-safes': /lockbox|large-bank-vaults|bank-vault/,
  'cheat-codes': /-cheat$/,
  unlockables: /vault-radio-station/,
  'hidden-characters': /niko-bellic|little-sam/,
};
const SAFEHOUSE = /safehouse|jasons-house|garages?$|moses-garage/;
export function defaultCategory(kind, rec) {
  const id = rec.id;
  if (kind === 'place') {
    for (const [cat, re] of Object.entries(RULES)) if (re.test(id)) {
      const also = rec.cat === 'mission' ? ['side-missions'] : rec.cat === 'money' ? ['money-making'] : [];
      return { cat, also };
    }
    switch (rec.cat) {
      case 'vehicle': return { cat: 'rare-vehicles', also: [] };
      case 'weapon': return { cat: 'weapons-equipment', also: [] };
      case 'money': return { cat: 'money-making', also: [] };
      case 'mission': return { cat: 'side-missions', also: /skunk-ape/.test(id) ? ['mysteries'] : [] };
      case 'meditation': return { cat: 'character-abilities', also: ['collectibles'] };
      case 'watch': return { cat: 'collectibles', also: [] };
      case 'secret': return { cat: 'easter-eggs', also: [] };
      case 'service':
        if (/fence/.test(id)) return { cat: 'money-making', also: [] };
        if (/pay-n-spray/.test(id)) return { cat: 'vehicle-customization', also: [] };
        if (/ammu-nation|tackle/.test(id)) return { cat: 'weapons-equipment', also: [] };
        if (SAFEHOUSE.test(id)) return { cat: 'properties-businesses', also: [] };
        return { cat: 'properties-businesses', also: [] };
      default: return null; // landmarks and unknown kinds stay off /intel
    }
  }
  if (kind === 'intel') {
    if (rec.cat === 'patch') return { cat: 'updates-patches', also: [] };
    if (rec.cat === 'cheat') return { cat: 'cheat-codes', also: [] };
    if (rec.cat === 'glitch') {
      if (/softlock|crash|weather-cache|quick-resume|first-person/.test(id)) return { cat: 'troubleshooting', also: ['glitches-exploits'] };
      return { cat: 'glitches-exploits', also: /dupe/.test(id) ? ['money-making'] : [] };
    }
    if (/stat-boost/.test(id)) return { cat: 'character-abilities', also: ['easter-eggs'] };
    return { cat: 'easter-eggs', also: ['mysteries'] };
  }
  if (kind === 'howto') {
    const map = { 'bank-vault': ['vaults-safes', ['money-making']], cheats: ['cheat-codes', ['unlockables']], 'lose-heat': ['advanced-strategies', ['beginner-guides']], 'get-fit': ['character-abilities', ['beginner-guides']], relationship: ['character-abilities', ['beginner-guides']], 'secret-playlists': ['unlockables', ['easter-eggs']], 'ultimate-edition': ['unlockables', []], 'pink-growler': ['rare-vehicles', ['unlockables']], 'own-cars': ['properties-businesses', ['beginner-guides']], 'key-cloner': ['unlockables', ['rare-vehicles']] };
    if (map[id]) return { cat: map[id][0], also: map[id][1] };
    if (rec.group === 'fixes') return { cat: 'troubleshooting', also: [] };
    if (rec.group === 'money') return { cat: 'money-making', also: [] };
    return { cat: 'beginner-guides', also: [] };
  }
  return null;
}

// ---------- verification ----------
// raw = the site's existing label (Official, Tested, Reported, Unverified, Patched)
export function verify({ raw, origins, official = false, quotingRockstar = false, desk = false, disputed = false, failedRetest = false }) {
  const r = String(raw || '').toLowerCase();
  let status, note = '';
  if (disputed) { status = 'disputed'; }
  else if (r === 'patched') { status = 'patched'; }
  else if (r === 'official' || official) { status = 'official'; if (quotingRockstar && r !== 'official') note = 'Rockstar’s own words, as quoted by the outlets below.'; }
  else if (r === 'tested' || (desk && !failedRetest)) { status = 'gameplay'; }
  else if (r === 'unverified' || failedRetest) { status = 'unverified'; note = failedRetest ? 'Our own test did not repeat it.' : ''; }
  else if (origins.length >= 2) { status = 'corroborated'; }
  else { status = 'unverified'; note = origins.length === 1 ? 'Only one outlet so far. We list it as a lead until a second, independent source or our own test backs it up.' : 'No independent source yet.'; }
  return { status, note };
}
export function confidence(g, latest, today) {
  const n = g.origins.length;
  let c = { official: 95, gameplay: 90, corroborated: Math.min(88, 60 + 8 * (n - 2)), unverified: n ? 40 : 30, disputed: 25, patched: 85 }[g.status];
  if (g.stale) c -= 15;
  if (g.lastVerified && daysBetween(g.lastVerified, today) > 30) c -= 10;
  return Math.max(5, Math.min(99, c));
}

// ---------- the guide model ----------
// Every field the brief's section 6 asks for. Missing data stays empty and the
// page leaves that row out; nothing is guessed.
function baseGuide(o) {
  return Object.assign({
    id: '', kind: '', cat: '', also: [], slug: '', title: '', answer: '', summary: '', aliases: [],
    status: 'unverified', statusNote: '', origins: [], confidence: 0, stale: false,
    difficulty: '', time: '', progress: '', equipment: '', character: '', platforms: [], version: '',
    location: null, steps: [], stepsHtml: false, notes: [], extraHtml: '', mistakes: [], alternatives: [], rewards: '', missable: false,
    media: [], videos: [], sources: [], related: [], lastVerified: '', updated: '', published: '', state: 'published',
    body: '', mapLink: '',
  }, o);
}

export function buildModel(src = loadSources(), { today = new Date().toISOString().slice(0, 10), now = new Date().toISOString() } = {}) {
  const { places, intel, howto, editorial, overrides, cats, latest } = src;
  const catById = Object.fromEntries(cats.map((c) => [c.id, c]));
  const regionById = Object.fromEntries((places.regions || []).map((r) => [r.id, r]));
  const guides = [];

  for (const p of places.places) {
    const dc = defaultCategory('place', p); if (!dc) continue;
    const srcs = (p.sources || []).map((s) => ({ publisher: s.publisher, url: s.url, title: s.title || '', date: isoDate(s.read), origin: s.origin }));
    const origins = countOrigins(srcs);
    const desk = p.status === 'Tested';
    const directOfficial = srcs.some(isOfficialSource);
    const v = verify({ raw: p.status === 'Official' && !directOfficial ? 'Reported' : p.status, origins, official: directOfficial && p.status === 'Official', desk });
    const region = regionById[p.region];
    guides.push(baseGuide({
      id: p.id, kind: 'place', ...dc, slug: p.id, title: p.name,
      answer: firstSentences(p.summary, 230), summary: p.summary,
      status: v.status, statusNote: p.statusNote || v.note, origins,
      progress: p.needs || '', rewards: p.reward || '',
      platforms: p.checked?.platform ? [p.checked.platform] : [], version: p.checked?.version || '',
      location: { region: p.region, regionName: region?.name || '', area: p.area || '', pos: p.pos, precision: p.precision, more: p.more || [], placeCat: p.cat, placeId: p.id },
      mapLink: `/map#p=${encodeURIComponent(p.id)}`,
      steps: (p.how || []).map(esc), stepsHtml: true,
      sources: srcs, tested: p.checked || null,
      lastVerified: maxDate(p.checked?.on, srcs.map((s) => s.date)),
    }));
  }

  for (const e of intel.entries || []) {
    const dc = defaultCategory('intel', e); if (!dc) continue;
    const line = splitPublisherLine(e.publisher);
    const srcs = line.names.map((n, i) => ({ publisher: n, url: i === 0 ? e.url : '', title: '', date: isoDate(e.date) }));
    if (!srcs.length && e.url) srcs.push({ publisher: e.publisher || hostOf(e.url), url: e.url, date: isoDate(e.date) });
    const origins = [...new Set(srcs.map(originKey))].filter((k) => k && k !== 'desk');
    const desk = line.desk || e.status === 'Tested';
    const directOfficial = /^https?:\/\/(?:[^/]+\.)?rockstargames\.com\//i.test(e.url || '');
    const v = verify({ raw: e.status === 'Official' && !directOfficial ? 'Reported' : e.status, origins, quotingRockstar: line.quotingRockstar, official: directOfficial && e.status === 'Official', desk });
    const glitchNow = e.glitch && e.glitch.reproducesOnLatest === false;
    const ver = e.tested?.version || e.version || '';
    const stale = !!(latest && ver && v.status !== 'patched' && verCmp(ver, latest) < 0 && /glitch|cheat/.test(e.cat));
    guides.push(baseGuide({
      id: e.id, kind: 'intel', ...dc, slug: e.id, title: e.title,
      answer: firstSentences(e.evidence || e.title, 240), summary: e.evidence || '', body: [e.evidence, e.note].filter(Boolean).join('\n\n'),
      status: glitchNow && v.status !== 'patched' ? 'patched' : v.status, statusNote: v.note + (e.patchedIn ? ` Patched in ${e.patchedIn}.` : ''), origins,
      platforms: e.platform ? String(e.platform).split(/\s*[,/+]\s*|\s+and\s+/) : [], version: ver, stale, staleNote: stale ? `Checked on ${ver}. Not re-checked on ${latest} yet.` : '',
      sources: srcs, tested: e.tested || null, patchedIn: e.patchedIn || '', cardCat: e.cat,
      lastVerified: maxDate(e.lastChecked, e.tested?.on, e.date),
    }));
  }

  for (const h of howto) {
    const dc = defaultCategory('howto', h);
    const origins = countOrigins(h.sources);
    const v = verify({ raw: h.label, origins });
    guides.push(baseGuide({
      id: h.id, kind: 'howto', ...dc, slug: h.id, title: h.title, answer: h.summary, summary: h.summary,
      status: v.status, statusNote: v.note, origins, steps: h.steps, stepsHtml: true, extraHtml: h.extra,
      sources: h.sources, howtoGroup: h.group, lastVerified: maxDate(h.sources.map((s) => s.date)),
    }));
  }

  for (const g of editorial.guides || []) {
    if (!g.id || !g.cat) continue;
    const srcs = (g.sources || []).map((s) => ({ publisher: s.publisher, url: s.url, title: s.title || '', date: isoDate(s.date || s.read), origin: s.origin, quote: s.quote || '', unread: !!s.unread }));
    const origins = countOrigins(srcs);
    const official = srcs.some((s) => !s.unread && isOfficialSource(s)) && g.officialClaim === true;
    const raw = g.rawStatus === 'Official' && !official ? 'Reported' : (g.rawStatus || (official ? 'Official' : g.tested ? 'Tested' : 'Reported'));
    const v = verify({ raw, origins, official, disputed: !!g.disputed });
    let location = null, mapLink = '';
    if (g.placeId) { const p = places.places.find((x) => x.id === g.placeId); if (p) { location = { region: p.region, regionName: regionById[p.region]?.name || '', area: p.area || '', pos: p.pos, precision: p.precision, more: [], placeId: p.id, placeCat: p.cat }; mapLink = `/map#p=${encodeURIComponent(p.id)}`; } }
    guides.push(baseGuide({
      ...g, kind: 'editorial', also: g.also || [], slug: g.slug || slugify(g.title), status: v.status, statusNote: g.statusNote || v.note, origins,
      answer: g.answer || firstSentences(g.summary, 230), summary: g.summary || g.answer || '',
      steps: (g.steps || []).map(esc), stepsHtml: true, notes: (g.notes || []).map(String),
      location, mapLink, sources: srcs, published: g.publishAt || g.published || '',
      // a scheduled guide goes live by itself once its time has come
      state: g.state === 'scheduled' && g.publishAt && Date.parse(g.publishAt) <= Date.parse(now) ? 'published' : (g.state || 'review'),
      lastVerified: maxDate(g.lastVerified, srcs.map((s) => s.date)),
    }));
  }

  // per-guide overrides (desk edits from the admin)
  const byId = new Map();
  for (const g of guides) {
    const o = overrides[g.id];
    if (o) {
      for (const k of ['cat', 'also', 'slug', 'difficulty', 'time', 'equipment', 'character', 'mistakes', 'alternatives', 'media', 'videos', 'aliases', 'missable', 'seoTitle', 'seoDesc', 'progress', 'answer']) if (o[k] !== undefined) g[k] = o[k];
      if (Array.isArray(o.notes)) g.notes = o.notes.map((n) => String(n));
      if (o.platforms) g.platforms = o.platforms;
      if (o.disputed) { g.status = 'disputed'; g.statusNote = o.disputed === true ? 'Players report mixed results.' : String(o.disputed); }
      if (o.hidden) g.state = 'hidden';
      if (o.extraSources) { g.sources = g.sources.concat(o.extraSources); g.origins = countOrigins(g.sources); }
    }
    if (!catById[g.cat]) { g.state = 'hidden'; g.problem = `unknown category ${g.cat}`; }
    g.also = (g.also || []).filter((c) => catById[c] && c !== g.cat);
    g.url = `/intel/${g.cat}/${g.slug}/`;
    g.stale = g.stale || false;
    g.confidence = confidence(g, latest, today);
    g.index = STATUSES[g.status].index && g.state === 'published' && contentScore(g) >= 3;
    g.needsVisual = !(g.media || []).length;
    g.updated = g.lastVerified;
    g.chapter = (/chapter\s+(\d+)/i.exec(`${g.progress} ${g.summary}`) || [])[1] || '';
    if (byId.has(g.id)) { g.id = `${g.kind}-${g.id}`; }
    byId.set(g.id, g);
  }
  // unique URLs
  const seen = new Set();
  for (const g of guides) { let u = g.url, i = 2; while (seen.has(u)) u = `/intel/${g.cat}/${g.slug}-${i++}/`; g.url = u; seen.add(u); }

  const live = guides.filter((g) => g.state === 'published');
  relate(live);
  return { guides, live, cats, catById, latest, today, regionById };
}

// A page earns indexing when it has a real answer plus at least two of:
// steps, a location, a reward, notes/extra, 2+ sources.
export function contentScore(g) {
  let s = 0;
  if ((g.answer || '').length >= 60) s++;
  if (g.steps.length >= 2) s++;
  if (g.location?.pos) s++;
  if (g.rewards) s++;
  if (g.extraHtml || g.body || g.notes.length) s++;
  if (g.sources.length >= 2) s++;
  return s;
}

const STOP = new Set('a an and are as at be by can do does for from get gta gta6 gta-6 vi 6 how i in is it its me my of on or the this to was what when where which who why with you your yours there their they them than then that these those into over under out up down off near not no yes'.split(' '));
const words = (t) => stripTags(t).toLowerCase().replace(/[^a-z0-9+$ ]+/g, ' ').split(' ').filter((w) => w.length > 2 && !STOP.has(w));

// related guides: same category, nearby on the map, shared words
export function relate(list) {
  const toks = new Map(list.map((g) => [g, new Set(words(`${g.title} ${g.title} ${g.answer}`))]));
  for (const g of list) {
    const tg = toks.get(g);
    const scored = [];
    for (const h of list) {
      if (h === g) continue;
      let s = 0;
      if (h.cat === g.cat) s += 2; else if (h.also.includes(g.cat) || g.also.includes(h.cat)) s += 1;
      const th = toks.get(h); let shared = 0; for (const w of tg) if (th.has(w)) shared++; s += Math.min(shared, 4) * 1.5;
      if (g.location?.pos && h.location?.pos) { const d = Math.hypot(g.location.pos[0] - h.location.pos[0], g.location.pos[1] - h.location.pos[1]); if (d < 25) s += 2; else if (d < 60) s += 1; }
      s += STATUSES[h.status].rank * 0.15;
      if (s >= 2.5) scored.push([s, h.id]);
    }
    g.related = scored.sort((a, b) => b[0] - a[0]).slice(0, 4).map((x) => x[1]);
  }
}

// ---------- search document (shared by the build and the tests) ----------
export function searchDoc(g, cat) {
  const body = [...new Set(words(`${g.summary} ${g.body} ${g.steps.join(' ')} ${g.rewards} ${g.progress} ${stripTags(g.extraHtml)} ${g.location?.area || ''} ${g.location?.regionName || ''}`))].slice(0, 90).join(' ');
  return {
    i: g.id, t: g.title, u: g.url, c: g.cat, al: g.also, s: g.status, x: clip(stripTags(g.answer), 170),
    k: [...new Set([...(g.aliases || []), ...(cat?.aliases || []).slice(0, 4)])].join(' '),
    b: body, r: g.location?.regionName || '', ar: g.location?.area || '', p: g.platforms.join(' '), ch: g.chapter || '', d: g.lastVerified || '',
    n: g.origins.length, st: g.steps.length ? 1 : 0, lo: g.location?.pos ? 1 : 0, cf: g.confidence, ix: g.index ? 1 : 0,
  };
}
