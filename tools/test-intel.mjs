// Tests for ALL LEONIDA INTEL (/intel): verification rules, search, the batch importer, the agent pipeline
// and the local desk (tools/admin/server.mjs). No network. Run from the site folder:
//   node --test tools/test-intel.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { verify, countOrigins, originKey, buildModel, contentScore, readJSON, P, SITE, loadSources, seoDescProblem, metaDesc, sentences } from './intel/lib.mjs';
import { createIndex, search, lev } from '../dist/intel/search.mjs';

const node = (...a) => spawnSync(process.execPath, a, { cwd: P(), encoding: 'utf8', timeout: 120000 });

test('a status comes from the evidence, not from the label', () => {
  assert.equal(verify({ raw: 'Reported', origins: ['ign', 'vgc'] }).status, 'corroborated');
  assert.equal(verify({ raw: 'Reported', origins: ['ign'] }).status, 'unverified');
  assert.equal(verify({ raw: 'Official', origins: [] }).status, 'official');
  assert.equal(verify({ raw: 'Reported', origins: ['ign', 'vgc'], disputed: true }).status, 'disputed');
  assert.equal(verify({ raw: 'Patched', origins: ['ign', 'vgc'] }).status, 'patched');
  assert.equal(verify({ raw: 'Tested', origins: [] }).status, 'gameplay', 'only the owner’s own test makes Gameplay verified');
});

test('copies and unread snippets are not independent confirmation', () => {
  const two = [{ publisher: 'IGN', url: 'https://www.ign.com/a' }, { publisher: 'VGC', url: 'https://www.videogameschronicle.com/b' }];
  assert.equal(countOrigins(two).length, 2);
  // a search snippet nobody opened never counts
  assert.equal(countOrigins([two[0], { ...two[1], unread: true }]).length, 1);
  // a site that credits IGN counts as IGN, not as a second origin
  const copy = { publisher: 'Some Blog', url: 'https://blog.example/c', origin: originKey(two[0]) };
  assert.equal(countOrigins([two[0], copy]).length, 1);
  // the same outlet twice is one origin
  assert.equal(countOrigins([two[0], { ...two[0], url: 'https://www.ign.com/other' }]).length, 1);
});

test('the live model holds together', () => {
  const m = buildModel();
  const live = m.guides.filter((g) => g.state === 'published');
  assert.ok(live.length >= 300, `about 340 live guides, got ${live.length}`);
  assert.equal(new Set(m.guides.map((g) => g.url)).size, m.guides.length, 'every guide has its own URL');
  for (const g of live) {
    assert.ok(g.sources.length || g.tested || g.kind === 'desk', `${g.id} has a source or the owner's test`);
    if (g.index) assert.ok(contentScore(g) >= 3, `${g.id} is indexed only with a real page`);
    if (g.index) assert.ok(!['unverified', 'disputed'].includes(g.status), `${g.id}: unverified and disputed pages stay out of search engines`);
  }
  // editorial guides that a person held stay off the site
  const held = m.guides.filter((g) => g.state === 'review');
  for (const g of held) assert.ok(!live.includes(g));
});

test('watch photos sit on their own pages, and the catalog is a thumbnail grid', () => {
  const hub = fs.readFileSync(P('dist/intel/collectibles/gta-6-luxury-watches-all-locations/index.html'), 'utf8');
  assert.match(hub, /class="shot-grid"/);
  assert.doesNotMatch(hub, /<div class="shots">/);
  const thumbs = [...hub.matchAll(/src="(\/img\/intel\/watches\/[^"]+)"/g)].map((m) => m[1]);
  assert.equal(thumbs.length, 31);
  assert.equal(new Set(thumbs).size, 31);
  const pageLinks = [...hub.matchAll(/href="(\/intel\/collectibles\/watch-[a-z0-9-]+\/)"/g)].map((m) => m[1]);
  assert.ok(new Set(pageLinks).size >= 39, 'every watch row still links to its own page');
  assert.match(hub, /Each linked photo opens that watch on its own page/);
  assert.equal([...hub.matchAll(/loading="lazy"/g)].length, 31);
  for (const file of [
    'jason-crowex-ambassador-sprunk-white-gold-green.webp',
    'lucia-novak-laurent-haute-grandeur-platinum-lacquered-red.webp',
    'lucia-crowex-ambassador-breakfast-platinum-icy-blue.webp',
    'lucia-crowex-octane-plutus-platinum-icy-blue.webp',
    'lucia-novak-laurent-alcazar-steel-opaline-salmon.webp',
    'lucia-novak-laurent-argonaut-platinum-diamond.webp',
  ]) assert.ok(thumbs.includes(`/img/intel/watches/${file}`), file);

  const overrides = readJSON(P('content/intel/overrides.json')).guides;
  const matched = Object.entries(overrides).filter(([id, o]) => id.startsWith('watch-') && o.media?.[0]?.src);
  assert.equal(matched.length, 27);
  for (const [id, o] of matched) {
    const html = fs.readFileSync(P(`dist/intel/collectibles/${id}/index.html`), 'utf8');
    const src = o.media[0].src;
    assert.ok(html.includes(`src="${src}"`), `${id} shows its photo`);
    if (o.media.length === 1) assert.match(html, /class="shots beside"/, `${id} photo sits with the location`);
    else {
      assert.match(html, /class="shots"/, `${id} photos stay in the pictures block`);
      assert.doesNotMatch(html, /class="shots beside"/, `${id} extra shots are not the single beside photo`);
      const first = html.indexOf(`src="${src}"`);
      for (const extra of o.media.slice(1)) assert.ok(html.indexOf(`src="${extra.src}"`) > first, `${id} keeps the wardrobe photo first`);
    }
    const pic = html.indexOf('id="pictures"');
    const facts = html.indexOf('id="facts"');
    assert.ok(pic > 0 && pic < facts, `${id} photo is above the location facts`);
    assert.equal(html.includes('emerald-pave'), false, id);
    const hrefAt = hub.indexOf(`href="/intel/collectibles/${id}/"`);
    const imgAt = hub.indexOf(src, hrefAt);
    assert.ok(hrefAt >= 0 && imgAt > hrefAt && imgAt - hrefAt < 600, `${id} thumbnail links to its page`);
  }
  const cove = fs.readFileSync(P('dist/intel/collectibles/watch-capri-coconut-cove-tv-stand/index.html'), 'utf8');
  assert.match(cove, /jason-crowex-ambassador-platinum-diamond\.webp/);
  assert.doesNotMatch(cove, /emerald-pave/);
  assert.match(hub, /lucia-bg-ark-royal-ashore-white-gold-emerald-pave\.webp/);
  assert.doesNotMatch(hub, /href="[^"]*emerald-pave/);
});

