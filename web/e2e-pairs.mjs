// Browser test for the pairs in deployments/pairs.json, on a throwaway local chain: no internet, no real money.
//   npm run test:web:pairs      (both halves side by side, each with its own chain and browser)
//   node web/e2e-pairs.mjs okb  (one half: "okb" is OKB/USDC, OKB/USDG and USDT0/OKB on the same site; "btc" is BTC, ETH and SOL)
// Needs anvil on PATH (or ANVIL=…), Playwright, and `npm install` in keeper-worker. Starts web/e2e-setup.mjs itself.
// With a mock OKX wallet, for every pair: pick it, create a Buy vault, add money through its deposit helper; create Take
// Profit vaults for OKB, BTC, ETH and SOL; let the pairs' agent trade; then add, change strategy, pause, withdraw and
// look at the history. Then the same site's USDT0/OKB vault, and a phone screen.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ERC, Driver, Vault, Fac, deployPairs } from '../keeper-worker/test/pairs-chain.mjs';
import { runPairs, listPairVaults } from '../keeper-worker/src/pairs.js';
import { runOnce } from '../keeper-worker/src/keeper.js';
import { recordTrades, readTrades } from '../keeper-worker/src/trades.js';
const R = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { createPublicClient, createWalletClient, http: rpcTo } = await import(pathToFileURL(R + '/keeper-worker/node_modules/viem/_esm/index.js').href);
const { privateKeyToAccount } = await import(pathToFileURL(R + '/keeper-worker/node_modules/viem/_esm/accounts/index.js').href);
const pwPath = process.env.PLAYWRIGHT || (() => {
  try { return createRequire(import.meta.url).resolve('playwright'); } catch { /* not local */ }
  try { return createRequire(path.join(process.execPath, '..', '..', 'lib', 'node_modules', 'x.js')).resolve('playwright'); } catch { return 'playwright'; }
})();
const { chromium } = (await import(pwPath.startsWith('/') ? pathToFileURL(pwPath).href : pwPath)).default;
const BASE_UI = process.env.UI_DIR || path.join(os.tmpdir(), 'latch-ui-pairs'), HALF = process.argv[2];
if (!HALF) { // run both halves and pass on their output
  const code = await Promise.all(['okb', 'btc'].map((half) => new Promise((done) => spawn(process.execPath, [fileURLToPath(import.meta.url), half], { stdio: 'inherit' }).on('exit', (c) => done(c ?? 1)))));
  process.exit(code.some(Boolean) ? 1 : 0);
}
if (!['okb', 'btc'].includes(HALF)) { console.error('say "okb" or "btc", or nothing for both'); process.exit(1); }
const OKB = HALF === 'okb', UI = path.join(BASE_UI, HALF), shots = path.join(UI, 'shots'), PORT = OKB ? '8671' : '8673';
fs.mkdirSync(shots, { recursive: true });

let failures = 0, passes = 0;
const ok = (n, c, extra) => { console.log(`${c ? 'PASS' : 'FAIL'} [${HALF}] ` + n + (c ? '' : '  → ' + String(typeof extra === 'object' ? JSON.stringify(extra, (_, v) => (typeof v === 'bigint' ? String(v) : v)) : extra).slice(0, 700))); if (c) passes++; else failures++; };

