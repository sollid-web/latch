// UI end-to-end test (dev only), from the repo root:
//   1. node web/e2e-setup.mjs                                   (local chain with v1 + v2 contracts; prints READY, keep it running)
//   2. WEB_CONFIG=<tmp>/latch-ui/web-local.json node scripts/build-web.mjs
//   3. node web/e2e.mjs                                         (needs Playwright: npm i -g playwright, or PLAYWRIGHT=/path/to/playwright)
// UI_DIR overrides <tmp>/latch-ui; CHROME=/path/to/chrome picks a browser binary.
// Drives the real page with a mock OKX wallet through every page: Home chip → create a Buy vault (smart) →
// fund → hosted bot buys 3× → create a Take Profit vault (ladder) → fund → bot sells → change strategy →
// pause → withdraw → The chip, Activity, Safety → phone layout.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
const R = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const UI = process.env.UI_DIR || path.join(os.tmpdir(), 'latch-ui');
const pwPath = process.env.PLAYWRIGHT || (() => {
  try { return createRequire(import.meta.url).resolve('playwright'); } catch { /* not local */ }
  try { return createRequire(path.join(process.execPath, '..', '..', 'lib', 'node_modules', 'x.js')).resolve('playwright'); } catch { return 'playwright'; }
})();
const { chromium } = (await import(pwPath.startsWith('/') ? pathToFileURL(pwPath).href : pwPath)).default;
const cfg = JSON.parse(fs.readFileSync(path.join(UI, 'web-local.json'), 'utf8'));
const { runOnce } = await import('../keeper-worker/src/keeper.js');
const shots = path.join(UI, 'shots'); fs.mkdirSync(shots, { recursive: true });
const b = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
await ctx.addInitScript(({ rpc, user }) => { // mock OKX wallet: the local chain signs as the user (auto-impersonate)
  const call = async (method, params) => {
    const r = await fetch(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    const j = await r.json(); if (j.error) { const e = new Error(j.error.message); e.code = j.error.code; e.data = j.error.data; throw e; } return j.result;
  };
  window.okxwallet = {
    isOkxWallet: true,
    request: async ({ method, params }) => {
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [user];
      if (method === 'eth_chainId') return '0xc4';
      if (method === 'wallet_switchEthereumChain') return null;
      if (method === 'eth_sendTransaction') {
        params[0].from = user;
        // like the OKX app on X Layer: a plain USDT0 transfer goes through its free-gas service, which can fail
        if (window.__freeGasDown && String(params[0].data || '').startsWith('0xa9059cbb') && !params[0].gas) { const e = new Error('Network error, try again later'); e.code = -32603; throw e; }
      }
      return call(method, params || []);
    },
    on(ev, fn) { (window.__walletL ||= {})[ev] = fn; } // lets the test fire wallet events (e.g. accountsChanged)
  };
}, { rpc: cfg.rpc[0], user: cfg.user });
const page = await ctx.newPage();
const ok = (n, c, extra) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (c || !extra ? '' : '  → ' + String(extra).slice(0, 300))); if (!c) process.exitCode = 1; };
const errs = []; page.on('pageerror', (e) => errs.push(String(e)));
const txt = () => page.evaluate(() => document.querySelector('main').innerText);
const url = pathToFileURL(path.join(R, 'public/index.html')).href;
const go = async (h, wait = 1200) => { await page.evaluate((x) => { location.hash = x; }, h); await page.waitForTimeout(wait); };
const botEnv = { KEEPER_PRIVATE_KEY: '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d', RPC_URL: cfg.rpc[0], FACTORY_ADDRESS: cfg.factory, FACTORY2_ADDRESS: cfg.factory2, CHAIN_ID: '196' };
const P = (x) => [{ venue: 'A', ok: true, price: x }, { venue: 'B', ok: true, price: x + 0.1 }];
const verdict = () => page.evaluate(() => document.querySelector('.verdict').innerText);

