// Multi-asset test (branch multi-asset): does today's LatchVault + LatchFactory2 work unchanged for assets other than OKB?
// Each case deploys a fresh token with that asset's decimals, a USDT0 pool on the OFFICIAL Uniswap V3 code at a
// realistic price, and a factory pinned to that pair, then checks a Smart buy on a dip, a Take Profit sale, and that
// the ceiling and the floor still refuse. Every asset runs in both pool token orders (token0 / token1), because the
// vault's price maths depends on it. Circuit #2 is the real netlist, run by the same processor stand-in as audit/v2.
// No real money, no internet.
//   needs: anvil on PATH (or ANVIL=...), and `npm i` in audit/swap.
//   run:   node audit/multi/assets.test.mjs
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..');
const swapDir = path.join(root, 'audit', 'swap');
const require = createRequire(path.join(swapDir, 'x.js'));
const solc = require('solc');
const viem = await import(path.join(swapDir, 'node_modules/viem/_esm/index.js'));
const { createPublicClient, createWalletClient, http, decodeErrorResult, decodeEventLog } = viem;
const { privateKeyToAccount } = await import(path.join(swapDir, 'node_modules/viem/_esm/accounts/index.js'));
const uni = (p) => require(path.join(swapDir, 'node_modules/@uniswap', p));

/* ---------------- compile the contracts exactly as they are on main ---------------- */
const src = (f) => fs.readFileSync(f, 'utf8');
const C = (f) => src(path.join(root, 'contracts', f));
const out = JSON.parse(solc.compile(JSON.stringify({
  language: 'Solidity',
  sources: {
    'LatchVault.sol': { content: C('LatchVault.sol') }, 'UniMath.sol': { content: C('UniMath.sol') },
    'LatchFactory2.sol': { content: C('LatchFactory2.sol') }, 'Helpers.sol': { content: src(path.join(swapDir, 'Helpers.sol')) }
  },
  settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'cancun', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } }
}), { import: (p) => ({ contents: C(path.basename(p)) }) }));
for (const e of out.errors || []) if (e.severity === 'error') { console.error(e.formattedMessage); process.exit(1); }
const art = (f, c) => ({ abi: out.contracts[f][c].abi, bytecode: '0x' + out.contracts[f][c].evm.bytecode.object });
const Vault = art('LatchVault.sol', 'LatchVault'), Fac = art('LatchFactory2.sol', 'LatchFactory2');
const ERC = art('Helpers.sol', 'TestERC20'), Proc = art('Helpers.sol', 'NetlistProcessor'), Driver = art('Helpers.sol', 'PoolDriver');
const Factory = uni('v3-core/artifacts/contracts/UniswapV3Factory.sol/UniswapV3Factory.json');
const Pool = uni('v3-core/artifacts/contracts/UniswapV3Pool.sol/UniswapV3Pool.json');
const Router = uni('swap-router-contracts/artifacts/contracts/SwapRouter02.sol/SwapRouter02.json');
const circuit2 = JSON.parse(src(path.join(root, 'circuits/circuit2.json')));

/* ---------------- chain ---------------- */
const PORT = 8671, RPC = `http://127.0.0.1:${PORT}`;
const anvil = spawn(process.env.ANVIL || 'anvil', ['--port', String(PORT), '--chain-id', '196', '--silent', '--code-size-limit', '100000']);
await new Promise((r) => setTimeout(r, 1500));
const KEYS = [
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80',
  '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d',
  '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a',
  '0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a'
];
const [admin, bot, user, treasury] = KEYS.map((k) => privateKeyToAccount(k));
const chain = { id: 196, name: 'anvil', nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };
const pub = createPublicClient({ chain, transport: http(RPC) });
const W = (a) => createWalletClient({ account: a, chain, transport: http(RPC) });
const aw = W(admin), bw = W(bot), uw = W(user);
const rpc = (method, params = []) => pub.request({ method, params });
const wait = async (s) => { await rpc('evm_increaseTime', [s]); await rpc('evm_mine'); };
async function deploy(a, args = []) {
  const r = await pub.waitForTransactionReceipt({ hash: await aw.deployContract({ abi: a.abi, bytecode: a.bytecode, args }) });
  if (r.status !== 'success') throw new Error('deploy failed'); return r.contractAddress;
}
async function tx(w, address, abi, functionName, args = []) {
  const r = await pub.waitForTransactionReceipt({ hash: await w.writeContract({ address, abi, functionName, args, gas: 15_000_000n }) });
  if (r.status !== 'success') throw new Error(functionName + ' reverted'); return r;
}
const read = (address, abi, functionName, args = []) => pub.readContract({ address, abi, functionName, args });
const ALL = [...Vault.abi, ...Fac.abi, ...Router.abi];
let lastArgs = null;
async function why(w, address, abi, functionName, args = []) {
  lastArgs = null;
  try { await pub.simulateContract({ account: w.account, address, abi, functionName, args }); return 'OK'; } catch (e) {
    if (e?.cause?.data?.errorName) { lastArgs = e.cause.data.args || null; return e.cause.data.errorName; }
    const data = e?.cause?.raw || e?.cause?.cause?.data || e?.data;
    if (typeof data === 'string' && data.startsWith('0x')) { try { const d = decodeErrorResult({ abi: ALL, data }); lastArgs = d.args || null; return d.errorName; } catch { /* */ } }
    return (e.shortMessage || e.message).split('\n')[0];
  }
}
// the chip said no, and the fact with this bit was off in the inputs it was asked about
const chipNo = async (v, bit) => { const n = await why(bw, v, Vault.abi, 'tick'); const x = lastArgs ? Number(lastArgs[0]) : -1; return { ok: n === 'ChipSaysNo' && x >= 0 && (x & bit) === 0, got: `${n} inputs=0x${x.toString(16)}` }; };
const traded = (r) => { for (const l of r.logs) { try { const e = decodeEventLog({ abi: Vault.abi, data: l.data, topics: l.topics }); if (e.eventName === 'Traded') return e.args; } catch { /* */ } } return null; };
let failures = 0, passes = 0;
const check = (name, cond, detail) => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : '  → ' + String(detail))); if (cond) passes++; else failures++; };
const near = (a, b, pct) => Math.abs(a - b) <= Math.abs(b) * pct / 100;

