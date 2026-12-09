// Visitor counter for GTADROPZ: GoatCounter (https://www.goatcounter.com).
// Cookieless, no personal data stored, free for a site this size. No cookie banner needed.
//
// The build puts the snippet below just before </body> on every page in dist/:
//   - pages tools/intel/build.mjs generates (the intel pages and about/privacy/contact/disclosure/legal)
//   - dist/challenges.html from tools/build-challenges.mjs
//   - the hand-written pages (index, map, howto, spots, 404), which tools/intel/build.mjs patches in place
//
// TO SWITCH IT ON: replace GOATCOUNTER_CODE with the account name Scotty picks at
// https://www.goatcounter.com/signup (his dashboard is then https://<account-name>.goatcounter.com),
// then rebuild: node tools/intel/build.mjs && node tools/build-challenges.mjs
// While the placeholder is still there, the snippet does nothing and loads nothing.
// It also does nothing on deploy previews, branch deploys or localhost, so only real visits
// to gtadropz.com are counted.

export const GOATCOUNTER_CODE = 'GOATCOUNTER-SITE-CODE-HERE'; // <-- PLACEHOLDER: put Scotty's GoatCounter account name here
const PLACEHOLDER = 'GOATCOUNTER-SITE-CODE-HERE';
const START = '<!-- Visitor counter (GoatCounter). See tools/lib/analytics.mjs. -->';
const END = '<!-- /Visitor counter -->';

export function analyticsSnippet(code = GOATCOUNTER_CODE) {
  const on = code !== PLACEHOLDER && /^[a-z0-9-]+$/i.test(code);
  const load = on
    ? `if(location.hostname!=='gtadropz.com'&&location.hostname!=='www.gtadropz.com')return;
var s=document.createElement('script');s.async=true;s.src='https://gc.zgo.at/count.js';s.setAttribute('data-goatcounter','https://${code}.goatcounter.com/count');document.head.appendChild(s);`
    : `/* Off until the GoatCounter site code replaces ${PLACEHOLDER} in tools/lib/analytics.mjs. */`;
  return `${START}
<script>(function(){${load}})();</script>
${END}`;
}

// Put the snippet before </body>. If an older copy is there, replace it, so a new site code
// reaches every page on the next build. Pages without </body> (the Google verification file) are left alone.
export function withAnalytics(html, code = GOATCOUNTER_CODE) {
  const snippet = analyticsSnippet(code);
  const i = html.indexOf(START);
  if (i !== -1) {
    const j = html.indexOf(END, i);
    if (j === -1) return html;
    return html.slice(0, i) + snippet + html.slice(j + END.length);
  }
  const k = html.lastIndexOf('</body>');
  if (k === -1) return html;
  return html.slice(0, k) + snippet + '\n' + html.slice(k);
}

export function hasAnalytics(html) {
  return html.includes(START) && html.includes(END);
}
