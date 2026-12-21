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

export const GOATCOUNTER_CODE = 'gtadropz'; // <-- PLACEHOLDER: put Scotty's GoatCounter account name here
const PLACEHOLDER = 'GOATCOUNTER-SITE-CODE-HERE';
const START = '<!-- Visitor counter (GoatCounter). See tools/lib/analytics.mjs. -->';
const END = '<!-- /Visitor counter -->';

// Events (GoatCounter "event": true; they show under Events on the dashboard, not as page views):
//   map-open             a click on any link to /map from a page that is not a guide
//   map-open/<guide>     the same click on a guide page. Title: "Pin link" (a /map#p= link, such as the
//                        guide's "Open on the map") or "Other map link" (the menu). Filter the dashboard
//                        on "map-open" to see every map open together, as before.
//   next-guide/<guide>   a click on a guide page to a different guide (related list, a link in the steps,
//                        a "next" link, a photo that opens another guide). Title: "to <slug>".
//   proof-video/<guide>  on a guide page: a play of a clip on the page (started by the reader, not autoplay),
//                        a press of a YouTube play button (data-yt), or a link to a video on YouTube,
//                        youtu.be, TikTok or Twitch. Channel and profile links do not count.
//                        Title: "Clip on the page", "YouTube player" or "Video link <site>".
//   signup-submit        the patch alerts form is sent (tools/lib/alerts.mjs). A sent form, not a
//                        confirmed subscriber: Netlify Forms (spam filter, honeypot) decides that.
//   outbound-rockstar    a click on a link to rockstargames.com (title = the page it goes to)
// <guide> is the last part of a guide's address, /intel/<category>/<guide>/ (never /intel/submit/thanks/).
// It is the only page detail in an event name. Nothing from the query string, the #hash, the search
// box or a form field goes into any event, and nothing about the visitor.
// Each event is sent at most once per page view for the same name and title, so a double click or a
// double submit counts once. Coming back to the page (a reload, or Back) is a new view.
// New links need no markup: the source is read from the page address and the target from the link.
// Clicks are counted in the capture phase, so they register before the browser leaves the page.
// Nothing here runs off gtadropz.com, the same as the counter itself.
const EVENTS = `var sent={};function ev(p,t){t=t||p;var k=p+'|'+t,g=window.goatcounter;if(sent[k]||!g||!g.count)return;sent[k]=1;g.count({path:p,title:t,event:true});}
addEventListener('pageshow',function(e){if(e.persisted)sent={};});
function guide(p){var m=/^\\/intel\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/$/.exec(p);return m&&m[1]!=='submit'?m[2]:'';}
var G=guide(location.pathname),VID=/^((www|m)\\.)?(youtube\\.com\\/(watch|shorts\\/.|live\\/.)|youtu\\.be\\/.|tiktok\\.com\\/@[^\\/]+\\/video\\/|twitch\\.tv\\/(videos\\/|[^\\/]+\\/clip\\/))|^clips\\.twitch\\.tv\\/./;
document.addEventListener('click',function(e){var x=e.target;if(!x||!x.closest)return;
if(G&&x.closest('[data-yt]')){ev('proof-video/'+G,'YouTube player');return;}
var a=x.closest('a[href]');if(!a)return;var u;try{u=new URL(a.href,location.href);}catch(z){return;}
if(u.host===location.host){if(/^\\/map(\\.html)?$/.test(u.pathname)){if(G)ev('map-open/'+G,/^#p=/.test(u.hash)?'Pin link':'Other map link');else ev('map-open','Open the map');}
else{var d=G&&guide(u.pathname);if(d&&d!==G)ev('next-guide/'+G,'to '+d);}}
else if(/(^|\\.)rockstargames\\.com$/.test(u.hostname))ev('outbound-rockstar',u.hostname+u.pathname);
else if(G&&VID.test(u.hostname+u.pathname))ev('proof-video/'+G,'Video link '+u.hostname.replace(/^(www|m)\\./,''));},true);
document.addEventListener('play',function(e){var v=e.target;if(!G||!v||v.tagName!=='VIDEO'||v.autoplay)return;var n=navigator.userActivation;if(n&&!n.isActive)return;ev('proof-video/'+G,'Clip on the page');},true);
document.addEventListener('submit',function(e){var f=e.target;if(f&&f.getAttribute&&f.getAttribute('name')==='patch-alerts')ev('signup-submit','Patch alerts signup');},true);`;

export function analyticsSnippet(code = GOATCOUNTER_CODE) {
  const on = code !== PLACEHOLDER && /^[a-z0-9-]+$/i.test(code);
  const load = on
    ? `if(location.hostname!=='gtadropz.com'&&location.hostname!=='www.gtadropz.com')return;
var s=document.createElement('script');s.async=true;s.src='https://gc.zgo.at/count.js';s.setAttribute('data-goatcounter','https://${code}.goatcounter.com/count');document.head.appendChild(s);
${EVENTS}`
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