/* ---- Home + chip ---- */
await page.goto(url); await page.waitForTimeout(2000);
await page.screenshot({ path: shots + '/1-home.png', fullPage: true });
ok('home: headline + two jobs', /Buy OKB on dips\. Take profit on rises/.test(await txt()) && /Two jobs, one vault each/.test(await txt()));
{ // the home story: scenes with the real circuit's answers, kept alive across re-renders
  const word = () => page.evaluate(() => document.querySelector('.story .st-word')?.textContent + ' | ' + document.querySelector('.story .st-in')?.textContent);
  ok('home story: 5 scenes with controls', (await page.locator('.story .st-dots button').count()) === 5 && (await page.locator('.story .st-play').count()) === 1);
  await page.click('.story [data-s="1"]'); await page.waitForTimeout(2300);
  ok('story scene 2 (OKB −12%, calm, Smart): the chip answers Buy 2× for input 0x21fe', /^Buy 2× \| input 0x21fe$/.test(await word()), await word());
  await page.click('.story [data-s="3"]'); await page.waitForTimeout(2300);
  ok('story scene 4 (spike past the ceiling: price fact off): the chip answers Wait', /^Wait \| input 0x2876$/.test(await word()), await word());
  await page.click('.story .st-play'); await page.waitForTimeout(200);
  ok('story Pause button stops it (shows Play, aria-pressed=true)', (await page.locator('.story .st-play').innerText()) === 'Play' && (await page.locator('.story .st-play').getAttribute('aria-pressed')) === 'true');
  await page.evaluate(() => { document.querySelector('.story').__same = 1; document.querySelector('.ways').__same = 1; });
  await page.goto(url + '#/demo'); await page.waitForTimeout(400); await page.goto(url + '#/'); await page.waitForTimeout(600);
  ok('story and ways survive re-renders (same elements, no restart)', await page.evaluate(() => document.querySelector('.story').__same === 1 && document.querySelector('.ways').__same === 1));
  await page.click('.story .st-play');
  const panes = () => page.evaluate(() => [...document.querySelectorAll('.ways-pane')].filter((p) => p.offsetParent !== null).map((p) => p.dataset.p).join(','));
  ok('ways: only the Website panel shows at first', (await panes()) === 'web', await panes());
  await page.click('.ways [data-w=term]'); await page.waitForTimeout(3500);
  ok('ways: Terminal shows alone and types the real install + market commands', (await panes()) === 'term' && /\$ npm i -g latch-xlayer[\s\S]*\$ latch market/.test(await page.locator('.ways .term').innerText()), await panes());
  await page.click('.ways [data-w=ai]'); await page.waitForTimeout(4500); // the command bubble appears 3.1 s in
  ok('ways: AI agent shows alone and plays the chat with the real latch create command', (await panes()) === 'ai' && /latch create --dir buy --mode smart/.test(await page.locator('.ways .chat').innerText()), await panes());
  await page.click('.ways [data-w=web]');
}
ok('home chip: smart, 10–15% dip, calm → Buy 2×', /Buy 2×/.test(await verdict()), await verdict());
await page.click('[data-a=askChip]'); await page.waitForTimeout(1500);
ok('real chip on chain agrees (buy 2×)', /Chain says: buy 2×/.test(await verdict()), await verdict());
await page.click('[data-a=x][data-k=vol][data-v="3"]'); await page.waitForTimeout(200);
ok('very jumpy → Wait', /^Wait/.test(await verdict()), await verdict());
await page.click('[data-a=x][data-k=vol][data-v="0"]');
await page.locator('[data-a=xr]').fill('6'); await page.waitForTimeout(200);
ok('slider to 30–40% → Buy 3×', /Buy 3×/.test(await verdict()), await verdict());

/* ---- Try it (no wallet): live pool + real chip ---- */
await go('#/try', 2500);
const tv = () => page.evaluate(() => document.querySelector('.try .verdict').innerText);
ok('try: smart buy with reference 12% above the price → Buy 2× · 4 USDT0', /Buy 2× · 4 USDT0/.test(await tv()), await tv());
await page.click('[data-a=tAsk]'); await page.waitForTimeout(1500);
ok('try: real chip agrees', /Chain says: buy 2×/.test(await tv()), await tv());
await page.click('[data-a=t][data-k=dir][data-v="1"]'); await page.waitForTimeout(300);
ok('try: take profit with reference 10% under → Sell 2×', /Sell 2× · 0\.04 OKB/.test(await tv()), await tv());
await page.fill('#t-limit', '90'); await page.locator('#t-limit').dispatchEvent('change'); await page.waitForTimeout(300);
ok('try: floor above the price → Wait, with the reason', /^Wait/.test(await tv()) && /under your floor/.test(await tv()), await tv());
await page.screenshot({ path: shots + '/1b-try.png', fullPage: true });
await page.click('[data-a=tCreate]'); await page.waitForTimeout(500);
ok('try → Create carries the settings', /Take profit automatically/.test(await txt()), (await txt()).slice(0, 200));

