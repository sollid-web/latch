// The mainnet-fork rehearsal in docs/MULTI-ASSET-VERIFICATION.md (T1 to T13, and T14's live-path half), for one pair.
// Real tokens, pool, router, TapeOut processor and circuit #2, on a local copy of X Layer. Sends nothing to mainnet.
//   ANVIL=/path/to/anvil node audit/multi/fork.test.mjs <btc-usdg|eth-usdg|sol-usdg|okb-usdg|okb-usdc|okb-usdt0> [block] [port]
// The five new pairs are tested with exactly the settings the owner deploys (deployments/pairs.json) and traded by the shipped
// agent too (T15, keeper-worker/src/pairs.js). okb-usdt0 runs the same tests against the factory and deposit helper that are LIVE today. Needs `npm ci` in audit/swap and keeper-worker.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const swapDir = path.join(root, 'audit', 'swap');
const solc = createRequire(path.join(swapDir, 'x.js'))('solc');
const { createPublicClient, http, parseAbi, encodeFunctionData, encodeDeployData, decodeErrorResult, decodeEventLog, toHex, pad } = await import(path.join(swapDir, 'node_modules/viem/_esm/index.js'));
const { privateKeyToAccount } = await import(path.join(swapDir, 'node_modules/viem/_esm/accounts/index.js'));
const { runPairs } = await import(path.join(root, 'keeper-worker/src/pairs.js'));

/* ------------------------------------------------------------ what is tested */
const LISTED = JSON.parse(fs.readFileSync(path.join(root, 'deployments/pairs.json'), 'utf8')), lc = (a) => a.toLowerCase();
const WOKB = '0xe538905cf8410324e03a5a23c1c177a474d59b2b';
const PAIRS = {
  ...Object.fromEntries(LISTED.pairs.map((p) => [p.id, { base: p.base.symbol, baseToken: [lc(p.base.address), p.base.decimals], quote: p.quote.symbol, quoteToken: [lc(p.quote.address), p.quote.decimals], pool: lc(p.pool), minBuy: BigInt(p.minBuy), minSell: BigInt(p.minSell), listed: p }])),
  'okb-usdt0': { base: 'WOKB', baseToken: [WOKB, 18], quote: 'USDT0', quoteToken: ['0x779ded0c9e1022225f8e0630b35a9b54be713736', 6], pool: '0xe3be6a0137f1b0602fc1a4841686f43b340a5082', minBuy: 1_000_000n, minSell: 10n ** 16n, factory: '0x6950d27b335c88995f125b9f5fe6f9e0b11b74d9', deposit: '0xfca40b1336959b68047330e471424f9b1b90e646' },
};
const pairName = process.argv[2], P = PAIRS[pairName];
if (!P) { console.error('usage: fork.test.mjs <' + Object.keys(PAIRS).join('|') + '> [block] [port]'); process.exit(2); }
const [BASE, BD] = P.baseToken, [QUOTE, QD] = P.quoteToken;
const PROCESSOR = lc(LISTED.processor), ROUTER = lc(LISTED.router), UNI = lc(LISTED.uniswapFactory), TREASURY = lc(LISTED.treasury);
const ZERO = '0x' + '0'.repeat(40), MAX = 2n ** 256n - 1n;
const who = (n) => '0x' + '00'.repeat(16) + '0a11' + n; // plain addresses the copy lets us act as
const admin = who('0001'), owner = who('0002'), savings = who('0003'), stranger = who('0004'), trader = who('0005');
const BOT_KEY = '0x' + '0a11'.repeat(16); // a throwaway key: the agent signs with it on the local copy only
let bot = privateKeyToAccount(BOT_KEY).address.toLowerCase();

