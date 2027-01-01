// Checks the top menu in a real browser: one line at every width, with and without a wallet connected, every page
// reachable, and "More" opens, closes and shows where you are. Needs no chain.
//   npm run build && node web/menu.test.mjs
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');

const file = pathToFileURL(path.join(path.dirname(new URL(import.meta.url).pathname), '../public/index.html')).href;
const ok = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '  ' + x}`); if (!c) process.exitCode = 1; };
const b = await chromium.launch();
const open = async (page) => {
  const p = await b.newPage({ viewport: { width: 1280, height: 752 } }); p.errs = [];
  p.on('pageerror', (e) => p.errs.push(e.message));
  await p.route((u) => u.protocol.startsWith('http'), (r) => r.abort());
  await p.goto(file + page); await p.waitForSelector('#app main'); await p.waitForTimeout(500);
  return p;
};
const measure = () => {
  const R = (e) => e.getBoundingClientRect(), shown = (e) => R(e).width > 0;
  const lines = (e) => { const r = document.createRange(); r.selectNodeContents(e); return new Set([...r.getClientRects()].map((x) => Math.round(x.top / 4))).size; };
  const items = [...document.querySelectorAll('.nav>a,.nav>details>summary')].filter(shown), btns = [...document.querySelectorAll('.hdr-in .btn')];
  const parts = [document.querySelector('.mark'), ...items, ...btns].map(R), out = [];
  for (const e of [...items, ...btns]) if (lines(e) > 1) out.push(`"${e.textContent}" takes two lines`);
  parts.forEach((r, i) => { if (i && r.left < parts[i - 1].right + 4) out.push(`part ${i} touches the one before`); if (r.right > innerWidth) out.push(`part ${i} is off the screen`); });
  const bottoms = items.map((e) => { const r = document.createRange(); r.selectNodeContents(e); return Math.round(R(r).bottom); });
  if (Math.max(...bottoms) - Math.min(...bottoms) > 1) out.push('names are not level: ' + bottoms);
  if (document.documentElement.scrollWidth > innerWidth) out.push('the page slides sideways');
  if (!items.length === !shown(document.querySelector('.nav-m'))) out.push('there must be exactly one menu');
  return out;
};
await Promise.all(['no wallet', 'wallet connected'].map(async (state) => {
  const p = await open('#/create');
  if (state !== 'no wallet') await p.evaluate(() => { document.querySelector('.hdr-in [data-a=connect]').outerHTML = '<span class="row gap"><button class="btn quiet sm acct">0xD8dA…6045</button><button class="btn quiet sm">Disconnect</button></span>'; });
  const bad = [];
  for (let w = 320; w <= 1600; w += 20) for (const x of [w, w + 1]) {
    await p.setViewportSize({ width: x, height: 752 });
    for (const m of await p.evaluate(measure)) bad.push(`${x}: ${m}`);
  }
  ok(`${state}: the menu is on one line, level and on screen at every width from 320 to 1601`, !bad.length, bad.slice(0, 6).join(' | '));
}));

const p = await open('#/create'), isOpen = () => p.locator('.nav .more').evaluate((d) => d.open);
const names = (sel) => p.$$eval(sel, (as) => as.map((a) => a.textContent).join());
ok('the everyday pages are in front', (await names('.nav>a')) === 'Home,Create,My vaults,Activity,Docs', await names('.nav>a'));
ok('the rest are under More', (await names('.more-l a')) === 'Simulator,Quantum check,Demo,Try it,The chip,Agents,Safety,Roadmap,Journey', await names('.more-l a'));
await p.click('#nav-more'); ok('More opens', await isOpen());
await p.keyboard.press('Escape'); ok('Escape closes it and keeps the keyboard there', !(await isOpen()) && await p.evaluate(() => document.activeElement.id === 'nav-more'));
await p.keyboard.press('Enter'); ok('the keyboard opens it too', await isOpen());
await p.mouse.click(300, 600); ok('a click elsewhere closes it', !(await isOpen()));
for (const [id, name] of [['demo', 'Demo'], ['try', 'Try it'], ['chip', 'The chip'], ['agents', 'Agents'], ['safety', 'Safety'], ['roadmap', 'Roadmap']]) {
  await p.click('#nav-more'); await p.click(`.more-l a[href="#/${id}"]`); await p.waitForFunction((h) => location.hash === h && !document.querySelector('.more').open && document.querySelector('.more-l a.on')?.getAttribute('href') === h, `#/${id}`);
  ok(`${name}: opens from More, the menu closes and More is lit`, await p.evaluate(() => document.querySelector('#nav-more').classList.contains('on') && document.querySelectorAll('.nav>a.on').length === 0));
}
await p.click('.nav>a[href="#/activity"]'); await p.waitForTimeout(200);
ok('on a front page More is not lit', await p.evaluate(() => !document.querySelector('#nav-more').classList.contains('on')));
ok('no page errors', !p.errs.length, p.errs.join());
await b.close();
