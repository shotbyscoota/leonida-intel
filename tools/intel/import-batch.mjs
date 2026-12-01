// Turn a leonida-scout research batch into editorial guides (content/intel/guides.json).
//
//   node tools/intel/import-batch.mjs local/research/<date>-intel-batch.json            dry run: what would change
//   node tools/intel/import-batch.mjs <batch> --apply                                   write guides.json
//   node tools/intel/import-batch.mjs <batch> --apply --hold id1,id2 --why "reason"     import these as review, not live
//
// The scout's own label is only a suggestion. The site decides the status itself (lib.mjs verify):
//   - a source the scout only saw as a search snippet is listed, but never counts as an independent origin
//   - a source that credits another source ("origin") counts as that source, not as a new one
//   - "Officially confirmed" stays official only when a Rockstar source is on the list (the page says
//     Rockstar's words are quoted, not read on Rockstar's own site)
//   - "Gameplay verified" from the scout becomes Reported: only the owner's own test (desk.py) makes Tested
// Existing guide ids are never overwritten; a guide whose id already exists anywhere on the site is skipped.
import fs from 'node:fs';
import { P, readJSON, isOfficialSource, originKey, normPublisher, buildModel } from './lib.mjs';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--') && /\.json$/.test(a));
const APPLY = args.includes('--apply');
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] || '' : ''; };
const HOLD = new Set(opt('--hold').split(',').filter(Boolean));
const WHY = opt('--why');
if (!file) { console.error('usage: node tools/intel/import-batch.mjs <batch.json> [--apply] [--hold ids] [--why text]'); process.exit(2); }

const batch = JSON.parse(fs.readFileSync(file, 'utf8'));
const cats = new Set(readJSON(P('content/intel/categories.json')).categories.map((c) => c.id));
const store = readJSON(P('content/intel/guides.json'), { guides: [] });
const known = new Set([...buildModel().guides.map((g) => g.id), ...store.guides.map((g) => g.id)]);
const blank = (v) => (v === null || v === undefined ? '' : Array.isArray(v) ? v.join(', ') : String(v));

// "origin" is free text from the scout ("Gamerant (same author...)", "PowerPyx and Red Bull").
// Point it at the first source of the same guide it names, or Rockstar; otherwise leave it alone.
function originOf(s, all) {
  if (!s.origin) return undefined;
  const t = String(s.origin).toLowerCase();
  for (const o of all) if (o !== s && o.publisher && t.includes(String(o.publisher).toLowerCase())) return originKey({ ...o, origin: undefined });
  if (/rockstar/.test(t)) return 'rockstar';
  const k = normPublisher(String(s.origin).split(/[,(]| and /)[0]);
  return k || undefined;
}

const out = [], skipped = [];
for (const g of batch.guides || []) {
  const cat = g.cat || g.category;
  if (!g.id || !cat || !cats.has(cat)) { skipped.push(`${g.id || '?'}: unknown category ${cat}`); continue; }
  if (known.has(g.id)) { skipped.push(`${g.id}: id already on the site`); continue; }
  const sources = (g.sources || []).map((s, _, all) => {
    const unread = s.how && s.how !== 'read';
    return {
      publisher: s.publisher, url: s.url || '', date: s.date || s.read || '',
      title: [s.title, unread ? '(search snippet only, page not opened)' : ''].filter(Boolean).join(' '),
      ...(originOf(s, all) ? { origin: originOf(s, all) } : {}), ...(unread ? { unread: true } : {}),
    };
  });
  const label = String(g.status || '').toLowerCase();
  const official = /official/.test(label) && sources.some(isOfficialSource);
  const disputed = /disputed/.test(label);
  const raw = /patched/.test(label) ? 'Patched' : /^unverified/.test(label) ? 'Unverified' : official ? 'Official' : 'Reported';
  const hold = HOLD.has(g.id);
  out.push({
    id: g.id, cat, also: g.also || [], slug: g.slug || g.id, title: g.title, answer: g.answer, summary: g.summary || '',
    aliases: g.aliases || [], difficulty: blank(g.difficulty), time: blank(g.time), progress: blank(g.progress),
    equipment: blank(g.equipment), character: blank(g.character), platforms: g.platforms || [], version: blank(g.version),
    steps: g.steps || [], mistakes: g.mistakes || [], alternatives: g.alternatives || [], rewards: blank(g.rewards),
    missable: !!g.missable, notes: g.disputes ? [`Sources disagree: ${g.disputes}`] : [], media: [], videos: [],
    sources, rawStatus: raw, officialClaim: official, disputed,
    statusNote: official ? 'Rockstar’s own words, as reported by the outlets below. We do not read Rockstar’s site directly.' : disputed ? 'Sources disagree on part of this. Who says what is under Good to know.' : '',
    lastVerified: g.lastVerified || '', state: hold ? 'review' : 'published',
    ...(hold && WHY ? { reviewNote: WHY } : {}), importedFrom: file.replace(/\\/g, '/').split('/').pop(),
  });
}

console.log(`${out.length} to import (${out.filter((g) => g.state === 'published').length} live, ${out.filter((g) => g.state === 'review').length} held for review); ${skipped.length} skipped`);
for (const s of skipped) console.log(`  skip ${s}`);
for (const g of out) {
  const n = new Set(g.sources.filter((s) => !s.unread).map((s) => originKey(s))).size;
  console.log(`  ${g.state === 'review' ? 'HOLD' : 'live'} ${g.id} [${g.cat}] scout said "${(batch.guides.find((x) => x.id === g.id) || {}).status}", raw ${g.rawStatus}${g.disputed ? ' disputed' : ''}, ${n} independent origin(s)`);
}
if (APPLY) {
  store.guides.push(...out);
  fs.writeFileSync(P('content/intel/guides.json'), `${JSON.stringify(store, null, 2)}\n`);
  console.log('written content/intel/guides.json; now run: node tools/intel/build.mjs');
} else console.log('dry run; add --apply to write');