test('pin labels match the map, and the phone-call steps stay at the top', () => {
  const exact = fs.readFileSync(P('dist/intel/rare-vehicles/bravado-banshee-capri/index.html'), 'utf8');
  assert.match(exact, /Pin accuracy<\/dt><dd>Exact spot/);
  assert.match(exact, /<small>Exact spot<\/small>/);
  assert.doesNotMatch(exact, /Approximate area/);
  assert.doesNotMatch(exact, /class="st gameplay"/);
  assert.doesNotMatch(exact, /Sources disagree/);
  assert.match(exact, /href="\/intel\/rare-vehicles\/sunrise-premium-autos-banshee\/"/);
  assert.match(exact, /3 AM/);
  const rough = fs.readFileSync(P('dist/intel/rare-vehicles/sunrise-premium-autos-banshee/index.html'), 'utf8');
  assert.match(rough, /Pin accuracy<\/dt><dd>Approximate area/);
  assert.match(rough, /Approximate area/);
  assert.match(rough, /Reported|Corroborated/);
  assert.doesNotMatch(rough, /Gameplay verified|class="st gameplay"/);
  const area = fs.readFileSync(P('dist/intel/rare-vehicles/thrax-dalton-island/index.html'), 'utf8');
  assert.match(area, /Approximate area/);
  assert.doesNotMatch(area, /Exact spot/);
  assert.match(area, /wait for Randy to call/i);
  const coquette = fs.readFileSync(P('dist/intel/rare-vehicles/coquette-d10-waxman-island/index.html'), 'utf8');
  assert.match(coquette, /Exact spot/);
  assert.match(coquette, /Wait for Randy to call/);
  const andrew = fs.readFileSync(P('dist/intel/rare-vehicles/andrew-node-thrax/index.html'), 'utf8');
  assert.match(andrew, /href="\/intel\/side-missions\/no-flushers-dr-merle\/"/);
  assert.match(andrew, /Possibly patched shortcut/);
  assert.doesNotMatch(andrew, /Glitch route/);
  // Tested on the owner's yes (20 Dec 2026): PS5, update 1.003.001, clips from 12 Dec.
  assert.match(andrew, /Gameplay verified/);
  assert.match(andrew, /the clip does not show a completed registration/);
  assert.doesNotMatch(andrew, /<span class="st corroborated">/);
  assert.doesNotMatch(andrew, /No screenshot yet/);
  assert.match(andrew, /class="shots"/);
  assert.doesNotMatch(andrew, /class="shot-grid"/);
  assert.match(andrew, /src="\/img\/intel\/howto\/andrew-node-10-pay-n-spray-register-70k\.webp"/);
  assert.match(andrew, /src="\/img\/intel\/howto\/andrew-node-01-waink-no-flusher-tags\.mp4"/);
  assert.match(andrew, /Clips from our own playthrough \(PS5, update 1\.003\.001, 12 Dec 2026\)\./);
  assert.match(andrew, /no key prompt shown/);
  assert.match(andrew, /Register showed \$70,000 and a lock/);
  assert.match(andrew, /The clip does not show a completed registration\./);
  assert.doesNotMatch(andrew, /registered at Pay|registering Truffade/);
});

test('search: typos, no-answer, and a real hit', () => {
  const data = JSON.parse(fs.readFileSync(P('dist/data/intel-index.json'), 'utf8'));
  const idx = createIndex(data.docs, data.cats);
  const tank = search(idx, 'rhino tnk', { limit: 5 });
  assert.ok(tank.results.some((r) => /rhino/.test(r.doc.i)), 'a typo still finds the Rhino');
  const none = search(idx, 'xqzv blorf', { limit: 5 });
  assert.equal(none.confident, false, 'nonsense gets the honest no-answer, not a guess');
  const vault = search(idx, 'bank vault', { limit: 5 });
  assert.ok(vault.confident && /vault/.test(vault.results[0].doc.i));
  assert.equal(lev('tank', 'tnak'), 2);
});

test('the public origin is one config value', () => {
  const cfg = readJSON(P('content/config.json'));
  assert.equal(cfg.siteUrl, 'https://gtadropz.com');
  assert.equal(SITE, cfg.siteUrl);
  assert.equal(cfg.contactEmail, 'shotbyscoota@gmail.com');
  const home = fs.readFileSync(P('dist/index.html'), 'utf8');
  for (const bit of [
    `<link rel="canonical" href="${SITE}/">`,
    `<meta property="og:url" content="${SITE}/">`,
    `<meta name="twitter:url" content="${SITE}/">`,
    `<meta property="og:image" content="${SITE}/og.jpg">`,
    'img/hero-phone.avif',
    'img/hero.avif',
  ]) assert.ok(home.includes(bit), bit);
  assert.equal(fs.readFileSync(P('dist/robots.txt'), 'utf8').includes(`Sitemap: ${SITE}/sitemap.xml`), true);
  const sm = fs.readFileSync(P('dist/sitemap.xml'), 'utf8');
  assert.equal(sm.includes('gtadropz.netlify.app'), false);
  assert.equal(sm.includes('/map.html'), false);
  assert.ok(sm.includes(`<loc>${SITE}/map</loc>`));
  assert.ok(sm.includes(`<loc>${SITE}/about/</loc>`));
  assert.ok(sm.includes(`<loc>${SITE}/privacy/</loc>`));
  assert.ok(sm.includes(`<loc>${SITE}/affiliate-disclosure/</loc>`));
  assert.ok(sm.includes(`<loc>${SITE}/contact/</loc>`));
  assert.ok(sm.includes(`<loc>${SITE}/challenges</loc>`));
  const contact = fs.readFileSync(P('dist/contact/index.html'), 'utf8');
  assert.doesNotMatch(contact, /noindex/);
  assert.doesNotMatch(contact, />TODO</);
  assert.match(contact, /mailto:shotbyscoota@gmail.com/);
  const map = fs.readFileSync(P('dist/map.html'), 'utf8');
  assert.ok(map.includes(`href="${SITE}/map"`));
  const guide = fs.readFileSync(P('dist/intel/index.html'), 'utf8');
  assert.ok(guide.includes(`${SITE}/intel/`));
  assert.ok(guide.includes('https://www.tiktok.com/@shotbyscoota'));
  assert.equal(guide.includes('gtadropz.netlify.app'), false);
  assert.ok(guide.includes('href="/about/"'));
});

