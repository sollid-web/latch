// Which assets could a Latch vault trade on X Layer today? Read-only: sends nothing.
//   node scripts/scan-xlayer-pools.mjs [min-usd]        (default 20000)
// Takes every X Layer token CoinGecko lists (plus BEM), asks the Uniswap V3 factory Latch uses for each one's pools
// against USDT0, WOKB, USDG, USDC, USDT and WETH at all four fee levels, then reads every pool's depth, price and
// 30-minute price history. A vault needs all three: depth, a fair price, and a 30-minute average.
import { createPublicClient, http, parseAbi } from 'viem';
import { xLayer } from 'viem/chains';

const MIN = Number(process.argv[2] || 20000);
const c = createPublicClient({ chain: xLayer, transport: http(process.env.RPC || 'https://rpc.xlayer.tech', { timeout: 60000, retryCount: 5 }) });
const UNI_FACTORY = '0x4B2ab38DBF28D31D467aA8993f6c2585981D6804'; // the factory of Latch's own OKB pool
const Z = '0x0000000000000000000000000000000000000000';
const QUOTES = {
  USDT0: ['0x779ded0c9e1022225f8e0630b35a9b54be713736', 6], USDG: ['0x4ae46a509f6b1d9056937ba4500cb143933d2dc8', 6],
  USDC: ['0xb6ceceab302e2e4948951ee7843fc24e92933061', 6], USDT: ['0x1e4a5963abfd975d8c9021ce480b42188849d41d', 6],
  WOKB: ['0xe538905cf8410324e03a5a23c1c177a474d59b2b', 18], WETH: ['0x5a77f1443d16ee5761d310e38b62f77f726bc71c', 18],
};
const STABLE = new Set(['USDT0', 'USDG', 'USDC', 'USDT']);
const FEES = [100, 500, 3000, 10000];
const GP = parseAbi(['function getPool(address,address,uint24) view returns (address)']);
const P = parseAbi(['function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)', 'function token0() view returns (address)',
  'function liquidity() view returns (uint128)', 'function observe(uint32[]) view returns (int56[],uint160[])']);
const T = parseAbi(['function balanceOf(address) view returns (uint256)', 'function decimals() view returns (uint8)']);
const mc = (contracts) => c.multicall({ contracts, allowFailure: true, batchSize: 0 });

const list = await (await fetch('https://tokens.coingecko.com/x-layer/all.json')).json();
const tokens = list.tokens.filter((t) => t.chainId === 196);
tokens.push({ symbol: 'BEM', name: 'BEM (TapeOut)', address: '0x60e62efa9405d6873c5deabd4e6cc91c25363952' });
const quoteAddrs = new Set(Object.values(QUOTES).map(([a]) => a));
const bases = [...tokens.filter((t) => !quoteAddrs.has(t.address.toLowerCase())), { symbol: 'WOKB', name: 'Wrapped OKB', address: QUOTES.WOKB[0] }];
console.log(`${tokens.length} tokens listed; asking the factory about ${bases.length} of them against ${Object.keys(QUOTES).length} quote tokens\n`);

const jobs = [];
for (const t of bases) for (const [qn, [q]] of Object.entries(QUOTES)) if (q !== t.address.toLowerCase()) for (const f of FEES) jobs.push({ t, qn, q, f });
const found = [];
for (let i = 0; i < jobs.length; i += 1000) {
  const part = jobs.slice(i, i + 1000);
  (await mc(part.map((j) => ({ address: UNI_FACTORY, abi: GP, functionName: 'getPool', args: [j.t.address, j.q, j.f] })))).forEach((x, k) => {
    if (x.status === 'success' && x.result !== Z) found.push({ ...part[k], pool: x.result });
  });
}

const r = await mc(found.flatMap((p) => [
  { address: p.pool, abi: P, functionName: 'slot0' }, { address: p.pool, abi: P, functionName: 'token0' },
  { address: p.pool, abi: P, functionName: 'liquidity' }, { address: p.pool, abi: P, functionName: 'observe', args: [[1800, 0]] },
  { address: p.t.address, abi: T, functionName: 'balanceOf', args: [p.pool] }, { address: p.q, abi: T, functionName: 'balanceOf', args: [p.pool] },
  { address: p.t.address, abi: T, functionName: 'decimals' },
]));
const price = (tick, baseIs0, bd, qd) => { const raw = 1.0001 ** tick; return (baseIs0 ? raw : 1 / raw) * 10 ** bd / 10 ** qd; };
const rows = found.map((p, i) => {
  const [s0, t0, liq, obs, bb, qb, dec] = r.slice(i * 7, i * 7 + 7).map((x) => (x.status === 'success' ? x.result : null));
  if (!s0 || dec == null || !liq) return null;
  const bd = Number(dec), qd = QUOTES[p.qn][1], baseIs0 = t0.toLowerCase() === p.t.address.toLowerCase();
  const twap = obs ? price(Number(obs[0][1] - obs[0][0]) / 1800, baseIs0, bd, qd) : null;
  return { ...p, bd, slots: s0[3], px: price(s0[1], baseIs0, bd, qd), twap, b: Number(bb) / 10 ** bd, q: Number(qb) / 10 ** qd };
}).filter(Boolean);

const usd = { USDT0: 1, USDG: 1, USDC: 1, USDT: 1 };
const deepest = (sym, qn) => rows.filter((x) => x.t.symbol === sym && x.qn === qn).sort((a, b) => b.q - a.q)[0];
usd.WOKB = deepest('WOKB', 'USDG')?.px ?? deepest('WOKB', 'USDT0')?.px;
usd.WETH = deepest('XETH', 'USDG')?.px; // WETH and OKX's xETH track the same price
for (const x of rows) { x.pxUsd = x.px * usd[x.qn]; x.tvl = (x.q + x.b * x.px) * usd[x.qn]; }

// One line per asset: its deepest pool. Stablecoin pairs are left out: a vault buying one dollar with another does nothing useful.
const best = new Map();
for (const x of rows.sort((a, b) => b.tvl - a.tvl)) {
  if (STABLE.has(x.t.symbol.toUpperCase()) || (x.pxUsd > 0.97 && x.pxUsd < 1.03) || !isFinite(x.tvl) || x.tvl > 1e12) continue;
  if (!best.has(x.t.symbol)) best.set(x.t.symbol, x);
}
const verdict = (x) => !x.twap || x.slots < 50 ? 'needs price history' : x.tvl >= 100000 ? 'READY' : 'thin';
console.log('asset      name                                  pool size   price $     quote fee     slots  verdict              pool');
for (const x of best.values()) {
  if (x.tvl < MIN) continue;
  console.log(`${x.t.symbol.padEnd(10)} ${String(x.t.name).slice(0, 36).padEnd(37)} ${('$' + Math.round(x.tvl).toLocaleString('en')).padStart(10)}  ${x.pxUsd.toPrecision(6).padStart(10)}  ${x.qn.padEnd(5)} ${(x.f / 1e4 + '%').padEnd(6)} ${String(x.slots).padStart(5)}  ${verdict(x).padEnd(19)}  ${x.pool}`);
}
console.log(`\nREADY = at least $100,000 in the pool and enough price history for the vault's 30-minute average.
"needs price history": anyone can fix that for a little gas (increaseObservationCardinalityNext), then wait 30 minutes.
Prices here are the pools' own; compare them with an exchange before relying on one.`);
