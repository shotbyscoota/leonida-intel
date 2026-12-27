// ALL LEONIDA INTEL: page behaviour. No dependencies. Every page works without this file;
// it adds instant search, saves, ticks, zoom, filters and small comforts.
import { createIndex, search, highlight } from '/intel/search.mjs';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode: fine */ } },
};
const LABEL = { official: 'Official', gameplay: 'Verified', corroborated: 'Corroborated', unverified: 'Unverified', disputed: 'Disputed', patched: 'Patched' };

let toastT;
function toast(msg) {
  const t = $('.toast'); if (!t) return;
  t.textContent = msg; t.hidden = false; clearTimeout(toastT);
  toastT = setTimeout(() => { t.hidden = true; }, 2200);
}

// ---------- index (loaded only when someone searches) ----------
let idxP;
function loadIndex() {
  idxP ||= fetch('/data/intel-index.json').then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then((j) => { const idx = createIndex(j.docs, j.cats); idx.catById = Object.fromEntries(j.cats.map((c) => [c.id, c])); idx.byId = new Map(j.docs.map((d) => [d.i, d])); return idx; });
  return idxP;
}

// ---------- recent searches (this device only) ----------
const RECENT = 'intel:recent';
const addRecent = (q) => { q = q.trim(); if (q.length < 2) return; store.set(RECENT, [q, ...store.get(RECENT, []).filter((x) => x !== q)].slice(0, 8)); };

// ---------- search boxes with autocomplete ----------
function wireBox(form) {
  const input = $('input[name=q]', form), list = $('.sx-ac', form);
  let items = [], sel = -1, t;
  const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); sel = -1; };
  const paint = () => $$('li[role=option]', list).forEach((li, i) => { li.setAttribute('aria-selected', String(i === sel)); if (i === sel) { input.setAttribute('aria-activedescendant', li.id); li.scrollIntoView({ block: 'nearest' }); } });
  const render = (html) => { list.innerHTML = html; list.hidden = !html; input.setAttribute('aria-expanded', String(!!html)); sel = -1; };
  async function update() {
    const q = input.value;
    if (!q.trim()) {
      const rec = store.get(RECENT, []);
      items = rec.map((r) => ({ q: r }));
      render(rec.length ? `<li class="hd" role="presentation">Recent searches <button type="button" data-clear style="float:right;background:none;border:0;color:var(--mute);text-decoration:underline;cursor:pointer;font:inherit">Clear</button></li>${rec.map((r, i) => `<li role="option" id="${input.id}-o${i}"><i style="--c:var(--mute)"></i><span><b>${esc(r)}</b></span></li>`).join('')}` : '');
      return;
    }
    let idx; try { idx = await loadIndex(); } catch { return; }
    if (input.value !== q) return;
    const sr = search(idx, q, { lastIsPrefix: true, limit: 7 }), res = sr.results;
    items = res.map((r) => ({ url: r.doc.u, q }));
    render(res.length ? res.map((r, i) => { const c = idx.catById[r.doc.c] || {}; return `<li role="option" id="${input.id}-o${i}" style="--c:${c.color || 'var(--pink)'}"><i></i><span><b>${highlight(r.doc.t, sr.matched)}</b><small>${esc(c.short || '')} · ${esc(r.doc.x)}</small></span><span class="st sm ${r.doc.s}">${LABEL[r.doc.s]}</span></li>`; }).join('') + `<li role="option" id="${input.id}-oall"><i style="--c:var(--bone)"></i><span><b>See all results for “${esc(q)}”</b></span></li>` : '');
    if (res.length) items.push({ all: true, q });
  }
  const go = (i) => {
    const it = items[i]; if (!it) return;
    if (it.url) { addRecent(input.value); location.href = it.url; return; }
    input.value = it.q; form.requestSubmit ? form.requestSubmit() : form.submit();
  };
  input.addEventListener('focus', () => { loadIndex().catch(() => {}); update(); });
  input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(update, 60); });
  input.addEventListener('keydown', (e) => {
    const n = $$('li[role=option]', list).length;
    if (e.key === 'ArrowDown' && n) { e.preventDefault(); if (list.hidden) update(); sel = (sel + 1) % n; paint(); }
    else if (e.key === 'ArrowUp' && n) { e.preventDefault(); sel = (sel - 1 + n) % n; paint(); }
    else if (e.key === 'Enter' && sel >= 0) { e.preventDefault(); go(sel); }
    else if (e.key === 'Escape') { if (!list.hidden) { e.preventDefault(); close(); } }
  });
  list.addEventListener('mousedown', (e) => e.preventDefault()); // keep focus in the box
  list.addEventListener('click', (e) => {
    if (e.target.closest('[data-clear]')) { store.set(RECENT, []); update(); input.focus(); return; }
    const li = e.target.closest('li[role=option]'); if (li) go($$('li[role=option]', list).indexOf(li));
  });
  input.addEventListener('blur', () => setTimeout(close, 120));
  form.addEventListener('submit', (e) => {
    addRecent(input.value);
    if (location.pathname === '/intel/search/') { e.preventDefault(); close(); runPage(true); }
  });
  // a gentle rotating placeholder on the big boxes
  if (!RM && /Try/.test(input.placeholder)) {
    const tips = ['Try “money glitch”', 'Try “where is the tank”', 'Try “bank vault”', 'Try “930.087.001”', 'Try “mission won’t start”', 'Try “skunk ape”'];
    let k = 0;
    setInterval(() => { if (document.activeElement !== input && !input.value) input.placeholder = tips[(k = (k + 1) % tips.length)]; }, 3200);
  }
}
$$('form[data-sx]').forEach(wireBox);
$$('[data-q]').forEach((b) => b.addEventListener('click', () => { location.href = `/intel/search/?q=${encodeURIComponent(b.dataset.q)}`; }));

