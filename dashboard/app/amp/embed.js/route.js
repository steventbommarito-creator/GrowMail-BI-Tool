// The script resellers paste into their page. It adds the builder in a frame
// and, at checkout, sends the customer on to the reseller's own checkout.
const SCRIPT = `(function () {
  var s = document.currentScript; if (!s) return;
  var base = new URL(s.src).origin;
  var box = document.querySelector(s.getAttribute('data-target') || '#mail-builder');
  var key = s.getAttribute('data-partner');
  if (!box || !key) { console.error('Mail builder: check data-target and data-partner.'); return; }
  var f = document.createElement('iframe');
  f.src = base + '/amp/e/' + encodeURIComponent(key) + '?origin=' + encodeURIComponent(location.origin);
  f.title = 'Direct mail order builder';
  f.style.cssText = 'display:block;width:100%;border:0;height:' + (parseInt(s.getAttribute('data-height'), 10) || 860) + 'px';
  window.addEventListener('message', function (e) {
    if (e.origin !== base || e.source !== f.contentWindow || !e.data || e.data.source !== 'mail-builder') return;
    if (e.data.type === 'checkout_started') {
      var to = new URL(e.data.url, base);
      if (to.protocol === 'https:' || to.hostname === 'localhost') location.assign(to.href);
      return;
    }
    box.dispatchEvent(new CustomEvent('mail-builder', { detail: { type: e.data.type, step: e.data.step } }));
  });
  box.replaceChildren(f);
})();
`;
export const dynamic = 'force-static';
export const GET = () => new Response(SCRIPT, { headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff' } });
