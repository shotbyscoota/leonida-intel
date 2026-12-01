// ALL LEONIDA INTEL search. No dependencies; runs in the browser and in node (tests).
// Exact, prefix and typo-tolerant matching, synonyms, question intent, filters,
// and an honest "no reliable answer" when nothing clears the bar.

const STOP = new Set('a an and are as at be by can could do does did for from get getting got gta gta6 vi 6 grand theft auto how i im in is it its me my of on or the this to was what whats when where which who why with you your there their they them than then that these those into over under out up off near not no yes any some all much many way ways best good find found need want go game still work works working actually really please'.split(' '));
const INTENT = { where: 'where', location: 'where', locations: 'where', find: 'where', spawn: 'where', how: 'how', steps: 'how', guide: 'how', why: 'why', cant: 'why', cannot: 'why', wont: 'why', doesnt: 'why', broken: 'why', stuck: 'why', missing: 'why', unlock: 'why' };
const SYN = {
  car: ['vehicle', 'ride', 'whip'], cars: ['vehicle'], vehicle: ['car'], ride: ['car', 'vehicle'], whip: ['car'],
  money: ['cash', 'rich'], cash: ['money'], rich: ['money'], earn: ['money'], farm: ['money', 'grind'],
  gun: ['weapon'], guns: ['weapon'], weapon: ['gun'], rifle: ['weapon'], pistol: ['weapon'],
  cheat: ['code'], code: ['cheat'], codes: ['cheat'],
  fix: ['crash', 'error', 'softlock'], crash: ['fix', 'error'], error: ['crash', 'fix'], freeze: ['crash'], bug: ['glitch'], broken: ['fix'],
  stuck: ['softlock', 'fix'], softlock: ['stuck'],
  safe: ['vault', 'lockbox'], vault: ['safe', 'bank'], lockbox: ['safe'],
  trophy: ['achievement'], achievement: ['trophy'], platinum: ['trophy'],
  collectible: ['collect'], collect: ['collectible'],
  house: ['property', 'safehouse'], property: ['safehouse', 'garage'], apartment: ['safehouse'], buy: ['property'],
  ufo: ['alien'], alien: ['ufo'], bigfoot: ['skunk', 'ape'], sasquatch: ['skunk', 'ape'], cryptid: ['skunk', 'ape'], ghost: ['haunted'],
  heist: ['robbery', 'vault'], robbery: ['heist', 'rob'], rob: ['robbery'],
  glitch: ['exploit', 'bug'], exploit: ['glitch'], dupe: ['duplication'], duplicate: ['duplication'],
  patch: ['update'], update: ['patch'], hotfix: ['patch'],
  rare: ['exotic'], fast: ['quick'], quick: ['fast'], tank: ['rhino'], jet: ['lazer'], plane: ['jet', 'airplane'],
  gtaplus: ['membership'], membership: ['gtaplus'], stamina: ['fit'], fit: ['stamina'], meditate: ['meditation'], meditation: ['meditate'],
  stats: ['ability'], skill: ['ability'], level: ['ability', 'upgrade'],
  save: ['saving'], saving: ['save'], cops: ['police', 'wanted'], police: ['cops', 'wanted'], wanted: ['police'], heat: ['wanted'],
  washed: ['hdr', 'brightness'], faded: ['hdr'], dark: ['hdr', 'brightness'], blurry: ['graphics'], lag: ['fps', 'performance'], stutter: ['fps', 'performance'],
  map: ['location'], secret: ['hidden'], hidden: ['secret'], easter: ['egg'], egg: ['easter'],
};
// one patch, three names (Rockstar's notes, PS5 system number, Xbox build)
const VERSIONS = { '930.087.001': '1.3.0', '1.0.3.0': '1.3.0', '1.003.000': '1.3.0', '1.003': '1.3.0', '1.002.002': '1.2.2', '1.0.2.2': '1.2.2', '1.002': '1.2.2' };
const STATUS_X = { official: 1.15, gameplay: 1.12, corroborated: 1.05, patched: 0.85, unverified: 0.8, disputed: 0.7 };
const STATUS_RANK = { official: 6, gameplay: 5, corroborated: 4, patched: 3, unverified: 2, disputed: 1 };
const F = { t: 5, k: 4, cn: 2, x: 2, r: 1.5, b: 1 };

