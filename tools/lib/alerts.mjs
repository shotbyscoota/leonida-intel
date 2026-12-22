// "Get patch alerts": a one-field email signup that Netlify Forms collects. No outside service.
//
// The same form sits under the home page headline, at the end of the home page patch log and at the
// bottom of every guide. Netlify finds it in the static HTML at deploy time (data-netlify) and stores
// each signup under the form name "patch-alerts" (Netlify > Forms). Nothing is emailed by the site:
// the list is only collected here. "from" says which box was used. So the copy says waitlist and promises
// nothing about how often or how to unsubscribe: change ALERTS_LINE, the thanks page and the privacy page
// together once a real sender with an unsubscribe link exists.
// Bots: the hidden "bot-field" is a honeypot. Netlify drops any submission that fills it in.
// After a signup, Netlify sends the visitor to /alerts/thanks/ (made by tools/intel/build.mjs).
export const ALERTS_FORM = 'patch-alerts';
export const ALERTS_THANKS = '/alerts/thanks/';
export const ALERTS_LINE = 'Join the waitlist for patch alerts. Emails haven’t started yet, and when they do they’ll only cover patches and big GTA 6 news.';
export const ALERTS_BUTTON = 'Join the waitlist';

export function alertsForm(from, { heading = true } = {}) {
  const id = `alerts-${from}`;
  return `<form class="alerts" name="${ALERTS_FORM}" method="POST" action="${ALERTS_THANKS}" data-netlify="true" netlify-honeypot="bot-field" data-alerts="${from}">
  <input type="hidden" name="form-name" value="${ALERTS_FORM}">
  <input type="hidden" name="from" value="${from}">
  <p class="alerts-hp" hidden><label>Leave this empty <input name="bot-field" tabindex="-1" autocomplete="off"></label></p>
  ${heading ? `<label class="alerts-k" for="${id}">${ALERTS_LINE}</label>` : `<label class="vh" for="${id}">${ALERTS_LINE}</label>`}
  <div class="alerts-row"><input id="${id}" name="email" type="email" required maxlength="254" autocomplete="email" inputmode="email" placeholder="Your email"><button class="btn" type="submit">${ALERTS_BUTTON}</button></div>
</form>`;
}

// Styles shared by the home page (inline) and /intel pages (intel.css). Uses each page's own colour variables.
export const alertsCss = `.alerts{display:grid;gap:8px;max-width:520px;margin:0}
.alerts-k{font:700 15px/1.35 var(--body);color:var(--bone);text-transform:none;letter-spacing:0}
.alerts-row{display:flex;gap:10px;flex-wrap:wrap}
.alerts-row input{flex:1 1 150px;min-width:0;min-height:48px;padding:10px 14px;font:500 16px/1.2 var(--body);color:var(--ink,#0b0a0c);background:var(--bone,#fff3e4);border:2px solid var(--bone,#fff3e4);border-radius:0}
.alerts-row input:focus-visible{outline:3px solid var(--yellow,#ffd23f);outline-offset:2px}
.alerts-row .btn{min-height:48px;flex:0 0 auto}
.alerts-fine{margin:0;font:500 13px/1.4 var(--body);color:var(--mute)}
.alerts-box{border:2px solid var(--line);background:var(--ink-2,#141215);padding:clamp(16px,3vw,26px);margin:clamp(28px,4vw,44px) 0 0}
.alerts-box .alerts{max-width:620px}`;

// Fills each <!-- alerts:NAME --> ... <!-- /alerts:NAME --> block in a hand-written page with the
// current form, so the markup is the same on every page and changes in one place.
export function withAlerts(html) {
  return html.replace(/<!-- alerts:([a-z-]+) -->[\s\S]*?<!-- \/alerts:\1 -->/g, (m, from) => `<!-- alerts:${from} -->\n${alertsForm(from)}\n<!-- /alerts:${from} -->`);
}
