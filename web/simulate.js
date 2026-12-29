// "What if" engine for okblatch.xyz/simulator: runs one vault through past prices, hour by hour, with the rules of
// contracts/LatchVault.sol. Every size comes from the taped-out circuit itself (web/strategy.js).
// audit/simulator/simulator.test.mjs runs the real contract through the same prices and compares every trade.
import { evalChip, pack, SAFE } from './strategy.js';
import { HOUR, priceAt } from './prices.js';

export const POOL_FEE = 0.0005; // the pool's 0.05%
export const SLIPPAGE = 0.01; // the slippage setting new vaults start with
const DAY = 24 * HOUR, MAX_GAP = 100, KEEP = (1 - POOL_FEE) * (1 - SLIPPAGE);

/** Latch's fee for the next trade, from the dollar volume the vault has already traded (LatchVault.feeBpsNow). */
export const feeBps = (volume) => (volume >= 20_000 ? 25 : volume >= 5_000 ? 50 : volume >= 1_000 ? 75 : 100);

/** LatchVault._depth: how far the average has moved in the owner's favour, as the chip's 3-bit level. */
function depth(price, ref, dir) {
  if (dir === 0 ? price >= ref : price <= ref) return 0;
  const bps = Math.floor((Math.abs(ref - price) / ref) * 10_000);
  return bps < 500 ? 1 : bps < 1000 ? 2 : bps < 1500 ? 3 : bps < 2000 ? 4 : bps < 3000 ? 5 : bps < 4000 ? 6 : 7;
}
const answers = new Map(); // the chip always gives the same answer to the same facts, so each is worked out once
function ask(facts) {
  const x = pack({ ...facts, safety: SAFE });
  if (!answers.has(x)) answers.set(x, evalChip(x).k);
  return answers.get(x);
}

/** LatchVault._plan at one moment. `v` is the vault, `t` the time in ms, `avg` and `spot` the two pool ticks. */
export function decide(v, t, avg, spot) {
  const price = priceAt(avg), now = priceAt(spot), gap = Math.abs(spot - avg), buy = v.dir === 0;
  const vol = gap < 15 ? 0 : gap < 35 ? 1 : gap < 60 ? 2 : 3, k = ask({ depth: depth(price, v.ref, v.dir), vol, mode: v.mode });
  const spent = Math.floor(t / DAY) === v.day ? v.spent : 0, bps = feeBps(v.volume);
  const afford = (v.cash * 10_000) / (10_000 + bps);
  const amount = Math.min(v.base * k, v.perTx, Math.max(0, v.daily - spent), afford), fee = (amount * bps) / 10_000;
  const worst = buy ? price / KEEP : price * KEEP; // the worst price the vault accepts
  const inside = buy ? worst <= v.limit : worst >= v.limit;
  const fillable = buy ? now / (1 - POOL_FEE) <= worst : now * (1 - POOL_FEE) >= worst;
  // why nothing trades, the most lasting reason first
  const why = afford < v.min ? 'money' : !inside ? 'limit' : gap > MAX_GAP || !fillable || (k === 0 && vol === 3) ? 'jumpy' : k === 0 ? 'move'
    : v.last !== null && t < v.last + v.every ? 'spacing' : amount < v.min ? 'daily' : null;
  return { trade: why === null, why, k, amount, fee, price, now, spent };
}

/** Run one vault from `from` to `to` (ms) through `data` ({ start, avg, spot }). Amounts are in what the vault holds:
 *  dollars for Buy (dir 0), OKB for Take Profit (dir 1). Returns null when there are no prices for those dates. */
export function simulate(s, data) {
  const i0 = Math.max(0, Math.ceil((s.from - data.start) / HOUR)), i1 = Math.min(data.avg.length - 1, Math.floor((s.to - data.start) / HOUR));
  if (!(i1 > i0)) return null;
  const buy = s.dir === 0;
  const v = { ...s, min: buy ? 1 : 0.01, cash: s.deposit, out: 0, spent: 0, day: -1, volume: 0, last: null }; // min: the smallest trade the live factory allows
  const p0 = priceAt(data.spot[i0]), held = buy ? (s.deposit / p0) * (1 - POOL_FEE) : s.deposit; // the OKB of someone who bought it all on day one, or just kept it
  const trades = [], points = [], waited = { money: 0, limit: 0, jumpy: 0, move: 0, spacing: 0, daily: 0 };
  let fees = 0, low = Infinity, holdLow = Infinity, emptyAt = null;
  for (let i = i0; i <= i1; i++) {
    const t = data.start + i * HOUR, d = decide(v, t, data.avg[i], data.spot[i]);
    if (d.trade) {
      const got = (buy ? d.amount / d.now : d.amount * d.now) * (1 - POOL_FEE);
      v.cash -= d.amount + d.fee; v.out += got; v.last = t; v.volume += buy ? d.amount : d.amount * d.price; v.day = Math.floor(t / DAY); v.spent = d.spent + d.amount;
      const fee = buy ? d.fee : d.fee * d.now; fees += fee;
      trades.push({ t, k: d.k, amount: d.amount, got, fee, price: d.now });
    } else { waited[d.why]++; if (d.why === 'money') emptyAt ??= t; }
    const worth = buy ? v.cash + v.out * d.now : v.cash * d.now + v.out, hold = held * d.now;
    low = Math.min(low, worth); holdLow = Math.min(holdLow, hold);
    points.push({ t, price: d.now, worth, hold });
  }
  const end = points.at(-1), sum = (f) => trades.reduce((a, x) => a + f(x), 0), okb = sum((x) => (buy ? x.got : x.amount)), usd = sum((x) => (buy ? x.amount : x.got));
  return {
    trades, points, waited, emptyAt, fees, low, holdLow, okb, usd, start: buy ? s.deposit : s.deposit * p0, startPrice: p0, endPrice: end.price,
    worth: end.worth, hold: end.hold, left: v.cash, out: v.out, avgPrice: okb ? usd / okb : null
  };
}
