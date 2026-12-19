// What `--asset` does, tested without a chain. A stub JSON-RPC server answers the handful of
// reads the tool makes, so the things that actually change per asset are checked for real:
// the price scale (a tick means a different price for an 8-decimal token than an 18-decimal one),
// which factory and pool are called, which token the amounts are named in, and what a
// not-yet-tradable asset says instead of failing.
//   node agent/asset.test.mjs
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) { pass++; console.log('  ok  ', name); } else { fail++; console.log('  FAIL', name, JSON.stringify(detail)); } };

const USDT = '0x779ded0c9e1022225f8e0630b35a9b54be713736';
const BTC_POOL = '0x00000000000000000000000000000000000b7c01';
const BTC_FACTORY = '0x00000000000000000000000000000000000b7c02';
const word = (n) => BigInt(n).toString(16).padStart(64, '0');
const signed = (n) => (BigInt(n) < 0n ? (2n ** 256n + BigInt(n)).toString(16) : BigInt(n).toString(16)).padStart(64, '0');

// Tick 1 386 294 ≈ 1.0001^t ≈ 1.1e60; for USDT0 as token0 the price is scale / 1.0001^t.
// Chosen so that a 1e2 scale (BTC: 8 decimals vs 6) gives a believable BTC price and a 1e12
// scale (the old hardcoded one) is 1e10 times wrong — the exact bug this guards.
const TICK = -276324; // 1.0001^-276324 ≈ 1.0e-12  →  scale 1e2 / that ≈ 1.0e14? see assertion below

const PORT = 9771 + (process.pid % 97);
const RPC = `http://127.0.0.1:${PORT}`;
const CALLS = path.join(os.tmpdir(), `latch-asset-calls-${PORT}.jsonl`);

// --serve: this same file, run as the stub chain in its own process. It has to be a separate
// process because execFileSync below blocks this one's event loop, so a server here could never answer.
if (process.argv.includes('--serve')) {
  const port = Number(process.argv[process.argv.indexOf('--serve') + 1]);
  const log = fs.createWriteStream(process.argv[process.argv.indexOf('--serve') + 2], { flags: 'a' });
  http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const { id, method, params } = JSON.parse(body);
      const reply = (result) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ jsonrpc: '2.0', id, result })); };
      if (method === 'eth_chainId') return reply('0xc4');
      if (method === 'eth_blockNumber') return reply('0x1');
      if (method === 'eth_getBalance') return reply('0x0');
      if (method !== 'eth_call') return reply('0x');
      const to = (params[0].to || '').toLowerCase();
      const sel = (params[0].data || '').slice(0, 10);
      log.write(JSON.stringify({ to, sel }) + '\n');
      // slot0() -> the live tick in the second slot
      if (sel === '0x3850c7bd') return reply('0x' + word(0) + signed(TICK) + word(0).repeat(5));
      // token0() -> USDT0, so the pool prices the asset as token1
      if (sel === '0x0dfe1681') return reply('0x' + USDT.slice(2).padStart(64, '0'));
      // observe(uint32[]) -> two tick cumulatives 1800s apart, i.e. a flat average at TICK
      if (sel === '0x883bdbfd') {
        const c0 = BigInt(TICK) * 3600n, c1 = BigInt(TICK) * 5400n;
        return reply('0x' + word(64) + word(192) + word(2) + signed(c0) + signed(c1) + word(2) + word(0) + word(0));
      }
      // vaultsOf(address) -> no vaults
      if (sel === '0x6cc811f8') return reply('0x' + word(32) + word(0));
      // eval(uint256,bytes) on the TapeOut processor -> one byte: allow + the multiplier bits
      if (sel === '0x934d06ea') return reply('0x' + word(32) + word(1) + '07'.padEnd(64, '0'));
      return reply('0x' + word(1));
    });
  }).listen(port, '127.0.0.1');
  process.on('SIGTERM', () => process.exit(0));
} else {
  await main();
}