/* ---- the chain: today's USDT0/OKB contracts (e2e-setup.mjs) plus the listed pairs ---- */
if (await fetch(`http://127.0.0.1:${PORT}`).then(() => true, () => false)) { console.error(`port ${PORT} is already in use: stop what runs there first`); process.exit(1); }
const setup = spawn(process.execPath, [path.join(R, 'web/e2e-setup.mjs')], { env: { ...process.env, UI_DIR: UI, PORT }, stdio: ['ignore', 'pipe', 'inherit'], detached: true });
const stopChain = () => { try { process.kill(-setup.pid); } catch { /* already gone */ } };
process.on('exit', stopChain);
await new Promise((res, rej) => { setup.stdout.on('data', (d) => /READY/.test(d) && res()); setup.on('exit', () => rej(new Error('the local chain did not start'))); });
const cfg = JSON.parse(fs.readFileSync(path.join(UI, 'web-local.json'), 'utf8')), RPC = cfg.rpc[0], user = cfg.user;
const KEYS = ['0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80', '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a']; // anvil's public dev keys
const [admin, agent] = KEYS.map((k) => privateKeyToAccount(k));
const chain = { id: 196, name: 'local', nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };
const pub = createPublicClient({ chain, transport: rpcTo(RPC), pollingInterval: 50 }), w = createWalletClient({ account: admin, chain, transport: rpcTo(RPC) });
const mined = async (hash) => { const r = await pub.waitForTransactionReceipt({ hash }); if (r.status !== 'success') throw new Error('transaction reverted'); return r; };
const deploy = async (a, args = []) => (await mined(await w.deployContract({ abi: a.abi, bytecode: a.bytecode, args }))).contractAddress;
const tx = async (address, abi, functionName, args = []) => mined(await w.writeContract({ address, abi, functionName, args, gas: 15_000_000n }));
const view = (address, abi, functionName, args = []) => pub.readContract({ address, abi, functionName, args });
const balance = (t, a) => view(t, ERC.abi, 'balanceOf', [a]);
const LISTED = JSON.parse(fs.readFileSync(path.join(R, 'deployments/pairs.json'), 'utf8'));
const PRICE = { okb: 84, btc: 50_000, eth: 1_600, sol: 60 };
const { pairs, tokens } = await deployPairs({ listed: LISTED, prices: PRICE, tokens: { WOKB: cfg.wokb }, proc: cfg.processor, uniFactory: cfg.uniFactory, router: cfg.router, driver: await deploy(Driver),
  treasury: '0x7777777777777777777777777777777777777777', hostedKeeper: agent.address, holders: [admin.address], deploy, view, tx });
for (const [sym, n] of [['USDC', 500n * 10n ** 6n], ['USDG', 500n * 10n ** 6n], ['xBTC', 12_345_678n], ['xETH', 10n ** 18n], ['xSOL', 5n * 10n ** 9n]]) await tx(tokens[sym], ERC.abi, 'mint', [user, n]);
await pub.request({ method: 'evm_increaseTime', params: [2100] }); await pub.request({ method: 'evm_mine', params: [] });