test('the All Intel hub stuck shortcuts stay links, with All fixes last, under the other sections', () => {
  const html = fs.readFileSync(P('dist/intel/index.html'), 'utf8');
  const cats = html.indexOf('id="cats-h"');
  const sure = html.indexOf('id="leg-h"');
  const stuck = html.indexOf('id="stuck-h"');
  const footer = html.indexOf('<footer>');
  assert.ok(cats > 0 && sure > cats && stuck > sure && footer > stuck, 'I’m stuck sits after Categories and the other sections, above the footer');
  const block = html.slice(stuck, footer);
  assert.ok(block.includes('class="stuck-row"'), 'stuck chips sit in a swipe row');
  assert.equal(block.includes('flex-wrap:wrap'), false, 'wrapping is a stylesheet choice, not an inline style');
  const labels = [...block.matchAll(/<a class="chip" href="[^"]*">([^<]*)<\/a>/g)].map((m) => m[1]);
  assert.ok(labels.length >= 8, labels.join(' | '));
  assert.equal(labels.at(-1), 'All fixes');
  assert.match(labels[0], /Mission/);
  for (const label of labels) assert.equal(label, label.trim());
});

test('the build check passes', () => {
  const r = node('tools/intel/build.mjs', '--check');
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('how-to clips sit in the matching step and leave the step text alone', () => {
  const lis = (html) => {
    const ol = (html.match(/<ol class="steps"[^>]*>([\s\S]*?)<\/ol>/) || [])[1] || '';
    const items = []; let depth = 0, start = -1;
    const re = /<(\/?)(li|ol|ul)\b[^>]*>/g; let m;
    while ((m = re.exec(ol))) {
      const close = m[1] === '/', tag = m[2];
      if (tag === 'li' && !close && depth === 0) start = re.lastIndex;
      if (tag === 'li' && close && depth === 0 && start >= 0) { items.push(ol.slice(start, m.index)); start = -1; }
      if (tag !== 'li') depth += close ? -1 : 1;
    }
    return items;
  };
  const bunker = fs.readFileSync(P('dist/intel/hidden-locations/president-russo-bunkers/index.html'), 'utf8');
  const site = fs.readFileSync(P('dist/intel/mysteries/brainwashing-iaa-black-site/index.html'), 'utf8');
  const b = lis(bunker), s = lis(site);
  assert.match(b[2], /Sharktooth Island door: 010317\. Use the desk phone, then safe code 2975\./);
  assert.match(b[2], /bunker-01-door-keypad\.mp4/);
  assert.match(b[2], /bunker-02-safe-code\.mp4/);
  assert.match(b[2], /bunker-03-russo-1922-pistol\.mp4/);
  assert.match(b[3], /Hatch \(keypad on a tree\) south of the North Mariana Ammu-Nation: 085355\. Turn on power at the far left\./);
  assert.match(b[3], /bunker-04-hatch-keypad\.mp4/);
  assert.match(b[3], /bunker-05-hatch-down\.mp4/);
  assert.equal(b[2].includes('bunker-04-hatch-keypad'), false);
  assert.match(s[1], /chair facing a TV that is on/);
  assert.match(s[1], /blacksite-01-sit-in-chair\.mp4/);
  assert.match(s[2], /Answer the ringing red phones/);
  assert.match(s[2], /blacksite-02-red-phone\.mp4/);
  assert.match(s[3], /Reception keypad: 090607\. Computer login: President, Russo, 0612, then Find the Source/);
  assert.match(s[3], /blacksite-03-door-keypad\.mp4/);
  assert.match(s[3], /blacksite-04-terminal-find-the-source\.mp4/);
  assert.match(s[4], /The Brainwasher 1922 is beside the TV/);
  assert.match(s[4], /blacksite-05-brainwasher-pistol\.mp4/);
  assert.match(s[4], /spiral light/);
  assert.equal(/preload="none"/.test(s[4]) && /poster="\/img\/intel\/howto\/blacksite-05-brainwasher-pistol\.jpg"/.test(s[4]), true);
  const gym = fs.readFileSync(P('dist/intel/properties-businesses/vice-seven-condominiums-gym/index.html'), 'utf8');
  const g = lis(gym);
  assert.match(g[0], /Enter Vice Seven Condominiums and take the lift to the Bar floor/);
  assert.match(g[0], /vice-seven-01-gym-route\.mp4/);
  assert.match(g[0], /class="clip clip-portrait"/);
  assert.match(g[0], /width="720" height="1280"/);
  assert.match(g[0], /poster="\/img\/intel\/howto\/vice-seven-01-gym-route\.jpg"/);
  assert.match(g[0], /The Vice Seven Condominiums sign, the lobby, the lift menu with BAR selected, the lift ride, the bar, the balcony, the glass door under red lamps, and the gym\./);
  assert.equal((gym.match(/vice-seven-01-gym-route\.mp4/g) || []).length, 1);
  assert.equal(g[1].includes('vice-seven-01-gym-route'), false);
  const css = fs.readFileSync(P('dist/intel/intel.css'), 'utf8');
  assert.match(css, /\.steps \.clip video\{[^}]*aspect-ratio:16\/9/);
  assert.match(css, /\.steps \.clip\.clip-portrait video\{[^}]*aspect-ratio:9\/16/);
  const bank = fs.readFileSync(P('dist/intel/money-making/late-money-chapters-3-5/index.html'), 'utf8');
  const k = lis(bank);
  assert.match(k[2], /Small bank jobs \(Chapter 3\)/);
  assert.match(k[2], /fleeca-01-small-bank-job\.mp4/);
  assert.match(k[2], /class="clip"/);
  assert.equal(/clip-portrait/.test(k[2]), false);
  assert.match(k[2], /width="1280" height="720"/);
  assert.match(k[2], /poster="\/img\/intel\/howto\/fleeca-01-small-bank-job\.jpg"/);
  assert.match(k[2], /Walking to the Fleeca staff door, entering the bank with a partner, a hallway, the safe keypad, looting the open safe, walking into the vault, collecting cash from the vault, and driving away from the police\./);
  assert.equal((bank.match(/fleeca-01-small-bank-job\.mp4/g) || []).length, 1);
  assert.equal(k[1].includes('fleeca-01-small-bank-job'), false);
  assert.equal(k[3].includes('fleeca-01-small-bank-job'), false);
  assert.equal(/Dye Pack Jammer|Credit Check|\$5,000|\$45,000/.test(k[2].match(/<figcaption>[\s\S]*?<\/figcaption>/)?.[0] || ''), false);
  const wrestling = fs.readFileSync(P('dist/intel/collectibles/backyard-wrestling-cards/index.html'), 'utf8');
  const w = lis(wrestling);
  const wrestlingClips = [
    [0, 'backyard-wrestling-chico-bonez', 'Walking to the Chico Bonez card by the Hamlet wrestling ring.'],
    [2, 'backyard-wrestling-axel-hughes', 'Walking to the Axel Hughes card on the sofa outside the Ambrosia trailer.'],
    [4, 'backyard-wrestling-katie-k', 'Walking to the Katie K card on the Rockridge roof.'],
    [5, 'backyard-wrestling-chrissy-deangelo', 'Walking to the Chrissy DeAngelo card on the Boulder Cabin porch.'],
    [6, 'backyard-wrestling-luke-x', 'Walking to the Luke X card in the trailer bedroom near Grayson.'],
    [7, 'backyard-wrestling-shovel', 'Walking to the Shovel card in the Wild Hog Point trailer.'],
  ];
  for (const [i, file, caption] of wrestlingClips) {
    assert.match(w[i], new RegExp(`${file}\\.mp4`));
    assert.match(w[i], /class="clip"/);
    assert.equal(/clip-portrait/.test(w[i]), false);
    assert.match(w[i], /width="1280" height="720"/);
    assert.match(w[i], new RegExp(`poster="/img/intel/howto/${file}\\.jpg"`));
    assert.match(w[i], new RegExp(caption.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.equal((wrestling.match(new RegExp(`${file}\\.mp4`, 'g')) || []).length, 1);
  }
  assert.equal(w[1].includes('backyard-wrestling-'), false);
  assert.equal(w[3].includes('backyard-wrestling-'), false);
  assert.equal(w[8].includes('backyard-wrestling-'), false);
  const wrestlingPins = [
    'hamlet-backyard-wrestling-card',
    'gloriana-aqua-stadium-judas-sterling-card',
    'ambrosia-axel-hughes-card',
    'breakwater-quarry-cherry-oglade-card',
    'rockridge-katie-k-card',
    'kalaga-lookout-chrissy-deangelo-card',
    'grayson-luke-x-card',
    'wild-hog-point-shovel-card',
    'manifest-canyon-treehouse-card',
    'watson-bay-l-heavy-card',
    'manatee-motel-jd-wild-card',
    'watson-bay-danny-mclean-card',
  ];
  assert.equal(w.length, 12);
  for (const [i, id] of wrestlingPins.entries()) {
    assert.match(w[i], new RegExp(`<a class="step-map" href="/map#p=${id}" data-map-link="${id}">Show on map</a>`));
  }
  assert.match(css, /\.steps \.step-map\{[^}]*display:flex/);
  assert.match(css, /\.steps \.step-map\{[^}]*min-height:44px/);
});

test('the importer re-decides the status and never counts unread sources', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'intel-test-'));
  const f = path.join(dir, 'batch.json');
  fs.writeFileSync(f, JSON.stringify({ guides: [
    { id: 'zz-test-two-sources', category: 'glitches-exploits', title: 'Test two sources', answer: 'x'.repeat(80), status: 'Community corroborated',
      sources: [{ publisher: 'IGN', url: 'https://www.ign.com/a', how: 'read' }, { publisher: 'VGC', url: 'https://www.videogameschronicle.com/b', how: 'search snippet' }] },
    { id: 'zz-test-fake-official', category: 'glitches-exploits', title: 'Test fake official', answer: 'y'.repeat(80), status: 'Officially confirmed',
      sources: [{ publisher: 'IGN', url: 'https://www.ign.com/c', how: 'read' }] },
  ] }));
  const before = fs.readFileSync(P('content/intel/guides.json'), 'utf8');
  const r = node('tools/intel/import-batch.mjs', f, '--hold', 'zz-test-fake-official');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /live zz-test-two-sources .*raw Reported, 1 independent origin/);
  assert.match(r.stdout, /HOLD zz-test-fake-official .*raw Reported/, '"Officially confirmed" without a Rockstar source is not official');
  assert.equal(fs.readFileSync(P('content/intel/guides.json'), 'utf8'), before, 'a dry run writes nothing');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the agent pipeline runs every agent in a dry run', () => {
  const r = node('tools/intel/pipeline.mjs', '--dry');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  for (const a of ['discovery', 'verification', 'editorial', 'visual', 'seo', 'qc', 'publishing', 'maintenance']) assert.match(r.stdout, new RegExp(`ok\\s+${a}`));
});

// ---- from the Codex session (2026-12-01) ----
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

test('dist/_headers and dist/_redirects carry every rule from netlify.toml', async () => {
  const { readNetlifyToml, headersFile, redirectLines } = await import('./netlify-config.mjs');
  const nf = readNetlifyToml(P('netlify.toml'));
  assert.ok(nf.headers.length >= 12, `expected the header rules, got ${nf.headers.length}`);
  assert.ok(nf.redirects.length >= 11, `expected the redirect rules, got ${nf.redirects.length}`);
  assert.equal(fs.readFileSync(P('dist/_headers'), 'utf8'), headersFile(nf));
  const red = fs.readFileSync(P('dist/_redirects'), 'utf8');
  for (const line of redirectLines(nf)) assert.ok(red.includes(line + '\n'), `dist/_redirects is missing: ${line}`);
  assert.ok(red.includes('https://gtadropz.netlify.app/*  https://gtadropz.com/:splat  301!'));
  assert.ok(red.includes('/index.html  /  301!'));
});

test('the home page HTML already carries the counters, patch log, top story and signup', async () => {
  const { prerenderHome } = await import('./lib/home.mjs');
  const home = fs.readFileSync(P('dist/index.html'), 'utf8');
  assert.doesNotMatch(home, /The top story loads here/);
  assert.match(home, /<ol class="plog" id="plog"><li>/);
  assert.match(home, /<b id="n-official">\d\d<\/b>/);
  assert.equal((home.match(/name="patch-alerts"/g) || []).length, 2, 'hero and patch log signup');
  assert.match(home, /netlify-honeypot="bot-field"/);
  assert.match(home, /action="\/alerts\/thanks\/"/);
  assert.match(home, /<a class="btn" href="\/map" data-home-link="map">Open the map<\/a>/);
  assert.doesNotMatch(home, /Leonida Intel/);
  assert.ok(fs.existsSync(P('dist/alerts/thanks/index.html')));
  // Tested stays hidden at 0 and comes back on its own once a desk entry is Tested.
  const shell = '<div id="c-tested" hidden><b id="n-tested">00</b><small>Tested</small></div>';
  const feed = (st) => ({ intel: [{ status: st }], patches: [], news: [] });
  assert.match(prerenderHome(shell, feed('Reported')), /<div id="c-tested" hidden><b id="n-tested">00<\/b>/);
  assert.match(prerenderHome(shell, feed('Tested')), /<div id="c-tested"><b id="n-tested">01<\/b>/);
  // feed text is escaped
  const lead = '<a id="lead-link" href="x" target="_blank">old</a><p id="lead-body">old</p>';
  const out = prerenderHome(lead, { intel: [], patches: [], news: [{ title: '<img src=x onerror=1> GTA 6 patch', link: 'https://example.com/a', source: 'Ex', date: '2026-12-08T10:00:00Z' }] });
  assert.match(out, /&lt;img src=x onerror=1&gt; GTA 6 patch/);
});

test('guides carry Article and BreadcrumbList schema with the author and their own dates', () => {
  const h = fs.readFileSync(P('dist/intel/collectibles/gta-6-luxury-watches-all-locations/index.html'), 'utf8');
  const lds = [...h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
  const art = lds.find((x) => x['@type'] === 'Article');
  assert.equal(art.author.name, 'Scotty Tukes');
  assert.equal(art.publisher.name, 'GTADROPZ');
  assert.match(art.dateModified, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(lds.some((x) => x['@type'] === 'BreadcrumbList'));
  assert.match(h, /Last updated <time datetime="\d{4}-\d{2}-\d{2}">/);
  assert.match(h, /name="patch-alerts"/);
  assert.doesNotMatch(h, /id="alternatives"/, 'a one-bullet Other ways list is folded into Good to know');
  assert.match(h, /We list 39 luxury watch spots/);
});

test('a guide’s own seoDesc comes from guides.json or overrides.json, and a cut one is refused', () => {
  const src = loadSources();
  const byId = new Map(buildModel(src).guides.map((g) => [g.id, g]));
  assert.match(byId.get('gta-6-glitch-tracker').seoDesc, /^Which GTA 6 glitches/, 'an editorial guide keeps its own seoDesc');
  assert.match(byId.get('save').seoDesc, /^How to save by hand/, 'a how-to gets one from overrides.json');
  const own = `${'A full sentence about a guide, written out in full. '.repeat(2)}`.trim();
  src.overrides['gta-6-glitch-tracker'] = { seoDesc: own };
  assert.equal(buildModel(src).guides.find((g) => g.id === 'gta-6-glitch-tracker').seoDesc, own, 'an override wins');
  assert.equal(seoDescProblem(own), '');
  assert.match(seoDescProblem('Too short.'), /70 to 160/);
  assert.match(seoDescProblem(`${'word '.repeat(40)}end.`), /70 to 160/);
  assert.match(seoDescProblem(`${own.slice(0, -1)} and then…`), /ellipsis/);
  assert.match(seoDescProblem(own.slice(0, -1)), /full sentence/);
});

test('a description made from a long answer keeps whole sentences and only falls back to … when it must', () => {
  const s1 = 'Starting the Tourist Trap mission is the point of no return for Chapter 1: you get three missions in a row.';
  const s2 = 'Jason keeps his car, his cash and every weapon he bought before the mission starts.';
  assert.equal(metaDesc(`${s1} ${s2}`), s1, 'stops at the last whole sentence that fits');
  assert.equal(metaDesc('A short answer that fits.'), 'A short answer that fits.', 'a short answer is kept as it is');
  // A number with a dot inside (a speed rating, a patch version) does not end a sentence.
  assert.deepEqual(sentences('A Pegassi Tempesta (Dexerto speed 8.2). Where: Outside a hotel.'), ['A Pegassi Tempesta (Dexerto speed 8.2).', 'Where: Outside a hotel.']);
  assert.deepEqual(sentences('The patch is 1.003.001 on PS5. It fixed 13 bugs.'), ['The patch is 1.003.001 on PS5.', 'It fixed 13 bugs.']);
  const long = `${'a very long first sentence that keeps going '.repeat(5)}end. Second.`;
  assert.match(metaDesc(long), /…$/, 'a first sentence over the limit is still cut, with an ellipsis');
  assert.match(metaDesc(`Yes. ${'and then it keeps on going without a stop '.repeat(5)}end.`), /…$/, 'one tiny sentence is too thin to stand alone');
  // Every guide page built from its answer: either whole sentences (no cut) or the fallback.
  const dir = P('dist', 'intel'); let whole = 0;
  for (const cat of fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory())) {
    for (const g of fs.readdirSync(path.join(dir, cat.name), { withFileTypes: true }).filter((e) => e.isDirectory())) {
      const f = path.join(dir, cat.name, g.name, 'index.html'); if (!fs.existsSync(f)) continue;
      const d = ((fs.readFileSync(f, 'utf8').match(/<meta name="description" content="([^"]*)"/) || [])[1] || '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
      if (!d.endsWith('…')) whole++;
      assert.ok(d.length <= 160, `${cat.name}/${g.name}: description is ${d.length} characters`);
    }
  }
  assert.ok(whole > 250, `most guide descriptions are whole sentences (${whole})`);
});

test('the reworked guides agree across title, description, link preview, Article data and short answer', () => {
  const dec = (s) => String(s || '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const pages = {
    'properties-businesses/vice-seven-condominiums-gym': /elevator to the Bar floor[\s\S]*balcony/,
    'beginner-guides/save': /Game, then Save Game/,
    'random-encounters/how-random-encounters-work': /shouting or sirens[\s\S]*Focus/,
    'money-making/hit-n-run-vc-ocean-beach': /Salton street race[\s\S]*Dealer's Choice/,
    'glitches-exploits/gta-6-glitch-tracker': /latest GTA 6 update is 1\.003\.001/,
  };
  for (const [p, lead] of Object.entries(pages)) {
    const h = fs.readFileSync(P('dist/intel', p, 'index.html'), 'utf8');
    const get = (re) => dec((re.exec(h) || [])[1]);
    const title = get(/<title>([^<]*)<\/title>/);
    const desc = get(/<meta name="description" content="([^"]*)">/);
    const h1 = get(/<h1>([^<]*)<\/h1>/);
    const answer = get(/<span class="k">Short answer<\/span><p>([^<]*)<\/p>/);
    const art = [...h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1])).find((x) => x['@type'] === 'Article');
    assert.equal(get(/<link rel="canonical" href="([^"]*)">/), `${SITE}/intel/${p}/`, `${p}: canonical unchanged`);
    assert.doesNotMatch(h, /<meta name="robots" content="noindex/, `${p} stays indexable`);
    assert.equal(get(/<meta property="og:title" content="([^"]*)">/), title, `${p}: og:title`);
    assert.equal(get(/<meta property="og:description" content="([^"]*)">/), desc, `${p}: og:description`);
    assert.equal(art.description, desc, `${p}: Article description`);
    assert.equal(art.headline, h1, `${p}: Article headline is the heading`);
    assert.match(title, /^GTA 6 /, `${p}: ${title}`);
    assert.ok(title.length <= 65 && !title.includes('…'), `${p}: ${title}`);
    assert.ok((title.match(/\|/g) || []).length <= 1 && (title.match(/GTADROPZ/g) || []).length <= 1, `${p}: one brand, one bar: ${title}`);
    assert.equal(seoDescProblem(desc), '', `${p}: ${desc}`);
    assert.match(answer, lead, `${p}: the short answer leads with the fix`);
    assert.doesNotMatch(answer, /…/, `${p}: short answer is whole`);
  }
});

test('the glitch tracker headline never names an update older than the latest one', () => {
  const m = buildModel();
  const g = m.live.find((x) => x.id === 'gta-6-glitch-tracker');
  assert.ok(m.latest, 'content/patches.json has a latest update');
  for (const field of ['title', 'seoTitle', 'seoDesc']) {
    for (const v of String(g[field] || '').match(/\d\.\d{3}\.\d{3}/g) || []) assert.equal(v, m.latest, `${field} names ${v}, but the latest update is ${m.latest}`);
  }
  // the table keeps each row's own build: statuses are for 1.003.000 unless the row says 1.003.001
  assert.match(g.extraHtml, /Status \(1\.003\.000 unless the row says 1\.003\.001\)/);
});

test('Back to top button is on every page except the full-screen map', async () => {
  const fs = await import('node:fs'); const path = await import('node:path');
  const root = path.resolve(new URL('.', import.meta.url).pathname, '..', 'dist');
  const all = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (f.endsWith('.html')) all.push(path.relative(root, f)); } };
  walk(root);
  const has = (k) => (fs.readFileSync(path.join(root, k), 'utf8').match(/<!-- Back to top\. See tools\/lib\/backtotop\.mjs\. -->/g) || []).length;
  assert.equal(has('map.html'), 0, 'map page should not have the button');
  for (const k of ['index.html', 'challenges.html', 'howto.html', 'spots.html', 'leonida.html', '404.html', 'intel/index.html', 'alerts/thanks/index.html', 'privacy/index.html']) assert.equal(has(k), 1, `${k} should have the button once`);
  const missing = all.filter((k) => !has(k) && !['map.html', 'google4ebf8ca134bd1447.html'].includes(k));
  assert.deepEqual(missing, [], 'pages without the button');
  const home = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(home, /<button class="btt" type="button" aria-label="Back to top" hidden>/);
  assert.match(home, /prefers-reduced-motion: reduce/);
});

