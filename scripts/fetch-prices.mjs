// Real OKB prices for the simulator (okblatch.xyz/simulator), from OKX's public OKB-USDT market, saved to web/prices.json.
// For every hour it stores the two things a vault looks at: the average price of the last 30 minutes, and the price at
// that moment, both in Uniswap ticks (see web/prices.js). Built from 5-minute candles. Run it now and then to extend the record:
//   node scripts/fetch-prices.mjs            → from 1 January 2024 to the last full hour
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hoursFrom, pack, unpack } from '../web/prices.js';

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../web/prices.json');
const HOUR = 3_600_000, STEP = 300_000, PAGE = 300;
const START = Date.UTC(2024, 0, 1), END = Math.floor(Date.now() / HOUR) * HOUR;
const old = fs.existsSync(FILE) ? unpack(JSON.parse(fs.readFileSync(FILE, 'utf8'))) : null;
const from = old ? old.start + old.avg.length * HOUR : START; // the first hour still missing
if (from > END) { console.log('web/prices.json is already up to date'); process.exit(0); }

/** One page: the 300 candles that open before `after`. OKX allows 20 requests every 2 seconds; this stays under it. */
async function page(after) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(`https://www.okx.com/api/v5/market/history-candles?instId=OKB-USDT&bar=5m&limit=${PAGE}&after=${after}`, { signal: AbortSignal.timeout(20_000) });
      const j = await r.json();
      if (j.code !== '0') throw new Error(`${r.status} ${j.code} ${j.msg}`);
      return j.data;
    } catch (e) { if (i === 6) throw e; await new Promise((ok) => setTimeout(ok, 1000 * (i + 1))); }
  }
}
const pages = [];
for (let t = END; t > from - HOUR; t -= PAGE * STEP) pages.push(t);
const candles = [];
let next = 0;
await Promise.all(Array.from({ length: 4 }, async () => {
  while (next < pages.length) { const t0 = Date.now(); candles.push(...await page(pages[next++])); await new Promise((ok) => setTimeout(ok, Math.max(0, 450 - (Date.now() - t0)))); }
}));
const add = hoursFrom(candles, from, END);
if (add.avg.length !== (END - from) / HOUR + 1) throw new Error(`prices are missing at ${new Date(from + add.avg.length * HOUR).toISOString()}; nothing was saved`);
const all = old ? { start: old.start, avg: [...old.avg, ...add.avg], spot: [...old.spot, ...add.spot] } : { start: from, ...add };
fs.writeFileSync(FILE, JSON.stringify(pack(all)) + '\n');
console.log(`web/prices.json: ${all.avg.length} hours, ${new Date(all.start).toISOString().slice(0, 10)} to ${new Date(END).toISOString()} (${add.filled} hours used the nearest earlier candle)`);