/* ---- the recorder's answer, served the way the agent's Worker serves it ---- */
const memory = (store = new Map()) => ({ get: async (k, t) => (store.has(k) ? (t === 'json' ? JSON.parse(store.get(k)) : store.get(k)) : null), put: async (k, v) => { store.set(k, v); } });
const kv = memory(), kvToday = memory(); // the pairs' history, and USDT0/OKB's
const server = http.createServer(async (req, res) => { res.setHeader('access-control-allow-origin', '*'); res.end(JSON.stringify(await readTrades(req.url.startsWith('/today') ? kvToday : kv))); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
fs.writeFileSync(path.join(UI, 'web-local.json'), JSON.stringify({ ...cfg, keeperUrl: `http://127.0.0.1:${server.address().port}/today` }));
const list = { ...LISTED, agentUrl: `http://127.0.0.1:${server.address().port}`, hostedKeeper: agent.address, pairs };
fs.writeFileSync(path.join(UI, 'pairs-local.json'), JSON.stringify(list));
const build = async (env) => { const p = spawn(process.execPath, [path.join(R, 'scripts/build-web.mjs')], { env: { ...process.env, WEB_CONFIG: path.join(UI, 'web-local.json'), OUT_DIR: path.join(UI, 'public'), ...env }, stdio: 'ignore' }); if (await new Promise((r) => p.on('exit', r))) throw new Error('the website did not build'); return fs.readFileSync(path.join(UI, 'public/index.html'), 'utf8'); };
fs.writeFileSync(path.join(UI, 'none.json'), JSON.stringify({ ...LISTED, pairs: LISTED.pairs.map((p) => ({ ...p, factory: null, depositor: null })) }));
const plain = await build({}), none = await build({ PAIRS_CONFIG: path.join(UI, 'none.json') });
ok('with no pair deployed, the built website is byte for byte the USDT0/OKB one', plain === none && !plain.includes(LISTED.agentUrl));
const siteFile = path.join(UI, 'site-pairs.html'); fs.writeFileSync(siteFile, await build({ PAIRS_CONFIG: path.join(UI, 'pairs-local.json') }));

/* ---- the browser, with a mock OKX wallet that signs as the user ---- */
const b = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const page = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
page.setDefaultTimeout(15_000);
const signed = [];
await page.exposeFunction('__signed', (t) => { signed.push(t); });
await page.addInitScript(({ rpc, user }) => {
  const call = async (method, params) => {
    const j = await (await fetch(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json();
    if (j.error) { const e = new Error(j.error.message); e.code = j.error.code; throw e; } return j.result;
  };
  window.okxwallet = { isOkxWallet: true, on() {}, request: async ({ method, params }) => {
    if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [user];
    if (method === 'eth_chainId') return '0xc4';
    if (method === 'wallet_switchEthereumChain') return null;
    if (method === 'eth_sendTransaction') { params[0].from = user; window.__signed({ to: params[0].to, data: params[0].data }); }
    return call(method, params || []);
  } };
}, { rpc: RPC, user });
const errs = []; page.on('pageerror', (e) => errs.push(String(e)));
const txt = () => page.evaluate(() => document.querySelector('main').innerText);
const until = (re, ms = 15_000) => page.waitForFunction((s) => new RegExp(s).test(document.querySelector('main').innerText), re.source, { timeout: ms }).then(() => true, () => false);
const go = async (h) => { await page.evaluate((x) => { location.hash = x; }, h); await page.waitForTimeout(250); };
const settle = () => page.waitForFunction(() => !window.__latch.loading && !window.__latch.busy && !window.__latch.feedBusy, null, { timeout: 30_000 });
const savingsOf = {}; let n = 0;
const same = (a, c) => String(a).toLowerCase() === String(c).toLowerCase();

try {
  await page.goto(pathToFileURL(siteFile).href); await until(/Buy OKB on dips/); await settle();
  await page.evaluate(() => { location.hash = '#/create'; }); await until(/What to trade/);
  const names = await page.locator('.pairs [role=radio]').allInnerTexts();
  ok('picker: USDT0/OKB first and selected, then the five pairs in order', names.join() === 'OKB/USDT0,OKB/USDC,OKB/USDG,BTC/USDG,ETH/USDG,SOL/USDG' && (await page.locator('.pairs [aria-checked=true]').innerText()) === 'OKB/USDT0', names);
  await page.waitForTimeout(1200); // the page's entrance animation
  await page.screenshot({ path: shots + '/1-picker.png', fullPage: true });

  /** Through Create with a mouse: pick the pair, strategy, amounts, review, approve, add money. */
  async function create(p, dir, deposit, { wrong } = {}) {
    const name = p.base.name, q = p.quote.symbol, label = `${p.id} ${dir ? 'take profit' : 'buy'}`, unit = dir ? p.base.symbol : q;
    const savings = privateKeyToAccount('0x' + (++n + 5000).toString(16).padStart(64, '0')).address; savingsOf[p.id + dir] = savings;
    await page.evaluate(() => { window.__latch.c = null; localStorage.removeItem('latch.create.v2'); });
    await go('#/activity'); await go('#/create'); await until(/What to trade/);
    await page.click(`[data-a=cpair][data-v="${p.id}"]`); await page.click(`[data-a=cdir][data-v="${dir}"]`);
    await page.waitForTimeout(100);
    if ((await page.locator('.jobs').count())) ok(`${label}: the choices name ${name} and ${q}`, new RegExp(`holds ${q} and buys ${name}`).test(await txt()) && !/USDT0/.test((await page.locator('.jobs').innerText())), await txt());
    if (await page.locator('.jobs').count()) await page.click('[data-a=cnext]');
    await until(/Smart/); await page.click(`[data-a=cmode][data-v="${dir ? 0 : 2}"]`);
    ok(`${label}: strategy lines never name another asset`, name === 'OKB' || !/\bOKB\b/.test(await page.locator('.modes').innerText()), await page.locator('.modes').innerText().catch(() => ''));
    await page.click('[data-a=cnext]'); await page.waitForSelector('#c-ref');
    const price = PRICE[p.base.asset], ref = Number(await page.inputValue('#c-ref')), base = await page.inputValue('#c-base');
    ok(`${label}: reference starts at this pair's own price, base at a tradable size`, Math.abs(ref / price - 1) < 0.002 && base === (dir ? { okb: '0.02', btc: '0.00004', eth: '0.0014', sol: '0.04' }[p.base.asset] : '2'), { ref, base });
    if (wrong) {
      await page.fill('#c-base', wrong.base); await page.locator('#c-base').dispatchEvent('change'); await page.click('[data-a=cnext]');
      ok(`${label}: a base below the vault's minimum is refused in ${name}`, await until(wrong.says), (await txt()).slice(0, 900));
      await page.fill('#c-base', base); await page.locator('#c-base').dispatchEvent('change');
    }
    if (!dir) { await page.fill('#c-ref', String(price * 1.25)); await page.fill('#c-limit', String(price * 1.5)); }
    else await page.fill('#c-limit', String(price * 0.9)); // the default floor is today's price, which a small dip already blocks
    await page.fill('#c-savings', savings); await page.click('[data-a=cnext]'); await until(/Create my vault/);
    const review = await txt();
    ok(`${label}: the review is in ${name} and ${q}`, new RegExp(dir ? `Latch sells ${base} ${name} at most once a day` : `Latch buys 2 ${q} of ${name} at most once a day, rising to`).test(review) && !/USDT0/.test(review) && !/e-\d/.test(review), review.slice(0, 700));
    await page.click('[data-a=ccreate]'); ok(`${label}: vault created`, await until(/Your vault is live/), await txt());
    await settle();
    ok(`${label}: Add funds shows this wallet's ${unit}, and offers wrapping only for OKB`, new RegExp(`Your wallet holds [\\d.,]+ ${unit}`).test(await txt()) && ((await page.locator('[data-a=cwrap]').count()) === 1) === (dir === 1 && p.base.wrapsOkb) && !/USDT0/.test(await txt()), (await txt()).slice(0, 900));
    const [vault] = (await view(p.factory, Fac.abi, 'vaultsOf', [user])).slice(-1);
    if (wrong) {
      await page.fill('#c-deposit', '99999999'); await page.click('[data-a=cdeposit]');
      ok(`${label}: more than the wallet holds is refused before the wallet opens`, await until(new RegExp(`Your wallet holds [\\d.,]+ ${unit}, less than the 99999999`)), (await txt()).slice(0, 700));
      await page.fill('#c-deposit', wrong.little); await page.click('[data-a=cdeposit]');
      ok(`${label}: an amount that could never trade is refused, with what is missing`, await until(wrong.never), (await txt()).slice(0, 900));
    }
    await page.fill('#c-deposit', deposit); signed.length = 0; await page.click('[data-a=cdeposit]');
    await page.waitForFunction(() => location.hash === '#/vaults').catch(() => {});
    const t = dir ? p.base : p.quote, want = BigInt(Math.round(Number(deposit) * 1e8)) * 10n ** BigInt(t.decimals) / 10n ** 8n;
    ok(`${label}: the vault received exactly ${deposit} ${unit} through this pair's deposit helper`, (await balance(t.address, vault)) === want && signed.some((s) => same(s.to, p.depositor)) && signed.every((s) => same(s.to, p.depositor) || same(s.to, t.address)), { signed, got: await balance(t.address, vault), want });
    await settle();
    return vault;
  }

  const V = {};
  const mineOf = pairs.filter((p) => (p.base.asset === 'okb') === OKB);
  for (const p of mineOf) V[p.id] = { buy: await create(p, 0, '20', p.id === 'okb-usdc' ? { wrong: { base: '0.5', says: /at least 1\.00 USDC/, little: '0.5', never: /Add at least 1\.01 USDC/ } } : {}) };
  const by = (id) => pairs.find((p) => p.id === id);
  if (OKB) V['okb-usdc'].sell = await create(by('okb-usdc'), 1, '0.5');
  else { V['btc-usdg'].sell = await create(by('btc-usdg'), 1, '0.0012345', { wrong: { base: '0.00001', says: /at least 0\.00002 BTC/, little: '0.00002', never: /Add at least 0\.0000202 xBTC/ } });
  V['eth-usdg'].sell = await create(by('eth-usdg'), 1, '0.02');
  V['sol-usdg'].sell = await create(by('sol-usdg'), 1, '1'); }

  /* ---- My vaults, then the agent ---- */
  await go('#/vaults'); await settle();
  const cards = () => page.locator('.vault').evaluateAll((els) => els.map((e) => e.innerText));
  let all = await cards();
  const titles = OKB ? ['Buy OKB with USDC', 'Buy OKB with USDG', 'Take profit on OKB in USDC'] : ['Buy BTC with USDG', 'Buy ETH with USDG', 'Buy SOL with USDG', 'Take profit on BTC in USDG', 'Take profit on ETH in USDG', 'Take profit on SOL in USDG'];
  ok(`My vaults: all ${titles.length} vaults, each named by its pair`, all.length === titles.length && titles.every((x) => all.some((c) => c.startsWith(x))), all.map((c) => c.split('\n')[0]));
  ok('My vaults: Latch\'s hosted agent is recognised for every pair', all.every((c) => /agent Latch hosted/.test(c)), all[0]);
  const fair = Object.fromEntries(Object.entries(PRICE).map(([a, x]) => [a, [x * 0.9995, x, x * 1.0005].map((price, i) => ({ venue: 'T' + i, ok: true, price }))]));
  const run = await runPairs({ PAIRS_KEEPER_PRIVATE_KEY: KEYS[1], RPC_URL: RPC, CHAIN_ID: '196', MAX_SENDS_PER_RUN: '9' }, { pairs, send: true, wait: true, prices: fair, offset: 0 });
  ok('the agent buys or sells for every one of them', run.vaults.length === titles.length && run.vaults.every((v) => v.action === (v.kind === 'buy' ? 'bought' : 'sold')), run.vaults);
  for (const p of mineOf) {
    const got = Number(await balance(p.base.address, savingsOf[p.id + 0])) / 10 ** p.base.decimals, paid = 20 - Number(await balance(p.quote.address, V[p.id].buy)) / 1e6;
    ok(`${p.id}: the ${p.base.name} reached the chosen wallet at a fair price`, got * PRICE[p.base.asset] > (paid / 1.01) * 0.99 && got > 0, { got, paid });
  }
  await pub.request({ method: 'anvil_mine', params: ['0x5'] });
  await recordTrades({ kv, rpc: RPC, vaults1: [], vaults2: await listPairVaults(RPC, pairs), since: '2000-01-01T00:00:00Z', requests: 50 });
  await page.click('main [data-a=refresh]'); await page.waitForTimeout(300); await settle();
  all = await cards(); const card = (t) => all.find((c) => c.startsWith(t)) || '';
  if (!OKB) ok('after trading: the BTC card shows a small BTC amount in full, not 0', /BTC bought\s*0\.000\d+/.test(card('Buy BTC with USDG')) && /USDG left\s*1\d\.\d\d/.test(card('Buy BTC with USDG')), card('Buy BTC with USDG'));
  ok('after trading: the average price on each Buy card is this asset\'s own price', mineOf.every((p) => { const a = p.base.name, m = card(`Buy ${a} with ${p.quote.symbol}`).match(/verage[^\n]*\n?\s*([\d,.]+)/); return m && Math.abs(Number(m[1].replace(/,/g, '')) / PRICE[a.toLowerCase()] - 1) < 0.02; }), all[0]);
  await page.screenshot({ path: shots + '/2-vaults.png', fullPage: true });

  /* ---- manage one vault: add, change strategy, pause, withdraw ---- */
  const at = (title) => page.locator('.vault', { has: page.locator('h3', { hasText: title }) }).first();
  const act = async (title, a) => { await at(title).locator(`[data-a=${a}]`).click(); await page.waitForTimeout(150); };
  const submit = async () => { await page.click('.sheet [type=submit]'); await page.waitForTimeout(300); await settle(); };
  const M = OKB ? { p: by('okb-usdc'), add: '0.0123', units: 12_300_000_000_000_000n, price: /OKB is 8[34]\.\d\d/ } : { p: by('btc-usdg'), add: '0.00012345', units: 12_345n, price: /BTC is (49|50),\d{3}/ };
  const { symbol, address, name } = M.p.base, mv = V[M.p.id].sell, T = `Take profit on ${name} in ${M.p.quote.symbol}`; let had = await balance(address, mv);
  await act(T, 'vadd'); ok(`Add dialog: in ${symbol}, with what the wallet holds`, new RegExp(`Amount \\(${symbol}\\)`).test(await page.locator('.sheet').innerText()) && new RegExp(`Your wallet holds [1-9\\d.]*[1-9]\\d* ${symbol}`).test(await page.locator('.sheet').innerText()), await page.locator('.sheet').innerText());
  await page.fill('#dg-amt', M.add); await submit();
  ok(`Add: exactly ${M.add} ${symbol} more in the vault`, (await balance(address, mv)) === had + M.units);
  await act(T, 'vstrategy'); ok(`Change strategy: in ${name}, at the ${name} price`, new RegExp(`\\(${name}\\)`).test(await page.locator('.sheet').innerText()) && M.price.test(await page.locator('.sheet').innerText()), await page.locator('.sheet').innerText());
  await page.selectOption('#dg-mode', '3'); await submit(); ok('Change strategy: saved', await until(new RegExp(T + ' · Ladder')), await txt());
  await act(T, 'vpause'); await settle(); ok('Pause: the vault is paused on chain', await until(/Paused/) && (await view(mv, Vault.abi, 'paused')) === true);
  const mine = await balance(address, user); had = await balance(address, mv);
  await act(T, 'vwithdraw'); await submit();
  ok('Withdraw: all of it is back in the wallet', (await balance(address, mv)) === 0n && (await balance(address, user)) === mine + had && had > 0n);

  /* ---- history ---- */
  await go('#/activity'); await settle();
  const act1 = await txt();
  ok('Activity: trades are shown in their own assets and dollars', (OKB ? [/OKB for [\d.]+ USDC/, /OKB for [\d.]+ USDG/] : [/BTC for [\d.]+ USDG/, /ETH for [\d.]+ USDG/, /SOL for [\d.]+ USDG/]).every((re) => re.test(act1.replace(/\s+/g, ' '))), act1.slice(0, 1500));
  ok('Activity: USDT0/OKB totals stay separate; the other pairs have their own line', act1.includes(`The totals above are for OKB/USDT0. Other pairs: ${titles.length} trades in ${titles.length} vaults`), act1.slice(-600));
  await page.locator('.feed .proof-t').first().click(); await page.waitForTimeout(400);
  ok('Activity: a new-pair trade can be checked against the chip', /re-run in your browser:\s*(buy|sell) \d×\s*—\s*matches/.test(await page.locator('.feed .proof').first().innerText()), await page.locator('.feed .proof').first().innerText().catch(() => ''));
  await page.screenshot({ path: shots + '/3-activity.png', fullPage: true });
  await go('#/vaults'); await page.click('main [data-a=refresh]'); await page.waitForTimeout(300); await settle(); await go('#/activity'); await settle();
  ok('Activity: an open check survives a refresh of the page data', (await page.locator('.feed .proof').count()) === 1 && errs.length === 0, errs);
  await page.reload(); await until(/Latest trades/); await settle();
  await page.route(RPC + '/**', (route) => (/eth_getTransactionReceipt/.test(route.request().postData() || '') ? route.abort() : route.continue()));
  await page.locator('.feed .proof-t').first().click();
  ok('Activity: when the chain cannot be reached, the check says so', await until(/Could not read that trade from the chain/), (await txt()).slice(0, 600));
  await page.unroute(RPC + '/**');
  await page.locator('.feed .proof-t').first().click();
  ok('Activity: …and works on the next try', await page.waitForSelector('.feed .proof').then(() => true, () => false) && !/Could not read that trade/.test(await txt()));

  /* ---- a reload keeps the pair; USDT0/OKB on the same site ---- */
  await page.evaluate(() => { window.__latch.c = null; }); await go('#/create'); await until(/What to trade/); await page.click('[data-a=cpair][data-v="sol-usdg"]'); await page.click('[data-a=cnext]');
  await page.click('[data-a=cnext]'); await page.waitForSelector('#c-base'); await page.fill('#c-base', '3'); await page.locator('#c-base').dispatchEvent('change');
  await page.reload(); await page.waitForSelector('#c-base');
  ok('a page reload keeps the chosen pair and what was typed', /USDG per SOL/.test(await txt()) && (await page.inputValue('#c-base')) === '3', (await txt()).slice(0, 400));
  if (OKB) {
  await page.evaluate(() => { window.__latch.c = null; localStorage.removeItem('latch.create.v2'); }); await go('#/activity'); await go('#/create?buy'); await until(/Buy OKB automatically/);
  await page.click('[data-a=cmode][data-v="2"]'); await page.click('[data-a=cnext]'); await page.waitForSelector('#c-ref'); await settle();
  ok('USDT0/OKB is still the default from Home\'s links', /USDT0 per OKB/.test(await txt()), (await txt()).slice(0, 400));
  await page.fill('#c-ref', '100'); await page.fill('#c-limit', '120'); await page.click('[data-a=cnext]'); await until(/Create my vault/); await page.click('[data-a=ccreate]'); await until(/Your vault is live/); await settle();
  await page.fill('#c-deposit', '20'); signed.length = 0; await page.click('[data-a=cdeposit]'); await page.waitForFunction(() => location.hash === '#/vaults').catch(() => {}); await settle();
  const [old] = await view(cfg.factory2, Fac.abi, 'vaultsOf', [user]);
  ok('USDT0/OKB: created on today\'s factory and funded through today\'s helper', (await balance(cfg.usdt, old)) === 20_000_000n && signed.some((s) => same(s.to, cfg.depositor)), signed);
  all = await cards(); ok('USDT0/OKB: its card reads as today and comes first', /^Buy OKB · Smart/.test(all[0]) && /USDT0 left\s*20\.00/.test(all[0]) && all.length === titles.length + 1, all[0]);
  const today = await runOnce({ KEEPER_PRIVATE_KEY: '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d', RPC_URL: RPC, FACTORY_ADDRESS: cfg.factory, FACTORY2_ADDRESS: cfg.factory2, CHAIN_ID: '196' }, { send: true, wait: true, prices: [78.5, 78.6].map((price, i) => ({ venue: 'T' + i, ok: true, price })) });
  const hash = today.vaults.find((v) => v.action === 'bought')?.tx; ok('USDT0/OKB: today\'s agent buys', !!hash, today.vaults);
  await pub.request({ method: 'anvil_mine', params: ['0x5'] }); await recordTrades({ kv: kvToday, rpc: RPC, vaults1: [], vaults2: [old], since: '2000-01-01T00:00:00Z', requests: 50 });
  await page.reload(); await page.waitForTimeout(500); await settle(); await go('#/activity'); await settle();
  await page.locator(`.feed .proof-t[data-h="${hash}"]`).click();
  ok('USDT0/OKB: a recorded trade can be checked against the chip', await page.waitForSelector('.feed .proof').then(() => true, () => false) && /re-run in your browser:\s*buy \d×\s*—\s*matches/.test(await page.locator('.feed .proof').first().innerText()), errs);
  await go('#/vaults'); await page.click('main [data-a=refresh]'); await page.waitForTimeout(300); await settle(); await go('#/activity'); await settle();
  ok('USDT0/OKB: the open check survives a refresh', (await page.locator('.feed .proof').count()) === 1 && errs.length === 0, errs);
  }

  /* ---- phone ---- */
  await page.setViewportSize({ width: 375, height: 800 });
  for (const h of ['#/create', '#/vaults', '#/activity']) {
    await page.evaluate(() => { window.__latch.c = null; localStorage.removeItem('latch.create.v2'); }); await go(h); await page.waitForTimeout(600);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    ok(`phone ${h}: nothing runs off the side`, over <= 0, over);
    await page.screenshot({ path: `${shots}/phone-${h.slice(2)}.png` });
  }
  ok('no page errors', errs.length === 0, errs.join(' | '));
} catch (err) { console.error('TEST CRASHED:', err, 'page errors:', errs.join(' | ') || 'none'); await page.screenshot({ path: shots + '/crash.png' }).catch(() => {}); failures++; }
await b.close(); server.close(); stopChain();
console.log(failures ? `[${HALF}] ${failures} FAILED` : `[${HALF}] ALL PASS (${passes})`);
process.exit(failures ? 1 : 0);
