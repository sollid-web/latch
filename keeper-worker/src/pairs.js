// @ts-check
/**
 * Latch's hosted agent for the pairs in deployments/pairs.json (OKB/USDC, OKB/USDG, BTC/USDG, ETH/USDG, SOL/USDG).
 *
 * It runs as its own Cloudflare Worker with its own wallet (pairs-index.js, wrangler.pairs.jsonc), so it shares no
 * transaction nonce, request budget or failure with the USDT0/OKB agent in keeper.js. The rules are the same ones:
 * the vault's preview() turns the market into 16 chip inputs and returns the size, and the only call this agent ever
 * sends is tick(). Sizes, limits, output wallet and withdrawals are out of its reach.
 *
 * Each run: checks that every factory is pinned to the pool and tokens listed for its pair; pages through all vaults
 * in one rotating window; compares each pair's 30-minute pool average with exchange prices of that asset; simulates
 * every trade; and sends nothing while one of its own transactions is still pending. A pair that fails a check is
 * held on its own, and the other pairs carry on.
 */
import { createPublicClient, createWalletClient, http, parseAbi, encodeFunctionData } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { VAULT2_ABI, FACTORY_ABI, SOURCES, fetchPrices, marketCheck, why2 } from './keeper.js';

/**
 * @typedef {`0x${string}`} Address
 * @typedef {{ asset: string, name: string, symbol: string, address: string, decimals: number, wrapsOkb: boolean }} BaseToken
 * @typedef {{ symbol: string, address: string, decimals: number }} QuoteToken
 * @typedef {{ id: string, base: BaseToken, quote: QuoteToken, pool: string, minBuy: string, minSell: string, factory: string | null, depositor: string | null }} Pair
 * @typedef {{ venue: string, ok: boolean, price?: number, error?: string }} PriceRow
 * @typedef {{ vault: Address, pair: string, action?: string, why?: string, kind?: string, inputs?: number, multiplier?: number, amount?: string, tx?: Address }} VaultRow
 * @typedef {{ pair: string, vaults: number, action: string, why?: string, market?: object, prices?: object[] }} PairRow
 * @typedef {{ at: string, action: string, why?: string, errors?: string[], keeper?: string, pairs: PairRow[], vaults: VaultRow[] }} Report
 */

const PIN_ABI = parseAbi(['function pool() view returns (address)', 'function quoteToken() view returns (address)', 'function baseToken() view returns (address)']);
const ERC20_ABI = parseAbi(['function balanceOf(address) view returns (uint256)']);
const PAGE = 500n;

/** @param {unknown} a */
const isAddress = (a) => typeof a === 'string' && /^0x[0-9a-fA-F]{40}$/.test(a);
/** @param {string} a @param {string} b */
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
/** @param {any} err */
const short = (err) => String((err && (err.shortMessage || err.message)) || err).split('\n')[0];

/** The pairs that are live: those with a deployed factory. @param {Pair[]} pairs */
export const livePairs = (pairs) => pairs.filter((p) => p.factory);

/** These pairs' own keys inside the shared TRADES storage, so they never read or write the USDT0/OKB history.
 *  @param {any} kv */
export const pairsStore = (kv) => ({
  get: (/** @type {string} */ key, /** @type {any} */ type) => kv.get('pairs:' + key, type),
  put: (/** @type {string} */ key, /** @type {string} */ value) => kv.put('pairs:' + key, value)
});

/**
 * What a minute is for. One schedule does both jobs: four minutes in five trade, the fifth records history, so the two
 * never share one run's request budget. `turn` counts trading minutes only, so the rotating window skips no vault.
 * @param {number} ms the scheduled time
 */
export function jobAt(ms) {
  const minute = Math.floor(ms / 60_000), n = minute % 5;
  return { record: n === 4, turn: Math.floor(minute / 5) * 4 + n };
}

/* ------------------------------------------------------------ prices */

