#!/usr/bin/env node
// Read-only: are the X Layer Uniswap pools for BTC, ETH and SOL good enough for a Latch vault? Sends nothing, costs nothing.
//   node scripts/check-asset-pools.mjs
// For each asset it finds every USDT0 pool on the same Uniswap V3 deployment the OKB vaults use, and prints:
// the token's symbol and decimals, the pool's fee tier, its price, how much of each token it holds, and how much
// price history it keeps (a Latch vault needs a 30-minute average, so the pool must store enough observations).
// Token addresses: OKX's list at https://www.okx.com/en-us/x-rwa (xBTC, xETH, xSOL on X Layer). Check them there.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, http, parseAbi, formatUnits } from 'viem';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const C = JSON.parse(fs.readFileSync(process.env.CONFIG || path.join(root, 'deployments/web-config.json'), 'utf8'));
const chain = { id: 196, name: 'X Layer', nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: { default: { http: C.rpc } } };
const pub = createPublicClient({ chain, transport: http(C.rpc[0], { retryCount: 3, timeout: 20_000 }) });

const ASSETS = [
  { name: 'xBTC', address: '0xb7c00000bcdeef966b20b3d884b98e64d2b06b4f' },
  { name: 'xETH', address: '0xe7b000003a45145decf8a28fc755ad5ec5ea025a' },
  { name: 'xSOL', address: '0x505000008de8748dbd4422ff4687a4fc9beba15b' },
  { name: 'WOKB (today, for comparison)', address: C.wokb }
];
const FEES = [100, 500, 3000, 10000];
const ERC = parseAbi(['function symbol() view returns (string)', 'function decimals() view returns (uint8)', 'function balanceOf(address) view returns (uint256)']);
const POOL = parseAbi(['function factory() view returns (address)', 'function token0() view returns (address)', 'function liquidity() view returns (uint128)',
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)',
  'function observe(uint32[] secondsAgos) view returns (int56[] tickCumulatives, uint160[] secondsPerLiquidityCumulativeX128s)']);
const UF = parseAbi(['function getPool(address,address,uint24) view returns (address)']);
const Z = '0x0000000000000000000000000000000000000000';
const rd = (address, abi, functionName, args = []) => pub.readContract({ address, abi, functionName, args });

const uniFactory = await rd(C.pool, POOL, 'factory');
const usdtDec = await rd(C.usdt, ERC, 'decimals');
console.log(`Uniswap V3 factory (same as the OKB pool): ${uniFactory}\nUSDT0: ${C.usdt}\n`);

for (const a of ASSETS) {
  let sym, dec;
  try { [sym, dec] = await Promise.all([rd(a.address, ERC, 'symbol'), rd(a.address, ERC, 'decimals')]); } catch (e) {
    console.log(`${a.name}: could not read the token at ${a.address} (${String(e.shortMessage || e.message).slice(0, 80)})\n`); continue;
  }
  console.log(`${a.name}: ${sym}, ${dec} decimals, ${a.address}`);
  let found = 0;
  for (const fee of FEES) {
    const pool = await rd(uniFactory, UF, 'getPool', [C.usdt, a.address, fee]);
    if (pool === Z) continue; found++;
    const [t0, s0, L, balT, balU] = await Promise.all([rd(pool, POOL, 'token0'), rd(pool, POOL, 'slot0'), rd(pool, POOL, 'liquidity'),
      rd(a.address, ERC, 'balanceOf', [pool]), rd(C.usdt, ERC, 'balanceOf', [pool])]);
    const assetIs0 = t0.toLowerCase() === a.address.toLowerCase();
    const raw = (Number(s0[0]) / 2 ** 96) ** 2; // token1 per token0, smallest units
    const price = assetIs0 ? raw * 10 ** dec / 10 ** usdtDec : 10 ** dec / (raw * 10 ** usdtDec);
    let avg30 = 'no 30-minute history';
    try { const [tc] = await rd(pool, POOL, 'observe', [[1800, 0]]); const t = Number(tc[1] - tc[0]) / 1800; const r = 1.0001 ** t; avg30 = (assetIs0 ? r * 10 ** dec / 10 ** usdtDec : 10 ** dec / (r * 10 ** usdtDec)).toFixed(4); } catch { /* not enough history */ }
    const usdIn = Number(formatUnits(balU, usdtDec)) + Number(formatUnits(balT, dec)) * price;
    console.log(`  pool ${pool}  fee ${fee / 10000}%  price ${price.toFixed(4)}  30-min average ${avg30}`);
    console.log(`     holds ${Number(formatUnits(balT, dec)).toFixed(6)} ${sym} + ${Number(formatUnits(balU, usdtDec)).toFixed(2)} USDT0 (≈ ${Math.round(usdIn).toLocaleString()} USDT0 in total)`);
    console.log(`     price history slots ${s0[3]} (next ${s0[4]}), active liquidity ${L > 0n ? 'yes' : 'NONE'}`);
  }
  if (!found) console.log('  no USDT0 pool on this Uniswap deployment');
  console.log('');
}
console.log('Paste this output to Claude. A good pool for a vault: active liquidity, a 30-minute average, and enough USDT0 in it for the trade sizes you want.');