test('every page is installable and the worker stays out of the way of new deploys', async () => {
  const fs = await import('node:fs'); const path = await import('node:path');
  const root = path.resolve(new URL('.', import.meta.url).pathname, '..');
  const dist = path.join(root, 'dist');
  const manifest = JSON.parse(fs.readFileSync(path.join(dist, 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.name, 'GTADROPZ');
  assert.equal(manifest.short_name, 'GTADROPZ');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.scope, '/');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.background_color, '#0b0a0c');
  assert.equal(manifest.theme_color, '#0b0a0c');
  assert.deepEqual(manifest.shortcuts.map((s) => [s.name, s.url]), [['Map', '/map'], ['All Intel', '/intel/']]);
  const pngSize = (file) => {
    const buf = fs.readFileSync(path.join(dist, file));
    assert.equal(buf.subarray(1, 4).toString(), 'PNG');
    return buf.readUInt32BE(16);
  };
  assert.equal(pngSize('icon-192.png'), 192);
  assert.equal(pngSize('icon-512.png'), 512);
  assert.equal(pngSize('icon-512-maskable.png'), 512);
  assert.equal(pngSize('apple-touch-icon.png'), 180);
  assert.equal(manifest.icons.find((i) => i.purpose === 'maskable').sizes, '512x512');
  const sw = fs.readFileSync(path.join(dist, 'sw.js'), 'utf8');
  assert.equal(sw, fs.readFileSync(path.join(root, 'tools/pwa/sw.js'), 'utf8'));
  assert.match(sw, /cache: 'no-cache'/);
  assert.match(sw, /redirect: 'manual'/);
  assert.match(sw, /offline\.html/);
  assert.match(sw, /caches\.delete/);
  assert.match(sw, /IMG_CAP = 16 \* 1024 \* 1024/);
  const headers = fs.readFileSync(path.join(dist, '_headers'), 'utf8');
  assert.match(headers, /\/sw\.js\n {2}Cache-Control: no-cache/);
  assert.match(headers, /\/manifest\.webmanifest\n {2}Content-Type: application\/manifest\+json/);
  const all = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (f.endsWith('.html')) all.push(path.relative(dist, f)); } };
  walk(dist);
  const need = [
    'rel="manifest" href="/manifest.webmanifest"',
    'name="theme-color" content="#0b0a0c"',
    'rel="apple-touch-icon"',
    'name="apple-mobile-web-app-capable" content="yes"',
    'name="mobile-web-app-capable" content="yes"',
    'name="apple-mobile-web-app-status-bar-style" content="black-translucent"',
    'name="apple-mobile-web-app-title" content="GTADROPZ"',
    'serviceWorker.register("/sw.js"',
  ];
  const skip = new Set(['google4ebf8ca134bd1447.html']);
  for (const k of all) {
    if (skip.has(k)) continue;
    const html = fs.readFileSync(path.join(dist, k), 'utf8');
    for (const bit of need) assert.ok(html.includes(bit), `${k} missing ${bit}`);
    assert.equal((html.match(/<!-- PWA boot/g) || []).length, 1, k);
    assert.match(html, /viewport-fit=cover/);
  }
  assert.match(fs.readFileSync(path.join(dist, 'map.html'), 'utf8'), /html\.standalone \.stage\{[^}]*100dvh/);
  assert.match(fs.readFileSync(path.join(dist, 'offline.html'), 'utf8'), /You are offline/);
});