/** How each asset is named by each exchange. @type {Record<string, { gecko: string, kraken: string, ticker: string }>} */
const NAMES = {
  btc: { gecko: 'bitcoin', kraken: 'XXBTZUSD', ticker: 'BTC' },
  eth: { gecko: 'ethereum', kraken: 'XETHZUSD', ticker: 'ETH' },
  sol: { gecko: 'solana', kraken: 'SOLUSD', ticker: 'SOL' }
};
const KRAKEN_QUERY = 'XBTUSD,ETHUSD,SOLUSD';

/** Exchanges that answer for BTC, ETH and SOL in one request each.
 *  @type {{ venue: string, url: (assets: string[]) => string, pick: (json: any, asset: string) => unknown }[]} */
const SHARED_SOURCES = [
  { venue: 'XT', url: (list) => 'https://sapi.xt.com/v4/public/ticker/price?symbols=' + list.map((a) => a + '_usdt').join(','), pick: (j, a) => j.result.find((/** @type {any} */ x) => x.s === a + '_usdt').p },
  { venue: 'Kraken', url: () => 'https://api.kraken.com/0/public/Ticker?pair=' + KRAKEN_QUERY, pick: (j, a) => j.result[NAMES[a].kraken].c[0] },
  { venue: 'Coinbase', url: () => 'https://api.coinbase.com/v2/exchange-rates?currency=USD', pick: (j, a) => 1 / Number(j.data.rates[NAMES[a].ticker]) },
  { venue: 'CoinGecko', url: (list) => `https://api.coingecko.com/api/v3/simple/price?ids=${list.map((a) => NAMES[a].gecko).join(',')}&vs_currencies=usd`, pick: (j, a) => j[NAMES[a].gecko].usd }
];
/** One request per asset. */
const GATE = {
  venue: 'Gate',
  url: (/** @type {string} */ asset) => `https://api.gateio.ws/api/v4/spot/tickers?currency_pair=${NAMES[asset].ticker}_USDT`,
  pick: (/** @type {any} */ j) => j[0].last
};

