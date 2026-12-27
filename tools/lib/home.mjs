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

export function prerenderHome(html, feed, { checked = '', now = new Date() } = {}) {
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
  return withHomeStart(out, now);
}

// The first useful choices on the home page (20 Dec 2026): a short heading, Search guides and Open the
// map, then four starter guides, as plain links in the raw HTML. The block sits under the headline and
// above the patch alerts signup, which stays below it on phones too. The patch log gets a link to the
// glitch tracker. Stable hooks for click counts: data-home-link. The build fills the marked blocks; a
// page without the markers gets them once (after the hero headline, after the patch log, before </head>).
export const HOME_START = {
  heading: 'GTA 6 guides, money routes and the Leonida map',
  sub: 'Find the entrance, check what unlocks next, or see what changed after a patch.',
  first: [['search', '/intel/search/', 'Search guides', 'btn hot'], ['map', '/map', 'Open the map', 'btn']],
  today: [
    ['first-hours', '/intel/beginner-guides/gta6-first-hours-tips/', 'First hours'],
    ['save', '/intel/beginner-guides/save/', 'Save your game'],
    ['early-money', '/intel/money-making/early-money-chapters-1-2/', 'Early money'],
    ['gym', '/intel/properties-businesses/vice-seven-condominiums-gym/', 'Vice Seven gym'],
  ],
  tracker: ['tracker', '/intel/glitches-exploits/gta-6-glitch-tracker/', 'Glitch tracker: reported fixes and open issues by update'],
  todayLabel: 'Starting today?',
  // A seasonal label over the starter guides, shown up to and including `until` (US Eastern days). The
  // build drops it after that date, and a two-line script swaps it back in the browser too, because the
  // guides rebuild only weekly. The starter links themselves never change.
  season: { label: 'New for the holidays? Start here', until: '2026-12-26' },
};
const HOME_START_CSS = `<style>
.home-start{margin:22px 0 0;max-width:560px}
.home-start-h{margin:0;font:700 clamp(18px,1.5vw,22px)/1.25 var(--body);color:var(--bone)}
.home-start-sub{margin:6px 0 0;max-width:46ch;font-size:15px;line-height:1.45;color:var(--bone)}
.home-start-acts{display:flex;flex-wrap:wrap;gap:12px 18px;margin:16px 0 0}
.home-start-today{margin:18px 0 8px;font:700 13px/1.2 var(--body);letter-spacing:.12em;text-transform:uppercase;color:var(--yellow)}
.home-start-list{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:8px}
.home-start-list a{display:inline-flex;align-items:center;min-height:44px;padding:0 14px;border:2px solid var(--bone);background:rgba(11,10,12,.6);color:var(--bone);font:700 14px/1.1 var(--body);text-decoration:none}
.home-start-list a:hover{background:var(--bone);color:var(--ink)}
.home-tracker{margin:20px 0 0;font:700 16px/1.4 var(--body)}
.home-tracker a{color:inherit;text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:4px}
@media (max-width:640px){
  .home-start{order:2;margin:0}
  .home-start-acts{gap:10px 14px}
  .home-start-acts .btn{flex:1 1 auto;justify-content:center;min-height:50px;padding:0 16px}
}
</style>`;

function putBlock(html, name, inner, anchor, after) {
  const start = `<!-- home:${name} -->`, end = `<!-- /home:${name} -->`;
  if (html.includes(start)) return between(html, start, end, inner);
  const m = anchor.exec(html);
  if (!m) return html;
  const at = after ? m.index + m[0].length : m.index;
  return html.slice(0, at) + start + inner + end + html.slice(at);
}

export function withHomeStart(html, now = new Date()) {
  const S = HOME_START;
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(now); // YYYY-MM-DD
  const todayP = S.season && day <= S.season.until
    ? `<p class="home-start-today" id="start-today" data-season-until="${S.season.until}" data-season-after="${esc(S.todayLabel)}">${esc(S.season.label)}</p>
        <script>(function(e){if(e&&new Date()>new Date(e.dataset.seasonUntil+'T23:59:59'))e.textContent=e.dataset.seasonAfter})(document.getElementById('start-today'))</script>`
    : `<p class="home-start-today" id="start-today">${esc(S.todayLabel)}</p>`;
  const first = S.first.map(([k, u, t, cls]) => `<a class="${cls}" href="${u}" data-home-link="${k}">${esc(t)}</a>`).join('');
  const today = S.today.map(([k, u, t]) => `<li><a href="${u}" data-home-link="${k}">${esc(t)}</a></li>`).join('');
  const block = `\n      <div class="home-start in" style="--d:.4s" data-home-start>
        <h2 class="home-start-h" id="start-h">${esc(S.heading)}</h2>
        <p class="home-start-sub">${esc(S.sub)}</p>
        <div class="home-start-acts">${first}</div>
        ${todayP}
        <ul class="home-start-list" aria-labelledby="start-today">${today}</ul>
      </div>\n      `;
  let out = putBlock(html, 'start', block, /<h1 class="poster" id="h1">[\s\S]*?<\/h1>/, true);
  if (!out.includes('<!-- home:start -->')) return html; // not the home page
  // "Open the map" now sits in the block above; the old hero button would be a second copy.
  out = out.replace(/\s*<a class="btn hot" href="\/map">Open the map<\/a>/, '');
  const [tk, tu, tt] = S.tracker;
  out = putBlock(out, 'tracker', `\n    <p class="home-tracker"><a href="${tu}" data-home-link="${tk}">${esc(tt)}</a></p>\n    `, /<ol class="plog" id="plog">[\s\S]*?<\/ol>/, true);
  out = putBlock(out, 'css', HOME_START_CSS, /<\/head>/, false);
  return out;
}
