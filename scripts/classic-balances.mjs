#!/usr/bin/env node
// Read-only: lists every retired classic vault (LatchFactory, circuit #1) and what it still holds.
// Sends nothing, costs nothing.   node scripts/classic-balances.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, http, parseAbi, formatUnits } from 'viem';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const C = JSON.parse(fs.readFileSync(process.env.CONFIG || path.join(root, 'deployments/web-config.json'), 'utf8')); // CONFIG=… for a local test chain
const chain = { id: 196, name: 'X Layer', nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: { default: { http: C.rpc } } };
const pub = createPublicClient({ chain, transport: http(C.rpc[0], { retryCount: 3, timeout: 20_000 }) });
const F = parseAbi(['function vaultCount() view returns (uint256)', 'function vaults(uint256) view returns (address)']);
const V = parseAbi(['function owner() view returns (address)']);
const T = parseAbi(['function balanceOf(address) view returns (uint256)']);

const n = Number(await pub.readContract({ address: C.factory, abi: F, functionName: 'vaultCount' }));
console.log(`Classic factory ${C.factory}: ${n} vault${n === 1 ? '' : 's'}\n`);
let left = 0;
for (let i = 0; i < n; i++) {
  const v = await pub.readContract({ address: C.factory, abi: F, functionName: 'vaults', args: [BigInt(i)] });
  const [owner, usdt, wokb, okb] = await Promise.all([
    pub.readContract({ address: v, abi: V, functionName: 'owner' }),
    pub.readContract({ address: C.usdt, abi: T, functionName: 'balanceOf', args: [v] }),
    pub.readContract({ address: C.wokb, abi: T, functionName: 'balanceOf', args: [v] }),
    pub.getBalance({ address: v })]);
  const empty = usdt === 0n && wokb === 0n && okb === 0n;
  if (!empty) left++;
  console.log(`${empty ? 'EMPTY' : 'HOLDS'}  ${v}  owner ${owner}  USDT0 ${formatUnits(usdt, 6)}  WOKB ${formatUnits(wokb, 18)}  OKB ${formatUnits(okb, 18)}`);
}
console.log(left ? `\n${left} classic vault${left === 1 ? ' still holds' : 's still hold'} money. Its owner can withdraw on okblatch.xyz (My vaults → Retired → Withdraw all).`
  : '\nAll classic vaults are empty.');
