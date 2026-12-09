// "Back to top" button for GTADROPZ. Scotty asked for it on 9 Dec 2026.
//
// The build puts the block below just before </body> on every page in dist/, the same way the
// visitor counter goes on (tools/lib/analytics.mjs). The full-screen /map page is skipped on
// purpose: its zoom and compass controls already sit in the bottom-right corner.
//
// - Small round button, bottom-right: yellow with an ink border and a pink offset shadow (neon look).
// - Hidden until the visitor scrolls down about one screen (0.9 x the window height).
// - Click: smooth scroll to the top. With "reduce motion" on, it jumps instead.
// - It sits about 64px above the bottom so the "Powered by Netlify" pill (bottom-right) stays clear.
//   If that badge goes away, lowering --btt-bottom is optional.

const START = '<!-- Back to top. See tools/lib/backtotop.mjs. -->';
const END = '<!-- /Back to top -->';
const SKIP = new Set(['map.html', 'dist/map.html']);

const BLOCK = `${START}
<style>
.btt{--btt-bottom:64px;position:fixed;right:calc(14px + env(safe-area-inset-right,0px));bottom:calc(var(--btt-bottom) + env(safe-area-inset-bottom,0px));z-index:90;width:48px;height:48px;border-radius:50%;border:2px solid #0b0a0c;background:#ffd23f;color:#0b0a0c;box-shadow:3px 3px 0 #ff2e7e,0 0 14px rgba(255,46,126,.55);display:grid;place-items:center;padding:0;cursor:pointer;opacity:0;visibility:hidden;transform:translateY(8px);transition:opacity .2s,transform .2s,visibility 0s linear .2s}
.btt.on{opacity:1;visibility:visible;transform:none;transition:opacity .2s,transform .2s}
.btt:hover{background:#fff36b}
.btt:focus-visible{outline:3px solid #19e3d0;outline-offset:2px}
.btt svg{width:22px;height:22px;display:block}
@media (prefers-reduced-motion:reduce){.btt{transition:none}}
@media print{.btt{display:none}}
</style>
<button class="btt" type="button" aria-label="Back to top" hidden><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 4l-8 8h5v8h6v-8h5z" fill="currentColor"/></svg></button>
<script>(function(){var b=document.querySelector('.btt');if(!b)return;b.hidden=false;var tick=false;
function upd(){tick=false;b.classList.toggle('on',window.scrollY>window.innerHeight*0.9);}
addEventListener('scroll',function(){if(!tick){tick=true;requestAnimationFrame(upd);}},{passive:true});
addEventListener('resize',upd,{passive:true});upd();
b.addEventListener('click',function(){var reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
window.scrollTo({top:0,behavior:reduce?'auto':'smooth'});
var t=document.querySelector('h1')||document.body;if(!t.hasAttribute('tabindex'))t.setAttribute('tabindex','-1');
try{t.focus({preventScroll:true});}catch(e){}});})();</script>
${END}`;

export function backToTopBlock() { return BLOCK; }

// Add or refresh the block before </body>. Pages without </body> and the /map page are left alone;
// if the map page ever got a copy, it is removed.
export function withBackToTop(html, file = '') {
  const i = html.indexOf(START);
  if (SKIP.has(String(file).replace(/^\.?\//, ''))) {
    if (i === -1) return html;
    const j = html.indexOf(END, i);
    if (j === -1) return html;
    return (html.slice(0, i) + html.slice(j + END.length)).replace(/\n\n\n+/g, '\n\n');
  }
  if (i !== -1) {
    const j = html.indexOf(END, i);
    if (j === -1) return html;
    return html.slice(0, i) + BLOCK + html.slice(j + END.length);
  }
  const k = html.lastIndexOf('</body>');
  if (k === -1) return html;
  return html.slice(0, k) + BLOCK + '\n' + html.slice(k);
}
