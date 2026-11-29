// Records the Latch demo video from the live website, with no wallet and no human at the keyboard.
//
//   npm i -g playwright && npx playwright install chromium     (once)
//   node scripts/record-demo.mjs                               (records https://okblatch.xyz)
//
// Options (environment variables):
//   BASE=https://okblatch.xyz      the site to record (a file:// URL of public/index.html works too)
//   CAPTIONS=en | zh | both | none  on-screen captions (default both: English on top, Chinese below)
//   OUT=./demo-recording           where the video goes
//   CHROME=/path/to/chrome         use your own Chrome instead of Playwright's Chromium
//   OKLINK=1                       also click through to the trade on OKLink (needs the live site; checks it loaded, warns if not)
//   SPEED=1                        1 = the pace of the voice-over script (about 2:55); 0.8 runs 25% slower
//
// What it does: follows the eight scenes of the "Latch: 3-minute demo video script" doc, moving a visible cursor
// along curved, slightly uneven paths, pausing before each click, dragging the slider by hand.
// What it does not do: record sound (Playwright cannot). Record your voice over the video.
// OKLink is off by default (automated browsers can be blocked there): use OKLINK=1 to include it, and read the
// warnings at the end; or record the OKLink page by hand in your own browser and splice it in.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const pwPath = (() => {
  try { return createRequire(import.meta.url).resolve('playwright'); } catch { /* not local */ }
  try { return createRequire(path.join(process.execPath, '..', '..', 'lib', 'node_modules', 'x.js')).resolve('playwright'); } catch { return 'playwright'; }
})();
const { chromium } = (await import(pwPath.startsWith('/') ? pathToFileURL(pwPath).href : pwPath)).default;

const BASE = process.env.BASE || 'https://okblatch.xyz';
const MODE = (process.env.CAPTIONS || 'both').toLowerCase();
const OUT = path.resolve(process.env.OUT || 'demo-recording');
const SPEED = Number(process.env.SPEED || 1);
const OKLINK = process.env.OKLINK === '1';
const W = 1920, H = 1080;
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}), args: ['--hide-scrollbars'] });
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, recordVideo: { dir: OUT, size: { width: W, height: H } } });
// The recorder does not film the real mouse pointer, so draw one, and a caption box. Both survive page changes.
await ctx.addInitScript(() => {
  const add = () => {
    if (document.getElementById('rec-cursor')) return;
    const c = document.createElement('div'); c.id = 'rec-cursor';
    c.style.cssText = 'position:fixed;left:0;top:0;width:28px;height:28px;z-index:2147483647;pointer-events:none;transform:translate(-100px,-100px);transition:none';
    c.innerHTML = '<svg width="28" height="28" viewBox="0 0 28 28"><path d="M4 2 L4 21 L9 16.5 L12.5 24 L15.5 22.6 L12 15.2 L18.5 15 Z" fill="#fff" stroke="#111" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    const ring = document.createElement('div'); ring.id = 'rec-ring';
    ring.style.cssText = 'position:fixed;left:0;top:0;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;border:3px solid #f3c33f;z-index:2147483646;pointer-events:none;opacity:0;transform:translate(-100px,-100px) scale(.4)';
    const cap = document.createElement('div'); cap.id = 'rec-cap';
    cap.style.cssText = 'position:fixed;left:50%;bottom:34px;transform:translateX(-50%);max-width:1500px;z-index:2147483645;pointer-events:none;text-align:center;font:600 34px/1.35 system-ui,-apple-system,"Segoe UI","Noto Sans SC","Microsoft YaHei",sans-serif;color:#fff;background:rgba(8,12,10,.82);padding:14px 30px;border-radius:14px;opacity:0;transition:opacity .35s;text-shadow:0 1px 2px #000';
    document.documentElement.append(c, ring, cap);
    addEventListener('mousemove', (e) => { c.style.transform = `translate(${e.clientX - 4}px,${e.clientY - 2}px)`; ring.style.transform = `translate(${e.clientX}px,${e.clientY}px) scale(.4)`; }, true);
    addEventListener('mousedown', (e) => { ring.style.transition = 'none'; ring.style.transform = `translate(${e.clientX}px,${e.clientY}px) scale(.4)`; ring.style.opacity = '1'; requestAnimationFrame(() => { ring.style.transition = 'transform .45s ease-out, opacity .45s'; ring.style.transform = `translate(${e.clientX}px,${e.clientY}px) scale(1.2)`; ring.style.opacity = '0'; }); }, true);
  };
  if (document.documentElement) add(); else addEventListener('DOMContentLoaded', add);
  addEventListener('DOMContentLoaded', add);
});
const page = await ctx.newPage();
const pageStart = Date.now();
const warn = [];
page.on('pageerror', (e) => warn.push('page error: ' + String(e).slice(0, 160)));

