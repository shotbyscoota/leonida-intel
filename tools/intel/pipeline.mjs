// ALL LEONIDA INTEL agent pipeline: eight small agents that run in order after each scan.
//
//   node tools/intel/pipeline.mjs                 run all agents, write data/intel-queue.json, log, capture list
//   node tools/intel/pipeline.mjs --dry           run, print, write nothing
//   node tools/intel/pipeline.mjs --only seo,qc   run some agents only
//   node tools/intel/pipeline.mjs --links 8       maintenance also checks up to 8 cited links (off by default)
//   node tools/intel/pipeline.mjs --mark-published   after a successful intel commit: remember what is live
//   node tools/intel/pipeline.mjs --cache .ledger-cache   GitHub Actions: start from the cached copy when it is
//                 newer than the repo copy (savedAt), and leave a copy there for the next run
//
// What each agent does (and does not do):
//   discovery     new headlines from the scanner ledger (data/scan-state.json) -> leads, grouped by topic.
//                 It never turns a headline into a guide: a headline cannot carry an answer-first page.
//   verification  counts independent publishers per lead, proposes a status and confidence, and looks
//                 for an existing guide the lead is about (then it is an update signal, not a new page).
//   editorial     confirmed leads with no guide become write-up briefs (data/intel-briefs.md) for the
//                 leonida-scout agent or the owner. Single-source leads wait in "watch".
//   visual        every live guide without a real screenshot becomes a capture task (data/intel-capture.json).
//   seo           duplicate or near-duplicate titles, long titles, thin pages, weak answers.
//   qc            runs the build checks; a failure stops publishing.
//   publishing    promotes a review guide only when it is high confidence (official, or 3+ independent
//                 origins), not disputed, not held by a person, and has a real answer and steps.
//                 Then decides if an intel publish is due (throttle in content/config.json "intelPublish").
//   maintenance   guides not checked for 30 days or checked on an older update -> recheck; patched
//                 headlines that match a live guide -> maybe patched; old single-source leads expire.
// Every agent appends one line to data/intel-log.jsonl.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { P, readJSON, buildModel, contentScore, STATUSES, splitPublisherLine, normPublisher, slugify } from './lib.mjs';
import { createIndex, search, tokens } from '../../dist/intel/search.mjs';

const argv = process.argv.slice(2);
const DRY = argv.includes('--dry');
const optv = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] || '' : ''; };
const ONLY = new Set(optv('--only').split(',').filter(Boolean));
const LINKS = Number(optv('--links') || 0);
const F = { state: P('data/intel-pipeline.json'), queue: P('data/intel-queue.json'), log: P('data/intel-log.jsonl'), capture: P('data/intel-capture.json'), briefs: P('data/intel-briefs.md'), guides: P('content/intel/guides.json') };
const now = new Date(), NOW = now.toISOString(), TODAY = NOW.slice(0, 10), RUN = NOW.replace(/\D/g, '').slice(0, 14);
const DAY = 864e5;
const daysSince = (iso) => (iso ? (now - Date.parse(iso)) / DAY : Infinity);
const writeJSON = (f, o) => { if (!DRY) fs.writeFileSync(f, `${JSON.stringify(o, null, 2)}\n`); };
// pipeline memory between Actions runs: like the scan ledger, it is committed only with a publish and
// cached in between. The newer copy (state.savedAt) wins, so a failed push simply retries next run.
const CACHE = optv('--cache');
const CACHED = ['intel-pipeline.json', 'intel-queue.json', 'intel-log.jsonl', 'intel-capture.json', 'intel-briefs.md'];
if (CACHE && !DRY) {
  const savedAt = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')).savedAt || ''; } catch { return ''; } };
  const c = `${CACHE}/intel-pipeline.json`;
  if (savedAt(c) > savedAt(F.state)) { for (const f of CACHED) if (fs.existsSync(`${CACHE}/${f}`)) fs.copyFileSync(`${CACHE}/${f}`, P(`data/${f}`)); console.log(`started from the cached pipeline state (${savedAt(c)})`); }
}
const saveCache = () => { if (!CACHE || DRY) return; fs.mkdirSync(CACHE, { recursive: true }); for (const f of CACHED) if (fs.existsSync(P(`data/${f}`))) fs.copyFileSync(P(`data/${f}`), `${CACHE}/${f}`); };

