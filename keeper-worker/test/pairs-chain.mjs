// Shared by test/pairs.mjs and web/e2e-pairs.mjs: puts every pair of deployments/pairs.json on a throwaway local chain,
// with the real LatchFactory2 / LatchVault / LatchDeposit contracts, official Uniswap V3 bytecode and mock tokens that
// have each real token's decimals.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const solc = require('solc');
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
function compile(files) {
  const out = JSON.parse(solc.compile(JSON.stringify({ language: 'Solidity', sources: Object.fromEntries(files.map((f) => [path.basename(f), { content: read(f) }])),
    settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'cancun', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } } }),
  { import: (p) => ({ contents: read('contracts/' + path.basename(p)) }) }));
  for (const e of out.errors || []) if (e.severity === 'error') throw new Error(e.formattedMessage);
  return (file, name) => ({ abi: out.contracts[file][name].abi, bytecode: '0x' + out.contracts[file][name].evm.bytecode.object });
}
const v2 = compile(['contracts/LatchVault.sol', 'contracts/LatchFactory2.sol', 'contracts/LatchDeposit.sol']), helpers = compile(['audit/swap/Helpers.sol']);
export const Vault = v2('LatchVault.sol', 'LatchVault'), Fac = v2('LatchFactory2.sol', 'LatchFactory2'), Dep = v2('LatchDeposit.sol', 'LatchDeposit');
export const ERC = helpers('Helpers.sol', 'TestERC20'), Proc = helpers('Helpers.sol', 'NetlistProcessor'), Driver = helpers('Helpers.sol', 'PoolDriver');
const uni = (p) => require('@uniswap/' + p);
export const UniFactory = uni('v3-core/artifacts/contracts/UniswapV3Factory.sol/UniswapV3Factory.json'), Pool = uni('v3-core/artifacts/contracts/UniswapV3Pool.sol/UniswapV3Pool.json');
export const Router = uni('swap-router-contracts/artifacts/contracts/SwapRouter02.sol/SwapRouter02.json');

const ZERO = '0x0000000000000000000000000000000000000000';
const sqrtPrice = (raw) => BigInt(Math.floor(Math.sqrt(raw) * 2 ** 64)) * 2n ** 32n;

/** One pool, factory and deposit helper per listed pair. `tokens` may already hold some mock tokens, by symbol.
 *  Returns the pairs with their local addresses, the tokens, and raws[id](price): that pool's sqrtPriceX96 at a price. */
export async function deployPairs({ listed, prices, tokens = {}, proc, uniFactory, router, driver, treasury, hostedKeeper, holders, deploy, view, tx }) {
  for (const t of listed.pairs.flatMap((p) => [p.base, p.quote])) tokens[t.symbol] ??= await deploy(ERC, [t.symbol, t.decimals]);
  for (const t of Object.values(tokens)) {
    for (const h of holders) await tx(t, ERC.abi, 'mint', [h, 10n ** 40n]);
    await tx(t, ERC.abi, 'approve', [driver, 2n ** 256n - 1n]);
  }
  const pairs = [], raws = {};
  for (const p of listed.pairs) {
    const base = tokens[p.base.symbol], quote = tokens[p.quote.symbol];
    await tx(uniFactory, UniFactory.abi, 'createPool', [quote, base, p.poolFee]);
    const pool = await view(uniFactory, UniFactory.abi, 'getPool', [quote, base, p.poolFee]);
    const quoteFirst = (await view(pool, Pool.abi, 'token0')).toLowerCase() === quote.toLowerCase();
    raws[p.id] = (price) => { const q = price * 10 ** (p.quote.decimals - p.base.decimals); return sqrtPrice(quoteFirst ? 1 / q : q); };
    await tx(pool, Pool.abi, 'initialize', [raws[p.id](prices[p.base.asset])]);
    await tx(pool, Pool.abi, 'increaseObservationCardinalityNext', [100]);
    await tx(driver, Driver.abi, 'addLiquidity', [pool, -887270, 887270, BigInt(Math.floor(1e6 * Math.sqrt(10 ** p.base.decimals * 10 ** p.quote.decimals)))]);
    const factory = await deploy(Fac, [{ processor: proc, circuitId: BigInt(listed.circuitId), router, pool, quoteToken: quote, baseToken: base, treasury, hostedKeeper,
      twapWindow: listed.twapWindow, slippageBps: BigInt(listed.slippageBps), minBuy: BigInt(p.minBuy), minSell: BigInt(p.minSell) }]);
    pairs.push({ ...p, base: { ...p.base, address: base }, quote: { ...p.quote, address: quote }, pool, factory, depositor: await deploy(Dep, [ZERO, factory, ZERO]), quoteFirst });
  }
  return { pairs, tokens, raws };
}