/* ------------------------------------------------------------ compile */
const input = { language: 'Solidity', sources: { 'HostileToken.sol': { content: fs.readFileSync(path.join(root, 'audit/multi/HostileToken.sol'), 'utf8') } }, settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'cancun', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object'] } } } };
for (const f of ['LatchVault.sol', 'UniMath.sol', 'LatchFactory2.sol', 'LatchDeposit.sol']) input.sources[f] = { content: fs.readFileSync(path.join(root, 'contracts', f), 'utf8') };
const out = JSON.parse(solc.compile(JSON.stringify(input), { import: (p) => ({ contents: fs.readFileSync(path.join(root, 'contracts', path.basename(p)), 'utf8') }) }));
for (const e of out.errors || []) if (e.severity === 'error') { console.error(e.formattedMessage); process.exit(1); }
const art = (n) => { const c = out.contracts[n + '.sol'][n]; return { abi: c.abi, bytecode: '0x' + c.evm.bytecode.object, runtime: '0x' + c.evm.deployedBytecode.object }; };
const Vault = art('LatchVault'), Fac = art('LatchFactory2'), Dep = art('LatchDeposit'), Hostile = art('HostileToken');
const ERC = parseAbi(['function balanceOf(address) view returns (uint256)', 'function transfer(address,uint256) returns (bool)', 'function approve(address,uint256) returns (bool)', 'function deposit() payable',
  'function denyList(address) view returns (bool)', 'function isBlacklisted(address) view returns (bool)', 'function isFrozen(address) view returns (bool)', 'function isBlocked(address) view returns (bool)', 'function paused() view returns (bool)']);
const RT = parseAbi(['struct S { address tokenIn; address tokenOut; uint24 fee; address recipient; uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96; }', 'function exactInputSingle(S p) payable returns (uint256)']);
const PL = parseAbi(['function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)', 'function token0() view returns (address)', 'function liquidity() view returns (uint128)', 'function initialize(uint160)']);
const UF = parseAbi(['function getPool(address,address,uint24) view returns (address)', 'function createPool(address,address,uint24) returns (address)']);

/* ------------------------------------------------------------ fork */
const RPC = process.env.RPC || 'https://rpc.xlayer.tech';
const live = createPublicClient({ transport: http(RPC, { retryCount: 5 }) });
const block = process.argv[3] || String((await live.getBlockNumber()) - 5n), port = process.argv[4] || '8571';
const anvil = spawn(process.env.ANVIL || 'anvil', ['--fork-url', RPC, '--fork-block-number', block, '--port', port, '--auto-impersonate', '--silent', '--retries', '10']);
process.on('SIGTERM', () => { anvil.kill('SIGINT'); process.exit(1); });
const pub = createPublicClient({ transport: http('http://127.0.0.1:' + port, { timeout: 90000 }) });
const rpc = (method, params = []) => pub.request({ method, params });
const read = (address, abi, functionName, args = []) => pub.readContract({ address, abi, functionName, args });
const bal = (t, a) => read(t, ERC, 'balanceOf', [a]);
async function raw(from, to, data, value = 0n) {
  const hash = await rpc('eth_sendTransaction', [{ from, to, data, value: toHex(value), gas: toHex(12_000_000) }]);
  for (let i = 0; i < 6000; i++) { const r = await rpc('eth_getTransactionReceipt', [hash]); if (r) return r; await new Promise((ok) => setTimeout(ok, 50)); }
  throw new Error('no receipt');
}
const tx = async (from, to, abi, functionName, args = [], value = 0n) => {
  const r = await raw(from, to, encodeFunctionData({ abi, functionName, args }), value);
  if (r.status !== '0x1') throw new Error(`${functionName} reverted: ${await why(from, to, abi, functionName, args)}`);
  return r;
};
const deploy = async (a, args) => { const r = await raw(admin, undefined, encodeDeployData({ abi: a.abi, bytecode: a.bytecode, args })); if (r.status !== '0x1') throw new Error('deploy failed'); return r.contractAddress; };
const ERRS = [...Vault.abi, ...Fac.abi, ...Dep.abi];
/** 'OK' if the call would succeed, otherwise the name of the refusal. */
async function why(from, to, abi, functionName, args = []) {
  try { await pub.call({ account: from, to, data: encodeFunctionData({ abi, functionName, args }), gas: 12_000_000n }); return 'OK'; } catch (e) {
    let x = e, d; while (x && !d) { d = typeof x.data === 'string' ? x.data : x.data?.data; x = x.cause; }
    if (typeof d === 'string' && d.length >= 10) { try { return decodeErrorResult({ abi: ERRS, data: d }).errorName; } catch { return 'revert ' + d.slice(0, 10); } }
    return 'refused: ' + String(e.details || e.shortMessage).slice(0, 80);
  }
}
const now = async () => Number((await pub.getBlock()).timestamp);
const warp = async (s) => { await rpc('evm_increaseTime', [s]); await rpc('evm_mine'); };
/** Run something on the copy, then put the copy back exactly as it was. */
async function isolated(fn) { const id = await rpc('evm_snapshot'); try { return await fn(); } finally { await rpc('evm_revert', [id]); } }

let fails = 0, passes = 0, current = '';
const check = (name, cond, detail = '') => { if (cond) passes++; else fails++; console.log(`${cond ? 'PASS' : 'FAIL'} ${current} ${name}${cond ? '' : '  → ' + String(detail)}`); };
const note = (s) => console.log(`     ${current} ${s}`);
const started = Date.now(), T = (t) => { current = t; console.log(`-- ${t} at ${((Date.now() - started) / 1000).toFixed(0)} s`); };

/* ------------------------------------------------------------ circuit #2's written rules (circuits/circuit2.py) */
function spec(x) {
  const d = (x >> 7) & 7, v = (x >> 10) & 3, m = (x >> 12) & 3;
  if ((x & 0x7f) !== 0x7e || x >> 14) return 0;
  if (m === 0) return 1; if (m === 1) return d >= 1 ? 1 : 0; if (v === 3) return 0;
  if (m === 3) { if (d < 2) return 0; if (v >= 2) return 1; return d >= 6 ? 3 : d >= 4 ? 2 : 1; }
  return v >= 2 ? 1 : d >= 5 ? 3 : d >= 3 ? 2 : 1;
}

/** Freeze an address (or pause) by finding and setting the storage slot the token's own view reads. */
async function turnOn(token, fn, args) {
  const { accessList } = await rpc('eth_createAccessList', [{ to: token, data: encodeFunctionData({ abi: ERC, functionName: fn, args }) }, 'latest']);
  for (const slot of accessList.filter((e) => e.address.toLowerCase() === token).flatMap((e) => e.storageKeys)) {
    const old = await rpc('eth_getStorageAt', [token, slot, 'latest']);
    for (const v of [pad('0x1'), ...[0n, 160n, 255n].map((b) => toHex(BigInt(old) | (1n << b), { size: 32 }))]) {
      await rpc('anvil_setStorageAt', [token, slot, v]);
      if (await read(token, ERC, fn, args).catch(() => false)) return true;
    }
    await rpc('anvil_setStorageAt', [token, slot, old]);
  }
  return false;
}

try {
  for (let i = 0; i < 100; i++) { try { await pub.getChainId(); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }
  console.log(`== ${pairName} · pool ${P.pool} · fork block ${block}`);
  await Promise.all([admin, owner, savings, stranger, trader].map((a) => rpc('anvil_setBalance', [a, toHex(10n ** 23n)])));

  /* ---- real tokens: dollars lent by a stablecoin pool that is not under test, OKB wrapped, the rest bought in the real pool ---- */
  const swap = (tokenIn, tokenOut, fee, amountIn, sqrtPriceLimitX96 = 0n) => tx(trader, ROUTER, RT, 'exactInputSingle', [{ tokenIn, tokenOut, fee, recipient: trader, amountIn, amountOutMinimum: 0n, sqrtPriceLimitX96 }]);
  await tx(trader, WOKB, ERC, 'deposit', [], 3000n * 10n ** 18n);
  for (const t of [QUOTE, BASE]) await tx(trader, t, ERC, 'approve', [ROUTER, MAX]);
  const lender = P.quote === 'USDT0' ? '0x0cbe0dbe1400e57f371a38bd3b9bc80f7c3676da' : '0xbb9a35f790ea6ea9763b99e885f33bcf95860d40'; // USDG/USDT0, USDC/USDG
  await rpc('anvil_setBalance', [lender, toHex(10n ** 20n)]);
  await tx(lender, QUOTE, ERC, 'transfer', [trader, 90_000n * 10n ** BigInt(QD)]);
  if (BASE !== WOKB) await swap(QUOTE, BASE, 500, 28_000n * 10n ** BigInt(QD));
  const quoteIs0 = (await read(P.pool, PL, 'token0')).toLowerCase() === QUOTE;
  const tickNow = async () => (await read(P.pool, PL, 'slot0'))[1];
  const sqrtAt = (t) => BigInt(Math.floor(1.0001 ** (t / 2) * 2 ** 48)) * 2n ** 48n;
  /** A real trader pushes the real pool to a price tick. */
  async function pushTo(tick) {
    const down = tick < (await tickNow()); // tick falls when token0 is sold
    const inTok = down === quoteIs0 ? QUOTE : BASE;
    await swap(inTok, inTok === QUOTE ? BASE : QUOTE, 500, await bal(inTok, trader), sqrtAt(tick) + 1n);
  }
  await warp(2000); // the 30-minute average settles on the current price: a calm market to start from

  /* ---- T1 ---- */
  T('T1');
  let factory = P.factory, helper = P.deposit;
  if (!factory) {
    factory = await deploy(Fac, [{ processor: PROCESSOR, circuitId: BigInt(LISTED.circuitId), router: ROUTER, pool: P.pool, quoteToken: QUOTE, baseToken: BASE, treasury: TREASURY, hostedKeeper: bot, twapWindow: LISTED.twapWindow, slippageBps: BigInt(LISTED.slippageBps), minBuy: P.minBuy, minSell: P.minSell }]);
    helper = await deploy(Dep, [ZERO, factory, ZERO]);
    check('LatchFactory2 and LatchDeposit deploy with today\'s source', true);
  } else bot = (await read(factory, Fac.abi, 'hostedKeeper')).toLowerCase();
  const facAdmin = await read(factory, Fac.abi, 'admin');
  await Promise.all([bot, facAdmin].map((a) => rpc('anvil_setBalance', [a, toHex(10n ** 21n)])));
  const V = (v, f, a) => read(v, Vault.abi, f, a);
  const q$ = (n) => BigInt(Math.round(n * 1e6)) * 10n ** BigInt(QD - 6);
  let price; // quote units per whole base token, from the vault
  const b$ = (n) => q$(n) * 10n ** BigInt(BD) / price; // about n dollars of the base token
  const lim = (dir) => (dir === 0 ? price * 2n : price / 2n);
  async function make(dir, o = {}) {
    const u = dir === 0 ? q$ : b$, base = o.base ?? u(10);
    await tx(owner, factory, Fac.abi, 'createVault', [dir, o.mode ?? 0, savings, base, o.perTx ?? base * 3n, o.daily ?? base * 30n, o.ref ?? price, o.limit ?? lim(dir), o.every ?? 0n, ZERO]);
    const v = (await read(factory, Fac.abi, 'vaultsOf', [owner])).at(-1);
    const fund = o.fund ?? base * 8n; if (fund) await tx(trader, dir === 0 ? QUOTE : BASE, ERC, 'transfer', [v, fund]);
    return v;
  }
  price = 10n ** BigInt(QD); // placeholder until the first vault can tell us
  const probe = await make(0, { ref: 1n, limit: 10n ** 30n, fund: 0n }); price = await V(probe, 'twapPrice');
  note(`30-minute average: ${Number(price) / 10 ** QD} ${P.quote} per ${P.base}`);
  const buy = await make(0), sell = await make(1), tokIn = [QUOTE, BASE], tokOut = [BASE, QUOTE];
  for (const [dir, v] of [[0, buy], [1, sell]]) {
    const g = await Promise.all(['tokenIn', 'tokenOut', 'pool', 'baseUnit', 'quoteUnit', 'inUnit', 'savings', 'treasury', 'keeper', 'owner', 'circuitId', 'poolFee', 'maxSlippageBps', 'minAmount'].map((f) => V(v, f)));
    const want = [tokIn[dir], tokOut[dir], P.pool, 10n ** BigInt(BD), 10n ** BigInt(QD), 10n ** BigInt(dir ? BD : QD), savings, TREASURY, bot, owner, 2n, 500, 100n, dir ? P.minSell : P.minBuy];
    const bad = want.findIndex((w, i) => String(g[i]).toLowerCase() !== String(w).toLowerCase());
    check(`${dir ? 'Take Profit' : 'Buy'} vault has the right tokens, pool, decimals, limits`, bad < 0, `field ${bad}: ${g[bad]} vs ${want[bad]}`);
  }

  /* ---- T2 ---- */
  T('T2');
  await isolated(async () => {
    for (const [dir, v] of [[0, buy], [1, sell]]) {
      const t = tokIn[dir], amt = (dir ? b$ : q$)(25) + 7n;
      await tx(trader, t, ERC, 'approve', [helper, amt]);
      const [a, b] = await Promise.all([bal(t, trader), bal(t, v)]);
      await tx(trader, helper, Dep.abi, 'deposit', [t, v, amt]);
      check(`deposit helper moves exactly the amount (${dir ? P.base : P.quote})`, a - (await bal(t, trader)) === amt && (await bal(t, v)) - b === amt);
      check('refuses the wrong token', (await why(trader, helper, Dep.abi, 'deposit', [tokOut[dir], v, 1n])) === 'WrongToken');
      check('refuses zero', (await why(trader, helper, Dep.abi, 'deposit', [t, v, 0n])) === 'ZeroAmount');
      check('refuses an address that is not a vault', (await why(trader, helper, Dep.abi, 'deposit', [t, stranger, 1n])) === 'NotALatchVault');
    }
  });

  /* ---- one trade, with every balance checked ---- */
  let gasMax = 0n;
  async function trade(dir, v) {
    const [inputs, k, amount, fee, minOut, avg] = await V(v, 'preview', [bot]);
    const reason = await why(bot, v, Vault.abi, 'tick'); if (reason !== 'OK') return { traded: false, reason, inputs, k };
    const at = () => Promise.all([bal(tokIn[dir], v), bal(tokIn[dir], TREASURY), bal(tokOut[dir], savings), bal(tokOut[dir], v), bal(tokOut[dir], bot), bal(tokIn[dir], bot), bal(tokIn[dir], ROUTER), bal(tokOut[dir], ROUTER)]);
    const a = await at(), r = await tx(bot, v, Vault.abi, 'tick'), b = await at();
    if (BigInt(r.gasUsed) > gasMax) gasMax = BigInt(r.gasUsed);
    const got = b[2] - a[2];
    const ev = r.logs.filter((l) => l.address.toLowerCase() === v.toLowerCase()).map((l) => decodeEventLog({ abi: Vault.abi, data: l.data, topics: l.topics })).find((e) => e.eventName === 'Traded').args;
    const exact = a[0] - b[0] === amount + fee && b[1] - a[1] === fee && a[3] === b[3] && a[4] === b[4] && a[5] === b[5] && a[6] === b[6] && a[7] === b[7] && ev.amountOut === got && ev.amountIn === amount && got >= minOut;
    // cost against the 30-minute average, in percent
    const fair = dir === 0 ? Number(amount) * 10 ** BD / Number(avg) : Number(amount) * Number(avg) / 10 ** BD;
    return { traded: true, exact, inputs, k, amount, fee, got, minOut, cost: (1 - Number(got) / fair) * 100 };
  }

  /* ---- T3, T4 ---- */
  for (const [t, dir, v] of [['T3', 0, buy], ['T4', 1, sell]]) {
    T(t);
    await isolated(async () => {
      const r = await trade(dir, v);
      check(`${dir ? 'sells' : 'buys'}: output only to savings, fee only to the treasury, nothing left behind`, r.traded && r.exact, JSON.stringify(r, (_, x) => (typeof x === 'bigint' ? String(x) : x)));
      check('fee is exactly 1% of the trade', r.fee === r.amount / 100n, r.fee);
      check('price within 1.05% of the 30-minute average', r.cost <= 1.06, r.cost); note(`cost against the average: ${r.cost?.toFixed(3)}%`);
      const b = await V(v, 'baseAmount'), cap = await V(v, 'perTxCap'), day = await V(v, 'dailyCap');
      await tx(owner, v, Vault.abi, 'setStrategy', [b, cap, day, price, dir ? price * 101n / 100n + 1n : price * 99n / 100n, 0n, 0]);
      check(dir ? 'refuses below the owner\'s floor' : 'refuses above the owner\'s ceiling', (await why(bot, v, Vault.abi, 'tick')) === 'ChipSaysNo');
    });
  }

  /* ---- T5: every strategy, every size of move, four market moods ---- */
  T('T5');
  const calm = await tickNow();
  for (const [mood, ticks] of [['calm', 0], ['mild', 25], ['jumpy', 47], ['very jumpy', 80]]) await isolated(async () => {
    if (ticks) await pushTo(calm + ticks); // away from the average
    for (const [dir, v] of [[0, buy], [1, sell]]) {
      const [b, cap, day] = [await V(v, 'baseAmount'), await V(v, 'perTxCap'), await V(v, 'dailyCap')];
      const avg = await V(v, 'twapPrice'); let bad = 0, seen = new Set(), moods = new Set(), depths = new Set();
      for (let m = 0; m < 4; m++) for (const [d, move] of [0, 2, 7, 12, 17, 25, 35, 45].entries()) {
        const ref = d === 0 ? (dir ? avg * 2n : avg / 2n) : dir ? avg * 100n / BigInt(100 + move) : avg * 100n / BigInt(100 - move);
        // the ceiling/floor is wide, so only the strategy and the market decide
        await tx(owner, v, Vault.abi, 'setStrategy', [b, cap, day, ref, lim(dir), 0n, m]);
        const [inputs, k, amount] = await V(v, 'preview', [bot]);
        const x = Number(inputs), want = spec((x & 0xff80) | 0x7e), safe = (x & 0x7f) === 0x7e;
        depths.add((x >> 7) & 7); moods.add((x >> 10) & 3); seen.add(amount ? k : 0);
        if (((x >> 7) & 7) !== d || ((x >> 12) & 3) !== m || (safe ? k !== want || amount !== b * BigInt(want) : amount !== 0n)) { bad++; if (bad < 3) note(`mismatch dir ${dir} mode ${m} depth ${d}: inputs 0x${x.toString(16)} k ${k} amount ${amount} want ${want}x`); }
      }
      check(`${mood}: 32 strategy/move cases match the circuit's rules (${dir ? 'sell' : 'buy'})`, bad === 0 && depths.size === 8, bad);
      note(`${dir ? 'sell' : 'buy'} saw market level ${[...moods]} and sizes ${[...seen].sort()}`);
      if (mood === 'calm') {
        check('0x, 1x, 2x and 3x all occur', [0, 1, 2, 3].every((n) => seen.has(n)));
        for (const [move, k] of [[7, 1n], [12, 2n], [25, 3n]]) await isolated(async () => { // and really trade each size (smart)
          await tx(owner, v, Vault.abi, 'setStrategy', [b, cap, day, dir ? avg * 100n / BigInt(100 + move) : avg * 100n / BigInt(100 - move), lim(dir), 0n, 2]);
          const r = await trade(dir, v); check(`a real ${k}x trade settles exactly`, r.traded && r.exact && r.amount === b * k, r.reason || r.amount);
        });
      }
    }
  });

  /* ---- T6 ---- */
  T('T6');
  for (const dir of [0, 1]) await isolated(async () => {
    const u = (dir ? b$ : q$)(10), deep = dir ? price * 100n / 125n : price * 100n / 75n; // a 25% move: the chip asks for 3x
    let v = await make(dir, { mode: 2, ref: deep, base: u, perTx: u * 2n, daily: u * 5n, fund: u * 20n });
    // Start of a UTC day, so the daily limit cannot reset halfway through the test.
    await warp(86400 - ((await now()) % 86400) + 60);
    let sum = 0n; const sizes = [];
    for (let i = 0; i < 5; i++) { const r = await trade(dir, v); if (!r.traded) { sizes.push(r.reason); break; } sum += r.amount; sizes.push(Number(r.amount * 100n / u) / 100); }
    check('per-trade limit cuts 3x to 2x; the daily limit stops trading at exactly 5x', sum === u * 5n && sizes[0] === 2 && sizes.at(-1) === 'ChipSaysNo', sizes.join(', '));
    await warp(86400); const r = await trade(dir, v); check('trades again on the next UTC day', r.traded && r.exact, r.reason);
    check('owner cannot raise the per-trade limit', (await why(owner, v, Vault.abi, 'setStrategy', [u, u * 3n, u * 5n, price, lim(dir), 0n, 0])) === 'CapRaised');
    check('owner cannot raise the daily limit', (await why(owner, v, Vault.abi, 'setStrategy', [u, u * 2n, u * 6n, price, lim(dir), 0n, 0])) === 'CapRaised');
    v = await make(dir, { every: 3600n }); const first = await trade(dir, v), again = await why(bot, v, Vault.abi, 'tick'); await warp(3601);
    check('spacing: refused inside the hour, allowed after it', first.traded && again === 'ChipSaysNo' && (await trade(dir, v)).traded, `${first.reason} ${again}`);
    const min = dir ? P.minSell : 10n ** BigInt(QD);
    check('a vault with trades below the minimum cannot be created', (await why(owner, factory, Fac.abi, 'createVault', [dir, 0, savings, min - 1n, u, u, price, lim(dir), 0n, ZERO])) === 'OverCap');
    v = await make(dir, { fund: min / 2n }); check('an underfunded vault does not trade', (await why(bot, v, Vault.abi, 'tick')) === 'ChipSaysNo');
  });

  /* ---- T7 ---- */
  T('T7');
  for (const step of [115, -115]) await isolated(async () => {
    const t0 = await tickNow(); await pushTo(t0 + step); const moved = (await tickNow()) - t0;
    const [b, s] = await Promise.all([why(bot, buy, Vault.abi, 'tick'), why(bot, sell, Vault.abi, 'tick')]);
    check(`a real trader moves the pool ${moved} ticks: Buy and Take Profit both refuse`, Math.abs(moved) > 100 && b === 'ChipSaysNo' && s === 'ChipSaysNo', `${b} ${s}`);
    await warp(2000);
    check('both trade again once the average catches up', (await trade(0, buy)).traded && (await trade(1, sell)).traded);
  });

  /* ---- T8 ---- */
  T('T8');
  const setters = (v) => [['withdraw', [QUOTE, bot, 1n]], ['setStrategy', [q$(1), q$(1), q$(1), 1n, 1n, 0n, 0]], ['setKeeper', [stranger]], ['setPaused', [true]], ['setMaxSlippage', [500n]], ['transferOwnership', [bot]], ['acceptOwnership', []]].map(([f, a]) => [v, f, a]);
  for (const from of [bot, stranger]) {
    const res = []; for (const [v, f, a] of [...setters(buy), ...setters(sell)]) res.push(await why(from, v, Vault.abi, f, a));
    check(`${from === bot ? 'agent' : 'stranger'} cannot withdraw or change anything (${res.length} attempts)`, res.every((r) => r === 'NotOwner'), res.join());
  }
  const again = { owner: stranger, processor: PROCESSOR, circuitId: 2n, router: ROUTER, pool: P.pool, twapWindow: 1800, quoteToken: QUOTE, baseToken: BASE, direction: 0, mode: 0, savings: stranger, treasury: stranger, keeper: stranger, guardian: ZERO, minAmount: 1n, baseAmount: 1n, perTxCap: 1n, dailyCap: 1n, refPrice: 1n, limitPrice: 1n, minInterval: 0n, maxSlippageBps: 500n };
  for (const [label, v] of [['a live vault', buy], ['the vault template', await read(factory, Fac.abi, 'implementation')]]) check(`nobody can take over ${label} by initialising it again`, (await why(stranger, v, Vault.abi, 'initialize', [again])) === 'AlreadyInitialized');
  check('a stranger cannot trade', (await why(stranger, buy, Vault.abi, 'tick')) === 'NotKeeper');
  await isolated(async () => {
    await tx(facAdmin, factory, Fac.abi, 'setRevoked', [bot, true]); check('a revoked agent cannot trade', (await why(bot, buy, Vault.abi, 'tick')) === 'NotKeeper');
    check('the owner can still withdraw then', (await why(owner, buy, Vault.abi, 'withdraw', [QUOTE, owner, MAX])) === 'OK');
  });

  /* ---- T9 ---- */
  T('T9');
  await isolated(async () => {
    await tx(trader, BASE, ERC, 'transfer', [buy, b$(3)]); await tx(trader, QUOTE, ERC, 'transfer', [sell, q$(3)]);
    for (const v of [buy, sell]) {
      await tx(owner, v, Vault.abi, 'setPaused', [true]); const paused = await why(bot, v, Vault.abi, 'tick');
      for (const t of [QUOTE, BASE]) { const h = await bal(t, v), o = await bal(t, owner); await tx(owner, v, Vault.abi, 'withdraw', [t, owner, MAX]); check(`paused vault: agent refused, owner takes out all of it`, paused === 'ChipSaysNo' && h > 0n && (await bal(t, v)) === 0n && (await bal(t, owner)) - o === h, paused); }
    }
  });

  /* ---- T10: the issuer upgrades the token into something hostile ---- */
  T('T10');
  for (const [dir, v] of [[0, buy], [1, sell]]) for (const side of ['paid in', 'received']) for (const [label, args] of [['a 5% fee', [500n, 0n, 0n]], ['a 0.1% fee', [10n, 0n, 0n]], ['receivers short by 1 unit', [0n, 1n, 0n]], ['senders charged 1 unit more', [0n, 0n, 1n]]]) await isolated(async () => {
    const t = side === 'paid in' ? tokIn[dir] : tokOut[dir];
    const holders = [v, P.pool, savings, TREASURY, owner, ROUTER], b = await Promise.all(holders.map((h) => bal(t, h)));
    await rpc('anvil_setCode', [t, Hostile.runtime]);
    for (const [i, h] of holders.entries()) await tx(admin, t, Hostile.abi, 'set', [h, b[i]]);
    await tx(admin, t, Hostile.abi, 'behave', args);
    const [, , amount, fee, minOut] = await V(v, 'preview', [bot]);
    const a = await Promise.all([bal(tokIn[dir], v), bal(tokOut[dir], savings)]);
    const rc = await raw(bot, v, encodeFunctionData({ abi: Vault.abi, functionName: 'tick' }));
    const z = await Promise.all([bal(tokIn[dir], v), bal(tokOut[dir], savings)]);
    const refused = rc.status !== '0x1', safe = refused ? z[0] === a[0] && z[1] === a[1] : a[0] - z[0] === amount + fee && z[1] - a[1] >= minOut;
    check(`${dir ? 'sell' : 'buy'}, token ${side} has ${label}: ${refused ? 'refused, nothing lost' : 'traded inside the slippage limit'}`, safe && (refused || !(label === 'a 5% fee' || side === 'paid in')), `status ${rc.status}`);
    check('  owner can still withdraw', (await why(owner, v, Vault.abi, 'withdraw', [tokIn[dir], owner, MAX])) === 'OK');
  });

  /* ---- T11 ---- */
  T('T11');
  const freezeFn = {}; for (const t of [QUOTE, BASE]) for (const f of ['denyList', 'isBlacklisted', 'isFrozen', 'isBlocked']) if (!freezeFn[t] && await read(t, ERC, f, [stranger]).then(() => true, () => false)) freezeFn[t] = f;
  const sym = { [QUOTE]: P.quote, [BASE]: P.base };
  // Issuers differ: most refuse a transfer TO a frozen address, but USDT0 only blocks the sender (TetherToken.sol). Ask the real token.
  const blocksReceiver = {}; for (const t of Object.keys(freezeFn)) await isolated(async () => {
    if (!(await turnOn(t, freezeFn[t], [stranger]))) return check(`${sym[t]} freeze could be simulated`, false);
    blocksReceiver[t] = (await why(trader, t, ERC, 'transfer', [stranger, 1n])) !== 'OK'; note(`${sym[t]} ${blocksReceiver[t] ? 'refuses' : 'allows'} transfers to a frozen address`);
  });
  for (const [dir, v] of [[0, buy], [1, sell]]) {
    for (const [label, t, x, stuck] of [['the vault', tokIn[dir], v, true], ['the treasury', tokIn[dir], TREASURY, false], ['savings', tokOut[dir], savings, false], ['the pool', tokIn[dir], P.pool, false]]) {
      if (!freezeFn[t]) { note(`${sym[t]} has no freeze to test (${label})`); continue; }
      await isolated(async () => {
        if (!(await turnOn(t, freezeFn[t], [x]))) return check(`${sym[t]} freeze of ${label} could be simulated`, false);
        if (!stuck && !blocksReceiver[t]) { const r = await trade(dir, v); return check(`${dir ? 'sell' : 'buy'}, ${sym[t]} issuer freezes ${label}: it can still receive, so the trade settles exactly, owner can withdraw`, r.traded && r.exact && (await why(owner, v, Vault.abi, 'withdraw', [tokIn[dir], owner, MAX])) === 'OK', r.reason); }
        const before = await bal(tokIn[dir], v), r = await raw(bot, v, encodeFunctionData({ abi: Vault.abi, functionName: 'tick' })), w = await why(owner, v, Vault.abi, 'withdraw', [tokIn[dir], owner, MAX]);
        check(`${dir ? 'sell' : 'buy'}, ${sym[t]} issuer freezes ${label}: trade refused, nothing moves, owner ${stuck ? 'CANNOT withdraw (money is stuck)' : 'can withdraw'}`, r.status !== '0x1' && (await bal(tokIn[dir], v)) === before && (w === 'OK') === !stuck, `${r.status} ${w}`);
      });
    }
    for (const t of [tokIn[dir], tokOut[dir]]) if (await read(t, ERC, 'paused').then(() => true, () => false)) await isolated(async () => {
      if (!(await turnOn(t, 'paused', []))) return check(`${sym[t]} pause could be simulated`, false);
      const r = await raw(bot, v, encodeFunctionData({ abi: Vault.abi, functionName: 'tick' })), w = await why(owner, v, Vault.abi, 'withdraw', [tokIn[dir], owner, MAX]);
      check(`${dir ? 'sell' : 'buy'}, ${sym[t]} paused: trade refused, owner ${t === tokIn[dir] ? 'CANNOT withdraw until unpaused' : 'can withdraw'}`, r.status !== '0x1' && (w === 'OK') === (t !== tokIn[dir]), `${r.status} ${w}`);
    }); else note(`${sym[t]} has no pause to test`);
  }

  /* ---- T12: a real, new, empty pool ---- */
  T('T12');
  await isolated(async () => {
    let fee; for (const f of [10000, 3000, 100]) if ((await read(UNI, UF, 'getPool', [QUOTE, BASE, f])) === ZERO) { fee = f; break; }
    if (!fee) return check('a free fee level exists for an empty pool', false);
    await tx(admin, UNI, UF, 'createPool', [QUOTE, BASE, fee]); const pool = await read(UNI, UF, 'getPool', [QUOTE, BASE, fee]);
    await tx(admin, pool, PL, 'initialize', [(await read(P.pool, PL, 'slot0'))[0]]);
    const f2 = await deploy(Fac, [{ processor: PROCESSOR, circuitId: 2n, router: ROUTER, pool, quoteToken: QUOTE, baseToken: BASE, treasury: TREASURY, hostedKeeper: bot, twapWindow: 1800, slippageBps: 100n, minBuy: 10n ** BigInt(QD), minSell: P.minSell }]);
    for (const dir of [0, 1]) {
      const u = (dir ? b$ : q$)(10); await tx(owner, f2, Fac.abi, 'createVault', [dir, 0, savings, u, u, u, price, lim(dir), 0n, ZERO]);
      const v = (await read(f2, Fac.abi, 'vaultsOf', [owner])).at(-1); await tx(trader, tokIn[dir], ERC, 'transfer', [v, u * 2n]);
      await isolated(async () => {
        if (dir === 0) { const r = await why(bot, v, Vault.abi, 'tick'); check('a pool under 30 minutes old: refused (no average yet)', r !== 'OK', r); }
        await warp(2000); const r = await raw(bot, v, encodeFunctionData({ abi: Vault.abi, functionName: 'tick' }));
        check(`an empty pool: ${dir ? 'sell' : 'buy'} refused, nothing moves, owner can withdraw`, r.status !== '0x1' && (await bal(tokIn[dir], v)) === u * 2n && (await why(owner, v, Vault.abi, 'withdraw', [tokIn[dir], owner, MAX])) === 'OK');
      });
    }
  });

  /* ---- T13 ---- */
  T('T13');
  for (const dir of [0, 1]) for (const size of [100, 1000, 5000, 20000]) await isolated(async () => {
    const u = (dir ? b$ : q$)(size), v = await make(dir, { base: u, perTx: u, daily: u, fund: u * 102n / 100n }), r = await trade(dir, v);
    check(`$${size} ${dir ? 'sell' : 'buy'}: ${r.traded ? `filled, ${r.cost.toFixed(2)}% from the average` : 'refused by the slippage limit'}`, r.traded ? r.exact && r.cost <= 1.06 : r.reason !== 'OK', r.reason);
  });

  /* ---- T15: the shipped agent, on the real pool ---- */
  if (P.listed) {
    T('T15');
    const pairs = [{ ...P.listed, factory, depositor: helper }], env = { PAIRS_KEEPER_PRIVATE_KEY: BOT_KEY, RPC_URL: 'http://127.0.0.1:' + port, CHAIN_ID: '196' };
    const at = (x) => ({ [P.listed.base.asset]: [0.9995, 1, 1.0005].map((m, i) => ({ venue: 'T' + i, ok: true, price: x * m })) }), mid = Number(await V(buy, 'twapPrice')) / 10 ** QD;
    const run = (send, prices) => runPairs(env, { pairs, send, wait: true, prices, offset: 1 });
    const off = await run(true, at(mid * 1.05));
    check('exchanges 5% away from the pool: the agent sends nothing', off.pairs[0].action === 'hold' && off.vaults.every((v) => !v.tx), JSON.stringify(off));
    await isolated(async () => {
      const [q0, b0] = await Promise.all([bal(QUOTE, savings), bal(BASE, savings)]), r = await run(true, at(mid)), of = (v) => r.vaults.find((x) => x.vault.toLowerCase() === v.toLowerCase());
      const [q1, b1] = await Promise.all([bal(QUOTE, savings), bal(BASE, savings)]);
      check('the agent buys and sells, and both outputs reach the savings wallet', of(buy)?.action === 'bought' && of(sell)?.action === 'sold' && q1 > q0 && b1 > b0, JSON.stringify(r));
    });
  }

  T('ALL'); check('no trade needed more gas than the agent allows (2.5M)', gasMax > 0n && gasMax < 2_500_000n, gasMax); note(`most gas used by a trade: ${gasMax}`);
} catch (e) { fails++; console.log(`FAIL ${current} the test stopped: ${e.shortMessage || e.stack}`); } finally { anvil.kill('SIGINT'); }
await new Promise((ok) => (anvil.exitCode !== null ? ok() : (anvil.on('exit', ok), setTimeout(ok, 5000)))); // lets anvil save the downloaded chain state, so the next run at this block is fast
console.log(`== ${pairName}: ${passes} passed, ${fails} failed, ${((Date.now() - started) / 1000).toFixed(0)} s`);
process.exit(fails ? 1 : 0);