/* ---- Create a Buy vault (smart, reference 100 → OKB ~21% below → 3×) ---- */
ok('wallet that already approved the site shows connected on load, no prompt', !(await page.locator('header [data-a=connect]').count()) && /0x/i.test(await page.locator('header').innerText()), await page.locator('header').innerText());
await page.click('header [data-a=disconnect]'); await page.waitForTimeout(800);
ok('Disconnect → Connect wallet button again', (await page.locator('header [data-a=connect]').count()) === 1);
await page.reload(); await page.waitForTimeout(2500);
ok('after Disconnect, a reload stays disconnected (no silent reconnect)', (await page.locator('header [data-a=connect]').count()) === 1);
await page.click('header [data-a=connect]'); await page.waitForTimeout(600);
const pick = await page.locator('.picker').innerText().catch(() => '');
ok('Connect opens the wallet picker: browser wallet + scan with a phone wallet', /Connect a wallet/.test(pick) && /OKX Wallet/.test(pick) && /Scan with a phone wallet/.test(pick) && /X Layer/.test(pick), pick);
await page.screenshot({ path: shots + '/1c-wallet-picker.png' });
await page.keyboard.press('Escape'); await page.waitForTimeout(300);
ok('Escape closes the picker without connecting (only a non-clickable fading copy may linger outside the app)', !(await page.locator('#app .picker').count()) && (await page.locator('.picker').evaluateAll((els) => els.every((e) => e.closest('.lg-ghost') && e.closest('[inert]')))) && (await page.locator('header [data-a=connect]').count()) === 1);
await page.click('header [data-a=connect]'); await page.waitForTimeout(400);
await page.click('.picker [data-a=pick][data-id^="inj:"]'); await page.waitForTimeout(1500);
ok('picking the browser wallet connects and closes the picker', !(await page.locator('.picker').count()) && /0x/i.test(await page.locator('header').innerText()), await page.locator('header').innerText());
await go('#/create?buy', 600);
ok('create: Buy preset opens on Strategy', /Buy OKB automatically/.test(await txt()) && /Smart/.test(await txt()));
await page.screenshot({ path: shots + '/2-create-strategy.png', fullPage: true });
await page.click('[data-a=cmode][data-v="2"]'); await page.click('[data-a=cnext]'); await page.waitForTimeout(200);
await page.fill('#c-ref', '100'); await page.fill('#c-base', '2'); await page.locator('#c-base').dispatchEvent('change'); await page.waitForTimeout(200);
ok('limits suggested from strategy (3 × base = 6)', (await page.inputValue('#c-perTx')) === '6' && (await page.inputValue('#c-daily')) === '6', await page.inputValue('#c-perTx'));
await page.screenshot({ path: shots + '/3-create-amounts.png', fullPage: true });
{ // found on a phone, 29 Nov: OKX Wallet copies X Layer addresses as XKO…, which was refused as "not valid"; and a wallet
  // event while typing redrew the page, which closes a phone keyboard ("the field closes")
  await page.click('#c-savings'); await page.fill('#c-savings', ' XKO' + cfg.user.slice(2).toLowerCase() + ' ');
  await page.evaluate(() => { document.getElementById('c-savings').__same = 1; });
  await page.evaluate((u) => window.__walletL?.accountsChanged?.([u]), cfg.user); await page.waitForTimeout(1500);
  const kept = await page.evaluate(() => document.activeElement?.id === 'c-savings' && document.getElementById('c-savings').__same === 1);
  ok('a wallet event while typing the Send-to address does not redraw the field (keyboard stays open)', kept);
  await page.click('[data-a=cnext]'); await page.waitForTimeout(400);
  ok('Send-to address pasted in OKX\'s XKO… form (with spaces) is accepted', !/not valid/.test(await txt()) && /Create my vault/.test(await txt()), (await txt()).slice(0, 300));
  await page.click('[data-a=cback]').catch(() => {}); await page.waitForTimeout(300);
  ok('…and stored as the normal 0x address', (await page.inputValue('#c-savings').catch(() => '')).toLowerCase() === cfg.user.toLowerCase(), await page.inputValue('#c-savings').catch(() => ''));
}
{ // found in the 29 Nov screen recording: the review promised "9 USDT0 when OKB is 20% below" with a 6 USDT0 per-trade
  // limit (the vault caps it at 6); and a leftover "0" limit from an earlier draft was never re-suggested
  await page.fill('#c-perTx', '4'); await page.fill('#c-daily', '6'); await page.click('[data-a=cnext]'); await page.waitForTimeout(400);
  const rv = await txt();
  ok('review sentence uses the per-trade limit: "rising to 4 USDT0 when OKB is 10%… (4 USDT0 is the most per trade you set)", never 6', /rising to 4 USDT0 when OKB is 10% or more below 100\.00 \(4 USDT0 is the most per trade you set\)/.test(rv) && !/6 USDT0 when OKB is 20%/.test(rv), rv.split('\n').find((l) => /Latch buys/.test(l)));
  await page.click('[data-a=cback]'); await page.waitForTimeout(300);
  await page.fill('#c-perTx', '0'); await page.fill('#c-daily', '0'); await page.fill('#c-base', '2'); await page.locator('#c-base').dispatchEvent('change'); await page.waitForTimeout(300);
  ok('a leftover 0 limit is replaced by the suggestion when the base changes (3 × 2 = 6)', (await page.inputValue('#c-perTx')) === '6' && (await page.inputValue('#c-daily')) === '6', `${await page.inputValue('#c-perTx')} / ${await page.inputValue('#c-daily')}`);
}
await page.click('[data-a=cnext]'); await page.waitForTimeout(300);
const review = await txt();
ok('review sentence in plain English', /Latch buys 2 USDT0 of OKB at most once a day, rising to 4 USDT0 when OKB is 10% or more below 100\.00, 6 USDT0 when OKB is 20% or more below 100\.00/.test(review), review.split('\n').find((l) => /Latch buys/.test(l)));
await page.screenshot({ path: shots + '/4-create-review.png', fullPage: true });
await page.click('[data-a=ccreate]'); await page.waitForTimeout(2500);
ok('vault created → Add funds step', /Your vault is live/.test(await txt()), (await txt()).slice(0, 300));
await page.fill('#c-deposit', '99999999'); await page.click('[data-a=cdeposit]'); await page.waitForTimeout(800);
ok('Add funds: more than the wallet holds is refused plainly, before the wallet opens', /Your wallet holds [\d.,]+ USDT0, less than the 99999999 you entered/.test(await txt()) && (await page.evaluate(() => location.hash)) !== '#/vaults' && /Your vault is live/.test(await txt()), (await txt()).slice(0, 400));
await page.fill('#c-deposit', '0.5'); await page.click('[data-a=cdeposit]'); await page.waitForTimeout(1500);
ok('Add funds: an amount that leaves the vault unable to trade is refused (0.5 < 1 USDT0 minimum + 1% fee)', /so it could never trade\. Add at least 1\.01 USDT0/.test(await txt()) && (await page.evaluate(() => location.hash)) !== '#/vaults', (await txt()).slice(0, 500));
await page.fill('#c-deposit', '20'); await page.click('[data-a=cdeposit]'); await page.waitForFunction(() => location.hash === '#/vaults', null, { timeout: 20000 }).catch(() => {}); await page.waitForTimeout(2500);
ok('after funding: on My vaults with the Buy vault', /My vaults/.test(await txt()) && /Buy OKB · Smart/.test(await txt()), (await txt()).slice(0, 300));
ok('My vaults: chip decision shows buy 3×', /buy 3×/.test(await txt()), (await txt()).match(/Decision[^\n]*\n[^\n]*/)?.[0]);

