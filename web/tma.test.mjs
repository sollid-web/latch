// Latch as a Telegram Mini App: loads the built site in a phone browser that pretends to be Telegram's web view
// (window.TelegramWebviewProxy + Telegram's launch data in the URL) and checks what Telegram would see.
// Offline. Run: node scripts/build-web.mjs && node web/tma.test.mjs
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { createRequire } from 'node:module'; import { fileURLToPath, pathToFileURL } from 'node:url';
const pwPath = process.env.PLAYWRIGHT || (() => {
  try { return createRequire(import.meta.url).resolve('playwright'); } catch { /* not local */ }
  try { return createRequire(path.join(process.execPath, '..', '..', 'lib', 'node_modules', 'x.js')).resolve('playwright'); } catch { /* not global */ }
  try { return createRequire('/opt/node-tools/x.js').resolve('playwright'); } catch { return 'playwright'; }
})();
const pw = (await import(pwPath.startsWith('/') ? pathToFileURL(pwPath).href : pwPath)).default; const { chromium, devices } = pw;
const dir = process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const srv = http.createServer((q, r) => { const f = path.join(dir, new URL(q.url, 'http://x').pathname === '/' ? 'index.html' : new URL(q.url,'http://x').pathname); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'image/png' }); r.end(fs.readFileSync(f)); }).listen(8777);
let fails = 0; const ok = (n, c, x = '') => { console.log(`${c ? 'ok  ' : 'FAIL'}  ${n}${x ? '  · ' + x : ''}`); if (!c) fails++; };
const b = await chromium.launch();
const proxy = () => { window.__ev = []; window.TelegramWebviewProxy = { postEvent: (t, d) => window.__ev.push([t, d, performance.now()]) };
  let first = null; Object.defineProperty(window, 'Telegram', { configurable: true, get() { if (first == null) { first = performance.now(); window.__tgRead = first; } return undefined; } }); };

// 1. launched from the bot's "Try the demo" button on Android
let ctx = await b.newContext({ ...devices['Pixel 7'] });
let p = await ctx.newPage(); await p.addInitScript(proxy);
const errs = []; p.on('pageerror', (e) => errs.push(e.message));
await p.goto('http://127.0.0.1:8777/?tg=1&p=demo#tgWebAppData=query_id%3Dx&tgWebAppVersion=8.0&tgWebAppPlatform=android&tgWebAppThemeParams=%7B%7D');
await p.waitForFunction(() => window.__latch?.page, null, { timeout: 15000 });
let ev = await p.evaluate(() => window.__ev.map((e) => e[0]));
ok('tells Telegram it is ready and expands', ev.includes('web_app_ready') && ev.includes('web_app_expand'), ev.join(','));
ok('header colour matched to Latch', await p.evaluate(() => window.__ev.some((e) => e[0] === 'web_app_set_header_color' && JSON.parse(e[1]).color === '#0c1714')));
ok('launch link becomes the demo page', (await p.evaluate(() => window.__latch.page)) === 'demo' && (await p.evaluate(() => location.hash)) === '#/demo', await p.evaluate(() => location.pathname + location.search + location.hash));
ok('Telegram launch data leaves the address bar', !(await p.evaluate(() => location.href)).includes('tgWebApp'));
ok('page is marked as inside Telegram', await p.evaluate(() => document.documentElement.classList.contains('tg')));
ok('no page errors', errs.length === 0, errs.join(' | ').slice(0, 200));
// 2. outside link goes through Telegram
await p.evaluate(() => { location.hash = '#/home'; });
await p.waitForTimeout(300);
const before = p.url();
await p.locator('footer a', { hasText: 'GitHub' }).click();
await p.waitForTimeout(300);
const open = await p.evaluate(() => window.__ev.filter((e) => e[0] === 'web_app_open_link').map((e) => JSON.parse(e[1]).url));
ok('GitHub link opens through Telegram, page stays', open.some((u) => u.includes('github.com/sollid-web/latch')) && p.url() === before, open.join(','));
// 2b. window.open (how OKX Connect opens the wallet) goes through Telegram
const wo = await p.evaluate(() => { const n = window.__ev.length;
  const r = [window.open('okxwallet://web3/wallet/connect?param=x', '_blank'), window.open('https://web3link.okx.com/ul/connect?topic=abc', '_blank'), window.open('tg://resolve?domain=okblatchbot&appname=app&startapp=demo')];
  return { r, ev: window.__ev.slice(n).map((e) => [e[0], JSON.parse(e[1])]) }; });
