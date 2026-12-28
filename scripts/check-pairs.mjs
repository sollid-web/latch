#!/usr/bin/env node
// Read-only check of the pairs in deployments/pairs.json against X Layer. Sends nothing, costs nothing.
//   node scripts/check-pairs.mjs                 every pair, plus the agent and website when any pair is live
//   node scripts/check-pairs.mjs okb-usdc        one pair, on chain only
// For every pair: the tokens, pool and fee are what the list says, and the shared settings equal today's live factory.
// For a deployed pair: every setting of its factory and deposit helper too.
// PAIRS_CONFIG=… and RPC_URL=… point it at another list or a local copy of mainnet (scripts/golive-pair.sh uses both).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, http, parseAbi } from 'viem';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const list = JSON.parse(fs.readFileSync(process.env.PAIRS_CONFIG || path.join(root, 'deployments/pairs.json'), 'utf8'));
const main = JSON.parse(fs.readFileSync(path.join(root, 'deployments/web-config.json'), 'utf8'));
const only = process.argv[2];
const pairs = list.pairs.filter((p) => !only || p.id === only);
if (!pairs.length) { console.error(`No pair "${only}". Listed: ${list.pairs.map((p) => p.id).join(', ')}`); process.exit(1); }
const pub = createPublicClient({ transport: http(process.env.RPC_URL || 'https://rpc.xlayer.tech', { retryCount: 4, timeout: 20_000, batch: { batchSize: 8, wait: 10 } }) });
const ZERO = '0x0000000000000000000000000000000000000000';

const TOKEN = parseAbi(['function decimals() view returns (uint8)']);
const POOL = parseAbi(['function token0() view returns (address)', 'function token1() view returns (address)', 'function fee() view returns (uint24)', 'function factory() view returns (address)', 'function observe(uint32[]) view returns (int56[], uint160[])']);
const FACTORY = parseAbi(['function processor() view returns (address)', 'function circuitId() view returns (uint256)', 'function router() view returns (address)', 'function pool() view returns (address)', 'function quoteToken() view returns (address)', 'function baseToken() view returns (address)', 'function treasury() view returns (address)', 'function hostedKeeper() view returns (address)', 'function twapWindow() view returns (uint32)', 'function slippageBps() view returns (uint256)', 'function minBuy() view returns (uint256)', 'function minSell() view returns (uint256)', 'function admin() view returns (address)']);
const HELPER = parseAbi(['function classicFactory() view returns (address)', 'function factory2() view returns (address)', 'function classicToken() view returns (address)']);

let bad = 0;
const ok = (name, pass, detail = '') => { console.log(`${pass ? 'OK  ' : 'FAIL'}  ${name}${detail ? '  · ' + detail : ''}`); if (!pass) bad++; };
const step = async (name, fn) => { try { await fn(); } catch (e) { ok(name, false, String(e.shortMessage || e.message || e).slice(0, 160)); } };
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
/** Read each getter and compare it with what the list says. */
async function matches(name, address, abi, expected) {
  const keys = Object.keys(expected);
  const got = await Promise.all(keys.map((functionName) => pub.readContract({ address, abi, functionName })));
  const wrong = keys.filter((k, i) => !same(got[i], expected[k])).map((k) => `${k} is ${got[keys.indexOf(k)]}, expected ${expected[k]}`);
  ok(name, !wrong.length, wrong.join('; ') || address);
}
const shared = { processor: list.processor, circuitId: list.circuitId, router: list.router, treasury: list.treasury, twapWindow: list.twapWindow, slippageBps: list.slippageBps };

await step('X Layer, chain 196', async () => ok('X Layer, chain 196', (await pub.getChainId()) === list.chainId));
await step('Shared settings', () => matches("processor, circuit #2, router, treasury, average window and slippage equal today's live factory", main.factory2, FACTORY, shared));
for (const p of pairs) {
  await step(`${p.id}: listing`, async () => {
    await matches(`${p.id}: pool is Uniswap's, 0.05% fee, and holds exactly ${p.base.symbol} and ${p.quote.symbol}`, p.pool, POOL,
      { factory: list.uniswapFactory, fee: p.poolFee, ...(BigInt(p.quote.address) < BigInt(p.base.address) ? { token0: p.quote.address, token1: p.base.address } : { token0: p.base.address, token1: p.quote.address }) });
    for (const t of [p.base, p.quote]) await matches(`${p.id}: ${t.symbol} has ${t.decimals} decimals`, t.address, TOKEN, { decimals: t.decimals });
    const [ticks] = await pub.readContract({ address: p.pool, abi: POOL, functionName: 'observe', args: [[list.twapWindow, 0]] });
    const price = 1.0001 ** (Number(ticks[1] - ticks[0]) / list.twapWindow), scale = 10 ** (p.base.decimals - p.quote.decimals);
    ok(`${p.id}: 30-minute average readable`, true, `${(BigInt(p.quote.address) < BigInt(p.base.address) ? scale / price : price * scale).toFixed(2)} ${p.quote.symbol} per ${p.base.name}`);
  });
  if (!p.factory) { console.log(`--    ${p.id}: not deployed yet`); continue; }
  await step(`${p.id}: factory`, () => matches(`${p.id}: factory settings`, p.factory, FACTORY, { ...shared, pool: p.pool, quoteToken: p.quote.address, baseToken: p.base.address, minBuy: p.minBuy, minSell: p.minSell, hostedKeeper: list.hostedKeeper }));
  await step(`${p.id}: deposit helper`, () => matches(`${p.id}: deposit helper serves this factory only`, p.depositor, HELPER, { factory2: p.factory, classicFactory: ZERO, classicToken: ZERO }));
}
if (!only && pairs.some((p) => p.factory)) {
  const live = pairs.filter((p) => p.factory);
  await step('Agent has gas', async () => { const b = await pub.getBalance({ address: list.hostedKeeper }); ok('the agent wallet holds at least 0.002 OKB for gas', b >= 2_000_000_000_000_000n, `${Number(b) / 1e18} OKB in ${list.hostedKeeper}`); });
  await step('Agent answers', async () => {
    const r = await (await fetch(list.agentUrl + '/', { signal: AbortSignal.timeout(30_000) })).json();
    ok('the agent runs with the wallet in the list', r.action === 'idle' || same(r.keeper, list.hostedKeeper), r.errors?.join('; ') || r.why || `action ${r.action}`);
    for (const p of live) { const row = r.pairs?.find((x) => x.pair === p.id); ok(`${p.id}: served by the agent`, !!row && row.action !== 'skip', row ? `${row.action}${row.why ? ': ' + row.why : ''}` : 'not in its answer: deploy the agent again'); }
  });
  await step('Website', async () => {
    const html = (await (await fetch('https://okblatch.xyz/', { signal: AbortSignal.timeout(30_000) })).text()).toLowerCase();
    for (const p of live) ok(`${p.id}: offered by the website`, html.includes(p.factory.toLowerCase()) && html.includes(p.depositor.toLowerCase()), 'if this fails, run npm run build && npm run deploy');
  });
}
console.log(`\n${bad ? bad + ' FAILED' : 'ALL OK'}`);
process.exit(bad ? 1 : 0);
