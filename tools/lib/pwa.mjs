// Installable web app bits for GTADROPZ. The intel build and the challenges build
// drop the same head tags and boot snippet into every page, then the intel build
// writes dist/manifest.webmanifest, dist/sw.js and dist/offline.html.
// Colours are the site's own: ink #0b0a0c, accent #ff2e7e (see :root on the pages).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyticsSnippet } from './analytics.mjs';
import { backToTopBlock } from './backtotop.mjs';

const HEAD_START = '<!-- PWA. See tools/lib/pwa.mjs. -->';
const HEAD_END = '<!-- /PWA head -->';
const BOOT_START = '<!-- PWA boot. See tools/lib/pwa.mjs. -->';
const BOOT_END = '<!-- /PWA boot -->';

const THEME = '#0b0a0c';
const PINK = '#ff2e7e';

export function manifestText() {
  const icon = (src, sizes, purpose) => ({ src, sizes, type: 'image/png', purpose });
  const manifest = {
    name: 'GTADROPZ',
    short_name: 'GTADROPZ',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: THEME,
    theme_color: THEME,
    icons: [
      icon('/icon-192.png', '192x192', 'any'),
      icon('/icon-512.png', '512x512', 'any'),
      icon('/icon-512-maskable.png', '512x512', 'maskable'),
    ],
    shortcuts: [
      { name: 'Map', short_name: 'Map', url: '/map', icons: [icon('/icon-192.png', '192x192', 'any')] },
      { name: 'All Intel', short_name: 'All Intel', url: '/intel/', icons: [icon('/icon-192.png', '192x192', 'any')] },
    ],
  };
  return JSON.stringify(manifest, null, 2) + '\n';
}

// theme: true adds the theme-color meta. Pages that already have one pass false
// so the tag is not doubled.
export function pwaHead({ theme = false } = {}) {
  const themeTag = theme ? `<meta name="theme-color" content="${THEME}">\n` : '';
  return `${HEAD_START}
<link rel="manifest" href="/manifest.webmanifest">
${themeTag}<link rel="apple-touch-icon" href="/apple-touch-icon.png" sizes="180x180">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="GTADROPZ">
<script>if(matchMedia("(display-mode:standalone)").matches||navigator.standalone)document.documentElement.classList.add("standalone")</script>
<style>
html.standalone .stage{height:calc(100vh - var(--top, 64px) - env(safe-area-inset-top, 0px) - 1px);height:calc(100dvh - var(--top, 64px) - env(safe-area-inset-top, 0px) - 1px);min-height:0;max-height:none}
@media (max-width:860px){html.standalone .stage{height:calc(100vh - var(--top, 64px) - env(safe-area-inset-top, 0px) - 1px);height:calc(100dvh - var(--top, 64px) - env(safe-area-inset-top, 0px) - 1px);min-height:0;max-height:none}}
html.standalone .top{padding-top:env(safe-area-inset-top, 0px)}
.pwa-hint{position:fixed;z-index:80;left:max(12px, env(safe-area-inset-left, 0px));right:max(12px, env(safe-area-inset-right, 0px));bottom:calc(12px + env(safe-area-inset-bottom, 0px));display:flex;align-items:center;gap:10px;padding:10px 12px;background:#151318;color:#fff3e4;border:2px solid ${PINK};box-shadow:4px 4px 0 ${PINK};font:700 14px/1.35 "DM Sans", system-ui, sans-serif}
.pwa-hint[hidden]{display:none}
.pwa-hint p{margin:0;flex:1;min-width:0}
.pwa-hint button{font:700 12px/1 "DM Sans", system-ui, sans-serif;letter-spacing:.06em;text-transform:uppercase;cursor:pointer;min-height:40px}
.pwa-hint .pwa-go{background:${PINK};color:${THEME};border:0;padding:0 12px}
.pwa-hint .pwa-no{background:none;color:#fff3e4;border:2px solid #2a2630;padding:0 10px}
.pwa-hint.on-map{right:calc(68px + env(safe-area-inset-right, 0px))}
html.standalone .pwa-hint{display:none}
@media print{.pwa-hint{display:none}}
</style>
${HEAD_END}`;
}

