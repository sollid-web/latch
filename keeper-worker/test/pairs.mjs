// The new pairs' agent (src/pairs.js) against the real LatchFactory2, LatchVault and LatchDeposit contracts, circuit #2 and
// official Uniswap V3 bytecode, for all five pairs in deployments/pairs.json, with each token's real decimals.
// A throwaway local chain with fixed prices: no internet, no real money, same result every time.
//   needs anvil on PATH (or ANVIL=/path/to/anvil). Run: npm run test:pairs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import nodeHttp from 'node:http';
import { createPublicClient, createWalletClient, http, parseTransaction, toFunctionSelector } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { runPairs, fetchAssetPrices, livePairs, listPairVaults, jobAt } from '../src/pairs.js';
import { recordTrades, readTrades } from '../src/trades.js';
import { Vault, Fac, Dep, ERC, Proc, Driver, UniFactory, Router, deployPairs } from './pairs-chain.mjs';

const LISTED = JSON.parse(fs.readFileSync(new URL('../../deployments/pairs.json', import.meta.url), 'utf8'));
const circuit = JSON.parse(fs.readFileSync(new URL('../../circuits/circuit2.json', import.meta.url), 'utf8'));

const PORT = Number(process.env.PORT || 8681), DIRECT = `http://127.0.0.1:${PORT}`, AGENT_RPC = `http://127.0.0.1:${PORT + 1}`;
const anvil = spawn(process.env.ANVIL || 'anvil', ['--port', String(PORT), '--chain-id', '196', '--silent', '--code-size-limit', '100000'], { stdio: 'ignore' });
// The agent talks to the chain through this stand-in for X Layer's public RPC: it refuses batches over 10 calls, counts
// requests, and keeps every transaction the agent sends.
let requests = 0, biggestBatch = 0, fakePending = false; const sentTx = [];
const proxy = nodeHttp.createServer((req, res) => {
  let body = ''; req.on('data', (d) => (body += d)).on('end', async () => {
    requests++;
    const parsed = JSON.parse(body), calls = [parsed].flat();
    biggestBatch = Math.max(biggestBatch, calls.length);
    for (const c of calls) if (c.method === 'eth_sendRawTransaction') sentTx.push(parseTransaction(c.params[0]));
    res.setHeader('content-type', 'application/json');
    if (calls.length > 10) return res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32014, message: 'too many RPC calls in batch request' } }));
    const answer = await (await fetch(DIRECT, { method: 'POST', headers: { 'content-type': 'application/json' }, body })).json();
    if (fakePending) for (const c of calls) if (c.method === 'eth_getTransactionCount' && c.params[1] === 'pending') [answer].flat().find((a) => a.id === c.id).result = '0xffff';
    res.end(JSON.stringify(answer));
  });
}).listen(PORT + 1);

const KEYS = ['0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80', '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d', '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a']; // anvil's public dev keys
const [admin, agent, owner] = KEYS.map((k) => privateKeyToAccount(k));
const chain = { id: 196, name: 'anvil', nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: { default: { http: [DIRECT] } } };
const pub = createPublicClient({ chain, transport: http(DIRECT), pollingInterval: 50 });
const wallet = (account) => createWalletClient({ account, chain, transport: http(DIRECT) });
const mined = async (hash) => { const r = await pub.waitForTransactionReceipt({ hash }); if (r.status !== 'success') throw new Error('transaction reverted'); return r; };
const deploy = async (a, args = []) => (await mined(await wallet(admin).deployContract({ ...a, args }))).contractAddress;
const send = async (who, address, abi, functionName, args = []) => mined(await wallet(who).writeContract({ address, abi, functionName, args, gas: 15_000_000n }));
const view = (address, abi, functionName, args = []) => pub.readContract({ address, abi, functionName, args });
const refused = async (who, address, abi, functionName, args = []) => { try { await pub.simulateContract({ account: who, address, abi, functionName, args }); return false; } catch { return true; } };
const warp = async (s) => { await pub.request({ method: 'evm_increaseTime', params: [s] }); await pub.request({ method: 'evm_mine', params: [] }); };

