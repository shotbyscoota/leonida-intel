// Tests for tools/netlify-ignore.sh, the Netlify ignore command (exit 1 = build, exit 0 = skip).
// Production must build only for a commit with [deploy] in its message (once-a-day deploys, see
// .github/workflows/daily-deploy.yml). Deploy previews keep the old rule: build when dist/ or
// netlify.toml changed. Run: node --test tools/test-deploy-gate.mjs (needs git and bash).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const script = join(root, 'tools', 'netlify-ignore.sh');

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'gate-'));
  const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim();
  git('init', '-q');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'test');
  git('config', 'core.autocrlf', 'false');
  const commit = (msg, file, body) => {
    if (file) { mkdirSync(join(dir, dirname(file)), { recursive: true }); writeFileSync(join(dir, file), body); git('add', '-A'); }
    git('commit', '-q', '--allow-empty', '-m', msg);
    return git('rev-parse', 'HEAD');
  };
  return { dir, commit, done: () => rmSync(dir, { recursive: true, force: true }) };
}

function gate(dir, env) {
  const r = spawnSync('bash', [script], { cwd: dir, env: { ...process.env, CONTEXT: '', CACHED_COMMIT_REF: '', COMMIT_REF: '', ...env }, encoding: 'utf8' });
  return r.status === 1 ? 'build' : r.status === 0 ? 'skip' : `error ${r.status}: ${r.stderr}`;
}

test('production skips an ordinary push to main, even one that changes dist/', () => {
  const r = repo();
  try {
    const a = r.commit('first', 'dist/index.html', 'a');
    const b = r.commit('Release 27 Dec noon: 5 new map pins (#100)', 'dist/index.html', 'b');
    assert.equal(gate(r.dir, { CONTEXT: 'production', CACHED_COMMIT_REF: a, COMMIT_REF: b }), 'skip');
    assert.equal(gate(r.dir, { CONTEXT: 'production', CACHED_COMMIT_REF: '', COMMIT_REF: b }), 'skip');
  } finally { r.done(); }
});

test('production builds a commit whose message has [deploy], with or without a cache', () => {
  const r = repo();
  try {
    const a = r.commit('first', 'dist/index.html', 'a');
    const b = r.commit('deploy: daily 2026-12-27T21:00Z [deploy]', 'dist/deploy.txt', 'built-from: x\n');
    assert.equal(gate(r.dir, { CONTEXT: 'production', CACHED_COMMIT_REF: a, COMMIT_REF: b }), 'build');
    assert.equal(gate(r.dir, { CONTEXT: 'production', CACHED_COMMIT_REF: b, COMMIT_REF: b }), 'build');
    const c = r.commit('Fix the map (#101)\n\nUrgent. [deploy]');
    assert.equal(gate(r.dir, { CONTEXT: 'production', CACHED_COMMIT_REF: a, COMMIT_REF: c }), 'build');
  } finally { r.done(); }
});

test('deploy previews keep building when dist/ or netlify.toml changed, and skip otherwise', () => {
  const r = repo();
  try {
    const a = r.commit('first', 'dist/index.html', 'a');
    const b = r.commit('data only', 'data/scan-state.json', '{}');
    const c = r.commit('dist change', 'dist/index.html', 'c');
    const d = r.commit('toml change', 'netlify.toml', '[build]\n');
    assert.equal(gate(r.dir, { CONTEXT: 'deploy-preview', CACHED_COMMIT_REF: a, COMMIT_REF: b }), 'skip');
    assert.equal(gate(r.dir, { CONTEXT: 'deploy-preview', CACHED_COMMIT_REF: b, COMMIT_REF: c }), 'build');
    assert.equal(gate(r.dir, { CONTEXT: 'deploy-preview', CACHED_COMMIT_REF: c, COMMIT_REF: d }), 'build');
    assert.equal(gate(r.dir, { CONTEXT: 'deploy-preview', CACHED_COMMIT_REF: '', COMMIT_REF: d }), 'build');
    assert.equal(gate(r.dir, { CONTEXT: 'deploy-preview', CACHED_COMMIT_REF: d, COMMIT_REF: d }), 'build');
  } finally { r.done(); }
});

test('netlify.toml runs the gate script, and the daily workflow commits [deploy] and checks the live site', () => {
  const toml = readFileSync(join(root, 'netlify.toml'), 'utf8');
  assert.match(toml, /^\s*ignore = "bash tools\/netlify-ignore\.sh"\s*$/m);
  const wf = readFileSync(join(root, '.github/workflows/daily-deploy.yml'), 'utf8');
  assert.match(wf, /cron: "0 21 \* \* \*"/);
  assert.match(wf, /workflow_dispatch:/);
  assert.match(wf, /\[deploy\]"/);
  assert.match(wf, /https:\/\/gtadropz\.com\/deploy\.txt/);
  assert.match(wf, /::error::The live site did not update/);
  assert.doesNotMatch(readFileSync(script, 'utf8'), /\r/, 'the gate script must have LF line endings for bash');
});