/** @param {string} url @param {typeof fetch} fetchFn */
async function getJson(url, fetchFn) {
  const res = await fetchFn(url, { signal: AbortSignal.timeout(8000), headers: { Accept: 'application/json', 'User-Agent': 'latch-keeper/2.0' } });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

/** One exchange's price for one asset, or the reason there is none. @param {string} venue @param {string} asset @param {() => unknown} pick @returns {PriceRow} */
function priceRow(venue, asset, pick) {
  try {
    const price = Number(pick());
    if (Number.isFinite(price) && price > 0) return { venue, ok: true, price };
  } catch { /* the answer does not hold this asset */ }
  return { venue, ok: false, error: `no ${asset.toUpperCase()} price in the answer` };
}

/**
 * Exchange prices for each asset. OKB uses the USDT0/OKB agent's own sources; BTC, ETH and SOL use five exchanges.
 * @param {string[]} assets
 * @param {typeof fetch} [fetchFn]
 * @returns {Promise<Record<string, PriceRow[]>>}
 */
export async function fetchAssetPrices(assets, fetchFn = fetch) {
  /** @type {Record<string, PriceRow[]>} */
  const out = Object.fromEntries(assets.map((a) => [a, []]));
  const majors = assets.filter((a) => NAMES[a]);
  const jobs = [];
  if (assets.includes('okb')) jobs.push(fetchPrices(SOURCES).then((rows) => { out.okb = rows; }));
  if (majors.length) {
    for (const s of SHARED_SOURCES) {
      jobs.push(getJson(s.url(majors), fetchFn)
        .then((j) => { for (const a of majors) out[a].push(priceRow(s.venue, a, () => s.pick(j, a))); })
        .catch((err) => { for (const a of majors) out[a].push({ venue: s.venue, ok: false, error: short(err) }); }));
    }
    for (const a of majors) {
      jobs.push(getJson(GATE.url(a), fetchFn)
        .then((j) => { out[a].push(priceRow(GATE.venue, a, () => GATE.pick(j))); })
        .catch((err) => { out[a].push({ venue: GATE.venue, ok: false, error: short(err) }); }));
    }
  }
  await Promise.all(jobs);
  return out;
}

/* ------------------------------------------------------------ config */

/** @param {Record<string, any>} env @param {Pair[]} pairs */
export function readPairsConfig(env, pairs) {
  const cfg = {
    key: /** @type {Address} */ (String(env.PAIRS_KEEPER_PRIVATE_KEY || '').trim()),
    rpc: String(env.RPC_URL || 'https://rpc.xlayer.tech'),
    chainId: Number(env.CHAIN_ID || 196),
    maxDivergencePct: Number(env.MAX_DIVERGENCE_PCT || 2),
    maxSends: Number(env.MAX_SENDS_PER_RUN || 3),
    maxChecks: Number(env.MAX_CHECKS_PER_RUN || 10),
    maxGas: BigInt(env.MAX_GAS_PER_TRADE || 2_500_000),
    maxGasGwei: BigInt(env.MAX_GAS_GWEI || 50)
  };
  const errors = [];
  if (!/^0x[0-9a-fA-F]{64}$/.test(cfg.key)) errors.push('PAIRS_KEEPER_PRIVATE_KEY secret is missing or not 0x + 64 hex');
  for (const n of /** @type {const} */ (['maxDivergencePct', 'maxSends', 'maxChecks'])) if (!(cfg[n] > 0)) errors.push(`${n} must be above 0`);
  for (const p of pairs) {
    if (![p.factory, p.pool, p.base.address, p.quote.address].every(isAddress)) errors.push(`${p.id}: an address is malformed`);
    if (p.base.asset !== 'okb' && !NAMES[p.base.asset]) errors.push(`${p.id}: no price sources for ${p.base.asset}`);
  }
  return { cfg, errors };
}

/** @param {ReturnType<typeof readPairsConfig>['cfg']} cfg */
function clients(cfg) {
  const chain = { id: cfg.chainId, name: 'X Layer', nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: { default: { http: [cfg.rpc] } } };
  const account = privateKeyToAccount(cfg.key);
  return {
    account,
    pub: createPublicClient({ chain, transport: http(cfg.rpc, { batch: { batchSize: 8, wait: 10 } }) }), // X Layer's public RPC refuses batches over 10
    wallet: createWalletClient({ account, chain, transport: http(cfg.rpc) })
  };
}

/* ------------------------------------------------------------ one run */

/** A pair's vaults, after checking that its factory really is pinned to the listed pool and tokens.
 *  @param {ReturnType<typeof clients>['pub']} pub @param {Pair} pair @returns {Promise<Address[]>} */
async function vaultsOfPair(pub, pair) {
  const address = /** @type {Address} */ (pair.factory);
  const [count, pool, quote, base] = await Promise.all([
    pub.readContract({ address, abi: FACTORY_ABI, functionName: 'vaultCount' }),
    pub.readContract({ address, abi: PIN_ABI, functionName: 'pool' }),
    pub.readContract({ address, abi: PIN_ABI, functionName: 'quoteToken' }),
    pub.readContract({ address, abi: PIN_ABI, functionName: 'baseToken' })
  ]);
  if (!same(pool, pair.pool) || !same(quote, pair.quote.address) || !same(base, pair.base.address)) throw new Error('the factory is pinned to a different pool or token than this pair lists');
  const pages = [];
  for (let i = 0n; i < count; i += PAGE) pages.push(pub.readContract({ address, abi: FACTORY_ABI, functionName: 'vaultsPage', args: [i, PAGE] }));
  return /** @type {Address[]} */ ((await Promise.all(pages)).flat());
}

/** Every live pair's vault addresses (for the trade recorder). @param {string} rpc @param {Pair[]} pairs */
export async function listPairVaults(rpc, pairs) {
  const pub = createPublicClient({ transport: http(rpc, { batch: { batchSize: 8, wait: 10 } }) });
  return (await Promise.all(livePairs(pairs).map((p) => vaultsOfPair(/** @type {any} */ (pub), p)))).flat();
}

/**
 * @param {Record<string, any>} env  Worker variables and secrets
 * @param {{ pairs: Pair[], send: boolean, prices?: Record<string, PriceRow[]>, offset?: number, wait?: boolean }} opts
 *   offset: where the window of vaults starts; prices and wait are for tests
 * @returns {Promise<Report>}
 */
export async function runPairs(env, opts) {
  const at = new Date().toISOString();
  const pairs = livePairs(opts.pairs);
  if (!pairs.length) return { at, action: 'idle', why: 'no pair has a deployed factory', pairs: [], vaults: [] };
  const { cfg, errors } = readPairsConfig(env, pairs);
  if (errors.length) return { at, action: 'config-error', errors, pairs: [], vaults: [] };
  const { account, pub, wallet } = clients(cfg);

  /** @type {Record<string, PairRow>} */
  const rowOf = {};
  const lists = await Promise.all(pairs.map(async (pair) => {
    try {
      const vaults = await vaultsOfPair(pub, pair);
      rowOf[pair.id] = { pair: pair.id, vaults: vaults.length, action: 'idle', why: vaults.length ? 'its vaults come up in a later run' : 'no vaults yet' };
      return vaults.map((vault) => ({ vault, pair }));
    } catch (err) {
      rowOf[pair.id] = { pair: pair.id, vaults: 0, action: 'skip', why: 'could not use the factory: ' + short(err) };
      return [];
    }
  }));
  /** @type {Report} */
  const report = { at, keeper: account.address, action: 'checked', pairs: pairs.map((p) => rowOf[p.id]), vaults: [] };

  // One rotating window over every pair's vaults, so each vault gets its turn and no pair can crowd out another.
  const all = lists.flat();
  if (!all.length) return { ...report, action: 'idle', why: 'no vaults to check' };
  const offset = opts.offset ?? Math.floor(Date.now() / 60_000) * cfg.maxChecks;
  const start = all.length > cfg.maxChecks ? offset % all.length : 0;
  const checking = Array.from({ length: Math.min(cfg.maxChecks, all.length) }, (_, i) => all[(start + i) % all.length]);

  // Each pair's pool average against that asset's exchange prices. All vaults of a pair share one pool.
  const active = pairs.filter((p) => checking.some((c) => c.pair === p));
  const [averages, prices] = await Promise.all([
    Promise.all(active.map((p) => pub.readContract({ address: checking.filter((c) => c.pair === p)[0].vault, abi: VAULT2_ABI, functionName: 'twapPrice' })
      .then((v) => Number(v) / 10 ** p.quote.decimals).catch(() => null))),
    opts.prices ?? fetchAssetPrices([...new Set(active.map((p) => p.base.asset))])
  ]);
  const open = new Set();
  active.forEach((p, i) => {
    const row = rowOf[p.id], average = averages[i];
    delete row.why;
    if (average === null) { row.action = 'skip'; row.why = 'pool average price unavailable'; return; }
    const quotes = prices[p.base.asset] ?? [];
    row.prices = quotes.map((x) => (x.ok ? { venue: x.venue, price: x.price } : { venue: x.venue, error: x.error }));
    const market = marketCheck(/** @type {any} */ (quotes), average, cfg.maxDivergencePct);
    row.market = market;
    row.action = market.safe ? 'checked' : 'hold';
    if (market.safe) open.add(p); else row.why = market.reason;
  });

  /* ---- ask each vault what the chip says ---- */
  const now = BigInt(Math.floor(Date.now() / 1000));
  /** @type {{ row: VaultRow, pair: Pair }[]} */
  const ready = [];
  await Promise.all(checking.map(async ({ vault, pair }, i) => {
    /** @type {VaultRow} */
    const row = { vault, pair: pair.id };
    report.vaults[i] = row;
    if (!open.has(pair)) { row.action = 'hold'; row.why = rowOf[pair.id].why; return; }
    try {
      const read = (/** @type {any} */ functionName, /** @type {any[]} */ args = []) => pub.readContract(/** @type {any} */ ({ address: vault, abi: VAULT2_ABI, functionName, args }));
      const [keeper, direction, preview, next, spent, daily, minimum] = /** @type {any[]} */ (await Promise.all([
        read('keeper'), read('direction'), read('preview', [account.address]), read('nextTradeAt'), read('spentTodayNow'), read('dailyCap'), read('minAmount')
      ]));
      const buy = Number(direction) === 0;
      row.kind = buy ? 'buy' : 'take-profit';
      if (!same(keeper, account.address)) { row.action = 'skip'; row.why = 'uses its own agent'; return; }
      const [inputs, k, amount] = preview;
      row.inputs = Number(inputs); row.multiplier = Number(k);
      if (amount > 0n) {
        row.amount = amount.toString();
        row.action = opts.send ? 'ready' : buy ? 'would-buy' : 'would-sell';
        ready.push({ row, pair });
        return;
      }
      row.action = 'hold';
      const tokenIn = buy ? pair.quote : pair.base;
      const [balance, chip, feeBps] = /** @type {any[]} */ (await Promise.all([
        pub.readContract({ address: /** @type {Address} */ (tokenIn.address), abi: ERC20_ABI, functionName: 'balanceOf', args: [vault] }),
        read('chip', [(row.inputs & 0xff80) | 0x7e]), // the chip's answer if every safety fact held
        read('feeBpsNow')
      ]));
      const need = (BigInt(minimum) * (10_000n + BigInt(feeBps)) + 9_999n) / 10_000n; // the vault pays the fee on top of the trade
      const text = (/** @type {bigint} */ x) => `${(Number(x) / 10 ** tokenIn.decimals).toFixed(buy ? 6 : 8).replace(/\.?0+$/, '')} ${tokenIn.symbol}`;
      row.why = why2(row.inputs, {
        dailyDone: daily - spent < minimum,
        waitUntil: next > now ? Number(next) : 0,
        lowBalance: balance < need,
        lowText: balance > 0n ? `the vault holds ${text(balance)}, but the smallest trade needs ${text(need)} (minimum plus fee): add funds` : undefined,
        strategyNo: !chip[0] || Number(chip[1]) === 0
      });
    } catch (err) { row.action = 'error'; row.why = short(err); }
  }));
  if (!opts.send || !ready.length) return report;

  /* ---- send tick() ---- */
  const [latest, pending, gasPrice] = await Promise.all([
    pub.getTransactionCount({ address: account.address, blockTag: 'latest' }),
    pub.getTransactionCount({ address: account.address, blockTag: 'pending' }),
    pub.getGasPrice()
  ]);
  const wait = pending > latest ? 'previous trade still confirming' : gasPrice > cfg.maxGasGwei * 1_000_000_000n ? 'gas price too high' : '';
  if (wait) { for (const { row } of ready) { row.action = 'later'; row.why = wait; } return report; }
  const data = encodeFunctionData({ abi: VAULT2_ABI, functionName: 'tick' });
  let nonce = latest;
  for (const { row } of ready) {
    if (nonce - latest >= cfg.maxSends) { row.action = 'later'; row.why = 'per-run send limit'; continue; }
    try {
      const gas = await pub.estimateGas({ account: account.address, to: row.vault, data }); // a full simulation of the swap
      if (gas > cfg.maxGas) { row.action = 'hold'; row.why = `needs too much gas (${gas})`; continue; }
      row.tx = await wallet.sendTransaction({ to: row.vault, data, gas: gas + gas / 2n, gasPrice, nonce });
      nonce++;
      row.action = 'sent';
    } catch (err) { row.action = 'hold'; row.why = 'trade would fail: ' + short(err); }
  }
  if (opts.wait) {
    for (const { row } of ready) {
      if (!row.tx) continue;
      const receipt = await pub.waitForTransactionReceipt({ hash: row.tx, timeout: 90_000 });
      row.action = receipt.status !== 'success' ? 'reverted' : row.kind === 'buy' ? 'bought' : 'sold';
    }
  }
  if (nonce > latest) report.action = 'sent';
  return report;
}
