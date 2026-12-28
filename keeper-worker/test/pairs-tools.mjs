// The `latch` command-line tool (agent/latch.mjs) and the Telegram bot (src/telegram.js) with every pair of deployments/pairs.json,
// against the real contracts on a throwaway local chain. No internet, no real money; Telegram is faked, nothing is sent.
//   needs anvil on PATH (or ANVIL=/path/to/anvil). Run: npm run test:pairs:tools
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createPublicClient, createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { ERC, Driver, Vault, deployPairs } from './pairs-chain.mjs';
import { runPairs, listPairVaults, pairsStore } from '../src/pairs.js';
import { recordTrades } from '../src/trades.js';
import { handleUpdate, alertPairTrades, setup as botSetup } from '../src/telegram.js';

const R = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), UI = fs.mkdtempSync(path.join(os.tmpdir(), 'latch-tools-')), PORT = process.env.PORT || '8691';
let failures = 0, passes = 0;
const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  → ' + JSON.stringify(d, (_, v) => (typeof v === 'bigint' ? String(v) : v))?.slice(0, 700))); if (c) passes++; else failures++; };

if (await fetch(`http://127.0.0.1:${PORT}`).then(() => true, () => false)) { console.error(`port ${PORT} is already in use: stop what runs there first`); process.exit(1); }
const chainProc = spawn(process.execPath, [path.join(R, 'web/e2e-setup.mjs')], { env: { ...process.env, UI_DIR: UI, PORT }, stdio: ['ignore', 'pipe', 'inherit'], detached: true });
process.on('exit', () => { try { process.kill(-chainProc.pid); } catch { /* already gone */ } fs.rmSync(UI, { recursive: true, force: true }); });
await new Promise((res, rej) => { chainProc.stdout.on('data', (d) => /READY/.test(d) && res()); chainProc.on('exit', () => rej(new Error('the local chain did not start'))); });
const cfg = JSON.parse(fs.readFileSync(path.join(UI, 'web-local.json'), 'utf8')), RPC = cfg.rpc[0];
const KEYS = ['0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80', '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a']; // anvil's public dev keys
const [admin, agent] = KEYS.map((k) => privateKeyToAccount(k));
const chain = { id: 196, name: 'local', nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };
const pub = createPublicClient({ chain, transport: http(RPC), pollingInterval: 50 }), w = createWalletClient({ account: admin, chain, transport: http(RPC) });
const mined = async (hash) => { const r = await pub.waitForTransactionReceipt({ hash }); if (r.status !== 'success') throw new Error('transaction reverted'); return r; };
const deploy = async (a, args = []) => (await mined(await w.deployContract({ abi: a.abi, bytecode: a.bytecode, args }))).contractAddress;
const tx = async (address, abi, functionName, args = []) => mined(await w.writeContract({ address, abi, functionName, args, gas: 15_000_000n }));
const view = (address, abi, functionName, args = []) => pub.readContract({ address, abi, functionName, args });
const balance = (t, a) => view(t, ERC.abi, 'balanceOf', [a]);
const same = (a, b) => String(a).toLowerCase() === b.toLowerCase();

const LISTED = JSON.parse(fs.readFileSync(path.join(R, 'deployments/pairs.json'), 'utf8')), PRICE = { okb: 84, btc: 50_000, eth: 1_600, sol: 60 };
const { pairs, tokens } = await deployPairs({ listed: LISTED, prices: PRICE, tokens: { WOKB: cfg.wokb }, proc: cfg.processor, uniFactory: cfg.uniFactory, router: cfg.router, driver: await deploy(Driver),
  treasury: '0x7777777777777777777777777777777777777777', hostedKeeper: agent.address, holders: [admin.address], deploy, view, tx });
await pub.request({ method: 'evm_increaseTime', params: [2100] }); await pub.request({ method: 'evm_mine', params: [] });

