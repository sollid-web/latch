// How does each token REALLY behave? Tested on a local copy (fork) of X Layer mainnet; nothing is sent to mainnet.
// For one token: are transfers exact (no fee, no rounding), do balances drift with time (rebasing), and what is
// refused when the issuer freezes an address or pauses the token. LatchVault.tick() needs exact balances.
//   ANVIL=/path/to/anvil node audit/multi/token-probe.mjs <xBTC|xETH|xSOL|WOKB|USDG|USDC|USDT0> [block] [port]
// Freezes and pauses are simulated by writing the flag into the token's own storage on the copy.
import { spawn } from 'node:child_process';
import { createPublicClient, createWalletClient, http, parseAbi, toHex, pad, encodeFunctionData } from 'viem';
import { xLayer } from 'viem/chains';

const RPC = process.env.RPC || 'https://rpc.xlayer.tech';
// token → [address, a pool holding it, used only as a source of real tokens on the copy]
const TOKENS = {
  xBTC: ['0xb7c00000bcdeef966b20b3d884b98e64d2b06b4f', '0x520f8c07a529ffb5230e76bcb8ea553d664e5b76'],
  xETH: ['0xe7b000003a45145decf8a28fc755ad5ec5ea025a', '0x6e18cebfb9c5bbcf127b97a6dab026e941fff6d5'],
  xSOL: ['0x505000008de8748dbd4422ff4687a4fc9beba15b', '0x1284d2df2bf7dac317d219d055bd16f8259e06df'],
  WOKB: ['0xe538905cf8410324e03a5a23c1c177a474d59b2b', '0x9f73888fb725a3409548bc8d2e42365ac063e148'],
  USDG: ['0x4ae46a509f6b1d9056937ba4500cb143933d2dc8', '0xbb9a35f790ea6ea9763b99e885f33bcf95860d40'],
  USDC: ['0xb6ceceab302e2e4948951ee7843fc24e92933061', '0xbb9a35f790ea6ea9763b99e885f33bcf95860d40'],
  USDT0: ['0x779ded0c9e1022225f8e0630b35a9b54be713736', '0x0cbe0dbe1400e57f371a38bd3b9bc80f7c3676da'],
};
const ROUTER = '0x4f0c28f5926afda16bf2506d5d9e57ea190f9bca', TREASURY = '0xb4bdeac86cbdd0c148bb98504e1c35d8451a23a4';
const name = process.argv[2];
if (!TOKENS[name]) { console.error('usage: token-probe.mjs <' + Object.keys(TOKENS).join('|') + '> [block] [port]'); process.exit(2); }
const [t, holder] = TOKENS[name];
const live = createPublicClient({ chain: xLayer, transport: http(RPC, { retryCount: 5 }) });
const block = process.argv[3] || String((await live.getBlockNumber()) - 5n), port = process.argv[4] || '8571';
const url = 'http://127.0.0.1:' + port;
const anvil = spawn(process.env.ANVIL || 'anvil', ['--fork-url', RPC, '--fork-block-number', block, '--port', port, '--auto-impersonate', '--silent', '--retries', '8']);
process.on('SIGTERM', () => { anvil.kill(); process.exit(1); });
const c = createPublicClient({ chain: xLayer, transport: http(url, { timeout: 60000 }), pollingInterval: 50 });
const rpc = (method, params = []) => c.request({ method, params });
const A = parseAbi(['function balanceOf(address) view returns (uint256)', 'function transfer(address,uint256) returns (bool)', 'function approve(address,uint256) returns (bool)',
  'function transferFrom(address,address,uint256) returns (bool)', 'function denyList(address) view returns (bool)', 'function isBlacklisted(address) view returns (bool)',
  'function isFrozen(address) view returns (bool)', 'function isBlocked(address) view returns (bool)', 'function paused() view returns (bool)']);