// ---------- result cards (same markup as the build) ----------
const saved = () => store.get('intel:saved', []);
const done = () => store.get('intel:done', []);
// Same function as tools/intel/where.mjs (the test checks they match): no "Tequesta, Vice City, Vice City".
function whereText(area, region) {
  area = String(area || '').trim(); region = String(region || '').trim();
  const key = (s) => s.toLowerCase().replace(/\s+/g, ' ');
  const names = (text, name) => new RegExp(`(^|[^a-z0-9])${key(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`).test(key(text));
  // "Downtown Vice City, Vice City (Vice-Dale County)": a part the part before it already names is dropped, its brackets kept
  const parts = [];
  let depth = 0, cur = '';
  for (const ch of area) {
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    if (ch === ',' && !depth) { parts.push(cur.trim()); cur = ''; } else cur += ch;
  }
  parts.push(cur.trim());
  const kept = [];
  for (const p of parts.filter(Boolean)) {
    const core = p.replace(/\s*\([^)]*\)\s*$/, '');
    const prev = kept[kept.length - 1];
    if (prev && core && names(prev, core)) { const tail = p.slice(core.length).trim(); if (tail) kept[kept.length - 1] = `${prev} ${tail}`; continue; }
    kept.push(p);
  }
  const place = kept.join(', ');
  if (!place || !region) return place || region;
  return names(place, region) ? place : `${place}, ${region}`;
}
function cardHtml(d, idx, matched = []) {
  const c = idx.catById[d.c] || {};
  const where = whereText(d.ar, d.r);
  const on = saved().includes(d.i);
  return `<li class="card glass${done().includes(d.i) ? ' done' : ''}" style="--c:${c.color}" data-id="${esc(d.i)}" data-st="${d.s}">
  <div class="tp"><span>${esc(c.short || '')}</span><span><span class="st sm ${d.s}">${LABEL[d.s]}</span> <button class="bm" type="button" data-bm="${esc(d.i)}" aria-pressed="${on}" aria-label="Save ${esc(d.t)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12v18l-6-4-6 4z"/></svg></button></span></div>
  <h3><a href="${d.u}">${highlight(d.t, matched)}</a></h3>
  <p>${highlight(d.x, matched)}</p>
  <div class="ft">${where ? `<span>${esc(where)}</span>` : ''}${d.d ? `<span>Checked ${esc(d.d)}</span>` : ''}<span>${d.n} independent ${d.n === 1 ? 'source' : 'sources'}</span></div>
</li>`;
}