ok('window.open of the OKX universal link opens through Telegram', wo.ev.some(([t, d]) => t === 'web_app_open_link' && d.url === 'https://web3link.okx.com/ul/connect?topic=abc'), JSON.stringify(wo.ev));
ok('window.open of an app scheme is skipped (caller falls back to https)', wo.r[0] === null && !wo.ev.some(([, d]) => String(d.url || '').startsWith('okxwallet:')));
ok('window.open of tg://resolve stays in Telegram', wo.ev.some(([t, d]) => t === 'web_app_open_tg_link' && d.path_full === '/okblatchbot/app?startapp=demo'));
ok('an approval link Telegram cannot open shows "Approve in OKX Wallet"', await p.evaluate(() => { window.open('okxwallet://web3?stack=true', '_blank'); return /Approve in OKX Wallet/.test(document.querySelector('[role=alert]')?.textContent || ''); }));
await p.evaluate(() => document.querySelector('[role=alert] button')?.click());
// 3. reload keeps Telegram mode
await p.reload(); await p.waitForFunction(() => window.__latch?.page, null, { timeout: 15000 });
ok('a reload stays in Telegram mode', await p.evaluate(() => document.documentElement.classList.contains('tg') && window.__ev.some((e) => e[0] === 'web_app_ready')));
// 4. wallet picker
await p.evaluate(() => { location.hash = '#/vaults'; }); await p.waitForTimeout(300);
await p.locator('[data-a="connect"]').first().click();
await p.waitForSelector('.picker', { timeout: 5000 });
const pick = await p.locator('.picker').innerText();
ok('picker offers the OKX Wallet app', /OKX Wallet app/.test(pick), pick.replace(/\s+/g, ' ').slice(0, 160));
ok('no okxwallet:// link that Telegram cannot open', (await p.locator('.picker a[href^="okxwallet:"]').count()) === 0);
await ctx.close();

// 6. SDK reads Telegram launch data before Latch tidies the URL
ctx = await b.newContext({ ...devices['Pixel 7'] }); p = await ctx.newPage(); await p.addInitScript(proxy);
await p.goto('http://127.0.0.1:8777/?tg=1#tgWebAppData=x&tgWebAppVersion=8.0');
await p.waitForFunction(() => window.__latch?.page, null, { timeout: 15000 });
const t = await p.evaluate(() => ({ read: window.__tgRead, ready: window.__ev.find((e) => e[0] === 'web_app_ready')?.[2] }));
ok('OKX Connect looked at Telegram before the URL was tidied', t.read != null && t.ready != null && t.read < t.ready, JSON.stringify(t));
await ctx.close();

// 7. ordinary browser: nothing changes (and a phone approval gets a tap-to-open banner)
ctx = await b.newContext({ ...devices['Pixel 7'] }); p = await ctx.newPage();
await p.addInitScript(() => { window.__ev = []; });
await p.goto('http://127.0.0.1:8777/#/demo'); await p.waitForFunction(() => window.__latch?.page, null, { timeout: 15000 });
ok('outside Telegram: no Telegram mode, routes as before', !(await p.evaluate(() => document.documentElement.classList.contains('tg'))) && (await p.evaluate(() => window.__latch.page)) === 'demo');
await p.locator('[data-a="connect"]').first().click(); await p.waitForSelector('.picker');
ok('outside Telegram: the okxwallet:// link is still offered', (await p.locator('.picker a[href^="okxwallet:"]').count()) > 0);
ok('phone browser: an approval shows a banner with an Open OKX Wallet link', await p.evaluate(() => { window.open('okxwallet://web3?stack=true', '_self'); const h = document.querySelector('[role=alert] a'); return !!h && h.getAttribute('href') === 'okxwallet://web3?stack=true'; }));
await p.evaluate(() => document.querySelector('[role=alert] button')?.click());
ok('phone picker has no "No wallet in this browser" line', !/No wallet in this browser/.test(await p.locator('.picker').innerText()));
await p.locator('.picker [data-a="pick"][data-id="okx"]').click();
await p.waitForTimeout(7000);
const after = await p.locator('.picker').innerText();
ok('while waiting, an "Open OKX Wallet" button offers OKX\'s link for a real tap (live OKX relay)', (await p.locator('.picker [data-a="openWallet"]').count()) === 1 && /^https:\/\/web3link\.okx\.com\//.test(await p.evaluate(() => window.__latch.walletLink)), await p.evaluate(() => window.__latch.walletLink.slice(0, 50)));
ok('no false "did not open" error while waiting for the wallet', !/did not open by itself/.test(after) && (await p.locator('.picker [role=alert]').count()) === 0, after.replace(/\s+/g, ' ').slice(0, 140));
await b.close(); srv.close();
console.log(fails ? `${fails} FAILED` : 'all Mini App checks passed'); process.exit(fails ? 1 : 0);
