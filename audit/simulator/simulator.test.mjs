// Proves the "What if" simulator (web/simulate.js) decides exactly like the real vault. The real LatchVault bytecode, with the
// real circuit #2 netlist, lives through stretches of real OKB prices on throwaway local chains, one block per hour, and every
// trade it makes (time, size, multiplier, fee, output) is compared with the simulator's. No real money, no internet.
//   needs: anvil on PATH (or ANVIL=...), and `npm i` in audit/swap (solc, viem).   run: node audit/simulator/simulator.test.mjs
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..'), swap = path.join(root, 'audit/swap');
const require = createRequire(path.join(swap, 'x.js')), solc = require('solc'), { build } = createRequire(path.join(root, 'x.js'))('esbuild');
const viem = await import(path.join(swap, 'node_modules/viem/_esm/index.js')), { privateKeyToAccount } = await import(path.join(swap, 'node_modules/viem/_esm/accounts/index.js'));
const bundle = async (f) => import('data:text/javascript;base64,' + Buffer.from((await build({ entryPoints: [path.join(root, f)], bundle: true, format: 'esm', write: false })).outputFiles[0].text).toString('base64'));
const { simulate } = await bundle('web/simulate.js'), { unpack, HOUR, priceAt } = await bundle('web/prices.js');
const data = unpack(JSON.parse(fs.readFileSync(path.join(root, 'web/prices.json'), 'utf8')));