test('the Where line never repeats its region, and nested places keep theirs', async () => {
  const { placeWhere } = await import('./intel/where.mjs');
  // the copy in dist/intel/intel.js (search result cards) is the same function, character for character
  const fn = (file) => fs.readFileSync(P(file), 'utf8').replace(/\r\n/g, '\n').match(/function whereText\(area, region\) \{[\s\S]*?\n\}/)?.[0];
  const src = fn('tools/intel/where.mjs');
  assert.ok(src, 'where.mjs has whereText');
  assert.equal(fn('dist/intel/intel.js'), src, 'intel.js whereText matches tools/intel/where.mjs');
  const clientWhere = new Function(`${src}; return whereText;`)();
  const cases = [
    [{ area: 'Downtown Vice City, Vice City (Vice-Dale County)', regionName: 'Vice City' }, 'Downtown Vice City (Vice-Dale County)'],
    [{ area: 'Kingpin Bowling, Port Gellhorn, Kelly County', regionName: 'Port Gellhorn' }, 'Kingpin Bowling, Port Gellhorn, Kelly County'],
    [{ area: 'Mariana (5), Vice-Dale (14), Kelly (3)', regionName: '' }, 'Mariana (5), Vice-Dale (14), Kelly (3)'],
    [{ area: 'Tequesta, Vice City', regionName: 'Vice City' }, 'Tequesta, Vice City'],
    [{ area: 'Port Gellhorn, Kelly County', regionName: 'Port Gellhorn' }, 'Port Gellhorn, Kelly County'],
    [{ area: 'Balsero, Vice City (Vice-Dale County)', regionName: 'Vice City' }, 'Balsero, Vice City (Vice-Dale County)'],
    [{ area: 'Capri (a gazebo, per community map data)', regionName: 'Capri' }, 'Capri (a gazebo, per community map data)'],
    [{ area: 'Grassrivers (Mariana County)', regionName: 'Grassrivers' }, 'Grassrivers (Mariana County)'],
    [{ area: 'Capri', regionName: 'capri' }, 'Capri'],
    [{ area: 'East of Ambrosia', regionName: 'Ambrosia' }, 'East of Ambrosia'],
    [{ area: 'Southern Port Gellhorn', regionName: 'Port Gellhorn' }, 'Southern Port Gellhorn'],
    [{ area: 'Mount Kalaga National Park, Lummox County', regionName: 'Mount Kalaga' }, 'Mount Kalaga National Park, Lummox County'],
    // legit nesting: a district or island inside a city keeps its region, and a longer word is not the region
    [{ area: 'Vice Beach', regionName: 'Vice City' }, 'Vice Beach, Vice City'],
    [{ area: 'Tequesta', regionName: 'Vice City' }, 'Tequesta, Vice City'],
    [{ area: 'Downtown', regionName: 'Vice City' }, 'Downtown, Vice City'],
    [{ area: 'Waxman Island', regionName: 'Vice City' }, 'Waxman Island, Vice City'],
    [{ area: 'Capricorn Point', regionName: 'Capri' }, 'Capricorn Point, Capri'],
    [{ area: '', regionName: 'Ambrosia' }, 'Ambrosia'],
    [{ area: 'Unknown', regionName: '' }, 'Unknown'],
  ];
  for (const [loc, want] of cases) {
    assert.equal(placeWhere(loc), want, JSON.stringify(loc));
    assert.equal(clientWhere(loc.area, loc.regionName), want, `intel.js ${JSON.stringify(loc)}`);
  }
  assert.equal(placeWhere(null), '');
  // no built page repeats a region, and the gym's map label and accessible name are clean
  const regions = ['Vice City', 'Port Gellhorn', 'Grassrivers', 'Ambrosia', 'Capri', 'Leonida Keys', 'Mount Kalaga'];
  const rep = new RegExp(`\\b(${regions.join('|')}), \\1\\b`);
  const pages = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (e.name === 'index.html') pages.push(f); } };
  walk(P('dist/intel'));
  const bad = pages.filter((f) => rep.test(fs.readFileSync(f, 'utf8')));
  assert.deepEqual(bad.map((f) => path.relative(P('dist'), f)), []);
  const gym = fs.readFileSync(P('dist/intel/properties-businesses/vice-seven-condominiums-gym/index.html'), 'utf8');
  assert.match(gym, /aria-label="Map preview of Tequesta, Vice City"/);
  assert.match(gym, /<dt>Where<\/dt><dd>Tequesta, Vice City<\/dd>/);
});

