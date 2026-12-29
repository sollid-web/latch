// The simulator's price record: hourly points, each with the 30-minute average and the price at that moment, in the
// ticks of Latch's own USDT0/OKB pool on Uniswap (tick = log base 1.0001 of 10^12 / price, so a higher tick is a lower price):
// the same units LatchVault works in. Shared by the page and scripts/fetch-prices.mjs.
export const HOUR = 3_600_000;
const STEP = 300_000, LN = Math.log(1.0001);
export const priceAt = (tick) => 1e12 * Math.exp(-tick * LN);
const raw = (price) => Math.log(1e12 / price) / LN;
export const tickOf = (price) => Math.floor(raw(price));

/** OKX 5-minute candles ([open time, open, high, low, close, …]) → hourly points from `from` to `to`.
 *  Stops at the first hour with no full half hour of prices behind it. A missing candle (no trade in those five
 *  minutes) carries the last price forward, for up to an hour. */
export function hoursFrom(candles, from, to) {
  const at = new Map(candles.map((c) => [Number(c[0]), [Number(c[1]), Number(c[4])]]));
  const avg = [], spot = []; let filled = 0;
  for (let t = from; t <= to; t += HOUR) {
    let sum = 0, last = null, gap = false;
    for (let i = 6; i >= 1; i--) {
      let c = at.get(t - i * STEP);
      for (let b = 1; !c && b <= 12; b++) { const e = at.get(t - (i + b) * STEP); if (e) { c = [e[1], e[1]]; gap = true; } }
      if (!c) return { avg, spot, filled };
      sum += (raw(c[0]) + raw(c[1])) / 2; last = c[1];
    }
    avg.push(Math.floor(sum / 6)); spot.push(tickOf(last)); if (gap) filled++;
  }
  return { avg, spot, filled };
}

/** Small on the wire: each average as the change from the hour before, each price as the distance from its average. */
export const pack = ({ start, avg, spot }) => ({ start, avg: avg.map((t, i) => t - (avg[i - 1] ?? 0)).join(' '), gap: spot.map((t, i) => t - avg[i]).join(' ') });
export function unpack({ start, avg, gap }) {
  let t = 0; const a = avg.split(' ').map((d) => (t += Number(d)));
  return { start, avg: a, spot: gap.split(' ').map((d, i) => a[i] + Number(d)) };
}

/** The record plus the hours since it was saved, read from OKX's public market. Any trouble: the record as it is. */
export async function withLatest(data, now = Date.now(), get = (url) => fetch(url).then((r) => r.json())) {
  const from = data.start + data.avg.length * HOUR, to = Math.floor(now / HOUR) * HOUR;
  if (from > to || to - from > 45 * 24 * HOUR) return data;
  try {
    const ends = []; for (let t = to; t > from - HOUR; t -= 300 * STEP) ends.push(t);
    const candles = [];
    while (ends.length) {
      const pages = await Promise.all(ends.splice(0, 4).map((t) => get(`https://www.okx.com/api/v5/market/history-candles?instId=OKB-USDT&bar=5m&limit=300&after=${t}`)));
      for (const p of pages) { if (p.code !== '0') return data; candles.push(...p.data); }
    }
    const add = hoursFrom(candles, from, to);
    return add.avg.every(Number.isFinite) ? { start: data.start, avg: [...data.avg, ...add.avg], spot: [...data.spot, ...add.spot] } : data;
  } catch { return data; }
}