const config = readJSON(P('content/config.json'));
const pub = { everyMinutes: 4320, ...(config.intelPublish || {}) };
const state = readJSON(F.state, { cursor: '', seen: [], links: {}, publishedHash: '', lastPublish: '' });
const queue = readJSON(F.queue, { items: [] });
const ledger = readJSON(P('data/scan-state.json'), { items: {} });
const store = readJSON(F.guides, { guides: [] });
let model = buildModel(undefined, { today: TODAY, now: NOW });
const live = () => model.guides.filter((g) => g.state === 'published');
const indexDocs = readJSON(P('dist/data/intel-index.json'), { docs: [], cats: [] });
const idx = createIndex(indexDocs.docs, indexDocs.cats);

// queue helpers: one item per key; a person's decision (done / dismissed) is never undone
const byKey = new Map(queue.items.map((q) => [q.key, q]));
function upsert(key, fields) {
  const q = byKey.get(key);
  if (q) { if (q.state === 'open') Object.assign(q, fields, { updated: NOW }); return q; }
  const n = { key, state: 'open', firstSeen: NOW, updated: NOW, ...fields };
  byKey.set(key, n); queue.items.push(n); return n;
}
const open = (type) => queue.items.filter((q) => q.type === type && q.state === 'open');

// generic words every GTA headline shares; they say nothing about the topic
const GENERIC = new Set(['grand', 'theft', 'auto', 'gtaplus', 'game', 'player', 'new', 'how', 'here', 'get', 'guide', 'best', 'all', 'every', 'you', 'your', 'one', 'out', 'now', 'just', 'after', 'first', 'fan', 'rockstar', 'gta', 'gta6']);
const topicTokens = (t) => new Set(tokens(t).filter((w) => !GENERIC.has(w) && !/^\d$/.test(w)));
const overlap = (a, b) => { if (a.size < 2 || b.size < 2) return 0; let n = 0; for (const w of a) if (b.has(w)) n++; return n / Math.min(a.size, b.size); };
// a search hit only counts as the same topic when the guide's own name words show up in the headline
const sameTopic = (lead, g) => { if (!g) return false; const B = topicTokens(`${g.title} ${(g.aliases || []).join(' ')}`); let n = 0; for (const w of lead) if (B.has(w)) n++; return n >= 1 && n / Math.min(lead.size || 1, B.size || 1) >= 0.5; };
const publishersOf = (line) => { const l = splitPublisherLine(line); return { names: l.names.map(normPublisher).filter(Boolean), rockstar: l.quotingRockstar || /^rockstar/i.test(line || '') }; };
const LEDGER_CAT = { patch: 'troubleshooting', glitch: 'glitches-exploits', cheat: 'cheat-codes', secret: 'easter-eggs', official: 'beginner-guides' };