// ---------- search page ----------
const MISS = 'intel:miss';
function logMiss(q, filters) {
  // only the words typed, at most 5 per visit, never twice
  let sent; try { sent = JSON.parse(sessionStorage.getItem(MISS) || '[]'); } catch { sent = []; }
  const key = q.toLowerCase().trim();
  if (key.length < 3 || sent.length >= 5 || sent.includes(key)) return;
  sent.push(key); try { sessionStorage.setItem(MISS, JSON.stringify(sent)); } catch { /* fine */ }
  const body = new URLSearchParams({ 'form-name': 'intel-miss', q: key.slice(0, 120), filters });
  fetch('/', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body }).catch(() => {});
}
let missT;
async function runPage(push = false) {
  const results = $('#results'); if (!results) return;
  const input = $('#sq'), meta = $('#res-meta'), noans = $('#noans'), dym = $('#dym');
  const f = Object.fromEntries($$('[data-f]').map((s) => [s.dataset.f, s.value]));
  const q = input.value.trim();
  const url = new URL(location.href);
  url.search = new URLSearchParams(Object.entries({ q, ...f }).filter(([k, v]) => v && !(k === 'sort' && v === 'relevance'))).toString();
  history[push ? 'pushState' : 'replaceState'](null, '', url);
  document.title = q ? `${q}: search | GTADROPZ` : 'Search GTA 6 guides | GTADROPZ';
  if (!q) { results.innerHTML = ''; noans.hidden = true; meta.textContent = 'Type a question or a name.'; return; }
  results.innerHTML = '<li class="sk glass"></li><li class="sk glass"></li><li class="sk glass"></li>';
  let idx; try { idx = await loadIndex(); } catch { meta.textContent = 'Search could not load. Check your connection and try again.'; results.innerHTML = ''; return; }
  const t0 = performance.now();
  const res = search(idx, q, { ...f, limit: 60 });
  const ms = Math.max(1, Math.round(performance.now() - t0));
  const strong = res.confident;
  noans.hidden = strong && res.results.length > 0;
  meta.textContent = res.results.length ? `${res.results.length} ${res.results.length === 1 ? 'guide' : 'guides'}${strong ? '' : ' that only partly match'} · ${ms} ms` : `No guides match “${q}”.`;
  dym.hidden = !res.didYouMean;
  if (res.didYouMean) dym.innerHTML = `Did you mean <button type="button" class="btn sm ghost" data-dym>${esc(res.didYouMean)}</button>?`;
  results.innerHTML = res.results.map((r) => cardHtml(r.doc, idx, res.matched)).join('');
  syncPressed();
  clearTimeout(missT);
  if (!strong) missT = setTimeout(() => logMiss(q, Object.entries(f).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join('&')), 1500);
}
if ($('#results')) {
  const p = new URLSearchParams(location.search);
  $('#sq').value = p.get('q') || '';
  for (const s of $$('[data-f]')) { const v = p.get(s.dataset.f); if (v && [...s.options].some((o) => o.value === v)) s.value = v; }
  $$('[data-f]').forEach((s) => s.addEventListener('change', () => runPage()));
  let t; $('#sq').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => runPage(), 180); });
  $('#noans').addEventListener('click', (e) => { const b = e.target.closest('[data-dym]'); if (b) { $('#sq').value = b.textContent; runPage(true); } });
  addEventListener('popstate', () => { $('#sq').value = new URLSearchParams(location.search).get('q') || ''; runPage(); });
  if ($('#sq').value) addRecent($('#sq').value);
  runPage();
}