/* ---------------------------------------------------------------- the command-line tool */
const WALLET = '0x00000000000000000000000000000000a9E17011', SAVE = '0x00000000000000000000000000000000A9E17012'; // a stand-in Agentic Wallet, and where its output goes
await pub.request({ method: 'anvil_setBalance', params: [WALLET, '0x56BC75E2D63100000'] });
const cfgFile = path.join(UI, 'latch-agent.json');
fs.writeFileSync(cfgFile, JSON.stringify({ rpc: RPC, factory2: cfg.factory2, processor: cfg.processor, circuit2Id: cfg.circuit2Id, usdt: cfg.usdt, wokb: cfg.wokb, pool: cfg.pool, depositor: cfg.depositor, factory2Old: cfg.factory2Old, pairs }));
const run = promisify(execFile);
const latch = async (...a) => JSON.parse((await run('node', [path.join(R, 'agent/latch.mjs'), ...a.map(String)], { env: { ...process.env, LATCH_CONFIG: cfgFile } }).catch((e) => e)).stdout);
/** Signs exactly what the tool printed, in order, as `onchainos wallet contract-call` would. */
async function sign(r) {
  if (!r.transactions?.length) return false;
  for (const t of r.transactions) {
    const hash = await pub.request({ method: 'eth_sendTransaction', params: [{ from: WALLET, to: t.to, data: t.inputData, value: '0x' + BigInt(t.amt).toString(16) }] }).catch(() => null);
    if (!hash || (await pub.waitForTransactionReceipt({ hash })).status !== 'success') return false;
  }
  return true;
}
let r = await latch('pairs');
ok('pairs: lists USDT0/OKB first, then every listed pair', r.pairs.map((p) => p.pair).join() === ['okb-usdt0', ...LISTED.pairs.map((p) => p.id)].join(), r);
r = await latch('market', '--pair', 'doge-usdg'); ok('an unknown --pair is refused and the choices are named', /--pair must be one of: okb-usdt0, okb-usdc/.test(r.error), r);
r = await latch('create', '--dir', 'buy', '--savings', SAVE, '--base', 2, '--ref', 100, '--limit', 120);
ok('without --pair, create still goes to the USDT0/OKB factory, in USDT0', r.transactions[0].to === cfg.factory2 && /2 USDT0 per trade/.test(r.transactions[0].description), r);

const made = []; // every vault created, for the bot below
for (const p of pairs) {
  const P = PRICE[p.base.asset], a = p.base.asset, name = `${p.base.name}/${p.quote.symbol}`, on = (s) => `${p.id}: ${s}`, minSell = BigInt(p.minSell), one = 10 ** p.base.decimals;
  await tx(p.quote.address, ERC.abi, 'mint', [WALLET, 100_000_000n]);
  if (!p.base.wrapsOkb) await tx(p.base.address, ERC.abi, 'mint', [WALLET, minSell * 100n]);
  r = await latch('market', '--pair', p.id);
  ok(on('market reads this pool\'s price'), Math.abs(r[a].avg30min / P - 1) < 0.001 && r.note.includes(`${p.quote.symbol} per ${p.base.name}`), r);
  r = await latch('try', '--pair', p.id, '--dir', 'buy', '--mode', 'smart', '--ref', P * 1.3, '--limit', P * 1.2);
  ok(on('try asks the chip: buy 3×'), r.answer === `buy 3× = 6 ${p.quote.symbol}`, r);
  r = await latch('create', '--pair', p.id, '--dir', 'sell', '--savings', SAVE, '--base', Number(minSell) / one / 2, '--ref', P, '--limit', P / 2);
  ok(on('create refuses a sale under this pair\'s minimum'), /--base must be at least/.test(r.error) && r.error.endsWith(p.base.name), r);

  r = await latch('create', '--pair', p.id, '--dir', 'buy', '--mode', 'smart', '--savings', SAVE, '--base', 2, '--ref', P * 1.3, '--limit', P * 1.2);
  ok(on('create a Buy vault on this pair\'s own factory'), same(r.transactions?.[0].to, p.factory) && r.transactions[0].description.includes(`Buy ${p.base.name} vault (${name}, smart): 2 ${p.quote.symbol} per trade`) && await sign(r), r);
  r = await latch('create', '--pair', p.id, '--dir', 'sell', '--mode', 'steady', '--savings', SAVE, '--base', Number(minSell * 2n) / one, '--ref', P, '--limit', P / 2);
  ok(on('create a Take Profit vault'), same(r.transactions?.[0].to, p.factory) && await sign(r), r);
  const mine = (await latch('vaults', '--owner', WALLET)).vaults.filter((v) => v.pair === name);
  ok(on('vaults lists both, with the pair'), mine.length === 2 && mine[0].job === `Buy ${p.base.name}` && mine[1].job === 'Take profit', mine);
  const [buy, sell] = mine.map((v) => v.vault);

  r = await latch('fund', '--vault', buy, '--amount', 10);
  ok(on('fund the Buy vault: the vault\'s own pair, token and helper are found from its address'), r.transactions?.length === 2 && same(r.transactions[0].to, p.quote.address) && same(r.transactions[1].to, p.depositor) && await sign(r) && (await balance(p.quote.address, buy)) === 10_000_000n, r);
  const sellAmt = minSell * 20n, sellText = String(Number(sellAmt) / one);
  r = await latch('fund', '--vault', sell, '--amount', sellText);
  if (p.base.wrapsOkb) {
    const wrap = await latch('wrap', '--amount', sellText);
    ok(on('fund without WOKB points to wrap, which sends that much OKB to WOKB'), r.error?.includes('latch wrap --amount ' + sellText) && same(wrap.transactions[0].to, p.base.address) && BigInt(wrap.transactions[0].amt) === sellAmt && wrap.transactions[0].inputData === '0xd0e30db0', { r, wrap });
    await tx(p.base.address, ERC.abi, 'mint', [WALLET, sellAmt]); // the test chain's WOKB is a plain token that cannot wrap
    r = await latch('fund', '--vault', sell, '--amount', sellText);
  }
  ok(on('fund the Take Profit vault with exactly the amount asked'), r.transactions?.length === 2 && same(r.transactions[0].to, p.base.address) && await sign(r) && (await balance(p.base.address, sell)) === sellAmt, r);
  r = await latch('fund', '--vault', sell, '--amount', 1_000_000);
  ok(on('fund more than the wallet has: told which token to send'), r.error?.includes(p.base.wrapsOkb ? 'Send OKB' : `Send ${p.base.symbol}`), r);
  r = await latch('status', '--vault', buy);
  ok(on('status: the next trade in this pair\'s units'), r.now.tradeNow && r.now.amount === `6 ${p.quote.symbol}` && r.balance === `10 ${p.quote.symbol}` && r[a + 'Bought'] === 0, r);
  r = await latch('strategy', '--vault', sell, '--base', Number(minSell) / one);
  ok(on('strategy: a smaller amount, in the asset\'s decimals'), await sign(r) && (await view(sell, Vault.abi, 'baseAmount')) === minSell, r);
  made.push({ p, buy, sell });
}