export function normalize(s) {
  return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/gta\s*\+|gta\s*plus/g, ' gtaplus ').replace(/[’']/g, '').replace(/&/g, ' and ')
    .replace(/\bgta\s*(vi|6)\b/g, ' ').replace(/\s+/g, ' ').trim();
}
export function stem(w) {
  if (w.length <= 3 || /^\d/.test(w) || w.startsWith('v:')) return w;
  if (w.endsWith('ies') && w.length > 4) return w.slice(0, -3) + 'y';
  if (w.endsWith('ing') && w.length > 5) return w.slice(0, -3);
  if (w.endsWith('es') && /(ches|shes|sses|xes)$/.test(w)) return w.slice(0, -2);
  if (w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us')) return w.slice(0, -1);
  return w;
}
export function tokens(s, { keepStop = false } = {}) {
  const raw = normalize(s);
  const out = [];
  const vers = raw.match(/\b\d+(?:\.\d+){1,3}\b/g) || [];
  for (const v of vers) { const k = VERSIONS[v] || v.split('.').map(Number).join('.'); out.push('v:' + k); }
  for (const w of raw.replace(/\b\d+(?:\.\d+){1,3}\b/g, ' ').replace(/[^a-z0-9$ ]+/g, ' ').split(' ')) {
    if (!w) continue;
    if (!keepStop && (STOP.has(w) || w.length < 2)) continue;
    out.push(stem(w));
  }
  return out;
}
export function lev(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]; let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], prev[j - 2] + 1);
      if (cur[j] < best) best = cur[j];
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}
const fuzzMax = (w) => (w.length >= 7 ? 2 : w.length >= 4 ? 1 : 0);

export function createIndex(docs, cats = []) {
  const catName = Object.fromEntries(cats.map((c) => [c.id, `${c.name} ${c.short || ''} ${(c.aliases || []).join(' ')}`]));
  const post = new Map(); // token -> Map(doc -> best field weight)
  const add = (tok, d, w) => { let m = post.get(tok); if (!m) post.set(tok, (m = new Map())); if ((m.get(d) || 0) < w) m.set(d, w); };
  docs.forEach((doc, d) => {
    const fields = { t: doc.t, k: doc.k, cn: [catName[doc.c] || doc.c, ...(doc.al || []).map((c) => catName[c] || '')].join(' '), x: doc.x, r: `${doc.r} ${doc.ar}`, b: doc.b };
    for (const [f, text] of Object.entries(fields)) for (const tok of tokens(text)) add(tok, d, F[f]);
    doc._title = normalize(doc.t);
  });
  const vocab = [...post.keys()];
  const df = new Map(vocab.map((t) => [t, post.get(t).size]));
  return { docs, post, vocab, df, N: docs.length, cats };
}

function candidates(idx, term, { prefix = true, fuzzy = true } = {}) {
  const out = new Map();
  if (idx.post.has(term)) out.set(term, 1);
  if (term.startsWith('v:')) return out;
  if (prefix && term.length >= 3) for (const v of idx.vocab) if (v !== term && v.startsWith(term)) out.set(v, Math.max(out.get(v) || 0, term.length >= 5 ? 0.85 : 0.7));
  const m = fuzzMax(term);
  if (fuzzy && m) for (const v of idx.vocab) { if (out.has(v) || Math.abs(v.length - term.length) > m || v[0] !== term[0] && m < 2) continue; const d = lev(term, v, m); if (d <= m) out.set(v, d === 1 ? 0.6 : 0.45); }
  return out;
}

export function parseQuery(q) {
  const all = tokens(q, { keepStop: true });
  const intents = new Set(all.map((w) => INTENT[w]).filter(Boolean));
  if (/\bcan ?t\b|\bwon ?t\b|\bnot working\b|\bdoesn ?t\b/.test(normalize(q))) intents.add('why');
  const terms = tokens(q).filter((w) => !INTENT[w] || w === 'unlock' || w === 'stuck' || w === 'missing');
  return { terms: [...new Set(terms)], intents };
}