// If a scene is running late, its pauses get shorter until it is back on the script's clock (see `until`).
let debt = 0;
const sleep = async (ms) => { const want = ms / SPEED, cut = Math.min(debt, want * 0.75); debt -= cut; await page.waitForTimeout(Math.max(0, Math.round(want - cut))); };
const rnd = (a, b) => a + Math.random() * (b - a);

/* ---- captions ---- */
async function say(en, zh) {
  if (MODE === 'none') return;
  const html = [MODE !== 'zh' ? `<div>${en}</div>` : '', MODE !== 'en' ? `<div style="font-size:${MODE === 'zh' ? 34 : 30}px;font-weight:500;opacity:.95;margin-top:${MODE === 'both' ? 6 : 0}px">${zh}</div>` : ''].join('');
  await page.evaluate((h) => { const c = document.getElementById('rec-cap'); if (!c) return; c.style.opacity = '0'; setTimeout(() => { c.innerHTML = h; c.style.opacity = '1'; }, 250); }, html);
}
const hush = () => page.evaluate(() => { const c = document.getElementById('rec-cap'); if (c) c.style.opacity = '0'; });

/* ---- a hand-like mouse ---- */
let mx = 960, my = 540;
async function moveTo(x, y, ms) {
  const dx = x - mx, dy = y - my, dist = Math.hypot(dx, dy);
  if (dist < 2) return;
  const dur = (ms || Math.min(750, 200 + dist * 0.3)) / SPEED; // how long the move takes, on the clock, not by step count
  const nx = -dy / dist, ny = dx / dist, bow = rnd(-0.12, 0.12) * dist; // a gentle arc, like a wrist
  const c1 = [mx + dx * 0.3 + nx * bow, my + dy * 0.3 + ny * bow], c2 = [mx + dx * 0.7 + nx * bow * 0.6, my + dy * 0.7 + ny * bow * 0.6];
  const x0 = mx, y0 = my, start = Date.now();
  for (;;) {
    const t0 = Math.min(1, (Date.now() - start) / dur), t = t0 * t0 * (3 - 2 * t0), u = 1 - t; // ease in and out
    const px = u ** 3 * x0 + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t ** 3 * x;
    const py = u ** 3 * y0 + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t ** 3 * y;
    await page.mouse.move(t0 < 1 ? px + rnd(-0.8, 0.8) : x, t0 < 1 ? py + rnd(-0.8, 0.8) : y);
    if (t0 >= 1) break;
    await page.waitForTimeout(10);
  }
  mx = x; my = y;
}
// The page redraws itself when live data arrives (the OKB price, the trade list), so a button can be replaced
// under us. Find it again each time, scroll it to the middle, and only trust a position that held for a moment.
async function steadyBox(loc) {
  let last = '';
  for (let i = 0; i < 25; i++) {
    try {
      await loc.first().evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }), null, { timeout: 2000 });
      await page.waitForTimeout(140);
      const b = await loc.first().boundingBox({ timeout: 2000 });
      if (b && b.width > 0 && b.height > 0 && b.y >= 0 && b.y + b.height <= H) {
        await page.waitForTimeout(80);
        const b2 = await loc.first().boundingBox({ timeout: 2000 });
        if (b2 && Math.abs(b2.x - b.x) < 2 && Math.abs(b2.y - b.y) < 2) return b2;
      }
    } catch (e) { last = String(e.message || e).split('\n')[0]; } // replaced while we looked: try again
    await page.waitForTimeout(250);
  }
  throw new Error('could not find a steady element on screen: ' + loc + (last ? ' (' + last + ')' : ''));
}
async function target(loc) { const b = await steadyBox(loc); return [b.x + b.width * rnd(0.35, 0.65), b.y + b.height * rnd(0.4, 0.6)]; }
async function hover(loc) { const [x, y] = await target(loc); await moveTo(x, y); }
async function click(loc, pause = 280) {
  const [x, y] = await target(loc);
  await moveTo(x, y); await sleep(pause);
  await page.mouse.down(); await page.waitForTimeout(rnd(60, 120)); await page.mouse.up();
  await sleep(220);
}
async function clickOk(loc, ok, pause) { // a click that must change the page: check, and press again if it was missed
  for (let i = 0; i < 4; i++) {
    await click(loc, pause);
    for (let j = 0; j < 8; j++) { if (await page.evaluate(ok).catch(() => false)) return; await page.waitForTimeout(150); }
  }
  throw new Error('a click had no effect after 4 tries: ' + loc);
}
async function drift(x, y) { await moveTo(x, y); }
async function scrollBy(px, ms) { // slow, even reading scroll, finished in `ms` whatever the machine's speed
  const dur = ms / SPEED, start = Date.now(); let done = 0;
  for (;;) {
    const f = Math.min(1, (Date.now() - start) / dur), want = Math.round(px * f);
    if (want !== done) { await page.mouse.wheel(0, want - done); done = want; }
    if (f >= 1) break;
    await page.waitForTimeout(30);
  }
}
const nav = (label) => page.locator('header .nav a', { hasText: new RegExp('^' + label + '$') }).first();

