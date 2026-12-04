// Local editorial desk. Run: node tools/admin/server.mjs
// Binds only to loopback; the one-time password is printed when the server starts.
import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { P, SITE, readJSON, buildModel } from '../intel/lib.mjs';

const HOST = '127.0.0.1', PORT = Number(process.env.INTEL_ADMIN_PORT || 4500);
const password = crypto.randomBytes(18).toString('base64url');
const sessions = new Set();
const json = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(JSON.stringify(body)); };
const fail = (res, code, message) => json(res, code, { error: message });
const file = (res, path, type) => { res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" }); fs.createReadStream(path).pipe(res); };
const body = async (req, max = 8_500_000) => {
  const chunks = []; let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > max) throw new Error('Request is too large'); chunks.push(chunk); }
  return Buffer.concat(chunks);
};
const parse = async (req) => JSON.parse((await body(req, 1_000_000)).toString('utf8'));
const read = (path, fallback) => readJSON(P(path), fallback);
const atomic = (path, value) => { const target = P(path), temp = `${target}.${process.pid}.tmp`; fs.writeFileSync(temp, JSON.stringify(value, null, 2) + '\n'); fs.renameSync(temp, target); };
const goodId = (id) => typeof id === 'string' && /^[a-z0-9][a-z0-9-]{1,100}$/.test(id);
const auth = (req) => { const cookie = req.headers.cookie?.match(/(?:^|; )intel_admin=([a-f0-9]{64})(?:;|$)/)?.[1]; return !!cookie && sessions.has(cookie); };
const sameOrigin = (req) => { const origin = req.headers.origin; return !origin || origin === `http://${HOST}:${PORT}`; };
const runBuild = (check = true) => {
  const r = spawnSync(process.execPath, [P('tools/intel/build.mjs'), ...(check ? ['--check'] : [])], { encoding: 'utf8', timeout: 60_000 });
  return { ok: r.status === 0, output: `${r.stdout || ''}${r.stderr || ''}`.slice(-8000) };
};
const saveChecked = (path, value) => {
  const old = fs.readFileSync(P(path));
  atomic(path, value);
  const result = runBuild();
  if (!result.ok) { fs.writeFileSync(P(path), old); throw new Error(result.output); }
  return result;
};
const state = () => {
  const model = buildModel();
  const queue = read('data/intel-queue.json', { items: [] });
  const capture = read('data/intel-capture.json', { tasks: [] });
  const pipeline = read('data/intel-pipeline.json', {});
  const logs = fs.existsSync(P('data/intel-log.jsonl')) ? fs.readFileSync(P('data/intel-log.jsonl'), 'utf8').trim().split('\n').slice(-80).map((x) => { try { return JSON.parse(x); } catch { return null; } }).filter(Boolean) : [];
  return {
    guides: model.guides.map((g) => ({ id: g.id, title: g.title, cat: g.cat, status: g.status, state: g.state, confidence: g.confidence, origins: g.origins, url: g.url, lastVerified: g.lastVerified, needsVisual: g.needsVisual, stale: g.stale, problem: g.problem, source: g.source })),
    queue: queue.items.filter((x) => x.state === 'open'), capture: capture.tasks.slice(0, 100), pipeline, logs,
    siteUrl: SITE,
    counts: { guides: model.live.length, verified: model.live.filter((g) => g.index).length, pending: queue.items.filter((x) => x.state === 'open').length, screenshots: capture.tasks.length },
  };
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${HOST}:${PORT}`);
    if (!sameOrigin(req)) return fail(res, 403, 'Wrong origin');
    if (req.method === 'GET' && url.pathname === '/') return file(res, P('tools/admin/dashboard.html'), 'text/html; charset=utf-8');
    if (req.method === 'GET' && url.pathname === '/dashboard.js') return file(res, P('tools/admin/dashboard.js'), 'text/javascript; charset=utf-8');
    if (req.method === 'POST' && url.pathname === '/login') {
      const supplied = String((await parse(req)).password || '');
      const a = Buffer.from(supplied), b = Buffer.from(password);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return fail(res, 401, 'Wrong password');
      const session = crypto.randomBytes(32).toString('hex'); sessions.add(session);
      res.writeHead(204, { 'Set-Cookie': `intel_admin=${session}; HttpOnly; SameSite=Strict; Path=/`, 'Cache-Control': 'no-store' }); return res.end();
    }
    if (!auth(req)) return fail(res, 401, 'Sign in to the local desk');
    if (req.method === 'GET' && url.pathname === '/api/state') return json(res, 200, state());
    if (req.method === 'GET' && url.pathname.startsWith('/api/guide/')) {
      const id = decodeURIComponent(url.pathname.slice('/api/guide/'.length));
      if (!goodId(id)) return fail(res, 400, 'Bad guide id');
      const guides = read('content/intel/guides.json').guides;
      const editorial = guides.find((g) => g.id === id);
      const overrides = read('content/intel/overrides.json').guides;
      const model = buildModel().guides.find((g) => g.id === id);
      return model ? json(res, 200, { editorial, override: overrides[id] || {}, model }) : fail(res, 404, 'Guide not found');
    }
    if (req.method === 'POST' && url.pathname === '/api/queue') {
      const { key, next } = await parse(req);
      if (typeof key !== 'string' || !['done', 'dismissed', 'open'].includes(next)) return fail(res, 400, 'Bad queue update');
      const queue = read('data/intel-queue.json', { items: [] });
      const item = queue.items.find((x) => x.key === key);
      if (!item) return fail(res, 404, 'Queue item not found');
      item.state = next; item.updated = new Date().toISOString(); atomic('data/intel-queue.json', queue);
      // bump the pipeline's savedAt so GitHub Actions starts from this copy, not an older cached one (pipeline.mjs --cache)
      const pl = read('data/intel-pipeline.json', {}); pl.savedAt = item.updated; atomic('data/intel-pipeline.json', pl);
      return json(res, 200, { ok: true });
    }
    if (req.method === 'POST' && url.pathname === '/api/guide') {
      const { id, kind, value } = await parse(req);
      if (!goodId(id) || !value || typeof value !== 'object' || Array.isArray(value) || !['editorial', 'override'].includes(kind)) return fail(res, 400, 'Bad guide update');
      if (!buildModel().guides.some((g) => g.id === id)) return fail(res, 404, 'Guide not found');
      if (kind === 'editorial') {
        if (value.id !== id || !['review', 'published', 'scheduled', 'rejected'].includes(value.state)) return fail(res, 400, 'Invalid editorial guide');
        if (value.state === 'scheduled' && (!value.publishAt || !Number.isFinite(Date.parse(value.publishAt)))) return fail(res, 400, 'Scheduled guides need publishAt');
        const store = read('content/intel/guides.json');
        const index = store.guides.findIndex((g) => g.id === id);
        if (index < 0) return fail(res, 400, 'This is an existing guide; edit an override');
        store.guides[index] = value; return json(res, 200, saveChecked('content/intel/guides.json', store));
      }
      const store = read('content/intel/overrides.json');
      store.guides[id] = value; return json(res, 200, saveChecked('content/intel/overrides.json', store));
    }
    if (req.method === 'POST' && url.pathname === '/api/image') {
      const id = url.searchParams.get('id');
      const rights = url.searchParams.get('rights');
      if (!goodId(id) || rights !== 'owned' || !buildModel().guides.some((g) => g.id === id)) return fail(res, 400, 'Select a guide and confirm your rights to the image');
      const bytes = await body(req, 8_000_000);
      let ext = '';
      if (bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) ext = 'png';
      else if (bytes.subarray(0, 3).equals(Buffer.from([255,216,255]))) ext = 'jpg';
      else if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') ext = 'webp';
      if (!ext) return fail(res, 400, 'Use a PNG, JPEG, or WebP screenshot');
      const name = `${id}-${crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 12)}.${ext}`;
      const dest = P('dist/img/intel', name); fs.mkdirSync(P('dist/img/intel'), { recursive: true });
      const fresh = !fs.existsSync(dest);
      if (fresh) fs.writeFileSync(dest, bytes, { flag: 'wx' });
      const store = read('content/intel/overrides.json');
      const o = store.guides[id] || {}; o.media = [...(o.media || [])];
      if (!o.media.some((m) => m.src === `/img/intel/${name}`)) o.media.push({ src: `/img/intel/${name}`, alt: `Gameplay screenshot for ${id}`, caption: 'Original gameplay screenshot' });
      store.guides[id] = o;
      try { saveChecked('content/intel/overrides.json', store); } catch (e) { if (fresh) fs.rmSync(dest); throw e; }
      return json(res, 200, { ok: true, src: `/img/intel/${name}` });
    }
    if (req.method === 'POST' && url.pathname === '/api/build') return json(res, 200, runBuild(false));
    return fail(res, 404, 'Not found');
  } catch (e) { return fail(res, 400, String(e.message || e)); }
});
server.listen(PORT, HOST, () => console.log(`Leonida Intel desk: http://${HOST}:${PORT}\nOne-time password: ${password}\nThis dashboard is local to this computer.`));