export function search(idx, q, opt = {}) {
  const { cat = '', status = '', platform = '', chapter = '', sort = 'relevance', limit = 50, lastIsPrefix = false } = opt;
  const { terms, intents } = parseQuery(q);
  const res = { query: q, terms, intents: [...intents], results: [], confident: false, didYouMean: '', matched: [] };
  if (!terms.length) return res;
  const scores = new Map(), hits = new Map(), strong = new Map(), matched = new Set();
  terms.forEach((term, ti) => {
    const per = new Map(), exact = new Set();
    const lists = [[term, 1]];
    for (const s of SYN[term] || []) lists.push([stem(s), 0.75]);
    for (const [t, base] of lists) {
      const cand = candidates(idx, t, { fuzzy: base === 1, prefix: true });
      if (lastIsPrefix && ti === terms.length - 1 && base === 1) for (const v of idx.vocab) if (v.startsWith(t)) cand.set(v, Math.max(cand.get(v) || 0, 0.95));
      for (const [tok, f] of cand) {
        const idf = Math.log(1 + idx.N / (idx.df.get(tok) || 1));
        for (const [d, w] of idx.post.get(tok)) { const s = w * f * base * idf; if ((per.get(d) || 0) < s) { per.set(d, s); } if (tok === t && f === 1) exact.add(d); }
        if (f >= 0.6) matched.add(tok);
      }
    }
    for (const [d, s] of per) { scores.set(d, (scores.get(d) || 0) + s); hits.set(d, (hits.get(d) || 0) + 1); if (exact.has(d)) strong.set(d, (strong.get(d) || 0) + 1); }
  });
  const nq = normalize(q).replace(/\b(how|where|why|what|do|does|i|to|the|in|a|an|can|is)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const out = [];
  for (const [d, s0] of scores) {
    const doc = idx.docs[d];
    if (cat && doc.c !== cat && !(doc.al || []).includes(cat)) continue;
    if (status === 'confirmed' ? !/^(official|gameplay|corroborated)$/.test(doc.s) : status && doc.s !== status) continue;
    if (platform && doc.p && !doc.p.toLowerCase().includes(platform.toLowerCase())) continue;
    if (chapter && String(doc.ch) !== String(chapter)) continue;
    const cover = hits.get(d) / terms.length;
    if (cover < (terms.length <= 2 ? 0.5 : 0.6)) continue;
    let s = s0 * (0.5 + cover * 0.5) * (STATUS_X[doc.s] || 1);
    if (nq.length > 3 && doc._title.includes(nq)) s *= 1.6;
    if (intents.has('where') && doc.lo) s *= 1.25;
    if (intents.has('how') && doc.st) s *= 1.15;
    if (intents.has('why') && /troubleshooting|unlockables|cheat-codes/.test(doc.c)) s *= 1.25;
    out.push({ doc, score: s, cover, strong: strong.get(d) || 0 });
  }
  const by = {
    relevance: (a, b) => b.score - a.score,
    covered: (a, b) => b.doc.n - a.doc.n || b.score - a.score,
    newest: (a, b) => String(b.doc.d).localeCompare(String(a.doc.d)) || b.score - a.score,
    verified: (a, b) => STATUS_RANK[b.doc.s] - STATUS_RANK[a.doc.s] || b.score - a.score,
  };
  out.sort(by[sort] || by.relevance);
  res.results = out.slice(0, limit);
  res.matched = [...matched];
  const top = [...out].sort(by.relevance)[0];
  // confident = a real, well-covered match on a guide we can stand behind
  res.confident = !!top && top.cover >= 0.6 && top.strong >= (terms.length > 2 ? 2 : terms.length > 1 ? 1 : 0) && top.score >= 2.2 * Math.min(terms.length, 3) * 0.6;
  if (!out.length || !res.confident) res.didYouMean = didYouMean(idx, terms);
  return res;
}

export function didYouMean(idx, terms) {
  let changed = false;
  const fixed = terms.map((t) => {
    if (idx.post.has(t) || t.startsWith('v:')) return t;
    let best = null, bd = 3;
    for (const v of idx.vocab) { if (Math.abs(v.length - t.length) > 2) continue; const d = lev(t, v, 2); if (d < bd || (d === bd && best && idx.df.get(v) > idx.df.get(best))) { bd = d; best = v; } }
    if (best && bd <= 2) { changed = true; return best; }
    return null;
  });
  // only offer a correction when every unknown word has one
  return changed && !fixed.includes(null) ? fixed.join(' ') : '';
}

export function suggest(idx, q, n = 7, opt = {}) {
  if (!q.trim()) return [];
  return search(idx, q, { ...opt, lastIsPrefix: true, limit: n }).results;
}

export function highlight(text, matched) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  if (!matched?.length) return esc(text);
  const words = matched.filter((m) => !m.startsWith('v:') && m.length > 2).sort((a, b) => b.length - a.length).map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!words.length) return esc(text);
  const re = new RegExp(`\\b(${words.join('|')})[a-z]*`, 'gi');
  return esc(text).replace(re, '<mark>$&</mark>');
}