/* ---- the shipped agent trades them all; its recorder writes the history the bot reads ---- */
const store = new Map(), kv = { get: async (k, t) => (store.has(k) ? (t === 'json' ? JSON.parse(store.get(k)) : store.get(k)) : null), put: async (k, v) => { store.set(k, v); } };
const prices = Object.fromEntries(Object.entries(PRICE).map(([a, x]) => [a, [0.9995, 1, 1.0005].map((d, i) => ({ venue: 'T' + i, ok: true, price: x * d }))]));
const trade = () => runPairs({ PAIRS_KEEPER_PRIVATE_KEY: KEYS[1], RPC_URL: RPC, MAX_SENDS_PER_RUN: '20', MAX_CHECKS_PER_RUN: '20' }, { pairs, send: true, wait: true, prices });
r = await trade();
ok('the agent makes all 10 trades', r.vaults.filter((v) => v.tx).length === 10, r.vaults);
for (const { p, buy, sell } of made) {
  r = await latch('status', '--vault', buy);
  ok(`${p.id}: status after the trade: bought, and what is left`, r.trades === 1 && r[p.base.asset + 'Bought'] > 0 && r.balance === `3.94 ${p.quote.symbol}`, r);
  r = await latch('withdraw', '--vault', sell, '--to', WALLET);
  ok(`${p.id}: withdraw empties the Take Profit vault`, await sign(r) && (await balance(p.base.address, sell)) === 0n, r);
}
await pub.request({ method: 'anvil_mine', params: ['0x5'] });
const record = async () => recordTrades({ kv: pairsStore(kv), rpc: RPC, vaults1: [], vaults2: await listPairVaults(RPC, pairs), since: '2000-01-01T00:00:00Z', requests: 50 });
await record();

/* ---------------------------------------------------------------- the Telegram bot */
const sent = [];
const fetchFn = async (url, init) => {
  if (String(url).startsWith('https://api.telegram.org/')) { sent.push({ method: String(url).split('/').pop(), body: JSON.parse(init.body) }); return Response.json({ ok: true, result: true }); }
  if (new URL(url).hostname === '127.0.0.1') return fetch(url, init);
  const gate = /currency_pair=(\w+)_USDT/.exec(url); if (gate) return Response.json([{ last: String(PRICE[gate[1].toLowerCase()]) }]);
  return new Response('offline', { status: 503 });
};
const env = { TELEGRAM_BOT_TOKEN: '1:TEST', TRADES: kv, RPC_URL: RPC, FACTORY2_ADDRESS: cfg.factory2, PAIRS: pairs };
const say = async (text, e = env) => (await handleUpdate(e, { message: { chat: { id: 42, type: 'private' }, text } }, fetchFn)).text;