/* ---------------- shared pieces: Uniswap, router, the chip ---------------- */
const U = 10n ** 6n, Z = '0x0000000000000000000000000000000000000000';
const SAV = '0x00000000000000000000000000000000cafe0001';
const ASSETS = [ // realistic prices; decimals as the X Layer tokens have (BTC-style 8, SOL-style 9) plus OKB as the control
  { name: 'BTC', dec: 8, price: 76000 },
  { name: 'ETH', dec: 18, price: 2400 },
  { name: 'SOL', dec: 9, price: 140 },
  { name: 'OKB', dec: 18, price: 85 }
];

try {
  const uf = await deploy({ abi: Factory.abi, bytecode: Factory.bytecode });
  const weth = await deploy(ERC, ['WOKB-native', 18]); // the router's wrapped-native slot; unused here
  const router = await deploy({ abi: Router.abi, bytecode: Router.bytecode }, [admin.address, uf, admin.address, weth]);
  const driver = await deploy(Driver);
  const proc = await deploy(Proc);
  await tx(aw, proc, Proc.abi, 'tape', [2n, circuit2.netlist, 16, 3]);

  for (const a of ASSETS) {
    for (const baseFirst of [true, false]) {
      const label = `${a.name} (${a.dec} decimals, ${baseFirst ? 'token0' : 'token1'} in the pool)`;
      // deploy a fresh USDT0 and asset until the pool order is the one this case wants
      let usdt, base;
      for (let i = 0; i < 20; i++) {
        usdt = await deploy(ERC, ['USDT0', 6]); base = await deploy(ERC, [a.name, a.dec]);
        if ((BigInt(base) < BigInt(usdt)) === baseFirst) break;
      }
      if ((BigInt(base) < BigInt(usdt)) !== baseFirst) { check(`${label}: set up the token order`, false, 'could not get the order'); continue; }
      for (const t of [usdt, base]) for (const w of [admin, user]) {
        await tx(aw, t, ERC.abi, 'mint', [w.address, 10n ** 34n]);
        await tx(W(w), t, ERC.abi, 'approve', [driver, 2n ** 256n - 1n]);
      }
      await tx(aw, uf, Factory.abi, 'createPool', [usdt, base, 500]);
      const pool = await read(uf, Factory.abi, 'getPool', [usdt, base, 500]);
      // raw price = token1 per token0 in smallest units; the asset costs `price` USDT0
      const raw = baseFirst ? a.price * 1e6 / 10 ** a.dec : 10 ** a.dec / (a.price * 1e6);
      await tx(aw, pool, Pool.abi, 'initialize', [BigInt(Math.floor(Math.sqrt(raw) * 2 ** 48)) * 2n ** 48n]);
      await tx(aw, pool, Pool.abi, 'increaseObservationCardinalityNext', [300]);
      await tx(aw, driver, Driver.abi, 'addLiquidity', [pool, -887270, 887270, 10n ** 18n]);
      await wait(2000); // build a 30-minute price history

      const unit = 10n ** BigInt(a.dec);
      const P = BigInt(Math.round(a.price * 1e6)); // the price in USDT0 units
      const usdWorth = (usd) => BigInt(Math.round(usd / a.price * 10 ** a.dec)); // asset units worth `usd` USDT0
      const fac = await deploy(Fac, [{
        processor: proc, circuitId: 2n, router, pool, quoteToken: usdt, baseToken: base, treasury: treasury.address,
        hostedKeeper: bot.address, twapWindow: 1800, slippageBps: 100n, minBuy: 1n * U, minSell: usdWorth(1)
      }]);
      const create = async (c) => {
        await tx(uw, fac, Fac.abi, 'createVault', [c.direction, c.mode, SAV, c.base, c.perTx, c.daily, c.ref, c.limit, 0n, Z]);
        const list = await read(fac, Fac.abi, 'vaultsOf', [user.address]); return list[list.length - 1];
      };
      const bal = (t, w) => read(t, ERC.abi, 'balanceOf', [w]);

      /* the vault reads the right price */
      // reference 30% above the price: OKB-style asset ~23% under it, well inside the 20–30% band (exactly 20% is the 2x/3x boundary)
      const buy = await create({ direction: 0, mode: 2, base: 2n * U, perTx: 6n * U, daily: 12n * U, ref: P * 130n / 100n, limit: P * 135n / 100n });
      const avg = Number(await read(buy, Vault.abi, 'twapPrice')) / 1e6;
      check(`${label}: the vault's 30-minute average reads the real price (${a.price})`, near(avg, a.price, 0.2), avg);

      /* Smart buy, 20% under the reference: the chip says 3x */
      await tx(uw, usdt, ERC.abi, 'transfer', [buy, 30n * U]);
      let p = await read(buy, Vault.abi, 'preview', [bot.address]);
      check(`${label}: Smart buy ~23% under the reference, chip picks 3x (6 USDT0)`, p[1] === 3 && p[2] === 6n * U, `k=${p[1]} amount=${p[2]} in=0x${p[0].toString(16)}`);
      const b0 = await bal(base, SAV);
      let ev = traded(await tx(bw, buy, Vault.abi, 'tick'));
      const got = Number((await bal(base, SAV)) - b0) / 10 ** a.dec;
      check(`${label}: the ${a.name} bought (≈${(6 / a.price).toPrecision(4)}) lands in the owner's wallet`, ev && ev.multiplier === 3 && near(got, 6 / a.price, 1), `got ${got}`);
      check(`${label}: 1% fee in USDT0 to the treasury`, (await bal(usdt, treasury.address)) === 60_000n, await bal(usdt, treasury.address));

      /* Take Profit, Steady: sells about 2 USDT0 worth, USDT0 to the owner */
      const sellBase = usdWorth(2);
      const tp = await create({ direction: 1, mode: 0, base: sellBase, perTx: sellBase, daily: sellBase * 4n, ref: P * 90n / 100n, limit: P * 95n / 100n });
      await tx(uw, base, ERC.abi, 'transfer', [tp, sellBase * 3n]);
      p = await read(tp, Vault.abi, 'preview', [bot.address]);
      check(`${label}: Take Profit above the floor, chip says sell 1x`, p[1] === 1 && p[2] === sellBase, `k=${p[1]} amount=${p[2]} in=0x${p[0].toString(16)}`);
      const u0 = await bal(usdt, SAV);
      ev = traded(await tx(bw, tp, Vault.abi, 'tick'));
      const gotUsd = Number((await bal(usdt, SAV)) - u0) / 1e6;
      check(`${label}: about 2 USDT0 lands in the owner's wallet`, ev && ev.direction === 1 && near(gotUsd, 2, 1), `got ${gotUsd}`);
      check(`${label}: Take Profit fee is 1% of the ${a.name} sold`, (await bal(base, treasury.address)) === sellBase / 100n, await bal(base, treasury.address));
      const vol = Number(await read(tp, Vault.abi, 'volumeQuote')) / 1e6;
      check(`${label}: volume for the fee ladder counted in USDT0 (≈2)`, near(vol, 2, 1.5), vol);

      /* the owner's limits still hold */
      const high = await create({ direction: 0, mode: 0, base: 2n * U, perTx: 2n * U, daily: 4n * U, ref: P, limit: P * 90n / 100n });
      await tx(uw, usdt, ERC.abi, 'transfer', [high, 5n * U]);
      let cn = await chipNo(high, 8);
      check(`${label}: price above the buyer's ceiling, the chip says no (bit 3)`, cn.ok, cn.got);
      await tx(uw, tp, Vault.abi, 'setStrategy', [sellBase, sellBase, sellBase * 4n, P * 90n / 100n, P * 105n / 100n, 0n, 0]);
      cn = await chipNo(tp, 8);
      check(`${label}: price under the seller's floor, the chip says no (bit 3)`, cn.ok, cn.got);
    }
  }
} catch (e) {
  console.error(e); failures++;
} finally {
  anvil.kill();
}
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