const text = (f) => fs.readFileSync(f, 'utf8'), C = (f) => ({ content: text(path.join(root, 'contracts', f)) });
const out = JSON.parse(solc.compile(JSON.stringify({
  language: 'Solidity',
  sources: { 'LatchVault.sol': C('LatchVault.sol'), 'UniMath.sol': C('UniMath.sol'), 'Helpers.sol': { content: text(path.join(swap, 'Helpers.sol')) }, 'Replay.sol': { content: text(path.join(root, 'audit/simulator/Replay.sol')) } },
  settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'cancun', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } }
})));
for (const e of out.errors || []) if (e.severity === 'error') { console.error(e.formattedMessage); process.exit(1); }
const art = (f, c) => ({ abi: out.contracts[f][c].abi, bytecode: '0x' + out.contracts[f][c].evm.bytecode.object });
const Vault = art('LatchVault.sol', 'LatchVault'), ERC = art('Helpers.sol', 'TestERC20'), Proc = art('Helpers.sol', 'NetlistProcessor'), Replay = art('Replay.sol', 'Replay');
const circuit = JSON.parse(text(path.join(root, 'circuits/circuit2.json')));
const me = privateKeyToAccount('0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'), Z = viem.zeroAddress;
const nodes = []; process.on('exit', () => nodes.forEach((n) => n.kill())); // also when a check throws
let bad = 0; const ok = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '  → ' + x}`); if (!c) bad++; };

/** The same vaults in every stretch: all strategies both ways, plus the awkward cases (caps, fee tiers, tight limits, running dry). */
function vaultsAt(p) {
  const H = HOUR, D = 24 * H, W = 7 * D, r = (n) => Math.round(n * 100) / 100, list = [];
  for (const mode of [0, 1, 2, 3]) {
    const m = mode < 2 ? 1 : 3;
    list.push({ name: `buy, strategy ${mode}, daily`, dir: 0, mode, deposit: 900, base: 10, perTx: 10 * m, daily: 10 * m, ref: r(p), limit: r(p * 1.2), every: D });
    list.push({ name: `take profit, strategy ${mode}, daily`, dir: 1, mode, deposit: 12, base: 0.1, perTx: 0.1 * m, daily: 0.1 * m, ref: r(p), limit: r(p), every: D });
  }
  return [...list,
    { name: 'buy hourly through every fee tier', dir: 0, mode: 2, deposit: 60_000, base: 60, perTx: 150, daily: 700, ref: r(p * 1.1), limit: r(p * 2), every: H },
    { name: 'take profit hourly through the fee tiers', dir: 1, mode: 0, deposit: 400, base: 1.5, perTx: 1.5, daily: 7, ref: r(p * 0.8), limit: r(p * 0.5), every: H },
    { name: 'buy with a ceiling near the price', dir: 0, mode: 0, deposit: 900, base: 7, perTx: 7, daily: 20, ref: r(p), limit: r(p), every: 6 * H },
    { name: 'buy until the money runs out', dir: 0, mode: 2, deposit: 95, base: 9, perTx: 27, daily: 27, ref: r(p * 1.3), limit: r(p * 1.5), every: D },
    { name: 'buy weekly, high reference', dir: 0, mode: 3, deposit: 500, base: 13, perTx: 30, daily: 30, ref: r(p * 1.4), limit: r(p * 1.5), every: W }];
}

async function replay(name, from, hours, port) {
  const i0 = Math.round((from - data.start) / HOUR), p0 = priceAt(data.spot[i0]), list = vaultsAt(p0);
  const node = spawn(process.env.ANVIL || 'anvil', ['--port', port, '--chain-id', '196', '--silent', '--timestamp', String(from / 1000 - 5000), '--gas-limit', '1000000000', '--code-size-limit', '100000', '--no-request-size-limit']);
  nodes.push(node); node.on('exit', (code) => { if (code) { console.error(`the local chain for ${name} stopped: is port ${port} in use?`); process.exit(1); } });
  try {
    const chain = { id: 196, name: 'local', nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: { default: { http: [`http://127.0.0.1:${port}`] } } }, transport = viem.http(undefined, { timeout: 60_000 });
    const pub = viem.createPublicClient({ chain, transport, pollingInterval: 20, cacheTime: 0 }), w = viem.createWalletClient({ account: me, chain, transport });
    for (let i = 0; ; i++) { try { await pub.getChainId(); break; } catch (e) { if (i > 60) throw e; await new Promise((r) => setTimeout(r, 100)); } }
    const done = async (hash) => { const r = await pub.waitForTransactionReceipt({ hash }); if (r.status !== 'success') throw new Error('setup failed'); return r; };
    const deploy = async (a, args = []) => (await done(await w.deployContract({ ...a, args }))).contractAddress;
    const send = async (address, abi, functionName, args) => done(await w.writeContract({ address, abi, functionName, args }));
    // the live pool has the dollar token first; make tokens until these two are in the same order
    const wokb = await deploy(ERC, ['WOKB', 18]); let usdt; do usdt = await deploy(ERC, ['USDT0', 6]); while (BigInt(usdt) > BigInt(wokb));
    const proc = await deploy(Proc); await send(proc, Proc.abi, 'tape', [2n, circuit.netlist, 16, 3]);
    const market = await deploy(Replay, [usdt, wokb]), impl = await deploy(Vault), made = [];
    for (const v of list) {
      const { result: address } = await pub.simulateContract({ account: me, address: market, abi: Replay.abi, functionName: 'clone', args: [impl] });
      await send(market, Replay.abi, 'clone', [impl]);
      const u = (x) => viem.parseUnits(String(+x.toFixed(6)), v.dir === 0 ? 6 : 18), d = (x) => viem.parseUnits(String(x), 6);
      await send(address, Vault.abi, 'initialize', [{
        owner: me.address, processor: proc, circuitId: 2n, router: market, pool: market, twapWindow: 1800, quoteToken: usdt, baseToken: wokb, direction: v.dir, mode: v.mode,
        savings: '0x00000000000000000000000000000000cafe0001', treasury: '0x00000000000000000000000000000000cafe0002', keeper: market, guardian: Z, minAmount: v.dir === 0 ? 1_000_000n : 10n ** 16n,
        baseAmount: u(v.base), perTxCap: u(v.perTx), dailyCap: u(v.daily), refPrice: d(v.ref), limitPrice: d(v.limit), minInterval: BigInt(v.every / 1000), maxSlippageBps: 100n
      }]);
      await send(v.dir === 0 ? usdt : wokb, ERC.abi, 'mint', [address, u(v.deposit)]);
      made.push(address.toLowerCase());
    }
    // one block per hour, strictly in order (a batched request is run in parallel, so these go one at a time)
    const nonce0 = await pub.getTransactionCount({ address: me.address }), block0 = await pub.getBlockNumber();
    await pub.request({ method: 'evm_setAutomine', params: [false] });
    for (let j = 0; j < hours; j++) {
      const call = viem.encodeFunctionData({ abi: Replay.abi, functionName: 'step', args: [data.avg[i0 + j], data.spot[i0 + j]] });
      await pub.request({ method: 'eth_sendTransaction', params: [{ from: me.address, to: market, gas: '0x1dcd6500', nonce: '0x' + (nonce0 + j).toString(16), data: call }] });
      await pub.request({ method: 'evm_mine', params: [(from + j * HOUR) / 1000] });
    }
    const event = Vault.abi.find((x) => x.type === 'event' && x.name === 'Traded'), logs = await pub.getLogs({ event, fromBlock: block0, toBlock: 'latest' });
    if (await pub.getBlockNumber() !== block0 + BigInt(hours)) throw new Error('some hours are missing');
    let total = 0;
    list.forEach((v, n) => {
      const real = logs.filter((l) => l.address.toLowerCase() === made[n]), sim = simulate({ ...v, from, to: from + (hours - 1) * HOUR }, data).trades; total += real.length;
      const inU = v.dir === 0 ? 1e6 : 1e18, outU = v.dir === 0 ? 1e18 : 1e6, near = (a, b, tol = 2e-6) => Math.abs(a - b) <= Math.abs(b) * tol + 2 / Math.min(inU, outU);
      const off = real.findIndex((l, i) => {
        const s = sim[i], a = l.args; if (!s) return true;
        const fee = Number(a.fee) / inU * (v.dir === 0 ? 1 : s.price);
        return s.t !== from + (Number(l.blockNumber - block0) - 1) * HOUR || s.k !== a.multiplier || !near(s.amount, Number(a.amountIn) / inU) || !near(s.got, Number(a.amountOut) / outU) || !near(s.fee, fee);
      });
      const first = off < 0 ? null : { real: real[off] && { hour: Number(real[off].blockNumber - block0) - 1, ...real[off].args }, sim: sim[off] };
      ok(`${name}: ${v.name}: ${real.length} trades`, real.length === sim.length && off < 0, `contract ${real.length}, simulator ${sim.length}, first difference ${off}: ${JSON.stringify(first, (k, x) => (typeof x === 'bigint' ? String(x) : x))}`);
    });
    return total;
  } finally { node.kill(); }
}
const D = (y, m, d) => Date.UTC(y, m - 1, d), H = 24 * 75;
const totals = await Promise.all([
  replay('spring 2024', D(2024, 3, 1), H, '8701'), replay('the August 2025 jump', D(2025, 8, 1), H, '8702'),
  replay('autumn 2025', D(2025, 10, 5), H, '8703'), replay('late 2026', D(2026, 10, 10), H, '8704')]);
const n = totals.reduce((a, b) => a + b, 0);
ok(`the real contract traded often enough to mean something (${n} trades)`, n > 1500, n);
console.log(bad ? `\n${bad} FAILED` : `\nEvery one of the contract's ${n} trades matches the simulator.`); process.exit(bad ? 1 : 0);
