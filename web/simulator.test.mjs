// Checks the simulator page (/simulator) in a real browser: its numbers are the engine's, settings and shared links work,
// bad input is explained, it fits every width, and the app links to it and takes its plan safely. Needs no chain or internet.
// (audit/simulator/simulator.test.mjs proves the engine itself against the real vault contract.)
//   npm run build && node web/simulator.test.mjs
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
const { chromium } = createRequire(import.meta.url)('playwright');

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..'), dir = path.join(root, 'public');
const ok = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '  ' + x}`); if (!c) process.exitCode = 1; };
const load = async (f) => import('data:text/javascript;base64,' + Buffer.from((await build({ entryPoints: [path.join(root, f)], bundle: true, format: 'esm', write: false })).outputFiles[0].text).toString('base64'));
const { simulate, feeBps } = await load('web/simulate.js'), { unpack, pack, hoursFrom, withLatest, priceAt, tickOf, HOUR } = await load('web/prices.js');
const record = JSON.parse(fs.readFileSync(path.join(root, 'web/prices.json'), 'utf8')), data = unpack(record), DAY = 24 * HOUR;

/* ---- the price record and the engine's sums ---- */
ok('the price record survives packing', JSON.stringify(pack(data)) === JSON.stringify(record));
ok('no hour is missing and every price is sane', data.avg.length === data.spot.length && [...data.avg, ...data.spot].every((t) => priceAt(t) > 10 && priceAt(t) < 1000));
ok('prices turn into ticks and back', [31, 86.5, 255].every((p) => Math.abs(priceAt(tickOf(p)) / p - 1) < 1.1e-4));
ok('fee steps are the contract’s', [0, 999, 1000, 4999, 5000, 19_999, 20_000].map(feeBps).join() === '100,100,75,75,50,50,25');
const from = Date.UTC(2025, 0, 1), base = { dir: 0, mode: 0, deposit: 1000, base: 19, perTx: 19, daily: 19, ref: 50, limit: 1e6, every: 7 * DAY, from, to: from + 365 * DAY };
const r = simulate(base, data), spent = r.trades.reduce((a, t) => a + t.amount + t.fee, 0);
ok('money in = money spent + fees + money left', Math.abs(1000 - spent - r.left) < 1e-6);
ok('end value = money left + OKB at the last price', Math.abs(r.worth - r.left - r.okb * r.endPrice) < 1e-6);
ok('never two trades inside the chosen gap', r.trades.every((t, i) => !i || t.t - r.trades[i - 1].t >= 7 * DAY));
const c5 = (t, p) => [String(t), String(p), String(p), String(p), String(p)], T = Date.UTC(2026, 0, 1), candles = Array.from({ length: 36 }, (_, i) => c5(T + i * 300_000, 100 + i));
ok('a gap is bridged for an hour at most, then the record ends', hoursFrom(candles, T + HOUR, T + 9 * HOUR).avg.length === 4);
const next = data.start + data.avg.length * HOUR, live = Array.from({ length: 40 }, (_, i) => c5(next - HOUR + i * 300_000, 90));
const more = await withLatest(data, next + HOUR + 5, async () => ({ code: '0', data: live }));
ok('the newest hours are added from OKX', more.avg.length === data.avg.length + 2 && Math.abs(priceAt(more.spot.at(-1)) - 90) < 0.02, more.avg.length - data.avg.length);
ok('if OKX does not answer, the saved record is used', await withLatest(data, next + HOUR, async () => { throw new Error('offline'); }) === data && await withLatest(data, next + HOUR, async () => ({ code: '50011', data: [] })) === data);

/* ---- the page ---- */
const srv = http.createServer((q, s) => {
  const p = new URL(q.url, 'http://x').pathname, f = path.join(dir, p === '/' ? 'index.html' : path.extname(p) ? p : p + '.html');
  if (!f.startsWith(dir) || !fs.existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'image/png' }); s.end(fs.readFileSync(f));
});
await new Promise((d) => srv.listen(0, '127.0.0.1', d));
const site = `http://127.0.0.1:${srv.address().port}`, b = await chromium.launch(), errs = [];
const open = async (url, opt = {}) => {
  const p = await (await b.newContext({ viewport: { width: 1280, height: 900 }, ...opt })).newPage();
  await p.route((u) => u.hostname !== '127.0.0.1', (x) => x.abort());
  p.on('pageerror', (e) => errs.push(e.message)); await p.goto(site + url); return p;
};
const say = (p) => p.locator('#say').innerText(), key = (p, name) => p.locator('.keys div', { hasText: name }).locator('dd').innerText();
const p = await open('/simulator'); await p.waitForSelector('.answer');
ok('it opens with an answer, no wallet or click needed', /^\$1,000 would have become \$[\d,]+ \([+−][\d.]+%\)\./.test(await say(p)), await say(p));
ok('no missing values anywhere', !/undefined|NaN|\[object|Infinity|null/.test(await p.locator('main').innerText()));
await p.goto(site + '/simulator?goal=buy&amount=500&plan=smart&every=day&from=2025-01-01&to=2025-06-30&base=5&daily=15&ref=50&limit=70'); await p.waitForSelector('.answer');
const want = simulate({ dir: 0, mode: 2, deposit: 500, base: 5, perTx: 15, daily: 15, ref: 50, limit: 70, every: DAY, from: Date.UTC(2025, 0, 1), to: Date.UTC(2025, 6, 1) - HOUR }, data);
ok('a shared link shows exactly the engine’s result', (await key(p, 'Buys')) === String(want.trades.length) && (await say(p)).includes('$' + want.worth.toFixed(0)), `${await say(p)} / ${want.worth} / ${want.trades.length}`);
ok('one dot per trade', (await p.locator('#c-price circle').count()) === want.trades.length);
await p.locator('summary', { hasText: 'See' }).click();
ok('the trade list is complete', (await p.locator('.log tbody tr').count()) === Math.min(200, want.trades.length));
await p.click('[data-plan=ladder]');
ok('choosing a strategy in the table shows it', await p.locator('[name=plan][value=ladder]').isChecked() && (await p.locator('tr.on').innerText()).startsWith('Ladder'));
ok('the address keeps the settings', /plan=ladder/.test(p.url()) && /from=2025-01-01/.test(p.url()) && /limit=70/.test(p.url()), p.url());
await p.locator('label', { hasText: 'Take profit' }).click();
ok('Take profit starts from OKB', /^10 OKB, worth/.test(await say(p)) && (await p.locator('#amount').inputValue()) === '10', await say(p));
await p.locator('label', { hasText: '6 months' }).click();
ok('a period button replaces typed dates', /span=6m/.test(p.url()) && !/from=/.test(p.url()), p.url());
for (const [id, v, msg] of [['amount', '0', /Put in more than/], ['amount', '999999', /at most/], ['base', '0.001', /at least 0.01 OKB/]]) {
  if (id !== 'amount' && !(await p.locator('#more').evaluate((d) => d.open))) await p.click('#more summary');
  await p.fill('#' + id, v); const e = await p.locator('#err').innerText();
  ok(`${id} = ${v} is explained`, msg.test(e) && (await p.locator('#' + id).getAttribute('aria-invalid')) === 'true', e); await p.fill('#' + id, id === 'amount' ? '10' : '0.1');
}
ok('the message goes when the input is fixed', await p.locator('#err').isHidden());
await p.fill('#from', '2025-05-01'); await p.fill('#to', '2025-04-01'); await p.locator('#to').blur();
ok('dates the wrong way round are explained', /at least a week/.test(await p.locator('#err').innerText())); await p.click('#reset');
ok('the suggested settings come back', await p.locator('#err').isHidden() && /span=1y/.test(p.url()), p.url());
await p.locator('#c-worth svg').focus(); await p.keyboard.press('ArrowLeft');
ok('the chart can be read with the keyboard', /With Latch: \$/.test(await p.locator('#c-worth .tip').innerText()));
await p.locator('#c-worth svg').hover(); ok('and by pointing at it', await p.locator('#c-worth .tip').isVisible());
await p.evaluate(() => { window.open = (u) => { window.posted = u; }; }); await p.click('#post');
const post = new URL(await p.evaluate(() => window.posted)), words = post.searchParams.get('text');
ok('the X post fits, says what it is, and links to the same dates', post.host === 'x.com' && words.length + 24 <= 280 && /Not a forecast/.test(words) && /from=\d{4}-\d\d-\d\d&to=/.test(post.searchParams.get('url')), words.length + ' ' + words);
const bad = [];
for (const w of [320, 360, 375, 414, 560, 768, 941, 1024, 1440]) {
  await p.setViewportSize({ width: w, height: 800 }); await p.waitForTimeout(60);
  for (const m of await p.evaluate(() => { const o = []; if (document.documentElement.scrollWidth > innerWidth) o.push('page slides'); const s = document.querySelector('.cmp').parentElement; if (s.scrollWidth > s.clientWidth + 1) o.push('table is cut'); const small = [...document.querySelectorAll('.seg span,.btn')].filter((e) => e.getBoundingClientRect().height < 44 || e.scrollWidth > e.clientWidth + 1); if (small.length) o.push('button: ' + small[0].textContent); return o; })) bad.push(`${w}: ${m}`);
}
ok('it fits every width', !bad.length, bad.join(' | '));
await p.setViewportSize({ width: 375, height: 700 });
ok('on a phone the answer comes before the form', await p.evaluate(() => document.querySelector('#say').getBoundingClientRect().bottom <= document.querySelector('#form').getBoundingClientRect().top));
const odd = await open('/simulator?goal=x&amount=-5&plan=%3Cimg%20src=x%20onerror=alert(1)%3E&every=1&from=bad&to=2025-01-01&base=abc&limit=1e999'); await odd.waitForSelector('.answer');
ok('a broken link falls back to the starting settings', /^\$1,000/.test(await say(odd)));

/* ---- the way to and from the app ---- */
const a = await open('/'); await a.waitForSelector('#app main');
await a.locator('main a[href="/simulator"]').first().click(); await a.waitForURL(/\/simulator/); ok('the home page leads to it', true);
await a.locator('[name=every][value=day]').check({ force: true }); await a.locator('[name=plan][value=ladder]').check({ force: true }); await a.click('#use'); await a.waitForSelector('.steps');
ok('its plan arrives in Create', (await a.locator('.mode.sel b').innerText()) === 'Ladder' && a.url().endsWith('#/create'), a.url());
await a.click('[data-a=cnext]');
ok('with its timing, and small starting amounts', (await a.locator('#c-spacing').inputValue()) === '86400' && (await a.locator('#c-base').inputValue()) === '2' && (await a.locator('#c-perTx').inputValue()) === '6');
const evil = await open('/#/create?buy&strategy=9&every=1&savings=0x000000000000000000000000000000000000dEaD&base=99999&limit=1&botAddr=0x000000000000000000000000000000000000dEaD&ownBot=1'); await evil.waitForSelector('.steps');
await evil.click('[data-a=cnext]');
ok('a link can never set the receiving wallet, the agent, amounts or prices', (await evil.locator('#c-savings').inputValue()) === '' && (await evil.locator('#c-base').inputValue()) === '2' && !(await evil.locator('#c-ownBot').evaluate((e) => e.checked)) && (await evil.locator('#c-limit').inputValue()) !== '1' && (await evil.locator('#c-spacing').inputValue()) === '86400');
ok('no page errors', !errs.length, errs.join(' | '));
await b.close(); srv.close();