const agents = {
  discovery() {
    const since = state.cursor || new Date(now - 14 * DAY).toISOString();
    const seen = new Set(state.seen);
    const cited = new Set(model.guides.flatMap((g) => g.sources.map((s) => s.url)).filter(Boolean));
    const fresh = Object.values(ledger.items || {}).filter((it) => it.firstSeen > since && !seen.has(it.id) && !cited.has(it.url) && it.status !== 'Tested');
    let added = 0, merged = 0, cursor = state.cursor;
    for (const it of fresh.sort((a, b) => a.firstSeen.localeCompare(b.firstSeen))) {
      seen.add(it.id); if (it.firstSeen > (cursor || '')) cursor = it.firstSeen;
      const tt = topicTokens(it.title);
      const hit = open('lead').find((l) => overlap(tt, new Set(l.tokens)) >= 0.6);
      const entry = { title: it.title, url: it.url, publisher: it.publisher, status: it.status, date: (it.date || it.firstSeen || '').slice(0, 10), ledgerCat: it.cat };
      if (hit) { if (!hit.items.some((x) => x.url === entry.url)) { hit.items.push(entry); hit.updated = NOW; merged++; } continue; }
      upsert(`lead:${slugify(it.title).slice(0, 60)}`, { type: 'lead', title: it.title, tokens: [...tt], items: [entry], suggestedCat: LEDGER_CAT[it.cat] || '', step: 'new' });
      added++;
    }
    state.cursor = cursor || since; state.seen = [...seen].slice(-4000);
    return { scanned: fresh.length, newLeads: added, mergedIntoLeads: merged };
  },

  verification() {
    let checked = 0, signals = 0, covered = 0;
    for (const l of open('lead')) {
      const names = new Set(), off = l.items.some((x) => x.status === 'Official' || publishersOf(x.publisher).rockstar);
      for (const x of l.items) for (const n of publishersOf(x.publisher).names) if (n !== 'rockstargames' || off) names.add(n);
      const n = names.size;
      l.origins = [...names];
      l.proposed = off ? 'official' : n >= 2 ? 'corroborated' : 'unverified';
      l.confidence = off ? 95 : n >= 2 ? Math.min(88, 60 + 8 * (n - 2)) : n ? 40 : 30;
      const sr = search(idx, l.title, { limit: 3 });
      const top = sr.results[0];
      const lt = new Set(l.tokens);
      l.matches = sr.confident && top ? sr.results.slice(0, 2).map((r) => r.doc.i).filter((id) => sameTopic(lt, model.guides.find((g) => g.id === id))) : [];
      if (l.matches.length) {
        // the guide was checked after the newest headline: nothing new to add, close it as covered
        const newest = l.items.map((x) => x.date).sort().pop() || '';
        const g = model.guides.find((x) => x.id === l.matches[0]);
        if (g?.lastVerified && g.lastVerified >= newest) { l.state = 'covered'; l.step = 'covered'; l.updated = NOW; covered++; }
        else { l.step = 'update-signal'; signals++; }
      }
      checked++;
    }
    return { leadsChecked: checked, alreadyCovered: covered, updateSignals: signals };
  },

  editorial() {
    const briefs = [];
    for (const l of open('lead')) {
      if (l.step === 'update-signal') continue;
      if (l.proposed === 'unverified') { l.step = 'watch'; continue; }
      // Rockstar news posts (album, festival, launch) are already on the home feed; they are not guide topics
      if (l.items.every((x) => x.ledgerCat === 'official')) { l.step = 'news-only'; continue; }
      l.step = 'needs-writeup';
      briefs.push(l);
    }
    briefs.sort((a, b) => b.confidence - a.confidence || b.items.length - a.items.length);
    const lines = ['# Leads that need a write-up', '', `Made by tools/intel/pipeline.mjs (editorial agent), ${TODAY}. Each one has at least two independent publishers or is Rockstar's own. Read the articles, then write the guide in the leonida-scout batch format and import it with tools/intel/import-batch.mjs. Never write a guide from the headline alone.`, ''];
    for (const l of briefs.slice(0, 25)) {
      lines.push(`## ${l.title}`, `- Proposed: ${STATUSES[l.proposed].label} (${l.confidence}), suggested category: ${l.suggestedCat || 'pick one'}`, `- Publishers: ${l.origins.join(', ')}`);
      for (const x of l.items.slice(0, 6)) lines.push(`  - ${x.publisher}: ${x.title} (${x.date}) ${x.url}`);
      lines.push('');
    }
    if (!DRY) fs.writeFileSync(F.briefs, `${lines.join('\n').replace(/\n+$/, '')}\n`);
    return { needWriteup: briefs.length, watching: open('lead').filter((l) => l.step === 'watch').length, updateSignals: open('lead').filter((l) => l.step === 'update-signal').length };
  },

  visual() {
    const tasks = live().filter((g) => !g.media.length).map((g) => ({
      id: g.id, title: g.title, url: g.url, status: g.status,
      what: g.location?.pos ? `In game at ${[g.location.area, g.location.regionName].filter(Boolean).join(', ') || 'the map spot'}: one wide shot that shows where it is, one close shot of the thing itself.` : g.steps.length ? `One shot of the moment in step 1${g.steps.length > 2 ? ' and one of the last step' : ''}.` : 'One shot that shows what the guide describes.',
      priority: (g.index ? 3 : 0) + STATUSES[g.status].rank + (g.location?.pos ? 1 : 0),
    })).sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));
    writeJSON(F.capture, { _help: 'Capture tasks: guides with no real screenshot. Take the shot in game, then add it in the admin (Pictures). Never use a made-up or AI image.', made: TODAY, count: tasks.length, tasks });
    return { captureTasks: tasks.length, top: tasks.slice(0, 3).map((t) => t.id) };
  },

  seo() {
    const L = live(); let n = 0;
    const byTitle = new Map();
    for (const g of L) { const k = g.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); byTitle.set(k, [...(byTitle.get(k) || []), g.id]); }
    for (const [t, ids] of byTitle) if (ids.length > 1) { upsert(`seo:dup-title:${ids.sort().join('+')}`, { type: 'seo', title: `Same title on ${ids.length} guides: "${t}"`, ids }); n++; }
    const tok = L.map((g) => [g, topicTokens(g.title)]);
    for (let i = 0; i < tok.length; i++) for (let j = i + 1; j < tok.length; j++) {
      const [a, ta] = tok[i], [b, tb] = tok[j];
      if (a.cat === b.cat && ta.size >= 3 && tb.size >= 3 && overlap(ta, tb) >= 0.85) { upsert(`seo:near-dup:${[a.id, b.id].sort().join('+')}`, { type: 'seo', title: `Possible duplicate topic: "${a.title}" and "${b.title}"`, ids: [a.id, b.id] }); n++; }
    }
    let thin = 0, weak = 0;
    for (const g of L) {
      if (STATUSES[g.status].index && !g.index) thin++;
      if ((g.answer || '').length < 40) { upsert(`seo:weak-answer:${g.id}`, { type: 'seo', title: `Short answer on "${g.title}"`, ids: [g.id] }); weak++; }
    }
    return { issues: n, thinConfirmedPages: thin, weakAnswers: weak };
  },

  qc() {
    const r = spawnSync(process.execPath, [P('tools/intel/build.mjs'), '--check'], { encoding: 'utf8' });
    const ok = r.status === 0;
    const problems = model.guides.filter((g) => g.problem).map((g) => `${g.id}: ${g.problem}`);
    if (!ok) upsert(`qc:build:${TODAY}`, { type: 'qc', title: 'Build checks failed', detail: (r.stdout + r.stderr).split('\n').slice(-15).join('\n') });
    state.qcOk = ok && !problems.length;
    return { buildCheck: ok ? 'ok' : 'FAILED', modelProblems: problems.length };
  },

  publishing() {
    let promoted = 0;
    // A review guide is promoted only in a publish window. Otherwise CI would
    // throw away the local promotion and repeat it on every half-hour scan.
    if (state.qcOk !== false && daysSince(state.lastPublish) * 1440 >= pub.everyMinutes) {
      for (const raw of store.guides) {
        if (raw.state !== 'review' || raw.reviewNote) continue;
        const g = model.guides.find((x) => x.id === raw.id);
        if (!g) continue;
        const high = g.status === 'official' || (g.status === 'corroborated' && g.origins.length >= 3);
        if (high && contentScore({ ...g, state: 'published' }) >= 3 && (g.answer || '').length >= 60 && g.steps.length >= 1) {
          raw.state = 'published'; raw.published = NOW; promoted++;
          upsert(`pub:${g.id}`, { type: 'published', title: `Auto-published "${g.title}" (${STATUSES[g.status].label}, ${g.origins.length} origins)`, ids: [g.id] });
        } else upsert(`review:${g.id}`, { type: 'review', title: `Waiting for a person: "${g.title}"`, ids: [g.id], why: high ? 'Not enough on the page yet (answer, steps).' : `${STATUSES[g.status].label} with ${g.origins.length} origin(s): below the auto-publish bar.` });
      }
      if (promoted) { writeJSON(F.guides, store); model = buildModel(undefined, { today: TODAY, now: NOW }); }
    }
    const hash = liveHash();
    const changed = hash !== state.publishedHash;
    const waited = daysSince(state.lastPublish) * 1440 >= pub.everyMinutes;
    const due = state.qcOk !== false && changed && waited;
    state.intelDue = due;
    if (process.env.GITHUB_OUTPUT && !DRY) fs.appendFileSync(process.env.GITHUB_OUTPUT, `intel_due=${due}\n`);
    return { promoted, liveChanged: changed, throttleOk: waited, publishDue: due };
  },

  async maintenance() {
    const L = live(); let recheck = 0, patched = 0, expired = 0;
    for (const g of L) {
      if (g.stale || daysSince(g.lastVerified) > 30) { upsert(`recheck:${g.id}`, { type: 'recheck', title: `Re-check "${g.title}"`, ids: [g.id], why: g.stale ? (g.staleNote || 'Checked on an older update.') : `Last checked ${g.lastVerified || 'never'}.` }); recheck++; }
    }
    const patchedHeads = Object.values(ledger.items || {}).filter((it) => it.status === 'Patched' && daysSince(it.firstSeen) < 45);
    for (const it of patchedHeads) {
      const sr = search(idx, it.title, { limit: 1 }); const top = sr.results[0];
      if (sr.confident && top && top.doc.s !== 'patched') { upsert(`patched:${top.doc.id}`, { type: 'maybe-patched', title: `Maybe patched: "${top.doc.t}"`, ids: [top.doc.id], evidence: { title: it.title, url: it.url, publisher: it.publisher } }); patched++; }
    }
    for (const l of open('lead')) if (l.step === 'watch' && daysSince(l.firstSeen) > 30) { l.state = 'expired'; l.updated = NOW; expired++; }
    let linksChecked = 0, dead = 0;
    if (LINKS > 0) {
      // honest user agent, one request at a time, no retries; sites that block crawlers are skipped
      const SKIP = /(rockstargames|gamespot|ign|polygon|rockpapershotgun|reddit|x|twitter)\.com$/;
      const urls = [...new Set(L.flatMap((g) => g.sources.map((s) => s.url)).filter((u) => /^https?:/.test(u || '')))]
        .filter((u) => { try { return !SKIP.test(new URL(u).hostname); } catch { return false; } })
        .filter((u) => daysSince(state.links[u]?.at) > 14).slice(0, LINKS);
      for (const u of urls) {
        let code = 0;
        try { code = (await fetch(u, { method: 'HEAD', redirect: 'follow', headers: { 'User-Agent': 'LeonidaIntel-linkcheck/1.0 (+https://gtadropz.netlify.app)' }, signal: AbortSignal.timeout(10000) })).status; } catch { code = 0; }
        state.links[u] = { code, at: NOW }; linksChecked++;
        if (code === 404 || code === 410) { const ids = L.filter((g) => g.sources.some((s) => s.url === u)).map((g) => g.id); upsert(`dead:${u}`, { type: 'dead-link', title: `Source link gone (${code})`, url: u, ids }); dead++; }
        await new Promise((r) => setTimeout(r, 1200));
      }
    }
    return { recheck, maybePatched: patched, leadsExpired: expired, linksChecked, deadLinks: dead };
  },
};