/* ---- Hosted bot trades ---- */
let r = await runOnce(botEnv, { send: true, wait: true, prices: P(78.5) });
const row = (x) => r.vaults.find((v) => v.version === 2 && v.action === x);
ok('bot: Buy vault bought 6 USDT0 (3×)', row('bought')?.amount === '6000000' && row('bought')?.multiplier === 3, JSON.stringify(r.vaults));

/* ---- Create a Take Profit vault (ladder, reference 70 → OKB ~12% above → 1×) ---- */
await go('#/create?sell', 600);
await page.click('[data-a=cmode][data-v="3"]'); await page.click('[data-a=cnext]'); await page.waitForTimeout(200);
await page.fill('#c-ref', '70'); await page.fill('#c-limit', '72');
await page.reload(); await page.waitForTimeout(2500); // phone browsers often reload the tab after visiting the wallet app
ok('create: typed values survive a page reload', (await page.inputValue('#c-ref')) === '70' && (await page.inputValue('#c-limit')) === '72', await page.inputValue('#c-ref'));
await page.click('[data-a=cnext]'); await page.waitForTimeout(300);
ok('take profit review: ladder sentence', /Latch sells at most once a day, only on a move: 0\.02 OKB when OKB is 5% or more above 70\.00/.test(await txt()), (await txt()).split('\n').find((l) => /Latch sells/.test(l)));
ok('review: the full Latch fee is shown before anyone confirms', /Latch fee: 1% of each trade, added on top of it.*0\.75%, 0\.5% and 0\.25%.*floor applies to the price before the fee/.test(await txt()));
{ // a wallet with no OKB is told before it tries to sign (found in a fresh-wallet phone test)
  const node = async (method, params) => (await (await fetch(cfg.rpc[0], { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
  const okbBal = await node('eth_getBalance', [cfg.user, 'latest']);
  ok('review: no "no OKB" warning while the wallet has OKB', !/Your wallet has no OKB on X Layer/.test(await txt()));
  await node('anvil_setBalance', [cfg.user, '0x0']); await page.reload(); await page.waitForTimeout(3000);
  ok('review: a wallet with 0 OKB is warned it needs a tiny OKB network fee first', /Your wallet has no OKB on X Layer\. Every transaction needs a tiny network fee in OKB/.test(await txt()), (await txt()).slice(0, 400));
  await node('anvil_setBalance', [cfg.user, okbBal]); await page.reload(); await page.waitForTimeout(3000);
  ok('review: warning gone once the wallet has OKB again', !/Your wallet has no OKB/.test(await txt()) && /Create my vault/.test(await txt()));
}
await page.click('[data-a=ccreate]'); await page.waitForTimeout(2500);
await page.evaluate(() => { // pretend the page reloaded before it saw the approval: back on Review, vault count from before
  const d = JSON.parse(localStorage.getItem('latch.create.v2')); d.c.step = 3; d.c.before = 1; d.c.by = d.c.by || null; d.c.created = undefined;
  localStorage.setItem('latch.create.v2', JSON.stringify(d));
});
await page.reload(); await page.waitForTimeout(4000);
ok('create: after a reload mid-approval, finds the new vault and shows Add funds', /Your vault is live/.test(await txt()), (await txt()).slice(0, 300));
await page.fill('#c-deposit', '0.1'); await page.click('[data-a=cdeposit]'); await page.waitForFunction(() => location.hash === '#/vaults', null, { timeout: 20000 }).catch(() => {}); await page.waitForTimeout(1500);
r = await runOnce(botEnv, { send: true, wait: true, prices: P(78.5) });
ok('bot: Take Profit vault sold 0.02 OKB (ladder 1×)', r.vaults.some((v) => v.version === 2 && v.kind === 'take-profit' && v.action === 'sold' && v.amount === '20000000000000000'), JSON.stringify(r.vaults));

/* ---- My vaults after trades ---- */
await page.click('main [data-a=refresh]'); await page.waitForTimeout(6000);
const mv = await txt();
ok('My vaults: Buy vault shows OKB bought and 1 trade', /Buy OKB · Smart[\s\S]*OKB bought\s*\n?\s*0\.0[0-9]+/.test(mv), mv.slice(0, 500));
ok('My vaults: Take profit card present', /Take profit · Ladder/.test(mv));
ok('My vaults: no retired section when the owner has no classic vault with money', !/Retired/.test(mv));
{ // Classic vaults (circuit #1) are retired: one that still holds money shows only "Withdraw all"; once empty it disappears.
  const node = async (method, params) => (await (await fetch(cfg.rpc[0], { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
  const mined = async (h) => { for (let i = 0; i < 50 && !(await node('eth_getTransactionReceipt', [h])); i++) await page.waitForTimeout(100); };
  const w = (a) => a.slice(2).toLowerCase().padStart(64, '0'), u = (n) => BigInt(n).toString(16).padStart(64, '0');
  await mined(await node('eth_sendTransaction', [{ from: cfg.user, to: cfg.factory, data: '0x798af363' + w('0x000000000000000000000000000000000000dEaD') + u(1e6) + u(5e6) + u(200e6) + u(0) + w('0x0000000000000000000000000000000000000000') }]));
  const list = await node('eth_call', [{ to: cfg.factory, data: '0x6cc811f8' + w(cfg.user) }, 'latest']);
  const classic = '0x' + list.slice(-40);
  await mined(await node('eth_sendTransaction', [{ from: cfg.user, to: cfg.usdt, data: '0xa9059cbb' + w(classic) + u(2e6) }]));
  await page.click('main [data-a=refresh]'); await page.waitForTimeout(5000);
  const card = await page.locator('.vault[data-ver="1"]').first().innerText().catch(() => '');
  ok('retired classic vault with money: shown as "Retired" with only Withdraw all (no Add, no Pause)', /Retired classic vault/.test(card) && /USDT0 left\s*\n?\s*2\.00/.test(card) && /Withdraw all/.test(card) && !/Add USDT0|Pause|Resume/.test(card), card.slice(0, 400));
  await page.click('.vault[data-ver="1"] [data-a=vwithdraw]'); await page.waitForTimeout(800);
  await page.click('.sheet [type=submit]').catch(() => {});
  await page.waitForFunction(() => !document.querySelector('.vault[data-ver="1"]'), null, { timeout: 15000 }).catch(() => {});
  const bal = BigInt(await node('eth_call', [{ to: cfg.usdt, data: '0x70a08231' + w(classic) }, 'latest']));
  ok('withdrawing a retired vault empties it and the card disappears', bal === 0n && !(await page.locator('.vault[data-ver="1"]').count()), { bal: String(bal) });
}
{ // option B: vaults on the earlier factory (chip asked with assumed facts) are retired the same way: Withdraw only.
  const node = async (method, params) => (await (await fetch(cfg.rpc[0], { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
  const mined = async (h) => { for (let i = 0; i < 50 && !(await node('eth_getTransactionReceipt', [h])); i++) await page.waitForTimeout(100); };
  const w = (a) => a.slice(2).toLowerCase().padStart(64, '0'), u = (n) => BigInt(n).toString(16).padStart(64, '0');
  await mined(await node('eth_sendTransaction', [{ from: cfg.user, to: cfg.factory2Old, data: '0xd2430516' + u(0) + u(2) + w('0x000000000000000000000000000000000000dEaD') + u(1e6) + u(3e6) + u(6e6) + u(100e6) + u(120e6) + u(0) + w('0x0000000000000000000000000000000000000000') }]));
  const list = await node('eth_call', [{ to: cfg.factory2Old, data: '0x6cc811f8' + w(cfg.user) }, 'latest']);
  const old2 = '0x' + list.slice(-40);
  await mined(await node('eth_sendTransaction', [{ from: cfg.user, to: cfg.usdt, data: '0xa9059cbb' + w(old2) + u(2e6) }]));
  await page.click('main [data-a=refresh]'); await page.waitForTimeout(5000);
  const sel = `.vault[data-retired="1"]`;
  const card = await page.locator(sel).first().innerText().catch(() => '');
  ok('earlier-version vault with money: shown as "Retired vault (earlier version)" with only Withdraw all', /Retired vault \(earlier version\)/.test(card) && /USDT0 left\s*\n?\s*2\.00/.test(card) && /Withdraw all/.test(card) && !/Add USDT0|Pause|Resume|Change strategy/.test(card), card.slice(0, 400));
  await page.click(`${sel} [data-a=vwithdraw]`); await page.waitForTimeout(800);
  await page.click('.sheet [type=submit]').catch(() => {});
  await page.waitForFunction((q) => !document.querySelector(q), sel, { timeout: 15000 }).catch(() => {});
  const bal = BigInt(await node('eth_call', [{ to: cfg.usdt, data: '0x70a08231' + w(old2) }, 'latest']));
  ok('withdrawing an earlier-version vault empties it and the card disappears', bal === 0n && !(await page.locator(sel).count()), { bal: String(bal) });
}
await page.click('.vault[data-ver="2"] >> nth=0 >> summary >> nth=1'); await page.waitForTimeout(1500);
ok('recent trades table shows 3×', /3×/.test(await page.evaluate(() => document.querySelector('.vault[data-ver="2"] .hist')?.innerText || '')));
await page.screenshot({ path: shots + '/5-vaults.png', fullPage: true });
// change strategy on the Take Profit vault → Steady
await page.click('.vault[data-ver="2"] >> nth=1 >> [data-a=vstrategy]'); await page.waitForTimeout(300);
await page.selectOption('#dg-mode', '0'); await page.click('.sheet [type=submit]');
await page.waitForFunction(() => /Take profit · Steady/.test(document.body.innerText), null, { timeout: 15000 }).catch(() => {}); // wait for the chain, not a fixed time
ok('strategy changed to Steady', /Take profit · Steady/.test(await txt()), (await txt()).slice(0, 400));
// pause the Buy vault, then withdraw all
await page.click('.vault[data-ver="2"] >> nth=0 >> [data-a=vpause]'); await page.waitForTimeout(3000);
ok('Buy vault paused', /Paused/.test(await page.evaluate(() => document.querySelector('.vault[data-ver="2"] .status').innerText)));
await page.click('.vault[data-ver="2"] >> nth=0 >> [data-a=vwithdraw]'); await page.waitForTimeout(300);
await page.click('.sheet [type=submit]'); await page.waitForTimeout(3500);
ok('withdraw all → USDT0 left 0.00', /USDT0 left\s*\n?\s*0\.00/.test(await txt()), (await txt()).slice(0, 400));
await page.evaluate(() => { window.__freeGasDown = true; });
await page.click('.vault[data-ver="2"] >> nth=0 >> [data-a=vadd]'); await page.waitForTimeout(300);
ok('Add funds box explains both ways, with the full vault address to copy', /Two ways to add money/.test(await page.locator('.sheet').innerText()) && /0x[0-9a-fA-F]{40}/.test(await page.locator('.sheet').innerText()));
await page.screenshot({ path: shots + '/5a-add-howto.png' });
await page.fill('#dg-amt', '1.5'); await page.click('.sheet [type=submit]'); await page.waitForTimeout(5000);
ok('wallet refuses plain token transfers (like OKX on X Layer): Add USDT0 still works through the deposit helper (approve once + deposit) → USDT0 left 1.50', /USDT0 left\s*\n?\s*1\.50/.test(await txt()), (await txt()).slice(0, 400));
{ // found on mainnet by an independent audit: a vault holding exactly the 1 USDT0 minimum can never trade (the fee comes on top);
  // the card must say so instead of "Waiting for the next check." The owner takes 0.50 back, leaving exactly 1.00, then resumes.
  const v = await page.evaluate(() => document.querySelector('.vault[data-ver="2"] [data-a=copyAddr]').dataset.addr);
  const node = async (method, params) => (await (await fetch(cfg.rpc[0], { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
  const h = await node('eth_sendTransaction', [{ from: cfg.user, to: v, data: '0xd9caed12' + cfg.usdt.slice(2).toLowerCase().padStart(64, '0') + cfg.user.slice(2).toLowerCase().padStart(64, '0') + (500000).toString(16).padStart(64, '0') }]);
  for (let i = 0; i < 50 && !(await node('eth_getTransactionReceipt', [h])); i++) await page.waitForTimeout(100);
  await page.click('.vault[data-ver="2"] >> nth=0 >> [data-a=vresume]'); await page.waitForTimeout(4000);
  const card = await page.locator('.vault[data-ver="2"]').first().innerText();
  ok('a vault holding exactly 1.00 USDT0 explains it can never trade: needs 1.01 (minimum plus fee), add at least 0.01', /The vault holds 1\.00 USDT0, but the smallest trade needs 1\.01 USDT0 \(the 1\.00 USDT0 minimum plus the 1% fee\)\. Add at least 0\.01 USDT0/.test(card), card.slice(0, 600));
  await page.click('.vault[data-ver="2"] >> nth=0 >> [data-a=vpause]'); await page.waitForTimeout(3000);
}

/* ---- The chip, Activity, Safety ---- */
await go('#/chip', 800);
ok('chip page: table of every answer', /Everything the chip can answer/.test(await txt()) && (await page.locator('table.grid').count()) === 2);
await page.click('[data-a=xs][data-bit="0"]'); await page.waitForTimeout(200);
ok('chip page: paused safety bit → Wait', /^Wait/.test(await verdict()) && /safety check failed/i.test(await verdict()));
await page.screenshot({ path: shots + '/6-chip.png', fullPage: true });
await go('#/activity', 6000);
const act = await txt();
ok('activity: totals + trades with chip sizes', /Trades checked by chip\s*\n?\s*2/.test(act) && /chip 3×/.test(act) && /chip 1×/.test(act), act.slice(0, 600));
await page.screenshot({ path: shots + '/7-activity.png', fullPage: true });
/* ---- "Check this trade": the chip's working for one real on-chain trade ---- */
ok('activity: every chip-sized trade can be checked', (await page.locator('.feed .proof-t').count()) >= 2);
await page.locator('.feed .proof-t').first().click(); await page.waitForTimeout(400);
const pf = await page.locator('.feed .proof').first().innerText();
ok('check a trade: the 16 bits the chain recorded, in hex', /Chip input\s+0x[0-9a-f]{4}/.test(pf), pf.slice(0, 300));
ok('check a trade: the gate count and circuit id', new RegExp(`circuit #2, \\d+ NAND gates`).test(pf), pf.slice(0, 200));
ok('check a trade: all seven safety facts are listed', (await page.locator('.feed .proof .checks li').count()) === 7);
ok('check a trade: the move, the market and the strategy are spelled out', /Move/.test(pf) && /Market/.test(pf) && /Strategy/.test(pf), pf.slice(0, 400));
ok('check a trade: the browser re-runs the netlist and agrees with the chain', /re-run in your browser:\s*(buy|sell) \d×\s*—\s*matches/.test(pf) && !/does not match/.test(pf), JSON.stringify(pf.slice(-280)));
ok('check a trade: the live processor can be asked for the same input', (await page.locator('.feed .proof [data-a=proofAsk]').count()) === 1);
await page.locator('.feed .proof [data-a=proofAsk]').click(); await page.waitForTimeout(1200);
const pf2 = await page.locator('.feed .proof').first().innerText();
ok('check a trade: the live processor answers, and it matches', /live processor, asked now:\s*(buy|sell) \d×\s*—\s*matches/.test(pf2), pf2.split('\n').filter((l) => /live processor/.test(l)).join(' | '));
await page.screenshot({ path: shots + '/7c-proof.png', fullPage: true });
await page.locator('.feed .proof-t').first().click(); await page.waitForTimeout(300);
ok('check a trade: it closes again', (await page.locator('.feed .proof').count()) === 0);
/* ---- Demo mode: whole journey with play money ---- */
await go('#/demo', 3000);
ok('demo: banner says play money, nothing on chain', /Play money, no wallet, nothing is sent on chain/.test(await txt()));
await page.click('[data-a=dmReset]'); await page.waitForTimeout(400);
await page.click('[data-a=dmCreate]'); await page.waitForTimeout(400);
ok('demo: vault created with 20 USDT0 from the play wallet (100 → 80)', /Demo vault 1 · Buy OKB · Smart/.test(await txt()) && /80\.00 USDT0/.test(await txt()), (await txt()).slice(0, 600));
await page.evaluate(() => { const r = document.querySelector('[data-a=dmShift]'); r.value = '-25'; r.dispatchEvent(new Event('input', { bubbles: true })); });
await page.click('[data-a=dm][data-k=mood][data-v="1"]'); await page.waitForTimeout(300);
ok('demo: OKB 25% under the reference, calm market → the chip says Buy 3×', /Buy 3× · 6\.00 USDT0/.test(await txt()), (await txt()).slice(0, 900));
await page.click('[data-a=dmRun]'); await page.waitForTimeout(400);
let dt = await txt();
ok('demo: the agent bought (log shows chip 3×), vault 20 → 14 USDT0, used today 6 of 12', /Bought/.test(dt) && /chip 3×/.test(dt) && /14\.00/.test(dt) && /6\.00 of 12\.00/.test(dt), dt.slice(0, 1200));
await page.screenshot({ path: shots + '/8-demo.png', fullPage: true });
await page.click('[data-a=dmPause]'); await page.waitForTimeout(200); await page.click('[data-a=dmRun]'); await page.waitForTimeout(300);
ok('demo: paused vault does not trade', (await page.locator('.feed li').count()) === 1 && /Paused by you/.test(await txt()));
await page.click('[data-a=dmWithdraw]'); await page.waitForTimeout(300);
ok('demo: Withdraw all returns 14 USDT0 to the play wallet (80 → 94)', /94\.00 USDT0/.test(await txt()), (await txt()).slice(0, 500));
await page.click('[data-a=dm][data-k=mood][data-v="4"]'); await page.click('[data-a=dmPause]'); await page.click('[data-a=dmAdd]'); await page.waitForTimeout(300);
ok('demo: very jumpy market → Smart waits, and says why', /very jumpy, so this strategy waits/.test(await txt()), (await txt()).slice(0, 900));
await go('#/agents', 500);
ok('agents page: Latch agent + AI agents with the Agentic Wallet, install command, live vault', /Latch's agent runs your vault/.test(await txt()) && /npx skills add sollid-web\/latch/.test(await txt()) && /OKX Agentic Wallet/.test(await txt()));
ok('agents page: shows people the tool directly, with read-only commands that need no wallet', /Latch on the command line/.test(await txt()) && /npm i -g latch-xlayer/.test(await txt()) && /npx -y latch-xlayer market/.test(await txt()) && /npx -y latch-xlayer try --dir buy --mode smart --ref 85 --limit 95 --base 1/.test(await txt()) && /npx -y latch-xlayer vaults --owner 0x/.test(await txt()));
await page.screenshot({ path: shots + '/7b-agents.png', fullPage: true });
await go('#/roadmap', 500);
const rm = { all: await page.locator('.rm-stage').count(), live: await page.locator('.rm-stage.live').count(), prog: await page.locator('.rm-stage.prog').count() };
ok('roadmap: stages, some shipped, some in progress, with honest labels', rm.all >= 6 && rm.live >= 1 && rm.prog >= 1 && rm.live + rm.prog <= rm.all && /One chip today/.test(await txt()) && /Statuses change only when the work does/.test(await txt()), JSON.stringify(rm));
ok('roadmap: in-progress items link to the multi-asset progress page', (await page.locator('.rm-col a[href*="multi-asset/docs/MULTI-ASSET.md"]').count()) >= 2);
ok('roadmap: in the menu', (await page.locator('header a[href="#/roadmap"]').count()) >= 1);
await go('#/safety', 500);
ok('safety page', /What a stolen agent key could do/.test(await txt()) && /Questions/.test(await txt()));
ok('safety page: the two locks, all seven facts, and what happens if Latch disappears', /The chip says yes or no/.test(await txt()) && /The vault checks again/.test(await txt()) && (await page.locator('.facts7 li').count()) === 7 && /If Latch disappears/.test(await txt()));
ok('no page errors', errs.length === 0, errs.join(' | '));

/* ---- Phone layout ---- */
await page.setViewportSize({ width: 390, height: 844 });
for (const [h, n] of [['#/', 'm-home'], ['#/create?buy', 'm-create'], ['#/vaults', 'm-vaults'], ['#/chip', 'm-chip']]) {
  await go(h, h === '#/vaults' ? 4000 : 800);
  await page.screenshot({ path: `${shots}/${n}.png`, fullPage: true });
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok(`phone ${h}: no sideways scrolling`, over <= 1, over);
  const bar = await page.evaluate(() => {
    const n = document.querySelector('.nav-m'); if (!n) return null;
    const r = n.getBoundingClientRect(); const on = n.querySelector('a.on');
    const o = on && on.getBoundingClientRect();
    return { bottom: Math.round(r.bottom), top: Math.round(r.top), vh: window.innerHeight,
      inHeader: !!n.closest('header'), links: n.querySelectorAll('a').length,
      pad: parseFloat(getComputedStyle(document.body).paddingBottom),
      onInView: !!o && o.left >= r.left - 1 && o.right <= r.right + 1, onLabel: on && on.textContent };
  });
  ok(`phone ${h}: the pages bar is pinned to the bottom of the screen`, !!bar && bar.bottom === bar.vh && bar.top < bar.vh, JSON.stringify(bar));
  ok(`phone ${h}: the bar is outside <header> (a backdrop-filter ancestor would unpin it)`, !!bar && !bar.inHeader);
  ok(`phone ${h}: every page is one tap away`, !!bar && bar.links === 12, bar && bar.links);
  ok(`phone ${h}: the page you are on is scrolled into view in the bar`, !!bar && bar.onInView, bar && bar.onLabel);
  ok(`phone ${h}: content clears the bar (body padding covers its height)`, !!bar && bar.pad >= bar.vh - bar.top, bar && `${bar.pad} vs ${bar && bar.vh - bar.top}`);
  await page.evaluate(() => window.scrollTo(0, 400)); await page.waitForTimeout(150);
  const stuck = await page.evaluate(() => { const r = document.querySelector('.nav-m').getBoundingClientRect(); return Math.round(r.bottom) === window.innerHeight; });
  ok(`phone ${h}: the bar stays put while the page scrolls`, stuck);
  await page.evaluate(() => window.scrollTo(0, 0));
}
await page.setViewportSize({ width: 1280, height: 900 });
await go('#/', 500);
ok('desktop: the bottom bar is hidden, the menu stays in the header',
  (await page.locator('.nav-m').isVisible().catch(() => false)) === false && (await page.locator('header .nav a').count()) === 12);
await b.close();
console.log(process.exitCode ? '\nSOME FAILED' : '\nALL PASS');
