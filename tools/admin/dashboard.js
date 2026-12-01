const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const link = (u) => { try { const x = new URL(u); return ['http:', 'https:'].includes(x.protocol) ? x.href : ''; } catch { return ''; } };
let data, selectedGuide = '', selectedTask = '';
const notice = (message, error = false) => { const n = $('#notice'); n.textContent = message; n.className = error ? 'error' : ''; n.hidden = false; setTimeout(() => n.hidden = true, 5500); };
async function api(path, options) { const r = await fetch(path, { credentials: 'same-origin', ...options }); const j = r.status === 204 ? {} : await r.json(); if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`); return j; }
const post = (path, value) => api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) });
async function refresh() {
  data = await api('/api/state');
  $('#login').hidden = true; $('#app').hidden = false;
  $('#stats').innerHTML = Object.entries(data.counts).map(([k,v]) => `<div class="panel stat"><strong>${v}</strong><span>${esc(({guides:'Live guides',verified:'Indexable guides',pending:'Open tasks',screenshots:'Images needed'})[k])}</span></div>`).join('');
  guides(); queue(); visuals(); agents();
  if (selectedGuide) detailGuide(selectedGuide);
  if (selectedTask) detailTask(selectedTask);
}
$('#login-form').addEventListener('submit', async (e) => { e.preventDefault(); try { await post('/login', { password: e.target.elements.namedItem('password').value }); e.target.reset(); await refresh(); } catch (x) { notice(x.message, true); } });
for (const b of document.querySelectorAll('[data-tab]')) b.addEventListener('click', () => { for (const n of document.querySelectorAll('[data-tab]')) n.setAttribute('aria-selected', String(n === b)); for (const v of document.querySelectorAll('.view')) v.hidden = v.id !== b.dataset.tab; });
const badge = (s) => `<span class="badge ${esc(s)}">${esc(s)}</span>`;
function guides() {
  const q = $('#guide-search').value.toLowerCase(), f = $('#guide-filter').value, sort = $('#guide-sort').value;
  let list = data.guides.filter((g) => (!q || `${g.title} ${g.id} ${g.cat}`.toLowerCase().includes(q)) && (f === 'all' || (f === 'review' ? g.state === 'review' : !!g[f])));
  list.sort((a,b) => sort === 'confidence' ? (b.confidence || 0) - (a.confidence || 0) : sort === 'date' ? (b.lastVerified || '').localeCompare(a.lastVerified || '') : a.title.localeCompare(b.title));
  $('#guide-list').innerHTML = `<p class="muted">${list.length} guides</p>` + list.slice(0, 500).map((g) => `<button class="item ${g.id === selectedGuide ? 'active' : ''}" data-guide="${esc(g.id)}"><strong>${esc(g.title)}</strong><br><small>${esc(g.cat)} · ${badge(g.status)} · ${esc(g.state)} · ${g.confidence ?? '?'} confidence</small></button>`).join('');
  for (const b of document.querySelectorAll('[data-guide]')) b.addEventListener('click', () => detailGuide(b.dataset.guide));
}
async function detailGuide(id) {
  selectedGuide = id; guides();
  try {
    const d = await api(`/api/guide/${encodeURIComponent(id)}`), g = d.model;
    const sources = (g.sources || []).map((s) => `<div class="source"><strong>${esc(s.publisher)}</strong> ${s.unread ? badge('unread') : ''}<br>${link(s.url) ? `<a href="${esc(link(s.url))}" target="_blank" rel="noopener noreferrer">${esc(s.title || s.url)}</a>` : esc(s.title || s.url)}</div>`).join('');
    $('#guide-detail').innerHTML = `<h2>${esc(g.title)}</h2><div id="editor-meta"><p>${badge(g.status)} ${badge(g.state)} · ${esc(g.cat)} · ${g.confidence ?? '?'} confidence · ${esc(g.lastVerified || 'No check date')}</p><p>${esc(g.answer)}</p><p><a href="https://gtadropz.netlify.app${esc(g.url)}" target="_blank" rel="noopener noreferrer">Current live URL</a> · ${g.needsVisual ? 'Needs a real screenshot' : 'Has image'}</p>${g.problem ? `<p class="badge disputed">${esc(g.problem)}</p>` : ''}</div><div class="split"><div><h3>Source comparison</h3><p class="muted">${esc((g.origins || []).join(', '))}</p>${sources || '<p>No sources recorded.</p>'}</div><div><h3>${d.editorial ? 'Editorial guide JSON' : 'Guide override JSON'}</h3><p class="muted">Edits are checked against the page builder before saving. Rebuild pages afterward.</p><textarea id="guide-json" spellcheck="false"></textarea><div class="row actions"><button id="save-guide" class="primary">Save checked edit</button>${d.editorial ? `<button id="approve-guide">Publish guide</button><button id="reject-guide" class="warn">Reject guide</button>` : ''}</div><h3>Original gameplay screenshot</h3><label><input id="rights" type="checkbox"> I own this screenshot or have permission to publish it</label><input id="image" type="file" accept="image/png,image/jpeg,image/webp"><button id="upload">Add screenshot</button></div></div>`;
    $('#guide-json').value = JSON.stringify(d.editorial || d.override, null, 2);
    const kind = d.editorial ? 'editorial' : 'override';
    const save = async (value) => { const r = await post('/api/guide', { id, kind, value }); notice(`Saved. ${r.output.split('\n').slice(-2).join(' ')}`); await refresh(); };
    $('#save-guide').onclick = async () => { try { await save(JSON.parse($('#guide-json').value)); } catch (e) { notice(e.message, true); } };
    if (d.editorial) for (const [sel, state] of [['#approve-guide','published'],['#reject-guide','rejected']]) $(sel).onclick = async () => { try { await save({ ...JSON.parse($('#guide-json').value), state }); } catch (e) { notice(e.message, true); } };
    $('#upload').onclick = async () => { const input = $('#image'), f = input.files[0]; if (!f || !$('#rights').checked) return notice('Choose a file and confirm image rights.', true); try { const r = await api(`/api/image?id=${encodeURIComponent(id)}&rights=owned`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: f }); notice(`Added ${r.src}. Rebuild before publishing.`); await refresh(); } catch (e) { notice(e.message, true); } };
  } catch (e) { notice(e.message, true); }
}
for (const s of ['#guide-search','#guide-filter','#guide-sort']) $(s).addEventListener(s === '#guide-search' ? 'input' : 'change', guides);
function queue() {
  const f = $('#queue-filter').value, list = data.queue.filter((x) => f === 'all' || x.type === f);
  $('#queue-list').innerHTML = `<p class="muted">${list.length} open tasks</p>` + list.slice(0, 700).map((x) => `<button class="item ${x.key === selectedTask ? 'active' : ''}" data-task="${esc(x.key)}"><strong>${esc(x.title)}</strong><br><small>${esc(x.type)} · ${esc(x.step || x.why || '')}</small></button>`).join('');
  for (const b of document.querySelectorAll('[data-task]')) b.addEventListener('click', () => detailTask(b.dataset.task));
}
function detailTask(key) {
  selectedTask = key; queue(); const x = data.queue.find((q) => q.key === key); if (!x) return;
  $('#queue-detail').innerHTML = `<h2>${esc(x.title)}</h2><p>${esc(x.why || x.step || '')}</p><p>${badge(x.type)} ${x.confidence ?? ''}</p><div class="row actions"><button data-next="done">Mark done</button><button data-next="dismissed" class="warn">Dismiss</button></div><h3>Evidence and task data</h3><pre id="task-json"></pre>`;
  $('#task-json').textContent = JSON.stringify(x, null, 2);
  for (const b of document.querySelectorAll('[data-next]')) b.onclick = async () => { try { await post('/api/queue', { key, next: b.dataset.next }); selectedTask = ''; await refresh(); notice('Task updated'); } catch (e) { notice(e.message, true); } };
}
$('#queue-filter').addEventListener('change', queue);
function visuals() { $('#visual-list').innerHTML = data.capture.map((x) => `<div class="card"><strong>${esc(x.title)}</strong> · ${badge(x.status)}<p>${esc(x.what)}</p><button data-visual="${esc(x.id)}">Open guide</button></div>`).join(''); for (const b of document.querySelectorAll('[data-visual]')) b.onclick = () => { document.querySelector('[data-tab=guides]').click(); detailGuide(b.dataset.visual); }; }
function agents() { $('#agent-summary').innerHTML = `<p>Last publish: ${esc(data.pipeline.lastPublish || 'none')} · Publish due: ${data.pipeline.intelDue ? 'yes' : 'no'} · QC: ${data.pipeline.qcOk ? 'passed' : 'not passed yet'}</p>`; $('#agent-logs').innerHTML = data.logs.slice().reverse().map((x) => `<div class="card"><strong>${esc(x.agent)}</strong> · ${esc(x.at)} · ${x.ok ? 'OK' : 'FAILED'}<pre>${esc(JSON.stringify(x, null, 2))}</pre></div>`).join(''); }
$('#refresh').onclick = () => refresh().catch((e) => notice(e.message, true));
$('#build').onclick = async () => { try { const r = await post('/api/build', {}); notice(r.output.slice(-300), !r.ok); await refresh(); } catch (e) { notice(e.message, true); } };
refresh().catch((e) => { if (!e.message.includes('Sign in')) notice(e.message, true); });
