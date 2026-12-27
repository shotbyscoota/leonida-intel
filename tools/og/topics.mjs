#!/usr/bin/env node
// Topic share cards: dist/og/<category>.jpg, 1200x630, one per guide category, in the category's own
// colour. Same fonts and the same credited Pexels night photo as dist/og.jpg (README.md); no game art,
// and no dates, versions or counts, so a card never goes stale. Guide and category pages point
// og:image and twitter:image at their card (tools/intel/build.mjs); anything else keeps og.jpg.
//
// It needs playwright-core and a Chrome, which this repo does not install. Run it from a folder that has
// playwright-core in node_modules, for example the site-qa kit:
//   cd ~/tools/site-qa && node <repo>/tools/og/topics.mjs
// Name categories to make only those. 'site' remakes dist/og.jpg, the card every other page shares, from
// tools/og/og.html (it is not remade by default, so a topic run never changes the site card).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { loadSources, P, esc } from '../intel/lib.mjs';

const { chromium } = createRequire(path.join(process.cwd(), 'x.js'))('playwright-core');
const fonts = ['anton-400', 'mr-dafoe-400', 'space-grotesk-700'];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'og-topics-'));
for (const f of fonts) fs.copyFileSync(P('dist', 'fonts', `${f}.woff2`), path.join(tmp, `${f}.woff2`));
fs.copyFileSync(P('dist', 'img', 'hero.webp'), path.join(tmp, 'hero.webp'));

// Long names get a smaller headline so every card keeps the same three-line rhythm.
const size = (name) => (name.length <= 18 ? 96 : name.length <= 26 ? 80 : 66);
const card = (c) => `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face{font-family:Anton;src:url(anton-400.woff2)}
@font-face{font-family:Dafoe;src:url(mr-dafoe-400.woff2)}
@font-face{font-family:SG;src:url(space-grotesk-700.woff2);font-weight:700}
html,body{margin:0;width:1200px;height:630px;overflow:hidden;background:#0b0a0c}
.bg{position:absolute;inset:0;background:url(hero.webp) center right/cover;filter:saturate(1.1)}
.sh{position:absolute;inset:0;background:linear-gradient(90deg,#0b0a0c 0%,rgba(11,10,12,.93) 42%,rgba(11,10,12,.4) 72%,rgba(11,10,12,.2) 100%),linear-gradient(0deg,rgba(11,10,12,.85) 0%,rgba(11,10,12,0) 35%)}
.bar{position:absolute;left:0;top:0;bottom:0;width:14px;background:${c.color}}
.w{position:absolute;left:64px;top:44px;right:60px;bottom:44px;color:#fff3e4}
.logo{font-family:Anton;font-size:34px;letter-spacing:.5px;text-transform:uppercase}
.k{font-family:Dafoe;color:${c.color};font-size:56px;margin-top:70px;text-shadow:0 0 18px ${c.color}99;transform:rotate(-4deg);transform-origin:left}
h1{font-family:Anton;font-weight:400;font-size:${size(c.name)}px;line-height:1;margin:10px 0 0;text-transform:uppercase;max-width:760px}
h1 b{color:${c.color};font-weight:400}
.tags{position:absolute;bottom:0;left:0;font-family:SG;font-weight:700;font-size:20px;letter-spacing:1.5px;text-transform:uppercase;display:flex;gap:22px;align-items:center}
.tags span::before{content:"";display:inline-block;width:8px;height:8px;background:${c.color};transform:rotate(45deg);margin-right:10px;vertical-align:middle}
.tags span:first-child::before{display:none}
.url{position:absolute;bottom:0;right:0;font-family:SG;font-weight:700;font-size:22px;color:#19e3d0;letter-spacing:1px}
</style></head><body><div class="bg"></div><div class="sh"></div><div class="bar"></div><div class="w">
<div class="logo">GTADROPZ</div>
<div class="k">Your guide to Leonida</div>
<h1>${esc(c.name)}<br><b>in GTA 6.</b></h1>
<div class="tags"><span>Sources on every guide</span><span>Clear status</span><span>Leonida map</span></div>
<div class="url">gtadropz.com</div>
</div></body></html>`;

const cats = loadSources().cats;
const only = process.argv.slice(2);
fs.mkdirSync(P('dist', 'og'), { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const pg = await browser.newPage({ viewport: { width: 1200, height: 630 } });
if (only.includes('site')) {
  const file = path.join(tmp, 'og.html');
  fs.copyFileSync(P('tools', 'og', 'og.html'), file);
  await pg.goto(pathToFileURL(file).href);
  await pg.evaluate(() => document.fonts.ready);
  await pg.screenshot({ path: P('dist', 'og.jpg'), type: 'jpeg', quality: 84 });
  console.log('dist/og.jpg');
}
for (const c of cats.filter((c) => !only.length || only.includes(c.id))) {
  const file = path.join(tmp, `${c.id}.html`);
  fs.writeFileSync(file, card(c));
  await pg.goto(pathToFileURL(file).href);
  await pg.evaluate(() => document.fonts.ready);
  await pg.screenshot({ path: P('dist', 'og', `${c.id}.jpg`), type: 'jpeg', quality: 82 });
  console.log(`dist/og/${c.id}.jpg`);
}
await browser.close();
fs.rmSync(tmp, { recursive: true, force: true });
