import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { buildModel, readJSON, P } from './intel/lib.mjs';
import { createIndex, search } from '../dist/intel/search.mjs';

test('guide verification never treats an unread Rockstar snippet as official', () => {
  const m = buildModel();
  const gtaPlus = m.guides.find((g) => g.id === 'gta-plus-story-mode-benefits');
  assert.equal(gtaPlus.status, 'disputed');
  assert.equal(gtaPlus.index, false);
  assert.ok(m.live.length > 300);
  assert.ok(m.live.every((g) => g.status !== 'official' || g.sources.some((s) => !s.unread && /rockstar/i.test(`${s.publisher} ${s.url}`))));
});

test('search answers typos and refuses unrelated questions', () => {
  const data = readJSON(P('dist/data/intel-index.json'));
  const index = createIndex(data.docs, data.cats);
  assert.ok(search(index, 'meditaton location').results.length);
  assert.equal(search(index, 'how to bake a sourdough loaf').confident, false);
});

test('local desk requires its one-time password and rejects cross-origin writes', async (t) => {
  const port = 47000 + Math.floor(Math.random() * 10000);
  const child = spawn(process.execPath, [P('tools/admin/server.mjs')], { env: { ...process.env, INTEL_ADMIN_PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => child.kill());
  let output = '';
  const password = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Desk did not start: ${output}`)), 10000);
    child.once('error', reject);
    child.once('exit', (code) => reject(new Error(`Desk exited ${code}: ${output}`)));
    child.stdout.on('data', (chunk) => { output += chunk; const m = output.match(/One-time password: ([A-Za-z0-9_-]+)/); if (m) { clearTimeout(timer); resolve(m[1]); } });
    child.stderr.on('data', (chunk) => { output += chunk; });
  });
  const base = `http://127.0.0.1:${port}`;
  const unauth = await fetch(`${base}/api/state`);
  assert.equal(unauth.status, 401);
  const bad = await fetch(`${base}/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'wrong' }) });
  assert.equal(bad.status, 401);
  const login = await fetch(`${base}/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
  assert.equal(login.status, 204);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const state = await fetch(`${base}/api/state`, { headers: { Cookie: cookie } });
  assert.equal(state.status, 200);
  const data = await state.json();
  assert.ok(data.counts.guides > 300);
  const cross = await fetch(`${base}/api/build`, { method: 'POST', headers: { Cookie: cookie, Origin: 'https://example.com' } });
  assert.equal(cross.status, 403);
  const guide = await fetch(`${base}/api/guide/gta-plus-story-mode-benefits`, { headers: { Cookie: cookie } });
  assert.equal(guide.status, 200);
  assert.equal((await guide.json()).model.status, 'disputed');
});
