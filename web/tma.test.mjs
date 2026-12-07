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

// 7. ordinary browser: nothing changes
ctx = await b.newContext({ ...devices['Pixel 7'] }); p = await ctx.newPage();
await p.addInitScript(() => { window.__ev = []; });
await p.goto('http://127.0.0.1:8777/#/demo'); await p.waitForFunction(() => window.__latch?.page, null, { timeout: 15000 });
ok('outside Telegram: no Telegram mode, routes as before', !(await p.evaluate(() => document.documentElement.classList.contains('tg'))) && (await p.evaluate(() => window.__latch.page)) === 'demo');
await p.locator('[data-a="connect"]').first().click(); await p.waitForSelector('.picker');
ok('outside Telegram: the okxwallet:// link is still offered', (await p.locator('.picker a[href^="okxwallet:"]').count()) > 0);
await b.close(); srv.close();
console.log(fails ? `${fails} FAILED` : 'all Mini App checks passed'); process.exit(fails ? 1 : 0);