/* ---- the scenes ---- */
const t0 = Date.now();
const late = [];
const until = async (sec) => { // keeps each scene on the script's clock: wait if early; if late, the next pauses shrink to catch up
  const left = sec * 1000 / SPEED - (Date.now() - t0);
  if (left > 0) { debt = 0; await page.waitForTimeout(left); } else { debt = -left; if (-left > 2000) late.push(`${sec}s mark reached ${Math.round(-left * SPEED / 1000)} s late`); }
};

await page.goto(BASE, { waitUntil: 'load' });
await page.waitForSelector('.story', { timeout: 30000 });
const lead = Math.max(0, (Date.now() - pageStart) / 1000 - 0.4); // blank start-up seconds to cut from the front of the video
await sleep(800);

// 0:00–0:46  Home: the story plays itself
await drift(1180, 420);
await say('Buying the dip sounds simple. In practice you are asleep, or you panic.', '低吸听起来很简单，但实际上你不是在睡觉，就是在恐慌中乱买。');
await until(11);
await say('Latch: your USDT0 sits in a vault only you control. A chip on X Layer decides how much to buy.', 'Latch：你的 USDT0 放在只有你能控制的金库里，由 X Layer 上的芯片决定买多少。');
await until(22);
await say('One dip: the chip says buy 1×, then 2× at −12%, 3× at −22%.', '一次下跌：芯片先说买 1 倍，跌 12% 买 2 倍，跌 22% 买 3 倍。');
await until(34);
await say('Then OKB spikes past your ceiling, and the chip says no. Nothing trades.', '然后 OKB 暴涨超过你的上限，芯片说不，什么都不会成交。');
await until(46);