async function main() {
fs.writeFileSync(CALLS, '');
const stub = spawn('node', [fileURLToPath(import.meta.url), '--serve', String(PORT), CALLS], { stdio: 'ignore' });
const until = Date.now() + 10_000;
for (;;) {
  try { await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' }); break; }
  catch { if (Date.now() > until) { console.error('the stub chain did not start'); process.exit(1); } await new Promise((r) => setTimeout(r, 100)); }
}
const calls = { get length() { return this.read().length; }, read: () => fs.readFileSync(CALLS, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) };
const since = () => { const n = calls.read(); fs.writeFileSync(CALLS, ''); return n; };

// A config that makes BTC tradable against stub addresses. Nothing here touches the real registry.
const cfg = path.join(os.tmpdir(), 'latch-asset-test.json');
fs.writeFileSync(cfg, JSON.stringify({
  rpc: RPC,
  assets: {
    btc: { name: 'Bitcoin', symbol: 'xBTC', address: '0xb7c00000bcdeef966b20b3d884b98e64d2b06b4f', decimals: 8, pool: BTC_POOL, poolFee: 500, factory: BTC_FACTORY, status: 'test' }
  }
}));
const latch = (...args) => {
  try {
    return JSON.parse(execFileSync('node', [path.join(here, 'latch.mjs'), ...args], { env: { ...process.env, LATCH_CONFIG: cfg }, encoding: 'utf8' }));
  } catch (e) { return JSON.parse(e.stdout || '{"error":"no output"}'); }
};

/* ---------------------------------------------------------------- the price scale */
const okb = latch('market', '--rpc', RPC);
const btc = latch('market', '--asset', 'btc', '--rpc', RPC);
const ratio = btc.btc.avg30min / okb.okb.avg30min;
ok('the same pool tick prices an 8-decimal token 10^10 below an 18-decimal one (the decimal gap, not a constant)',
  Math.abs(ratio - 1e-10) / 1e-10 < 1e-6, { okb: okb.okb.avg30min, btc: btc.btc.avg30min, ratio });
ok('market names the asset it read', btc.asset === 'btc' && typeof btc.btc?.avg30min === 'number', btc);
ok('market says which token the price is in', /USDT0 per Bitcoin/.test(btc.note || ''), btc.note);

/* ---------------------------------------------------------------- which pool and factory */
since();
latch('market', '--asset', 'btc', '--rpc', RPC);
const poolCalls = since();
ok('a BTC command reads the BTC pool and nothing else', poolCalls.length > 0 && poolCalls.every((c) => c.to === BTC_POOL), poolCalls);
latch('vaults', '--owner', '0x00000000000000000000000000000000000000a1', '--asset', 'btc', '--rpc', RPC);
const facCalls = since();
ok('vaults asks the BTC factory, never the OKB one', facCalls.some((c) => c.to === BTC_FACTORY) && !facCalls.some((c) => c.to === '0x6950d27b335c88995f125b9f5fe6f9e0b11b74d9'), facCalls);
const vlist = latch('vaults', '--owner', '0x00000000000000000000000000000000000000a1', '--asset', 'btc', '--rpc', RPC);
ok('vaults says which asset it listed', vlist.asset === 'btc', vlist);

/* ---------------------------------------------------------------- amounts and wording */
const create = latch('create', '--asset', 'btc', '--dir', 'buy', '--savings', '0x00000000000000000000000000000000000000a2',
  '--base', '2', '--ref', '100000', '--limit', '90000', '--rpc', RPC);
ok('create names the asset, not OKB', /Create a Buy Bitcoin vault/.test(create.transactions?.[0]?.description || ''), create);
ok('create sends to the asset\'s own factory', create.transactions?.[0]?.to?.toLowerCase() === BTC_FACTORY, create.transactions?.[0]?.to);
const tryBtc = latch('try', '--asset', 'btc', '--dir', 'sell', '--ref', '100', '--limit', '1', '--base', '0.01', '--rpc', RPC);
ok('try reports the asset by name in its reason', !/OKB/.test(JSON.stringify(tryBtc)) && tryBtc.asset === 'btc', tryBtc);

/* ---------------------------------------------------------------- wrapping */
const wrapBtc = latch('wrap', '--asset', 'btc', '--amount', '1', '--rpc', RPC);
ok('wrap refuses for a token with no wrapped form, and says why', /no wrapped form/.test(wrapBtc.error || ''), wrapBtc);
const wrapOkb = latch('wrap', '--amount', '0.1', '--rpc', RPC);
ok('wrap still works for OKB', wrapOkb.transactions?.[0]?.amt === '100000000000000000', wrapOkb);

/* ---------------------------------------------------------------- what is not tradable yet */
const eth = latch('market', '--asset', 'eth', '--rpc', RPC);
ok('a real asset with no factory refuses with the reason from the registry, as JSON',
  /^Latch cannot trade Ethereum yet\./.test(eth.error || '') && /no active liquidity/.test(eth.error || ''), eth);
const bogus = latch('market', '--asset', 'doge', '--rpc', RPC);
ok('an unknown asset lists what is tradable instead of guessing', /unknown --asset "doge"/.test(bogus.error || '') && /okb/.test(bogus.error || ''), bogus);
const listing = latch('assets', '--rpc', RPC);
ok('`latch assets` separates what trades from what is waiting', listing.tradable?.length >= 1 && listing.notYet?.length >= 1
  && listing.notYet.every((a) => typeof a.waitingFor === 'string' && a.waitingFor.length > 20), listing);
ok('nothing in `latch assets` claims a pool it has not verified',
  listing.notYet.every((a) => a.pool === undefined) && listing.tradable.every((a) => /^0x[0-9a-fA-F]{40}$/.test(a.pool)), listing);

/* ---------------------------------------------------------------- the default has not moved */
ok('with no --asset the tool behaves exactly as before: OKB, the OKB pool, OKB wording',
  okb.asset === 'okb' && /USDT0 per OKB/.test(okb.note || ''), okb);

stub.kill('SIGTERM');
fs.rmSync(CALLS, { force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
}
