// Latch inside Telegram (a Mini App opened from @okblatchbot).
//
// Telegram opens https://okblatch.xyz/?tg=1[&p=<page>] in its own web view and adds its launch data to the URL hash
// (#tgWebAppData=…&tgWebAppPlatform=…). This file:
//  - notices that, and remembers it for reloads in this tab;
//  - tells Telegram the app is ready, expands it to full height, and matches Telegram's header to Latch's colours;
//  - turns the launch URL into the page's own hash route (#/demo, #/vaults, …), after OKX Connect has read
//    Telegram's launch data (it reads it when the bundle loads, so the redirect back to Telegram works);
//  - opens outside links (OKLink, GitHub) through Telegram, which a Mini App needs on iOS and Android.
//
// Telegram's own SDK script is not loaded: this talks to Telegram with the same small documented calls
// (TelegramWebviewProxy on phones, window.external on desktop, postMessage on web), so the page keeps working
// offline-first and nothing outside okblatch.xyz runs in it.

const KEY = 'latch.tg';
const hashParams = (() => { try { return new URLSearchParams(location.hash.replace(/^#/, '')); } catch { return new URLSearchParams(); } })();
const query = (() => { try { return new URLSearchParams(location.search); } catch { return new URLSearchParams(); } })();
const fromTelegram = hashParams.has('tgWebAppData') || hashParams.has('tgWebAppPlatform') || query.get('tg') === '1';
const remembered = (() => { try { return sessionStorage.getItem(KEY) === '1'; } catch { return false; } })();

/** True when Latch is open inside Telegram. */
export const inTelegram = typeof window !== 'undefined' && (fromTelegram || remembered || !!window.TelegramWebviewProxy);
export const tgPlatform = hashParams.get('tgWebAppPlatform') || (() => { try { return sessionStorage.getItem(KEY + '.platform') || ''; } catch { return ''; } })();

function postEvent(eventType, eventData = {}) {
  try {
    if (window.TelegramWebviewProxy?.postEvent) return window.TelegramWebviewProxy.postEvent(eventType, JSON.stringify(eventData));
    if (window.external && 'notify' in window.external) return window.external.notify(JSON.stringify({ eventType, eventData }));
    if (window.parent && window.parent !== window) return window.parent.postMessage(JSON.stringify({ eventType, eventData }), '*');
  } catch { /* not inside Telegram after all */ }
}

/** Open an outside https link. Inside Telegram it goes through Telegram (t.me links stay in Telegram). */
export function openOutside(url) {
  if (!inTelegram) { window.open(url, '_blank', 'noopener'); return; }
  let u; try { u = new URL(url, location.href); } catch { return; }
  if (u.hostname === 't.me') postEvent('web_app_open_tg_link', { path_full: u.pathname + u.search });
  else if (u.protocol === 'https:' || u.protocol === 'http:') postEvent('web_app_open_link', { url: u.toString() });
}

// OKX Connect opens the wallet with window.open only after a round trip to OKX's relay. When that takes more than a few
// seconds, phone browsers (and Telegram) no longer count it as following the person's tap and block it without a word
// (seen on a phone, 7 Dec: Chrome and Telegram both sat on "waiting"). So every wallet link it opens is remembered, and
// the page offers a button: a real tap, which nothing blocks.
const WALLET_RE = /^okx(wallet)?:|^https:\/\/(web3link|link)\.okx\.com\//i;
const phone = typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
let walletCb = null;
export let lastWalletLink = '';
/** Called with each wallet link OKX Connect tries to open. */
export function onWalletLink(cb) { walletCb = cb; }
function sawWalletLink(s) {
  if (!WALLET_RE.test(s)) return;
  lastWalletLink = s;
  try { walletCb?.(s); } catch { /* UI only */ }
  if (/^okxwallet:\/\/web3\?stack=true/i.test(s) && (inTelegram || phone)) showSwitchHint(s); // an approval is waiting
}
if (typeof window !== 'undefined') {
  const o = window.open.bind(window);
  window.open = (u, t, f) => { sawWalletLink(String(u || '')); return o(u, t, f); };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') setTimeout(hideSwitchHint, 1500); });
}

let hint = null;
function hideSwitchHint() { if (hint) { hint.remove(); hint = null; } }
function showSwitchHint(link) {
  hideSwitchHint();
  hint = document.createElement('div');
  hint.setAttribute('role', 'alert');
  hint.style.cssText = 'position:fixed;left:12px;right:12px;bottom:calc(84px + env(safe-area-inset-bottom));z-index:1000;padding:14px 16px;'
    + 'border-radius:12px;background:#e3b04b;color:#1b1405;font:500 15px/1.4 var(--sans,system-ui);box-shadow:0 8px 30px rgba(0,0,0,.5)';
  hint.innerHTML = '<b>Approve in OKX Wallet.</b> Your request is waiting there. '
    + (inTelegram ? 'Switch to the OKX Wallet app, approve, then come back to Telegram: this page carries on by itself.'
      : `<a href="${link}" style="display:inline-block;margin-top:8px;padding:8px 14px;border-radius:8px;background:#1b1405;color:#f2c86d;text-decoration:none;font-weight:600">Open OKX Wallet</a><br><small>Approve, then come back here: this page carries on by itself.</small>`)
    + '<button type="button" aria-label="Close" style="position:absolute;top:6px;right:10px;background:none;border:0;font:600 20px/1 system-ui;color:#1b1405">×</button>';
  hint.querySelector('button').onclick = hideSwitchHint;
  document.body.appendChild(hint);
}

const PAGES = new Set(['home', 'demo', 'try', 'create', 'vaults', 'chip', 'activity', 'agents', 'safety', 'roadmap']);

/** Call once, before the router reads the hash. Returns true inside Telegram. */
export function startTelegram() {
  if (!inTelegram) return false;
  try { sessionStorage.setItem(KEY, '1'); if (tgPlatform) sessionStorage.setItem(KEY + '.platform', tgPlatform); } catch { /* private mode */ }
  document.documentElement.classList.add('tg');
  postEvent('web_app_ready');
  postEvent('web_app_expand');
  postEvent('web_app_set_header_color', { color: '#0c1714' });
  postEvent('web_app_set_background_color', { color: '#0c1714' });
  postEvent('web_app_set_bottom_bar_color', { color: '#0c1714' });
  if (fromTelegram) { // launch URL → the page's own route; Telegram's launch data leaves the address bar
    const start = hashParams.get('tgWebAppStartParam') || query.get('p') || '';
    const page = PAGES.has(start) ? start : '';
    const keep = location.hash && !hashParams.has('tgWebAppData') && !hashParams.has('tgWebAppPlatform') ? location.hash : '';
    history.replaceState(null, '', location.pathname + (keep || (page ? '#/' + page : '')));
  }
  // window.open: Telegram's web view ignores it (found on a phone, 7 Dec: "OKX Wallet app" did nothing). OKX Connect
  // opens the wallet with window.open — first its okxwallet:// link, then, ~3 s later, its https universal link. Send
  // https links through Telegram, which hands web3link.okx.com to the OKX Wallet app. App-scheme links (okxwallet://,
  // wc:) cannot be opened from a Mini App, so they return null and the caller's https fallback takes over.
  const nativeOpen = window.open.bind(window); // already the watcher above; used for same-origin links only
  window.open = (url, target, features) => {
    sawWalletLink(String(url || ''));
    let u; try { u = new URL(String(url), location.href); } catch { return null; }
    if (u.origin === location.origin) return nativeOpen(url, target, features);
    if (u.protocol === 'https:' || u.protocol === 'http:') { openOutside(u.toString()); return null; }
    if (u.protocol === 'tg:') { // tg://resolve?domain=bot&appname=app&startapp=x → https://t.me/bot/app?startapp=x
      const q = u.searchParams; const d = q.get('domain');
      if (d) { const app = q.get('appname'); const s = q.get('startapp'); openOutside('https://t.me/' + d + (app ? '/' + app : '') + (s != null ? '?startapp=' + encodeURIComponent(s) : '')); }
      return null;
    }
    // An app link we cannot open: OKX Connect uses okxwallet://web3?stack=true to bring the wallet forward for each
    // approval (found on a phone, 7 Dec: "Saving strategy…" waited forever). The request is already waiting in the
    // wallet, so say so: the person switches to OKX Wallet, approves, and comes back.
    return null; // (an okxwallet:// approval link already showed the "Approve in OKX Wallet" banner above)
  };
  // Outside links: a Mini App's web view either ignores target=_blank or opens it inside itself with no way back.
  document.addEventListener('click', (e) => {
    const a = e.target.closest?.('a[href]');
    if (!a || a.dataset.a) return;
    const href = a.getAttribute('href');
    if (!href || href.startsWith('#')) return;
    let u; try { u = new URL(href, location.href); } catch { return; }
    if (u.origin === location.origin) return;
    if (u.protocol === 'https:' || u.protocol === 'http:') { e.preventDefault(); openOutside(u.toString()); }
  }, true);
  return true;
}
