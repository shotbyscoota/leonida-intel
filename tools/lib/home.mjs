// Build-time copy of the home page's live parts, so the raw HTML (what search engines and no-JS
// visitors read) already shows the desk counters, the patch log and the top story.
// site.js still redraws all three from data/feed.js when the page loads, so nothing goes stale for
// a visitor between deploys. Feed text is untrusted: everything here is escaped plain text.
import fs from 'node:fs';

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const safe = (u) => /^https?:\/\//.test(u || '') ? u : '';
const pad = (n) => String(n).padStart(2, '0');
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const day = (v) => { const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? [+m[1], +m[2], +m[3]] : null; };
export const shortDate = (v) => { const d = day(v); return d ? `${d[2]} ${MON[d[1] - 1]}` : ''; };
export const longDate = (v) => { const d = day(v); return d ? `${d[2]} ${LONG[d[1] - 1]} ${d[0]}` : ''; };

export function readFeed(file) {
  try { const t = fs.readFileSync(file, 'utf8'); return JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1)); } catch { return null; }
}

// Same order site.js uses for the lead story: patch, cheat and glitch news first.
const KEY = /patch|update|fix|hotfix|cheat|glitch|bug|exploit|secret|easter egg|rockstar|ps5|xbox/i;

const between = (html, start, end, inner) => {
  const i = html.indexOf(start); if (i === -1) return html;
  const j = html.indexOf(end, i + start.length); if (j === -1) return html;
  return html.slice(0, i + start.length) + inner + html.slice(j);
};

export function prerenderHome(html, feed, { checked = '' } = {}) {
  let out = html;
  if (feed) {
    const intel = feed.intel || [];
    const count = (st) => intel.filter((i) => i.status === st).length;
    for (const [id, st] of [['n-official', 'Official'], ['n-tested', 'Tested'], ['n-reported', 'Reported'], ['n-leads', 'Unverified']])
      out = out.replace(new RegExp(`(<b id="${id}">)[^<]*(</b>)`), `$1${pad(count(st))}$2`);
    // "Tested" means Scotty ran it himself. At 0 the box stays hidden; site.js shows it again once one exists.
    out = out.replace(/<div id="c-tested"(?: hidden)?>/, `<div id="c-tested"${count('Tested') ? '' : ' hidden'}>`);
    const v = feed.latestPatch?.version;
    if (v) out = out.replace(/(<b id="hero-patch">)[^<]*(<\/b>)/, `$1${esc(v)}$2`).replace(/(<span id="kit-patch">)[^<]*(<\/span>)/, `$1${esc(v)}$2`);
    // patch log
    const rows = (feed.patches || []).map((p) => {
      const when = [shortDate(p.date), p.platforms].filter(Boolean).join(' · ');
      const small = [p.size, p.source && `Source: ${p.source}`].filter(Boolean).join(' · ');
      const st = esc(p.status || 'Reported');
      const lab = safe(p.url) ? `<a class="lab ${st}" href="${esc(p.url)}" target="_blank" rel="noopener">${st}</a>` : `<span class="lab ${st}">${st}</span>`;
      return `<li><div class="v">${esc(p.version || 'Pre-launch')}<small>${esc(when)}</small></div><p>${esc(p.summary || '')}${small ? `<small>${esc(small)}</small>` : ''}</p>${lab}</li>`;
    });
    out = out.replace(/(<ol class="plog" id="plog">)[\s\S]*?(<\/ol>)/, `$1${rows.length ? rows.join('') : '<li><p>No updates logged yet.</p></li>'}$2`);
    // top story
    const news = [...(feed.news || [])].sort((x, y) => (KEY.test(y.title) - KEY.test(x.title)));
    const top = news[0] && safe(news[0].link) ? news[0] : null;
    if (top) {
      out = out.replace(/(<a id="lead-link" href=")[^"]*("[^>]*>)[\s\S]*?(<\/a>)/, `$1${esc(top.link)}$2${esc(top.title)}$3`);
      out = out.replace(/(<p id="lead-body">)[\s\S]*?(<\/p>)/, `$1${esc(`${top.source} · ${shortDate(top.date)}. Picked from Google News; open the outlet for the full story.`)}$2`);
      out = out.replace(/(<article class="lead" id="lead">\s*<span class="stamp">)[^<]*(<\/span>)/, `$1Front page · ${esc(top.source)}$2`);
    }
  }
  if (checked) out = out.replace(/(<span id="facts-checked">)[^<]*(<\/span>)/, `$1${esc(longDate(checked))}$2`);
  return out;
}