test('a guide on a phone: short answer, jump to the steps, small map link, then the steps', () => {
  const read = (u) => fs.readFileSync(P(`dist${u}index.html`), 'utf8');
  const gym = read('/intel/properties-businesses/vice-seven-condominiums-gym/');
  const at = (re) => { const m = re.exec(gym); assert.ok(m, String(re)); return m.index; };
  const answer = at(/<div class="answer glass">/);
  const jump = at(/<a class="btn sm g-jump-steps" href="#steps" data-jump="steps">Jump to the 3 steps<\/a>/);
  const map = at(/<a class="g-jump-map" href="\/map#p=vice-seven-condominiums-gym" data-map-link="vice-seven-condominiums-gym">On the map: Tequesta, Vice City <small>\(approximate area\)<\/small><\/a>/);
  const steps = at(/<section id="steps"/);
  const found = at(/data-found-toggle="vice-seven-condominiums-gym"/);
  const facts = at(/<section id="facts"/);
  const rail = at(/<aside class="rail"/);
  assert.ok(answer < jump && jump < map && map < steps && steps < found && found < facts && facts < rail, 'reading order');
  assert.ok(gym.indexOf('Bar floor', answer) > answer && gym.indexOf('Bar floor', answer) < jump, 'the short answer names the Bar floor');
  assert.ok(gym.indexOf('Bar floor', steps) > steps, 'the Bar floor is in step 1');
  // step progress keeps its storage key, and the map card still says how exact the pin is
  assert.match(gym, /<ol class="steps" data-steps="vice-seven-condominiums-gym">/);
  assert.match(gym, /Pin accuracy<\/dt><dd>Approximate area/);
  // no picture: no empty Pictures section and no contents link, but a small capture request below the guide
  assert.doesNotMatch(gym, /class="nosh"|id="pictures"|href="#pictures"/);
  assert.ok(gym.indexOf('data-tip-link="screenshot"') > gym.indexOf('<div class="acts">'), 'capture request sits under the guide');
  assert.match(gym, /<b>No screenshot yet\.<\/b>/);
  // a guide with real captures keeps its Pictures, its contents link, its clips and their captions
  const thrax = read('/intel/rare-vehicles/andrew-node-thrax/');
  assert.match(thrax, /<section id="pictures"/);
  assert.match(thrax, /href="#pictures"/);
  assert.match(thrax, /<video src="\/img\/intel\/howto\/andrew-node-01-waink-no-flusher-tags\.mp4"/);
  assert.match(thrax, /<figcaption>/);
  assert.ok(thrax.indexOf('<section id="steps"') < thrax.indexOf('<section id="pictures"'));
  assert.doesNotMatch(thrax, /No screenshot yet/);
  // no steps: no jump link; no pin: no map link
  const hidden = read('/intel/beginner-guides/hidden-controls/');
  assert.doesNotMatch(hidden, /data-jump=|data-map-link=/);
  const flip = read('/intel/beginner-guides/flip-car/');
  assert.match(flip, /data-jump="steps">Jump to the 3 steps/);
  assert.doesNotMatch(flip, /data-map-link=/);
  // across every guide page: no empty Pictures block is left
  const pages = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (e.name === 'index.html') pages.push(f); } };
  walk(P('dist/intel'));
  assert.deepEqual(pages.filter((f) => /class="nosh"/.test(fs.readFileSync(f, 'utf8'))), []);
});