// 0:46–1:12  Demo mode: play money, no wallet
await clickOk(nav('Demo'), () => /#\/demo/.test(location.hash));
await page.waitForSelector('[data-a="dmCreate"]');
await say('Demo mode: the whole journey with play money. No sign-up, no wallet.', '演示模式：用模拟资金体验完整流程，无需注册，无需钱包。');
await clickOk(page.locator('[data-a="dm"][data-k="dir"]', { hasText: 'Buy OKB' }), () => !!document.querySelector('[data-a="dm"][data-k="dir"][data-v="0"].on'));
await clickOk(page.locator('[data-a="dm"][data-k="mode"]', { hasText: 'Smart' }), () => /Smart/.test(document.querySelector('[data-a="dm"][data-k="mode"].on')?.innerText || ''));
await sleep(900);
await clickOk(page.locator('[data-a="dmCreate"]'), () => !!document.querySelector('.demo-v'));
await say('Latch spells out exactly what the vault will do, in one sentence.', 'Latch 用一句话写清楚这个金库会做什么。');
await sleep(1800);
// drag "Pretend OKB moves" to −25% by hand
const slider = page.locator('input[data-a="dmShift"]');
{
  const b = await steadyBox(slider);
  const at = (v) => b.x + 10 + (b.width - 20) * ((v + 45) / 90);
  await moveTo(at(0), b.y + b.height / 2); await sleep(350);
  await page.mouse.down();
  const d0 = Date.now(), dd = 1300 / SPEED;
  for (;;) { const f = Math.min(1, (Date.now() - d0) / dd), v = -25 * f * f * (3 - 2 * f); await page.mouse.move(at(v) + rnd(-0.6, 0.6), b.y + b.height / 2 + rnd(-1, 1)); if (f >= 1) break; await page.waitForTimeout(20); }
  await page.mouse.up(); mx = at(-25); my = b.y + b.height / 2;
  let val = Number(await slider.inputValue());
  while (val !== -25) { await page.keyboard.press(val > -25 ? 'ArrowLeft' : 'ArrowRight'); val += val > -25 ? -1 : 1; await sleep(120); } // nudge to exactly −25
}
await say('OKB drops 25%. Market is calm. The agent checks, and the chip buys 3×.', 'OKB 下跌 25%，市场平静。代理检查后，芯片买入 3 倍。');
await sleep(700);
await clickOk(page.locator('[data-a="dm"][data-k="mood"]', { hasText: /^calm$/ }), () => /^calm$/.test(document.querySelector('[data-a="dm"][data-k="mood"].on')?.innerText?.trim() || ''));
await sleep(500);
await clickOk(page.locator('[data-a="dmRun"]'), () => /agent (checked|made)/.test(document.querySelector('.note-in')?.innerText || ''), 600);
await sleep(2500);
await until(72);

// 1:12–1:38  The chip page: pause → Wait → Ask the real chip
await clickOk(nav('The chip'), () => /#\/chip/.test(location.hash));
await page.waitForSelector('[data-a="askChip"]');
await say('A real TapeOut circuit: 101 NAND gates, checked on all 65,536 possible inputs.', '真正的 TapeOut 电路：101 个 NAND 门，已在全部 65,536 种输入上验证。');
await sleep(3500);
await clickOk(page.locator('button.pin', { hasText: 'Not paused' }), () => /Wait/.test(document.querySelector('.verdict-word')?.innerText || ''));
await say('Pause the vault and the answer turns to Wait.', '暂停金库，答案立刻变成“等待”。');
await sleep(3500);
await clickOk(page.locator('button.pin', { hasText: 'Paused by the owner' }), () => !/Wait/.test(document.querySelector('.verdict-word')?.innerText || ''));
await sleep(1500);
await say('"Ask the real chip" sends the same input to the live processor on X Layer.', '“Ask the real chip”把同一输入发送到 X Layer 上的实时处理器。');
await click(page.locator('[data-a="askChip"]'), 600);
await page.waitForFunction(() => /Chain says/.test(document.querySelector('[data-a="askChip"]')?.innerText || ''), null, { timeout: 7000 }).catch(() => warn.push('the live chip did not answer in 7 s (check the RPC); this take shows no "Chain says"'));
await sleep(2500);
await until(98);

// 1:38–1:58  Activity: the first circuit #2 trade. With OKLINK=1 the video also opens it on OKLink.
await clickOk(nav('Activity'), () => /#\/activity/.test(location.hash));
await page.waitForSelector('table.hist tbody tr, .feed li', { timeout: 30000 }).catch(() => warn.push('no trade rows appeared on Activity'));
await say('Live on mainnet: a real vault, a real Uniswap swap, the OKB sent straight to the owner.', '已在主网运行：真实金库、真实 Uniswap 兑换，OKB 直接转入所有者钱包。');
await sleep(2500);
const row = page.locator('table.hist tbody tr, .feed li').first();
if (await row.count()) await hover(row);
if (OKLINK && await row.count()) {
  // Same tab, so it is in the video (a new tab would be filmed as a separate file). The link is made to open here.
  const link = row.locator('a[href*="/tx/"]').first();
  const href = await link.getAttribute('href');
  await link.evaluate((a) => a.removeAttribute('target'));
  await click(link, 500);
  await page.waitForURL(/oklink/, { timeout: 8000 }).catch(async () => { warn.push('the click did not open OKLink; went there directly'); await page.goto(href); });
  const verdict = await page.waitForFunction(() => {
    const t = document.body?.innerText || '';
    if (/No data matching|wasn.t found|not found/i.test(t)) return 'notfound';
    if (/Transaction details/i.test(t) && /Success/i.test(t)) return 'ok';
    return false;
  }, null, { timeout: 25000, polling: 500 }).then((h) => h.jsonValue()).catch(() => 'timeout');
  if (verdict === 'notfound') warn.push('OKLink said the transaction was not found. Do not use this take: record the OKLink part by hand and run without OKLINK=1');
  else if (verdict === 'timeout') warn.push('OKLink did not finish loading with a Success status within 25 s (it may still show Pending). Check that part of the take');
  await say('Every number here is read from the chain. Verified on OKLink.', '这里的每个数字都读取自链上，并已在 OKLink 上验证。').catch(() => {});
  await drift(mx + 120, my + 160);
  await page.waitForTimeout(6500 / SPEED);
  await page.goBack({ waitUntil: 'load' }).catch(() => warn.push('could not go back from OKLink'));
  await page.waitForSelector('table.hist tbody tr, .feed li', { timeout: 30000 }).catch(() => {});
  await sleep(600);
} else {
  await sleep(5000);
  await say('Every number here is read from the chain.', '这里的每个数字都读取自链上。');
}
await until(118);

// 1:58–2:19  Safety: the two locks, then the seven facts
await clickOk(nav('Safety'), () => /#\/safety/.test(location.hash));
await page.waitForSelector('.locks');
await say('Two locks: the chip is asked about seven real safety facts, then the vault checks again.', '两把锁：芯片先检查七项真实的安全事实，然后金库再检查一遍。');
await sleep(3500);
await scrollBy(430, 4000);
await say('The agent can never withdraw, raise your limits, or send money anywhere but your wallet.', '代理永远不能提款、提高你的限额，或把钱转到你的钱包之外。');
await sleep(2500);
await scrollBy(450, 4000);
await say('If Latch disappeared tomorrow, your money is still yours to withdraw.', '即使 Latch 明天消失，你的资金仍然可以自己取回。');
await until(134);

// 2:19–2:36  Use Latch your way: Terminal, then AI agent
await clickOk(nav('Home'), () => !location.hash || /^#\/?$/.test(location.hash));
await page.waitForSelector('.ways-tabs');
await sleep(600);
await steadyBox(page.locator('.ways-tabs'));
await sleep(800);
await say('You do not even need the website. Type one command, or ask your AI agent.', '你甚至不需要网站。输入一条命令，或者直接问你的 AI 代理。');
await clickOk(page.locator('.ways-tabs button[data-w="term"]'), () => document.querySelector('.ways-tabs button[data-w="term"]')?.getAttribute('aria-selected') === 'true');
await page.waitForTimeout(9800 / SPEED); // the typed commands take 9.2 s: always let all four finish, even when behind
await clickOk(page.locator('.ways-tabs button[data-w="ai"]'), () => document.querySelector('.ways-tabs button[data-w="ai"]')?.getAttribute('aria-selected') === 'true');
await say('It prepares the vault and your OKX Agentic Wallet signs.', '代理准备好金库，由你的 OKX Agentic Wallet 签名。');
await page.waitForTimeout(8800 / SPEED); // the chat takes 8.3 s: always let it reach the finished vault
await until(160);

// 2:36–2:55  Back to the top: the story, on its last scene
await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
await sleep(1500);
await drift(1300, 360);
await say('Latch: your rules, the chip’s decision, your wallet.', 'Latch：你的规则，芯片的决定，你的钱包。');
await until(175);
await hush();
await sleep(1200);

const total = Math.round((Date.now() - t0) / 1000 * SPEED);
const video = page.video();
await ctx.close(); // finishes the video file
const raw = await video.path();
await browser.close();
const webm = path.join(OUT, 'latch-demo.webm');
fs.renameSync(raw, webm);
console.log('Recorded:', webm);
const mp4 = path.join(OUT, 'latch-demo.mp4');
const ff = spawnSync('ffmpeg', ['-y', '-v', 'error', '-ss', lead.toFixed(2), '-i', webm, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', mp4], { stdio: 'inherit' });
console.log(ff.status === 0 ? 'Also saved as ' + mp4 : 'ffmpeg not found: the .webm plays in Chrome and imports into most editors; install ffmpeg for an .mp4.');
console.log(`Recording length: about ${total} s plus a few seconds of start-up (the script's clock ends at 175 s). Under 180 s is what you need.`);
warn.push(...late);
if (warn.length) console.log('\nCheck before you use this take:\n - ' + warn.join('\n - '));
else console.log('No warnings. Watch it once, end to end, before you use it.');