let failures = 0, passes = 0;
const check = (name, pass, detail) => {
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (pass ? '' : '  → ' + JSON.stringify(detail, (_, v) => (typeof v === 'bigint' ? v.toString() : v))));
  if (pass) passes++; else failures++;
};
const PRICE = { okb: 84, btc: 50_000, eth: 1_600, sol: 60 };
const rows = (x) => [-0.0005, 0, 0.0005].map((d, i) => ({ venue: 'T' + i, ok: true, price: x * (1 + d) }));
const prices = (changes = {}) => Object.fromEntries(Object.entries({ ...PRICE, ...changes }).map(([a, x]) => [a, rows(x)]));
const ZERO = '0x0000000000000000000000000000000000000000', USD = 1_000_000n, MAX = 2n ** 256n - 1n;

try {
  for (let i = 0; i < 100; i++) { try { await pub.getChainId(); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }

  /* ---- price sources, from fixed answers ---- */
  {
    const answers = {
      'sapi.xt.com': { result: [{ s: 'btc_usdt', p: '50010' }, { s: 'eth_usdt', p: '1601' }, { s: 'sol_usdt', p: '60.1' }] },
      'api.kraken.com': { result: { XXBTZUSD: { c: ['50020.0', '1'] }, XETHZUSD: { c: ['1602', '1'] }, SOLUSD: { c: ['60.2', '1'] } } },
      'api.coinbase.com': { data: { rates: { BTC: '0.00002', ETH: '0.000625', SOL: '0.0166666667' } } },
      'api.coingecko.com': { bitcoin: { usd: 50030 }, ethereum: { usd: 1603 } }, // SOL missing on purpose
      'api.gateio.ws': [{ last: '50040' }]
    };
    let asked = 0;
    const fixed = async (url) => { asked++; const host = new URL(url).hostname; if (host === 'api.kraken.com') return new Response('busy', { status: 503 }); return Response.json(answers[host]); };
    const got = await fetchAssetPrices(['btc', 'eth', 'sol'], fixed);
    const of = (a, v) => got[a].find((r) => r.venue === v);
    check('prices: BTC, ETH and SOL each ask five exchanges, in 7 requests altogether', asked === 7 && ['btc', 'eth', 'sol'].every((a) => got[a].length === 5), { asked, got });
    check('prices: values are read from the right field', of('btc', 'XT').price === 50010 && of('eth', 'XT').price === 1601 && Math.abs(of('btc', 'Coinbase').price - 50_000) < 1e-6 && of('btc', 'CoinGecko').price === 50030 && of('btc', 'Gate').price === 50040, got);
    check('prices: an exchange that is down or lacks the asset is reported, never guessed', of('btc', 'Kraken').ok === false && /503/.test(of('btc', 'Kraken').error) && of('sol', 'CoinGecko').ok === false, got);
  }

  /* ---- the chain: one Uniswap pool, factory and deposit helper per listed pair ---- */
  const proc = await deploy(Proc);
  await send(admin, proc, Proc.abi, 'tape', [2n, circuit.netlist, 16, 3]);
  const uniFactory = await deploy(UniFactory), wokb = await deploy(ERC, ['WOKB', 18]);
  const router = await deploy(Router, [admin.address, uniFactory, admin.address, wokb]), driver = await deploy(Driver);
  const TREASURY = '0x7777777777777777777777777777777777777777';
  const { pairs, tokens, raws } = await deployPairs({ listed: LISTED, prices: PRICE, tokens: { WOKB: wokb }, proc, uniFactory, router, driver, treasury: TREASURY, hostedKeeper: agent.address,
    holders: [admin.address, owner.address], deploy, view, tx: (...a) => send(admin, ...a) });
  await warp(2100);
  const env = { PAIRS_KEEPER_PRIVATE_KEY: KEYS[1], RPC_URL: AGENT_RPC, CHAIN_ID: '196', MAX_SENDS_PER_RUN: '10' };
  const run = (opts = {}, extra = {}) => runPairs({ ...env, ...extra }, { pairs, send: true, wait: true, prices: prices(), offset: 0, ...opts });
  const vaultRow = (r, v) => r.vaults.find((x) => x.vault.toLowerCase() === v.toLowerCase()) || {};
  const pairRow = (r, id) => r.pairs.find((x) => x.pair === id);
  const balance = (t, a) => view(t, ERC.abi, 'balanceOf', [a]);

  /* ---- configuration ---- */
  check('a pair without a factory is not live, and the agent does nothing for it', livePairs(LISTED.pairs.map((p) => ({ ...p, factory: null }))).length === 0 && (await runPairs({}, { pairs: LISTED.pairs.map((p) => ({ ...p, factory: null })), send: true })).action === 'idle');
  check('missing key: refuses to run and says why', /PAIRS_KEEPER_PRIVATE_KEY/.test((await run({}, { PAIRS_KEEPER_PRIVATE_KEY: '' })).errors?.[0] || ''));
  check('malformed limit or address: refuses to run', (await run({}, { MAX_CHECKS_PER_RUN: 'abc' })).action === 'config-error' && (await run({ pairs: [{ ...pairs[0], pool: '0x12' }] })).action === 'config-error');
  check('no vaults yet: idle', (await run()).action === 'idle');

  /* ---- a Buy and a Take Profit vault for every pair, funded through its deposit helper ---- */
  const vaults = {};
  for (const p of pairs) {
    const price = BigInt(PRICE[p.base.asset]) * USD, small = BigInt(p.minSell);
    const saveBuy = privateKeyToAccount('0x' + (pairs.indexOf(p) + 1001).toString(16).padStart(64, '0')).address, saveSell = privateKeyToAccount('0x' + (pairs.indexOf(p) + 2001).toString(16).padStart(64, '0')).address;
    await send(owner, p.factory, Fac.abi, 'createVault', [0, 2, saveBuy, 2n * USD, 6n * USD, 6n * USD, (price * 4n) / 3n, price * 2n, 0n, ZERO]); // 25% under the reference: 3x
    await send(owner, p.factory, Fac.abi, 'createVault', [1, 0, saveSell, small, 3n * small, 3n * small, price, price / 2n, 86_400n, ZERO]);
    const [buy, sell] = await view(p.factory, Fac.abi, 'vaultsOf', [owner.address]);
    for (const [token, vault, amount] of [[p.quote.address, buy, 20n * USD], [p.base.address, sell, 10n * small]]) {
      await send(owner, token, ERC.abi, 'approve', [p.depositor, amount]);
      await send(owner, p.depositor, Dep.abi, 'deposit', [token, vault, amount]);
    }
    vaults[p.id] = { buy, sell, saveBuy, saveSell, small };
  }

  let r = await run({ send: false });
  check('dry run: every pair would buy 3x and sell 1x, and sends nothing', pairs.every((p) => vaultRow(r, vaults[p.id].buy).action === 'would-buy' && vaultRow(r, vaults[p.id].buy).multiplier === 3 && vaultRow(r, vaults[p.id].sell).action === 'would-sell') && sentTx.length === 0, r);

  r = await run({ prices: { ...prices({ btc: PRICE.btc * 1.05 }), okb: rows(PRICE.okb).slice(0, 1) }, send: false });
  check('exchanges 5% away from the BTC pool: only BTC/USDG is held', pairRow(r, 'btc-usdg').action === 'hold' && /away from exchanges/.test(pairRow(r, 'btc-usdg').why) && vaultRow(r, vaults['btc-usdg'].buy).action === 'hold' && vaultRow(r, vaults['eth-usdg'].buy).action === 'would-buy', r.pairs);
  check('only one exchange answers for OKB: both OKB pairs are held', ['okb-usdc', 'okb-usdg'].every((id) => /need 2/.test(pairRow(r, id).why)), r.pairs);

  r = await run({ send: false, pairs: pairs.map((p) => (p.id === 'sol-usdg' ? { ...p, pool: pairs[0].pool } : p)) });
  check('a factory pinned to another pool than the list says is skipped; the others carry on', /pinned to a different pool/.test(pairRow(r, 'sol-usdg').why) && !r.vaults.some((v) => v.pair === 'sol-usdg') && vaultRow(r, vaults['okb-usdc'].buy).action === 'would-buy', r.pairs);

  fakePending = true; r = await run(); fakePending = false;
  check('an earlier transaction is still pending: sends nothing', sentTx.length === 0 && r.vaults.every((v) => v.action === 'later'), r.vaults);

  /* ---- real trades, with exact accounting ---- */
  const before = {};
  for (const p of pairs) before[p.id] = { quote: await balance(p.quote.address, vaults[p.id].buy), base: await balance(p.base.address, vaults[p.id].sell) };
  const fees0 = {}; for (const [n, t] of Object.entries(tokens)) fees0[n] = await balance(t, TREASURY);
  r = await run();
  const feesDue = Object.fromEntries(Object.keys(tokens).map((n) => [n, 0n]));
  for (const p of pairs) {
    const v = vaults[p.id], one = 10n ** BigInt(p.base.decimals), price = BigInt(PRICE[p.base.asset]) * USD;
    const gotBase = await balance(p.base.address, v.saveBuy), gotQuote = await balance(p.quote.address, v.saveSell);
    const paidQuote = before[p.id].quote - await balance(p.quote.address, v.buy), paidBase = before[p.id].base - await balance(p.base.address, v.sell);
    const feeQ = paidQuote - 6n * USD, feeB = paidBase - v.small; feesDue[p.quote.symbol] += feeQ; feesDue[p.base.symbol] += feeB;
    const fairBase = (6n * USD * one) / price, fairQuote = (v.small * price) / one;
    check(`${p.id}: bought with 6 ${p.quote.symbol}; output reached savings within 1% of the fair price; fee 1%`, vaultRow(r, v.buy).action === 'bought' && feeQ === 60_000n && gotBase > (fairBase * 99n) / 100n && gotBase <= fairBase, { row: vaultRow(r, v.buy), gotBase, fairBase, feeQ });
    check(`${p.id}: sold the smallest ${p.base.symbol} trade; ${p.quote.symbol} reached savings within 1% of the fair price; fee 1%`, vaultRow(r, v.sell).action === 'sold' && feeB === v.small / 100n && gotQuote > (fairQuote * 99n) / 100n - 1n && gotQuote <= fairQuote, { row: vaultRow(r, v.sell), gotQuote, fairQuote, feeB });
    check(`${p.id}: nothing is left behind in either vault`, (await balance(p.base.address, v.buy)) === 0n && (await balance(p.quote.address, v.sell)) === 0n);
  }
  check('the treasury received exactly the fees the vaults paid, in every token', (await Promise.all(Object.entries(tokens).map(async ([n, t]) => (await balance(t, TREASURY)) - fees0[n] === feesDue[n]))).every(Boolean), feesDue);
  const known = new Set(Object.values(vaults).flatMap((v) => [v.buy.toLowerCase(), v.sell.toLowerCase()]));
  check('everything the agent ever sent is a bare tick() to a vault, with no OKB attached', sentTx.length === 10 && sentTx.every((t) => t.data === toFunctionSelector('tick()') && known.has(t.to.toLowerCase()) && !t.value), sentTx);

  r = await run();
  check('next minute: Buy says "daily limit reached", Take Profit waits for its next trade time', pairs.every((p) => /daily limit/.test(vaultRow(r, vaults[p.id].buy).why) && /(daily limit|next trade time)/.test(vaultRow(r, vaults[p.id].sell).why)), r.vaults);

  /* ---- the agent's key cannot do anything else ---- */
  for (const p of pairs) {
    const v = vaults[p.id].buy;
    const tries = await Promise.all([
      refused(agent, v, Vault.abi, 'withdraw', [p.quote.address, agent.address, 1n]), refused(agent, v, Vault.abi, 'setPaused', [true]),
      refused(agent, v, Vault.abi, 'setStrategy', [2n * USD, 60n * USD, 600n * USD, USD, USD * 1_000_000n, 0n, 0]), refused(agent, p.factory, Fac.abi, 'setHostedKeeper', [agent.address])]);
    check(`${p.id}: the agent's key cannot withdraw, pause, change the strategy or touch the factory`, tries.every(Boolean), tries);
  }
  check('the owner cannot raise a limit either', await refused(owner, vaults['okb-usdc'].buy, Vault.abi, 'setStrategy', [2n * USD, 7n * USD, 7n * USD, USD, USD, 0n, 0]));

  /* ---- price jump: the vault's own guard, and recovery ---- */
  {
    const p = pairs.find((x) => x.id === 'eth-usdg'), v = vaults[p.id];
    await warp(86_400); // a new UTC day
    const jump = 1.02; // 2% in one block, about 198 ticks: over the vault's 100-tick limit
    await send(admin, driver, Driver.abi, 'push', [p.pool, p.quoteFirst, 10n ** 32n, raws[p.id](PRICE.eth * jump)]);
    r = await run({ send: false });
    check('ETH pool jumps 2% in one block: both ETH vaults refuse, the other pairs still trade', vaultRow(r, v.buy).action === 'hold' && vaultRow(r, v.sell).action === 'hold' && vaultRow(r, vaults['sol-usdg'].buy).action === 'would-buy', r.vaults.filter((x) => x.pair === p.id));
    await warp(2100);
    r = await run({ send: false, prices: prices({ eth: PRICE.eth * jump }) });
    check('…and trade again once the 30-minute average has caught up', vaultRow(r, v.buy).action === 'would-buy' && vaultRow(r, v.sell).action === 'would-sell', r.vaults.filter((x) => x.pair === p.id));
  }

  /* ---- plain reasons, own agents, pause ---- */
  {
    const p = pairs.find((x) => x.id === 'btc-usdg'), price = BigInt(PRICE.btc) * USD;
    await send(owner, p.factory, Fac.abi, 'createVault', [0, 0, owner.address, USD, USD, USD, price, price * 2n, 0n, ZERO]);
    await send(owner, p.factory, Fac.abi, 'createVault', [1, 0, owner.address, 2_000n, 2_000n, 2_000n, price, price / 2n, 0n, ZERO]);
    await send(owner, p.factory, Fac.abi, 'createVault', [0, 0, owner.address, USD, USD, USD, price, price * 2n, 0n, admin.address]);
    const [low, lowSell, own] = (await view(p.factory, Fac.abi, 'vaultsOf', [owner.address])).slice(2);
    await send(owner, p.quote.address, ERC.abi, 'transfer', [low, USD]); await send(owner, p.base.address, ERC.abi, 'transfer', [lowSell, 2_000n]);
    await send(owner, vaults[p.id].buy, Vault.abi, 'setPaused', [true]);
    r = await run({ send: false, pairs: [p] });
    check('a vault holding only the minimum: told in USDG what it needs', /holds 1 USDG, but the smallest trade needs 1\.01 USDG/.test(vaultRow(r, low).why), vaultRow(r, low));
    check('…and in xBTC, to 8 decimals', /holds 0\.00002 xBTC, but the smallest trade needs 0\.0000202 xBTC/.test(vaultRow(r, lowSell).why), vaultRow(r, lowSell));
    check('a vault with its owner\'s own agent is left alone; a paused vault stays paused', /its own agent/.test(vaultRow(r, own).why) && /paused by owner/.test(vaultRow(r, vaults[p.id].buy).why), r.vaults);
  }

  /* ---- limits per run ---- */
  r = await run({}, { MAX_SENDS_PER_RUN: '3' });
  check('at most 3 trades are sent in one run; the rest wait for the next one', r.vaults.filter((v) => v.tx).length === 3 && r.vaults.some((v) => v.why === 'per-run send limit'), r.vaults);
  const seen = new Set();
  for (const offset of [0, 10]) (await run({ send: false, offset }, { MAX_CHECKS_PER_RUN: '10' })).vaults.forEach((v) => seen.add(v.vault));
  check('13 vaults, 10 per run: every vault is checked within two runs', seen.size === 13, seen.size);
  {
    const jobs = Array.from({ length: 1000 }, (_, i) => jobAt((29_000_000 + i) * 60_000)), turns = jobs.filter((j) => !j.record).map((j) => j.turn);
    check('one schedule: every fifth minute records, the others trade, and trading turns follow on without a gap', jobs.every((j, i) => j.record === ((29_000_000 + i) % 5 === 4)) && turns.length === 800 && turns.every((t, i) => !i || t === turns[i - 1] + 1));
    check('…so 50 vaults are all checked within 5 trading minutes', new Set(turns.slice(0, 5).flatMap((t) => Array.from({ length: 10 }, (_, i) => (t * 10 + i) % 50))).size === 50);
  }
  let worst = 0;
  for (let offset = 0; offset < 13; offset += 5) {
    await warp(86_400); requests = 0;
    const w = await run({ offset, wait: false }, { MAX_SENDS_PER_RUN: '3', MAX_CHECKS_PER_RUN: '10' });
    worst = Math.max(worst, requests); await pub.request({ method: 'evm_mine', params: [] });
    if (!w.vaults.some((v) => v.tx)) check('budget run sends trades', false, w);
  }
  const priceRequests = 7 /* OKB sources */ + 7 /* BTC, ETH, SOL */;
  check(`worst run: ${worst} chain requests + ${priceRequests} price requests stay under Cloudflare's 50`, worst + priceRequests <= 50, worst);
  check('every batch fits X Layer\'s limit of 10 calls', biggestBatch > 1 && biggestBatch <= 10, biggestBatch);

  /* ---- trade history ---- */
  {
    const store = new Map(), kv = { get: async (k, t) => (store.has(k) ? (t === 'json' ? JSON.parse(store.get(k)) : store.get(k)) : null), put: async (k, v) => { store.set(k, v); } };
    const list = await listPairVaults(DIRECT, pairs);
    await pub.request({ method: 'anvil_mine', params: ['0x5'] });
    await recordTrades({ kv, rpc: DIRECT, vaults1: [], vaults2: list, since: '2000-01-01T00:00:00Z', requests: 50 });
    const got = await readTrades(kv), counted = (await Promise.all(list.map((v) => view(v, Vault.abi, 'trades')))).reduce((a, b) => a + b, 0n);
    check(`history: all ${counted} trades of all pairs are recorded, each once`, got.complete && got.trades.length === Number(counted) && got.trades.every((t) => t.version === 2), { counted, got: got.trades.length });
  }

  /* ---- the owner takes everything out ---- */
  let out = true;
  for (const p of pairs) for (const [v, t] of [[vaults[p.id].buy, p.quote.address], [vaults[p.id].sell, p.base.address]]) {
    const held = await balance(t, v), had = await balance(t, owner.address);
    await send(owner, v, Vault.abi, 'withdraw', [t, owner.address, MAX]);
    out &&= (await balance(t, v)) === 0n && (await balance(t, owner.address)) === had + held;
  }
  check('the owner withdraws every vault of every pair in full', out);
} catch (err) { console.error('TEST CRASHED:', err); failures++; } finally { anvil.kill(); proxy.close(); }
console.log(failures ? `\n${failures} FAILED` : `\nALL PASS (${passes})`);
process.exit(failures ? 1 : 0);
