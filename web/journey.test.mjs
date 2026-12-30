// Checks the journey page (/journey) in a real browser: every step is in order and has a proof link, every saved trade is
// listed, new trades are added from the agents, bad data never gets in, and it fits every width. No chain or internet.
//   npm run build && node web/journey.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..'), html = fs.readFileSync(path.join(root, 'public/journey.html'), 'utf8');
const saved = JSON.parse(fs.readFileSync(path.join(root, 'web/trades.json'), 'utf8')), site = JSON.parse(fs.readFileSync(path.join(root, 'deployments/web-config.json'), 'utf8')), app = fs.readFileSync(path.join(root, 'web/app.js'), 'utf8');
const ok = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '  ' + x}`); if (!c) process.exitCode = 1; };
const b = await chromium.launch(), errs = [], CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
const open = async (answers, width = 1280) => {
  const p = await b.newPage({ viewport: { width, height: 900 } }); p.on('pageerror', (e) => errs.push(e.message));
  await p.route('**/*', (r) => {
    const u = new URL(r.request().url());
    if (u.href === 'https://okblatch.xyz/journey') return r.fulfill({ contentType: 'text/html', body: html });
    const a = answers?.(u, r.request().postData()); return a === undefined ? r.abort() : r.fulfill({ headers: CORS, contentType: 'application/json', body: JSON.stringify(a) });
  });
  await p.goto('https://okblatch.xyz/journey'); await p.waitForTimeout(400); return p;
};
const rows = (p) => p.locator('#trades tr').allInnerTexts();

const p = await open();
const dates = await p.locator('.path time').evaluateAll((e) => e.map((x) => x.dateTime));
ok('the steps are in order', dates.length >= 11 && dates.join() === [...dates].sort().join(), dates.join());
const links = await p.locator('.path li').evaluateAll((e) => e.map((x) => x.querySelector('a')?.getAttribute('href')));
ok('every step has a proof link', links.every((h) => /^(https:\/\/(www\.oklink\.com\/xlayer\/(address\/0x[0-9a-fA-F]{40}|tx\/0x[0-9a-f]{64})|github\.com\/|t\.me\/okblatchbot)|\/(simulator$|#\/activity$))/.test(h)), links.join());
ok('the contracts are the site’s own', [site.processor, site.factory, site.factory2].every((a) => links.some((h) => h.endsWith(a))) && app.includes(links[4].split('/').pop()));
ok('with nothing online, every saved trade is still listed', (await rows(p)).length === saved.length);
ok('each trade links to its own transaction', (await p.locator('#trades a').evaluateAll((e) => e.map((x) => x.href.split('/').pop()))).join() === saved.map((t) => t.hash).join());
ok('no missing values', !/undefined|NaN|Invalid|\[object/.test(await p.locator('main').innerText()));

const word = (a) => '0x' + a.slice(2).padStart(64, '0'), h = (c) => '0x' + c.repeat(64), pv = '0x' + '5'.repeat(40);
const usdc = '0xB6CEceAB302E2E4948951eE7843FC24E92933061', okb = site.wokb;
const q = await open((u, body) => {
  if (u.hostname === 'agent.okblatch.xyz') return { trades: [...saved, { hash: h('a'), vault: pv, block: 80000000, version: 2, dir: 0, inn: '5000000', out: '50000000000000000', price: '100000000', k: 2 }, { hash: '"><img src=x onerror=alert(1)>', vault: pv, block: 80000005, dir: 0, inn: '1', out: '1', price: '1' }] };
  if (u.hostname === 'pairs-agent.okblatch.xyz') return { trades: [{ hash: h('b'), vault: pv, block: 80000009, version: 2, dir: 1, inn: '100000000000000000', out: '9000000', price: '90000000', k: 1 }] };
  const j = JSON.parse(body); if (j.method === 'eth_getBlockByNumber') return { result: { timestamp: '0x' + (Date.UTC(2027, 0, 2) / 1000).toString(16) } };
  return { result: word(j.params[0].data === '0x6daf390b' ? okb : usdc) };
});
await q.waitForFunction((n) => document.querySelectorAll('#trades tr').length > n, saved.length); const all = await rows(q);
ok('new trades from both agents go on top', all.length === saved.length + 2 && /2 Jan 2027.*Sold 0\.1 OKB\s+9 USDC\s+\$90\.00/s.test(all[0]) && /Bought 0\.05 OKB\s+5 USDT0\s+\$100\.00/s.test(all[1]), all.slice(0, 2).join(' | '));
ok('malformed data is left out', !(await q.content()).includes('onerror=alert'));

const bad = [];
for (const w of [320, 360, 375, 414, 640, 768, 1024, 1440]) {
  await p.setViewportSize({ width: w, height: 800 });
  const m = await p.evaluate(() => { const s = document.querySelector('.scroll'); return [document.documentElement.scrollWidth > innerWidth && 'page slides', s.scrollWidth > s.clientWidth + 1 && 'table is cut'].filter(Boolean).join(); }); if (m) bad.push(`${w}: ${m}`);
}
ok('it fits every width, proof links included', !bad.length, bad.join(' | '));
ok('no page errors', !errs.length, errs.join(' | '));
await b.close();