// ---------- saves, done, step ticks ----------
function syncPressed() {
  const s = saved(), d = done();
  $$('[data-bm]').forEach((b) => b.setAttribute('aria-pressed', String(s.includes(b.dataset.bm))));
  $$('[data-done]').forEach((b) => { const on = d.includes(b.dataset.done); b.setAttribute('aria-pressed', String(on)); b.textContent = on ? 'Done ✓' : 'Mark done'; });
  $$('.card[data-id]').forEach((c) => c.classList.toggle('done', d.includes(c.dataset.id)));
}
const toggleIn = (key, id) => { const l = store.get(key, []); const on = !l.includes(id); store.set(key, on ? [...l, id] : l.filter((x) => x !== id)); return on; };
document.addEventListener('click', (e) => {
  const bm = e.target.closest('[data-bm]');
  if (bm) { e.preventDefault(); const on = toggleIn('intel:saved', bm.dataset.bm); syncPressed(); toast(on ? 'Saved on this device' : 'Removed from saved'); if (!on && bm.closest('[data-saved]')) bm.closest('.card').remove(); return; }
  const dn = e.target.closest('[data-done]');
  if (dn) { const on = toggleIn('intel:done', dn.dataset.done); syncPressed(); toast(on ? 'Marked done' : 'Marked not done'); return; }
  if (e.target.closest('[data-copy]')) {
    const u = location.href.split('#')[0];
    (navigator.clipboard?.writeText(u) || Promise.reject()).then(() => toast('Link copied'), () => { prompt('Copy this link', u); });
  }
});
syncPressed();
for (const ol of $$('[data-steps]')) {
  const key = `intel:steps:${ol.dataset.steps}`;
  const on = new Set(store.get(key, []));
  $$(':scope > li', ol).forEach((li, i) => {
    const b = $('.tick', li);
    const set = (v) => { li.classList.toggle('on', v); b.setAttribute('aria-pressed', String(v)); };
    set(on.has(i));
    b.addEventListener('click', () => { on.has(i) ? on.delete(i) : on.add(i); set(on.has(i)); store.set(key, [...on]); });
  });
}

// saved list on the hub
const savedHost = $('[data-saved]');
if (savedHost && saved().length) {
  loadIndex().then((idx) => {
    const docs = saved().map((id) => idx.byId.get(id)).filter(Boolean);
    if (!docs.length) return;
    savedHost.innerHTML = docs.map((d) => cardHtml(d, idx)).join('');
    $('#saved').hidden = false; syncPressed();
  }).catch(() => {});
}

// ---------- spoilers ----------
$$('[data-spoil]').forEach((b) => b.addEventListener('click', () => {
  const a = b.closest('article'); const hide = a.classList.toggle('spoil');
  b.setAttribute('aria-pressed', String(!hide)); b.textContent = hide ? 'Show spoilers' : 'Hide spoilers';
}));

// ---------- lightbox with zoom and pan ----------
function lightbox(src, alt, from) {
  const lb = document.createElement('div');
  lb.className = 'lb'; lb.setAttribute('role', 'dialog'); lb.setAttribute('aria-modal', 'true'); lb.setAttribute('aria-label', alt || 'Screenshot');
  lb.innerHTML = `<button class="btn sm x" type="button">Close</button><div class="stage"><img src="${esc(src)}" alt="${esc(alt)}"></div><div class="zm"><button class="btn sm" type="button" data-z="-1" aria-label="Zoom out">−</button><button class="btn sm" type="button" data-z="0">Fit</button><button class="btn sm" type="button" data-z="1" aria-label="Zoom in">+</button></div>`;
  document.body.append(lb); document.body.style.overflow = 'hidden';
  const img = $('img', lb); let z = 1, x = 0, y = 0, drag = null;
  const apply = () => { img.style.transform = `translate(${x}px,${y}px) scale(${z})`; img.style.cursor = z > 1 ? 'grab' : 'zoom-in'; };
  const zoom = (k, cx = img.clientWidth / 2, cy = img.clientHeight / 2) => { const nz = k === 0 ? 1 : Math.min(5, Math.max(1, z * (k > 0 ? 1.5 : 1 / 1.5))); if (nz === 1) { x = 0; y = 0; } else { x = cx - (cx - x) * nz / z; y = cy - (cy - y) * nz / z; } z = nz; apply(); };
  const close = () => { lb.remove(); document.body.style.overflow = ''; removeEventListener('keydown', key); from?.focus(); };
  const key = (e) => { if (e.key === 'Escape') close(); else if (e.key === '+' || e.key === '=') zoom(1); else if (e.key === '-') zoom(-1); else if (e.key === 'Tab') { const f = $$('button', lb); const i = f.indexOf(document.activeElement); if (e.shiftKey && i <= 0) { e.preventDefault(); f.at(-1).focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); } } };
  addEventListener('keydown', key);
  $('.x', lb).addEventListener('click', close); $('.x', lb).focus();
  lb.addEventListener('click', (e) => { const b = e.target.closest('[data-z]'); if (b) zoom(+b.dataset.z); else if (e.target === lb) close(); });
  img.addEventListener('click', (e) => { if (z === 1) { const r = img.getBoundingClientRect(); zoom(1, e.clientX - r.left, e.clientY - r.top); } });
  lb.addEventListener('wheel', (e) => { e.preventDefault(); const r = img.getBoundingClientRect(); zoom(e.deltaY < 0 ? 1 : -1, e.clientX - r.left + x, e.clientY - r.top + y); }, { passive: false });
  img.addEventListener('pointerdown', (e) => { if (z === 1) return; drag = { px: e.clientX, py: e.clientY, x, y }; img.setPointerCapture(e.pointerId); img.style.cursor = 'grabbing'; });
  img.addEventListener('pointermove', (e) => { if (!drag) return; x = drag.x + e.clientX - drag.px; y = drag.y + e.clientY - drag.py; apply(); });
  img.addEventListener('pointerup', () => { drag = null; apply(); });
  img.draggable = false; apply();
}
$$('.shot button[data-full]').forEach((b) => b.addEventListener('click', () => lightbox(b.dataset.full, $('img', b)?.alt || '', b)));