const rd = (functionName, args = []) => c.readContract({ address: t, abi: A, functionName, args });
const bal = (a) => rd('balanceOf', [a]);
const send = async (from, fn, args) => {
  const hash = await rpc('eth_sendTransaction', [{ from, to: t, data: encodeFunctionData({ abi: A, functionName: fn, args }), gas: toHex(3000000) }]);
  // Ask for the receipt directly: viem's block watcher can miss a block anvil mined instantly, and then waits forever.
  for (let i = 0; i < 600; i++) { const r = await rpc('eth_getTransactionReceipt', [hash]); if (r) return r.status === '0x1'; await new Promise((ok) => setTimeout(ok, 50)); }
  throw new Error('no receipt for ' + hash);
};
const can = async (account, functionName, args) => { try { await c.simulateContract({ account, address: t, abi: A, functionName, args }); return 'allowed'; } catch { return 'REFUSED'; } };
const say = (s) => console.log(name.padEnd(6) + s);
/** Turn a yes/no view (frozen, paused) on, by finding the storage slot it reads. */
async function turnOn(fn, args) {
  const { accessList } = await rpc('eth_createAccessList', [{ to: t, data: encodeFunctionData({ abi: A, functionName: fn, args }) }, 'latest']);
  for (const slot of accessList.filter((e) => e.address.toLowerCase() === t).flatMap((e) => e.storageKeys)) {
    const old = await rpc('eth_getStorageAt', [t, slot, 'latest']);
    if (BigInt(old) >> 100n && BigInt(old) >> 160n === 0n && fn !== 'paused' && !(await rpc('eth_getCode', ['0x' + old.slice(26), 'latest'])).endsWith('0x')) continue; // implementation address
    for (const v of [pad('0x1'), ...[0n, 160n, 255n].map((b) => toHex(BigInt(old) | (1n << b), { size: 32 }))]) {
      await rpc('anvil_setStorageAt', [t, slot, v]);
      if (await rd(fn, args).catch(() => false)) return true;
    }
    await rpc('anvil_setStorageAt', [t, slot, old]);
  }
  return false;
}
let exit = 0;
try {
  for (let i = 0; i < 60; i++) { try { await c.getBlockNumber(); break; } catch { await new Promise((r) => setTimeout(r, 300)); } }
  const [a1, a2, a3] = ['01', '02', '03'].map((x) => '0x00000000000000000000000000000000000a11' + x);
  await Promise.all([a1, a2, a3, holder].map((x) => rpc('anvil_setBalance', [x, toHex(10n ** 20n)])));
  say(`fork block ${block}`);
  const seed = (await bal(holder)) / 50n;
  await send(holder, 'transfer', [a1, seed]);
  let good = (await bal(a1)) === seed ? 1 : 0, n = 1;
  for (const amt of [1n, 7n, 999n, 1000001n, seed / 7n + 1n, seed / 3n + 13n]) {
    const [f, g] = await Promise.all([bal(a1), bal(a2)]);
    const ok = await send(a1, 'transfer', [a2, amt]);
    const [f2, g2] = await Promise.all([bal(a1), bal(a2)]);
    n++; if (ok && f - f2 === amt && g2 - g === amt) good++; else say(`INEXACT amount ${amt}: sent ${f - f2}, received ${g2 - g}, ok ${ok}`);
  }
  say(`exact transfers: ${good}/${n}`); if (good !== n) exit = 1;
  let s = await rpc('evm_snapshot');
  const before = await Promise.all([bal(a1), bal(holder)]);
  await rpc('evm_increaseTime', [365 * 86400]); await rpc('evm_mine');
  const after = await Promise.all([bal(a1), bal(holder)]);
  say(`balance drift over a simulated year: wallet ${after[0] - before[0]}, pool ${after[1] - before[1]}`); if (after[0] !== before[0] || after[1] !== before[1]) exit = 1;
  await rpc('evm_revert', [s]);
  await send(a1, 'approve', [a3, seed]);
  for (const fn of ['denyList', 'isBlacklisted', 'isFrozen', 'isBlocked']) {
    if (!(await rd(fn, [a1]).then(() => true, () => false))) continue;
    say(`freeze check is ${fn}(); router/treasury/pool frozen today: ${(await Promise.all([ROUTER, TREASURY, holder].map((x) => rd(fn, [x])))).join('/')}`);
    for (const [label, x] of [['sender', a1], ['recipient', a2], ['spender', a3]]) {
      s = await rpc('evm_snapshot');
      if (!(await turnOn(fn, [x]))) { say(`  ${label}: could not simulate the freeze`); exit = 1; } else
        say(`  ${label} frozen: transfer ${await can(a1, 'transfer', [a2, 1n])}, transferFrom ${await can(a3, 'transferFrom', [a1, a2, 1n])}`);
      await rpc('evm_revert', [s]);
    }
  }
  if (await rd('paused').then(() => true, () => false)) {
    s = await rpc('evm_snapshot');
    if (!(await turnOn('paused', []))) { say('could not simulate the pause'); exit = 1; } else
      say(`paused: transfer ${await can(a1, 'transfer', [a2, 1n])}, transferFrom ${await can(a3, 'transferFrom', [a1, a2, 1n])}, approve ${await can(a1, 'approve', [a2, 1n])}`);
    await rpc('evm_revert', [s]);
  } else say('has no paused()');
  say('done');
} catch (e) { say('PROBE FAILED: ' + (e.shortMessage || e.message)); exit = 1; } finally { anvil.kill(); }
process.exit(exit);
