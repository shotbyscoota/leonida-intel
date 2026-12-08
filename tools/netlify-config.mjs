// Reads the [[headers]] and [[redirects]] blocks in netlify.toml so dist/_headers and dist/_redirects
// can carry the same rules. Netlify only reads netlify.toml from the repo root; a deploy that uploads
// the dist/ folder alone never sees it. The files inside dist/ are read either way.
// This handles the plain subset the repo uses: "key = "value"" lines, one block per rule.
import fs from 'node:fs';

export function readNetlifyToml(file) {
  const text = fs.readFileSync(file, 'utf8');
  const headers = [];
  const redirects = [];
  let cur = null;
  let kind = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, '').trim();
    if (!line || line.startsWith('#')) continue;
    const sec = line.match(/^\[\[(\w+)\]\]$/);
    if (sec) { kind = sec[1]; cur = { values: [] }; if (kind === 'headers') headers.push(cur); else if (kind === 'redirects') redirects.push(cur); else cur = null; continue; }
    if (/^\[headers\.values\]$/.test(line)) continue; // sub-table of the current [[headers]] block
    if (/^\[/.test(line)) { cur = null; kind = null; continue; }
    const kv = line.match(/^([\w-]+)\s*=\s*(?:"([^"]*)"|(true|false|\d+))$/);
    if (!kv || !cur) continue;
    const key = kv[1];
    const val = kv[2] !== undefined ? kv[2] : kv[3];
    if (kind === 'headers') {
      if (key === 'for') cur.for = val;
      else if (key !== 'values') cur.values.push([key, val]);
    } else if (kind === 'redirects') {
      cur[key] = val;
    }
  }
  return { headers, redirects };
}

export function headersFile({ headers }) {
  const out = ['# Made by tools/intel/build.mjs from netlify.toml. Do not edit by hand: change netlify.toml and rebuild.'];
  for (const h of headers) {
    out.push(h.for);
    for (const [k, v] of h.values) out.push(`  ${k}: ${v}`);
  }
  return out.join('\n') + '\n';
}

// Netlify's _redirects: "from  to  status[!]"  ("!" = forced, used when a file exists at the path).
export function redirectLines({ redirects }) {
  return redirects.map((r) => `${r.from}  ${r.to}  ${r.status || '301'}${r.force === 'true' ? '!' : ''}`);
}