function liveHash() {
  const h = crypto.createHash('sha1');
  for (const g of live().sort((a, b) => a.id.localeCompare(b.id))) h.update(`${g.id}|${g.status}|${g.title}|${g.answer}|${g.steps.length}|${g.media.length}\n`);
  return h.digest('hex').slice(0, 16);
}

if (argv.includes('--mark-published')) {
  state.publishedHash = liveHash(); state.lastPublish = NOW; state.intelDue = false; state.savedAt = NOW;
  writeJSON(F.state, state);
  console.log(`marked intel publish ${state.publishedHash} at ${NOW}`);
  process.exit(0);
}

const order = ['discovery', 'verification', 'editorial', 'visual', 'seo', 'qc', 'publishing', 'maintenance'];
const logLines = [];
let failed = 0;
for (const name of order) {
  if (ONLY.size && !ONLY.has(name)) continue;
  const t0 = Date.now();
  let out, ok = true;
  try { out = await agents[name](); } catch (e) { ok = false; failed++; out = { error: String(e?.stack || e).split('\n').slice(0, 3).join(' | ') }; }
  const line = { at: NOW, run: RUN, agent: name, ok, ms: Date.now() - t0, ...out };
  logLines.push(JSON.stringify(line));
  console.log(`${ok ? 'ok ' : 'ERR'} ${name.padEnd(12)} ${JSON.stringify(out)}`);
}
// keep the queue readable: closed items older than 60 days drop off
queue.items = queue.items.filter((q) => q.state === 'open' || daysSince(q.updated) < 60);
queue.updated = NOW;
queue.counts = Object.fromEntries(Object.entries(queue.items.filter((q) => q.state === 'open').reduce((m, q) => ((m[q.type] = (m[q.type] || 0) + 1), m), {})).sort());
if (!DRY) {
  state.savedAt = NOW; writeJSON(F.queue, queue); writeJSON(F.state, state);
  const old = fs.existsSync(F.log) ? fs.readFileSync(F.log, 'utf8').split('\n').filter(Boolean) : [];
  fs.writeFileSync(F.log, `${[...old, ...logLines].slice(-3000).join('\n')}\n`);
}
saveCache();
console.log(`queue open: ${JSON.stringify(queue.counts)}${DRY ? ' (dry run, nothing written)' : ''}`);
process.exit(failed ? 1 : 0);