r = await say('/vaults ' + WALLET);
ok('/vaults: every pair\'s vaults, named, with balances in their own tokens', pairs.every((p) => r.includes(`Buy ${p.base.name} with ${p.quote.symbol} · on · holds 3.94 ${p.quote.symbol}`) && r.includes(`Take Profit on ${p.base.name} in ${p.quote.symbol}`)), r);
r = await say('/trades');
ok('/trades: the latest five, each in its own pair\'s tokens', (r.match(/oklink/g) || []).length === 5 && (r.match(/^(Bought 0\.\d+ (OKB|BTC|ETH|SOL) for 6\.00 USD[CG]|Sold 0\.\d+ (OKB|BTC|ETH|SOL) for \d\.\d\d USD[CG]) · chip [13]× · /gm) || []).length === 5 && /Sold 0\.02 SOL for 1\.20 USDG/.test(r) && /Bought 0\.00011\d+ BTC/.test(r), r);
r = await say('/watch ' + WALLET); ok('/watch counts vaults on every pair', /\(10 vaults now/.test(r), r);
r = await say('/help'); ok('/help names every asset', /buys OKB, BTC, ETH or SOL on dips/.test(r) && /\/market – OKB, BTC, ETH, SOL price now/.test(r), r);
r = await say('/help', { ...env, PAIRS: [pairs[0]] }); ok('/help with only OKB pairs live reads as it does today', /buys OKB on dips/.test(r) && /\/market – OKB price now/.test(r), r);
r = await say('/market'); ok('/market adds BTC, ETH and SOL', /BTC now<\/b>\nExchanges: <b>\$50,000\.00/.test(r) && /ETH now/.test(r) && /SOL now<\/b>\nExchanges: <b>\$60\.00/.test(r), r);

sent.length = 0;
let n = await alertPairTrades(env, fetchFn);
const texts = sent.map((s) => s.body.text).join('\n');
ok('alerts: each of the 10 trades reaches the watching chat once, in its pair\'s tokens', n === 10 && pairs.every((p) => new RegExp(`bought 0\\.\\d+ ${p.base.name} for 6\\.00 ${p.quote.symbol}`).test(texts)) && /fee 0\.06 USDC/.test(texts) && /fee 0\.0\d+ BTC/.test(texts), { n, texts });
sent.length = 0; n = await alertPairTrades(env, fetchFn);
ok('alerts: nothing is announced twice', n === 0 && sent.length === 0, { n });
ok('alerts: without the bot token nothing is read or sent', (await alertPairTrades({ ...env, TELEGRAM_BOT_TOKEN: '', TRADES: { get: () => { throw new Error('read'); } } }, fetchFn)) === 0);
{ // many trades at once: at most about 10 per run, oldest first, none lost
  const s = JSON.parse(store.get('pairs:trades.v1')), v = made[0].buy.toLowerCase(), base = s.trades.find((t) => t.vault === v);
  s.head += 100; s.trades = [...Array.from({ length: 23 }, (_, i) => ({ ...base, id: 'x' + i, hash: '0x' + String(i).padStart(64, '0'), block: s.head - Math.floor(i / 2) })), ...s.trades];
  store.set('pairs:trades.v1', JSON.stringify(s)); sent.length = 0;
  const counts = []; for (let i = 0; i < 4; i++) counts.push(await alertPairTrades(env, fetchFn));
  const links = sent.map((x) => /tx\/(0x\d+)/.exec(x.body.text)[1]);
  ok('alerts: 23 new trades go out over three runs, each once', counts.reduce((a, b) => a + b) === 23 && counts.every((c) => c <= 11) && counts[3] === 0 && new Set(links).size === 23 && Number(links[0].slice(2)) >= 22, { counts });
  store.delete('tg.pairs.alerted.v1'); s.head += 10_000; store.set('pairs:trades.v1', JSON.stringify(s));
  ok('alerts: old trades are never announced, even if the bot has lost its place', (await alertPairTrades(env, fetchFn)) === 0);
}
for (const list of [[pairs[0]], pairs]) {
  sent.length = 0; const realFetch = globalThis.fetch; globalThis.fetch = fetchFn;
  try { r = await (await botSetup(new Request('https://agent.okblatch.xyz/tg/setup'), { ...env, PAIRS: list })).json(); } finally { globalThis.fetch = realFetch; }
  const body = (m) => sent.find((s) => s.method === m).body;
  ok(`setup with ${list.length} pair(s): descriptions fit Telegram's limits (120 and 512 characters)`, r.ok && body('setMyShortDescription').short_description.length <= 120 && body('setMyDescription').description.length <= 512, body('setMyShortDescription'));
}
console.log(failures ? `\n${failures} FAILED` : `\nALL PASS (${passes})`);
process.exit(failures ? 1 : 0);