export function pwaBoot() {
  return `${BOOT_START}
<div class="pwa-hint" role="region" aria-label="Install the app" hidden>
  <p></p>
  <button class="pwa-go" type="button" hidden>Install</button>
  <button class="pwa-no" type="button">Not now</button>
</div>
<script>
(function () {
  var KEY = "gtadropz-install-dismissed";
  function installed() {
    return matchMedia("(display-mode: standalone)").matches || matchMedia("(display-mode: fullscreen)").matches || navigator.standalone === true;
  }
  if (installed()) document.documentElement.classList.add("standalone");
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(function () {});
    });
  }
  function dismissed() { try { return localStorage.getItem(KEY) === "1"; } catch (e) { return false; } }
  function remember() { try { localStorage.setItem(KEY, "1"); } catch (e) {} }
  function phone() {
    var ua = navigator.userAgent || "";
    if (/iPad|Tablet/i.test(ua) && !/iPhone/.test(ua)) return false;
    if (/iPhone|iPod/.test(ua)) return true;
    if (/Android/.test(ua) && /Mobile/.test(ua)) return true;
    return matchMedia("(max-width: 540px) and (pointer: coarse)").matches;
  }
  var bar = document.querySelector(".pwa-hint");
  if (!bar || !phone() || installed() || dismissed()) return;
  var text = bar.querySelector("p");
  var go = bar.querySelector(".pwa-go");
  var no = bar.querySelector(".pwa-no");
  if (/^\\/map(\\.html)?$/.test(location.pathname)) bar.classList.add("on-map");
  function hide() { bar.hidden = true; }
  no.addEventListener("click", function () { remember(); hide(); });
  var deferred = null;
  window.addEventListener("beforeinstallprompt", function (e) {
    if (!phone() || installed() || dismissed()) return;
    e.preventDefault();
    deferred = e;
    text.textContent = "Install the app";
    go.hidden = false;
    bar.hidden = false;
  });
  go.addEventListener("click", function () {
    if (!deferred) return;
    deferred.prompt();
    deferred.userChoice.then(function () { deferred = null; remember(); hide(); });
  });
  var ios = /iPhone|iPod/.test(navigator.userAgent || "");
  if (ios && !deferred) {
    window.setTimeout(function () {
      if (installed() || dismissed() || !bar.hidden) return;
      text.textContent = "Share, then Add to Home Screen.";
      go.hidden = true;
      bar.hidden = false;
    }, 1200);
  }
})();
</script>
${BOOT_END}`;
}

function replaceBlock(html, start, end, block) {
  const i = html.indexOf(start);
  if (i === -1) return null;
  const j = html.indexOf(end, i);
  if (j === -1) return null;
  return html.slice(0, i) + block + html.slice(j + end.length);
}

// Add or refresh the head tags and the boot snippet. Pages without a head
// (the Google verification file) are left alone.
export function withPwa(html) {
  if (!html.includes('</head>')) return html;
  const head = pwaHead({ theme: !html.includes('name="theme-color"') });
  let out = replaceBlock(html, HEAD_START, HEAD_END, head);
  if (out == null) {
    const i = html.indexOf('</head>');
    out = html.slice(0, i) + head + '\n' + html.slice(i);
  }
  if (!out.includes('</body>')) return out;
  const boot = pwaBoot();
  const swapped = replaceBlock(out, BOOT_START, BOOT_END, boot);
  if (swapped != null) return swapped;
  const k = out.lastIndexOf('</body>');
  return out.slice(0, k) + boot + '\n' + out.slice(k);
}

export function serviceWorkerText() {
  const file = join(dirname(fileURLToPath(import.meta.url)), '../pwa/sw.js');
  return readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
}

export function offlineHtml() {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Offline · GTADROPZ</title>
<meta name="description" content="You are offline. The map and pages you already opened still work on this phone.">
<meta name="robots" content="noindex">
<meta name="theme-color" content="${THEME}">
${pwaHead()}
<style>
body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:calc(32px + env(safe-area-inset-top, 0px)) 20px calc(32px + env(safe-area-inset-bottom, 0px));background:${THEME};color:#fff3e4;font:400 17px/1.5 "DM Sans", system-ui, sans-serif;text-align:center}
h1{margin:0 0 8px;font:400 clamp(3rem, 12vw, 5rem)/.9 Anton, Impact, sans-serif;text-transform:uppercase}
p{margin:0 auto 22px;max-width:36ch;color:#b7aeb9}
a{display:inline-flex;align-items:center;min-height:48px;margin:6px;padding:0 18px;background:#fff3e4;color:${THEME};text-decoration:none;letter-spacing:.06em;text-transform:uppercase;font-weight:700;box-shadow:4px 4px 0 ${PINK}}
</style>
</head>
<body>
<main>
  <h1>Offline</h1>
  <p>You are offline. The map and pages you already opened still work. Reconnect for new guides.</p>
  <p><a href="/">Home</a><a href="/map">Map</a><a href="/intel/">All Intel</a></p>
</main>
${analyticsSnippet()}
${backToTopBlock()}
${pwaBoot()}
</body>
</html>
`;
}