test('first hours leads on to saving and early money', () => {
  const html = fs.readFileSync(P('dist/intel/beginner-guides/gta6-first-hours-tips/index.html'), 'utf8');
  const next = html.indexOf('<section id="next"');
  assert.ok(next > html.indexOf('<section id="steps"'), 'Next up follows the steps');
  assert.match(html, /<a data-next-link="save" href="\/intel\/beginner-guides\/save\/"/);
  assert.match(html, /<a data-next-link="early-money-chapters-1-2" href="\/intel\/money-making\/early-money-chapters-1-2\/"/);
  assert.match(html, /<li><a href="#next">Next up<\/a><\/li>/);
});

test('the holiday label over the starter guides ends after its date, in the build and in the browser', async () => {
  const { withHomeStart, HOME_START } = await import('./lib/home.mjs');
  const h = '<html><head></head><body><h1 class="poster" id="h1">X</h1><ol class="plog" id="plog"></ol></body></html>';
  const label = (o) => (o.match(/id="start-today"[^>]*>([^<]*)</) || [])[1];
  const during = withHomeStart(h, new Date('2026-12-27T04:30:00Z')); // 23:30 on 26 Dec in Leonida (US Eastern)
  assert.equal(label(during), HOME_START.season.label);
  assert.match(during, /data-season-until="2026-12-26" data-season-after="Starting today\?"/);
  // the browser swap: run the inline script on a stand-in element, before and after the date
  const js = during.match(/<script>([\s\S]*?)<\/script>/)[1];
  for (const [when, want] of [['2026-12-26T12:00:00', HOME_START.season.label], ['2026-12-27T00:01:00', 'Starting today?']]) {
    const el = { textContent: HOME_START.season.label, dataset: { seasonUntil: '2026-12-26', seasonAfter: 'Starting today?' } };
    const RealDate = Date; const FakeDate = class extends RealDate { constructor(...a) { super(...(a.length ? a : [when])); } };
    new Function('document', 'Date', js)({ getElementById: () => el }, FakeDate);
    assert.equal(el.textContent, want, `browser at ${when}`);
  }
  const after = withHomeStart(h, new Date('2026-12-27T05:30:00Z')); // 00:30 on 27 Dec in Leonida
  assert.equal(label(after), 'Starting today?');
  assert.ok(!after.includes('<script>'), 'no script once the season is over');
  assert.equal((during.match(/data-home-link=/g) || []).length, (after.match(/data-home-link=/g) || []).length, 'the same links either way');
});

test('the home page opens with search, the map and four starter guides, above the signup', async () => {
  const { withHomeStart, HOME_START } = await import('./lib/home.mjs');
  const home = fs.readFileSync(P('dist/index.html'), 'utf8');
  const at = (s) => { const i = home.indexOf(s); assert.ok(i > -1, s); return i; };
  const order = [
    '<h1 class="poster" id="h1">',
    `<h2 class="home-start-h" id="start-h">${HOME_START.heading}</h2>`,
    'data-home-link="search">Search guides</a>',
    'data-home-link="map">Open the map</a>',
    'id="start-today"', // the label text is seasonal; its own test is below
    'data-home-link="first-hours">First hours</a>',
    'data-home-link="save">Save your game</a>',
    'data-home-link="early-money">Early money</a>',
    'data-home-link="gym">Vice Seven gym</a>',
    'data-alerts="hero"',
    '<b id="hero-patch">',
    'data-play="launch"',
  ].map(at);
  assert.deepEqual(order, [...order].sort((a, b) => a - b), 'home first-screen order');
  assert.equal((home.match(/href="\/map"[^>]*>Open the map</g) || []).length, 1, 'one Open the map button');
  // the patch log links to the glitch tracker
  const tracker = at('data-home-link="tracker"');
  assert.ok(tracker > at('<ol class="plog" id="plog">') && tracker < at('data-alerts="patch-log"'));
  // every destination exists
  for (const u of [...home.matchAll(/href="([^"]+)" data-home-link=/g)].map((m) => m[1])) {
    const f = u === '/map' ? P('dist/map.html') : P(`dist${u}index.html`);
    assert.ok(fs.existsSync(f), u);
  }
  // a second build changes nothing
  assert.equal(withHomeStart(home), home);
  assert.equal((home.match(/<!-- home:start -->/g) || []).length, 1);
  assert.equal((home.match(/<!-- home:css -->/g) || []).length, 1);
});