// ---------- before/after slider ----------
$$('.cmp input[type=range]').forEach((r) => r.addEventListener('input', () => r.closest('.cmp').style.setProperty('--x', `${r.value}%`)));

// ---------- videos load only when asked (no YouTube request before the click) ----------
$$('.vid button[data-yt]').forEach((b) => b.addEventListener('click', () => {
  const f = document.createElement('iframe');
  f.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(b.dataset.yt)}?autoplay=1&rel=0`;
  f.title = b.textContent.replace(/^▶\s*/, '').trim(); f.allow = 'autoplay; encrypted-media; picture-in-picture'; f.allowFullscreen = true;
  b.replaceWith(f);
}));

// ---------- table of contents follows the reader ----------
const tocLinks = $$('.toc a');
if (tocLinks.length && 'IntersectionObserver' in window) {
  const map = new Map(tocLinks.map((a) => [a.hash.slice(1), a]));
  const io = new IntersectionObserver((es) => {
    for (const e of es) if (e.isIntersecting) { tocLinks.forEach((a) => a.removeAttribute('aria-current')); map.get(e.target.id)?.setAttribute('aria-current', 'true'); }
  }, { rootMargin: '-20% 0px -70% 0px' });
  $$('.g-main section[id]').forEach((s) => io.observe(s));
}

// ---------- category filters ----------
const cf = $('[data-catfilter]');
if (cf) {
  const chips = $$('[data-f]', cf), text = $('[data-text-filter]', cf), count = $('[data-count]', cf);
  const cards = $$('.card[data-st]');
  const apply = () => {
    const on = chips.filter((c) => c.getAttribute('aria-pressed') === 'true').map((c) => c.dataset.f);
    const q = text.value.trim().toLowerCase();
    let n = 0;
    for (const c of cards) { const show = (!on.length || on.includes(c.dataset.st)) && (!q || c.dataset.t.includes(q)); c.hidden = !show; if (show) n++; }
    $$('.unconf').forEach((u) => { u.hidden = !$$('.card:not([hidden])', u).length; });
    count.textContent = on.length || q ? `Showing ${n} of ${cards.length}` : '';
  };
  chips.forEach((c) => c.addEventListener('click', () => { c.setAttribute('aria-pressed', String(c.getAttribute('aria-pressed') !== 'true')); apply(); }));
  let t; text.addEventListener('input', () => { clearTimeout(t); t = setTimeout(apply, 80); });
}

// ---------- submit form: fill in what the button already knows ----------
const sub = $('form[data-submit]');
if (sub) {
  const p = new URLSearchParams(location.search);
  if (p.get('kind') && [...sub.kind.options].some((o) => o.value === p.get('kind'))) sub.kind.value = p.get('kind');
  if (p.get('guide')) sub.guide.value = `${location.origin}/intel/ (guide: ${p.get('guide').slice(0, 80)})`;
  sub.addEventListener('submit', () => { sub.evidence.value = sub.evidence.value.split(/\s+/).filter((l) => /^https?:\/\//i.test(l)).join('\n'); });
}

// ---------- shared found list (same localStorage key as the map) ----------
function wireFound(F) {
  const sets = () => window.LEONIDA_FOUND_SETS?.cats || {};
  const idsOf = (cat) => {
    const v = sets()[cat];
    return Array.isArray(v) ? v : (v?.ids || []);
  };
  const knownIds = () => new Set(Object.values(sets()).flatMap((c) => Array.isArray(c) ? c : (c?.ids || [])));
  function read() {
    try { return F.parseFound(localStorage.getItem(F.KEY)); } catch { return []; }
  }
  function paint(ids) {
    const on = new Set(ids);
    for (const b of $$('[data-found-toggle]')) {
      const id = b.getAttribute('data-found-toggle');
      const pressed = on.has(id);
      b.setAttribute('aria-pressed', String(pressed));
      const label = pressed ? 'Found' : 'Mark found';
      b.textContent = label;
      const name = b.getAttribute('data-found-name');
      if (name) b.setAttribute('aria-label', `${label}: ${name}`);
    }
    for (const el of $$('[data-found-count]')) {
      const cat = el.getAttribute('data-found-cat');
      const list = idsOf(cat);
      const num = el.querySelector('[data-found-n]');
      if (!list || !num) continue;
      num.textContent = String(F.countIn(on, list));
    }
  }
  const paintNow = () => paint(read());
  paintNow();
  // The category list is a classic script. If it has not run yet, paint again when it does.
  if (!window.LEONIDA_FOUND_SETS) {
    const s = document.querySelector('script[src="/data/found-sets.js"]');
    s?.addEventListener('load', paintNow, { once: true });
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-found-toggle]');
    if (!b) return;
    e.preventDefault();
    e.stopPropagation();
    const id = b.getAttribute('data-found-toggle');
    if (!id || !F.PLACE_ID.test(id)) return;
    const known = knownIds();
    if (known.size && !known.has(id)) return;
    let next;
    try { next = F.writeFound(localStorage, F.toggleId(read(), id)); }
    catch { return; }
    paint(next);
    toast(next.includes(id) ? 'Marked found on this device' : 'Removed from found');
  }, true);
  addEventListener('storage', (e) => {
    const next = F.foundFromStorageEvent(e.key, e.newValue);
    if (next !== null) paint(next);
  });
}
if ($$('[data-found-toggle], [data-found-count]').length) {
  import('/found.mjs').then((F) => wireFound(F)).catch(() => {});
}

// ---------- glow that follows the pointer, and calm reveals ----------
$$('.cat').forEach((el) => el.addEventListener('pointermove', (e) => { const r = el.getBoundingClientRect(); el.style.setProperty('--mx', `${((e.clientX - r.left) / r.width) * 100}%`); el.style.setProperty('--my', `${((e.clientY - r.top) / r.height) * 100}%`); }));
const rv = $$('.rv');
if (RM || !('IntersectionObserver' in window)) rv.forEach((el) => el.classList.add('in'));
else {
  const io = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }, { rootMargin: '0px 0px -8% 0px' });
  rv.forEach((el) => io.observe(el));
}

// Phone stuck row: the next chip hangs off the right edge on purpose. Keyboard
// focus moves that chip clear of the fade. Instant, never animated. A tap does
// not set the flag, so the row stays put under the finger.
{
  const row = $('.stuck .chips');
  if (row) {
    let fromKeys = false;
    addEventListener('keydown', (e) => { if (e.key === 'Tab') fromKeys = true; });
    addEventListener('pointerdown', () => { fromKeys = false; }, true);
    row.addEventListener('focusin', (e) => {
      const chip = e.target.closest('.chip');
      if (!fromKeys || !chip || row.scrollWidth <= row.clientWidth + 1) return;
      const edge = 44;
      const box = row.getBoundingClientRect();
      const r = chip.getBoundingClientRect();
      if (r.left < box.left + 1 || r.right > box.right - edge) chip.scrollIntoView({ inline: 'start', block: 'nearest', behavior: 'auto' });
    });
  }
}
