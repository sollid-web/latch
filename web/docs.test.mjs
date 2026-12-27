// Checks the user guide (/docs) in a real browser: every link in it leads somewhere, the figures match the live config,
// the app links to it and back, it fits phones, and outside links work inside Telegram. Needs no chain.
//   npm run build && node web/docs.test.mjs
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..'), dir = path.join(root, 'public');
const cfg = JSON.parse(fs.readFileSync(path.join(root, 'deployments/web-config.json'))), listed = JSON.parse(fs.readFileSync(path.join(root, 'deployments/pairs.json')));
const ok = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '  ' + x}`); if (!c) process.exitCode = 1; };
// the same rule as Cloudflare's: / → index.html, /docs → docs.html
const srv = http.createServer((q, r) => {
  const p = new URL(q.url, 'http://x').pathname, f = path.join(dir, p === '/' ? 'index.html' : path.extname(p) ? p : p + '.html');
  if (!f.startsWith(dir) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'image/png' }); r.end(fs.readFileSync(f));
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
const b = await chromium.launch();
const open = async (url, opt = {}, init) => {
  const c = await b.newContext({ viewport: { width: 1280, height: 900 }, ...opt }), p = await c.newPage(); p.errs = [];
  await p.route((u) => u.hostname !== '127.0.0.1', (r) => r.abort());
  p.on('pageerror', (e) => p.errs.push(e.message));
  if (init) await p.addInitScript(init);
  await p.goto(base + url); return p;
};

const p = await open('/docs');
const text = await p.locator('main').innerText();
const hrefs = await p.$$eval('a[href]', (as) => as.map((a) => a.getAttribute('href')));
const broken = await p.$$eval('a[href^="#"]', (as) => as.map((a) => a.hash.slice(1)).filter((id) => !document.getElementById(id)));
ok('every contents link has its section', !broken.length, broken.join());
const appPages = [...fs.readFileSync(path.join(root, 'web/app.js'), 'utf8').match(/const PAGES = (.*);/)[1].matchAll(/\['(\w+)'/g)].map((m) => m[1]);
ok('every link into the app names a page the app has', hrefs.filter((h) => h.startsWith('/#/')).every((h) => appPages.includes(h.slice(3))), hrefs.join());
ok('no missing values in the text', !/undefined|NaN|\[object|null/.test(text), text.match(/.{20}(undefined|NaN|\[object|null).{20}/)?.[0]);
const live = listed.pairs.filter((x) => x.factory), hidden = listed.pairs.filter((x) => !x.factory);
ok('every deployed pair is listed with its factory and deposit helper', live.every((x) => text.includes(x.factory) && text.includes(x.depositor)) && text.includes(cfg.factory2) && text.includes(cfg.depositor) && text.includes(cfg.processor));
ok('a pair that is not deployed is not offered', hidden.every((x) => !text.includes(`${x.base.name}/${x.quote.symbol}`)));
const rows = await p.$$eval('.chipt tbody tr', (rs) => rs.map((r) => [...r.children].map((c) => c.textContent).join(' ')));
ok('the strategy table is the published one', rows.join('|') === 'Steady 1× 1× 1× 1× 1× 1× 1× 1×|Dips or Rises only wait 1× 1× 1× 1× 1× 1× 1×|Smart 1× 1× 1× 2× 2× 3× 3× 3×|Ladder wait wait 1× 1× 2× 2× 3× 3×', rows.join('|'));
await p.locator('.toc a[href="#fees"]').click(); 
const at = () => p.locator('.toc a[aria-current]').innerText();
for (let i = 0; i < 30 && (await at()) !== 'Fees'; i++) await p.waitForTimeout(100); // the page glides there
ok('the contents show where you are', (await at()) === 'Fees', await at());
ok('no page errors', !p.errs.length, p.errs.join());

for (const w of [320, 375, 768, 1024]) {
  await p.setViewportSize({ width: w, height: 800 });
  ok(`${w}px: no sideways scrolling`, await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}
// the words in each diagram stay clear of the other shapes
for (const w of [1280, 375]) {
  await p.setViewportSize({ width: w, height: 900 });
  const hit = await p.evaluate(() => {
    const svg = [...document.querySelectorAll('svg.map')].find((s) => s.getBoundingClientRect().width), r = (e) => e.getBoundingClientRect();
    const words = [...svg.querySelectorAll('.w')], shapes = [...svg.querySelectorAll('rect,circle'), ...words];
    const out = []; const x = (a, c) => a.left < c.right - 1 && a.right > c.left + 1 && a.top < c.bottom - 1 && a.bottom > c.top + 1;
    for (const t of words) for (const s of shapes) if (s !== t && x(r(t), r(s))) out.push(t.textContent);
    for (const g of svg.querySelectorAll('g')) { const q = g.querySelector('rect'); if (q) for (const t of g.querySelectorAll('text')) if (r(t).left < r(q).left + 3 || r(t).right > r(q).right - 3) out.push('too wide: ' + t.textContent); }
    return out;
  });
  ok(`${w}px: nothing overlaps in the diagram`, !hit.length, hit.join(' | '));
}

for (const [name, opt] of [['desktop', {}], ['phone', { viewport: { width: 390, height: 844 } }]]) {
  const a = await open('/#/safety', opt);
  await a.locator(name === 'phone' ? '.nav-m a[href="/docs"]' : 'header .nav a[href="/docs"]').click();
  await a.waitForURL('**/docs');
  ok(`${name}: the app's Docs link opens the guide`, (await a.locator('h1').innerText()) === 'Latch user guide');
  await a.locator('.back').click(); await a.waitForSelector('#app main');
  ok(`${name}: Back to the app returns to Latch`, new URL(a.url()).pathname === '/' && !a.errs.length, a.errs.join());
}
const one = await open('/#/create'), top = await one.$eval('header .nav', (n) => ({ rows: new Set([...n.children].map((c) => Math.round(c.getBoundingClientRect().top))).size, over: document.documentElement.scrollWidth - innerWidth }));
ok('the menu still fits on one line', top.rows === 1 && top.over <= 0, JSON.stringify(top));
await one.locator('main a[href="/docs#settings"]').click(); await one.waitForURL('**/docs#settings');
ok('Create links to the settings section', await one.locator('#settings').isVisible());

const tg = await open('/?tg=1', { viewport: { width: 390, height: 800 } }, () => { window.sent = []; window.TelegramWebviewProxy = { postEvent: (t, d) => window.sent.push([t, d]) }; });
await tg.locator('.nav-m a[href="/docs"]').click(); await tg.waitForURL('**/docs');
await tg.locator('#addresses .addr a').first().click();
const sent = await tg.evaluate(() => window.sent);
ok('Telegram: outside links in the guide open through Telegram', sent.some(([t, d]) => t === 'web_app_open_link' && d.includes('oklink.com')), JSON.stringify(sent));
await tg.locator('.back').click(); await tg.waitForSelector('#app main');
ok('Telegram: going back keeps Latch in Telegram mode', await tg.evaluate(() => document.documentElement.classList.contains('tg')));
await b.close(); srv.close();