// Nothing in the repo sends alert email (no function, no email provider), so no page may promise a
// cadence or an unsubscribe link. The form, thanks page and privacy page say waitlist instead.
test('the patch alerts signup is a waitlist and promises no emails the site cannot send', () => {
  const pages = ['index.html', 'alerts/thanks/index.html', 'privacy/index.html', 'intel/rare-vehicles/rhino-tank/index.html'];
  for (const f of pages) {
    const h = fs.readFileSync(P('dist', f), 'utf8');
    assert.doesNotMatch(h, /Unsubscribe anytime|roundup every week|You’ll get an email/i, f);
  }
  const home = fs.readFileSync(P('dist', 'index.html'), 'utf8');
  assert.equal((home.match(/<button class="btn" type="submit">Join the waitlist<\/button>/g) || []).length, 2, 'both home forms');
  assert.match(fs.readFileSync(P('dist', 'intel', 'rare-vehicles', 'rhino-tank', 'index.html'), 'utf8'), /Join the waitlist for patch alerts\./);
  assert.match(fs.readFileSync(P('dist', 'alerts', 'thanks', 'index.html'), 'utf8'), /<title>You’re on the patch alerts waitlist/);
  assert.match(fs.readFileSync(P('dist', 'privacy', 'index.html'), 'utf8'), /Alert emails haven’t started yet\./);
});

test('guide and category pages share their own topic card, and the card file exists', () => {
  const dir = P('dist', 'intel'); let n = 0;
  for (const cat of fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && fs.existsSync(P('dist', 'og', `${e.name}.jpg`)))) {
    const pages = [path.join(dir, cat.name, 'index.html'), ...fs.readdirSync(path.join(dir, cat.name), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(dir, cat.name, e.name, 'index.html'))];
    for (const f of pages.filter((f) => fs.existsSync(f))) {
      const h = fs.readFileSync(f, 'utf8');
      const og = (h.match(/<meta property="og:image" content="([^"]*)"/) || [])[1], tw = (h.match(/<meta name="twitter:image" content="([^"]*)"/) || [])[1];
      assert.equal(og, `${SITE}/og/${cat.name}.jpg`, `${path.relative(dir, f)} og:image`);
      assert.equal(tw, og, `${path.relative(dir, f)} twitter:image matches`);
      n++;
    }
  }
  assert.ok(n > 300, `checked ${n} pages`);
  assert.match(fs.readFileSync(P('dist', 'intel', 'search', 'index.html'), 'utf8'), /<meta property="og:image" content="https:\/\/gtadropz\.com\/og\.jpg">/, 'other pages keep the site card');
});

// Runs tools/pwa/sw.js in a sandbox with fake caches and a fake network, then asks it for pages.
// The 2026-12-20 bug: /intel/rare-vehicles (Netlify 301 -> /intel/rare-vehicles/) showed the offline
// page to every visitor the worker already controlled, because a navigation fetched with
// redirect: 'manual' comes back as an 'opaqueredirect' response with status 0.
test('the worker passes a page redirect to the browser and keeps offline.html for a real outage', async () => {
  const fs = await import('node:fs'); const path = await import('node:path');
  const { fileURLToPath } = await import('node:url'); const vm = await import('node:vm');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const src = fs.readFileSync(path.join(root, 'tools/pwa/sw.js'), 'utf8');
  const ORIGIN = 'https://gtadropz.com';
  const keyOf = (k) => (typeof k === 'string' ? new URL(k, ORIGIN).href : k.url);
  const stores = new Map();
  const open = async (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name);
    return {
      match: async (k) => m.get(keyOf(k)),
      put: async (k, res) => { m.set(keyOf(k), res); },
      keys: async () => [...m.keys()].map((url) => ({ url })),
      delete: async (k) => m.delete(keyOf(k)),
    };
  };
  const caches = {
    open,
    keys: async () => [...stores.keys()],
    delete: async (name) => stores.delete(name),
    match: async (k) => { for (const m of stores.values()) if (m.has(keyOf(k))) return m.get(keyOf(k)); return undefined; },
  };
  const listeners = {};
  let network = null;
  const calls = [];
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    skipWaiting: () => {},
    clients: { claim: () => {} },
  };
  const fetch = async (req, init) => { calls.push({ url: typeof req === 'string' ? req : req.url, init }); return network(req, init); };
  vm.runInNewContext(src, { self, caches, fetch, Response, Headers, URL });
  const offlinePage = new Response('offline page', { status: 200 });
  await (await caches.open('gtadropz-shell-v' + src.match(/const VERSION = '(\d+)'/)[1])).put('/offline.html', offlinePage);

  const ask = async (pathname, { mode = 'navigate', accept = 'text/html' } = {}) => {
    let answer = null;
    const request = { url: ORIGIN + pathname, method: 'GET', mode, cache: 'default', redirect: mode === 'navigate' ? 'manual' : 'follow', headers: new Headers({ accept }) };
    listeners.fetch({ request, respondWith: (p) => { answer = p; }, waitUntil: () => {} });
    assert.ok(answer, `the worker answered ${pathname}`);
    return answer;
  };

  // 1. A 301 from Netlify reaches the browser as the opaque redirect, so it follows it to /intel/rare-vehicles/.
  const redirect = { type: 'opaqueredirect', status: 0, ok: false, headers: new Headers() };
  network = async () => redirect;
  calls.length = 0;
  assert.equal(await ask('/intel/rare-vehicles'), redirect, 'slashless guide URL: the 301 goes to the browser, not offline.html');
  assert.equal(calls[0].init.redirect, 'manual', 'navigations still ask for the redirect instead of following it');
  assert.equal(await ask('/howto.html'), redirect, '/howto.html: the 301 to /howto goes to the browser');
  assert.equal(await ask('/map.html'), redirect, '/map.html: the 301 to /map goes to the browser, not the cached /map under the old URL');

  // 2. The network is really down: the cached offline page, as before.
  network = async () => { throw new TypeError('Failed to fetch'); };
  assert.equal(await ask('/intel/rare-vehicles'), offlinePage, 'a real outage still shows offline.html');
  // Chrome offline quirk: a status-0 error response instead of a throw.
  network = async () => ({ type: 'error', status: 0, ok: false, headers: new Headers() });
  assert.equal(await ask('/intel/rare-vehicles/'), offlinePage, 'an error response still counts as offline');

  // 3. A missing page keeps Netlify's real 404.
  const missing = new Response('wasted', { status: 404 });
  network = async () => missing;
  assert.equal((await ask('/no-such-page-xyz')).status, 404, 'a missing page is the real 404, not offline.html');

  // 4. A script fetch that accepts HTML is not a navigation: it keeps its own redirect mode (follow),
  //    because an opaque redirect handed to a non-navigation request is a network error.
  const followed = new Response('guide', { status: 200 });
  network = async () => followed;
  calls.length = 0;
  assert.equal(await ask('/intel/rare-vehicles', { mode: 'cors' }), followed);
  assert.notEqual(calls[0].init.redirect, 'manual', 'only real navigations use redirect: manual');
});
