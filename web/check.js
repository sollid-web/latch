// The quantum check's reading of the chains: has this address ever shown its public key? A normal wallet's public key can be
// worked out from any signature it has made, so one sent transaction is enough. Used by web/check-page.js and its test.
import { keccak256, recoverPublicKey, serializeTransaction } from 'viem';
import { publicKeyToAddress } from 'viem/accounts';

/** `old`: nodes that also answer about past blocks, which finding a transaction needs. */
export const CHAINS = [
  { name: 'X Layer', rpc: ['https://rpc.xlayer.tech', 'https://xlayerrpc.okx.com'], old: ['https://rpc.xlayer.tech', 'https://xlayerrpc.okx.com'], tx: 'https://www.oklink.com/xlayer/tx/' },
  { name: 'Ethereum', rpc: ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org'], old: ['https://rpc.mevblocker.io'], tx: 'https://etherscan.io/tx/' },
  { name: 'BNB Chain', rpc: ['https://bsc-rpc.publicnode.com', 'https://bsc-dataseed.bnbchain.org'], old: [], tx: 'https://bscscan.com/tx/' },
  { name: 'Base', rpc: ['https://mainnet.base.org', 'https://base-rpc.publicnode.com'], old: ['https://mainnet.base.org'], tx: 'https://basescan.org/tx/' },
  { name: 'Arbitrum', rpc: ['https://arbitrum-one-rpc.publicnode.com', 'https://arb1.arbitrum.io/rpc'], old: [], tx: 'https://arbiscan.io/tx/' },
  { name: 'Optimism', rpc: ['https://optimism-rpc.publicnode.com', 'https://mainnet.optimism.io'], old: ['https://mainnet.optimism.io'], tx: 'https://optimistic.etherscan.io/tx/' },
  { name: 'Polygon', rpc: ['https://polygon-bor-rpc.publicnode.com', 'https://polygon.drpc.org'], old: ['https://polygon.drpc.org'], tx: 'https://polygonscan.com/tx/' }
];

/** What was typed, as a plain address, or null. X Layer also writes addresses with XKO in front. */
export function addressIn(text) {
  const t = String(text).trim().replace(/^XKO/i, '0x');
  return /^0x[0-9a-fA-F]{40}$/.test(t) ? t.toLowerCase() : null;
}

/** Ask the nodes in turn until one answers. */
async function ask(urls, method, params) {
  for (const url of urls) {
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(9000) });
      const j = await r.json();
      if (r.ok && j.error === undefined && j.result !== undefined) return j.result;
    } catch { /* the next one */ }
  }
  throw new Error('no answer');
}
const number = (hex) => { if (!/^0x[0-9a-f]+$/i.test(hex)) throw new Error('not a number'); return Number(BigInt(hex)); };
const hex = (n) => '0x' + n.toString(16);

/** One chain: how many transactions the address sent there, and whether a contract stands at it. */
async function look(chain, address) {
  try {
    const [count, code] = await Promise.all([ask(chain.rpc, 'eth_getTransactionCount', [address, 'latest']), ask(chain.rpc, 'eth_getCode', [address, 'latest'])]);
    if (!/^0x([0-9a-f]{2})*$/i.test(code)) throw new Error('not code');
    // 0xef0100…: a normal wallet that lends itself a contract's code (EIP-7702). It still has its own key.
    return { chain, sent: number(count), contract: code !== '0x' && !/^0xef0100/i.test(code) };
  } catch { return { chain, failed: true }; }
}

/**
 * { verdict: 'shown' | 'hidden' | 'contract' | 'unknown', on: chains with sent transactions, failed: chains that did not answer }
 * 'hidden' is said only when every chain answered.
 */
export async function check(address, chains = CHAINS) {
  const seen = await Promise.all(chains.map((c) => look(c, address))), on = seen.filter((s) => s.sent > 0 && !s.contract), failed = seen.filter((s) => s.failed);
  const verdict = on.length ? 'shown' : seen.some((s) => s.contract) ? 'contract' : failed.length ? 'unknown' : 'hidden';
  return { address, verdict, on, failed, asked: seen.length };
}

/** The signed part of a transaction as the node returns it, and the signature on it. */
function signedPart(t) {
  const big = (x) => (x == null ? undefined : BigInt(x)), v = number(t.v ?? t.yParity), type = { '0x0': 'legacy', '0x1': 'eip2930', '0x2': 'eip1559', '0x4': 'eip7702' }[t.type ?? '0x0'];
  if (!type || !t.r || BigInt(t.r) === 0n) throw new Error('no signature to read');
  const tx = { type, to: t.to ?? undefined, nonce: number(t.nonce), gas: big(t.gas), value: big(t.value), data: t.input };
  if (type === 'legacy') { tx.gasPrice = big(t.gasPrice); if (v >= 35) tx.chainId = Math.floor((v - 35) / 2); } else {
    tx.chainId = number(t.chainId); tx.accessList = t.accessList || [];
    if (type === 'eip2930') tx.gasPrice = big(t.gasPrice); else { tx.maxFeePerGas = big(t.maxFeePerGas); tx.maxPriorityFeePerGas = big(t.maxPriorityFeePerGas); }
    if (type === 'eip7702') tx.authorizationList = (t.authorizationList || []).map((a) => ({ address: a.address, chainId: number(a.chainId), nonce: number(a.nonce), r: a.r, s: a.s, yParity: number(a.yParity ?? a.v) }));
  }
  const yParity = type !== 'legacy' ? v : v >= 35 ? (v - 35) % 2 : v - 27, pad = (x) => '0x' + x.slice(2).padStart(64, '0');
  return { hash: keccak256(serializeTransaction(tx)), signature: { r: pad(t.r), s: pad(t.s), yParity } };
}
/** The public key that signed this transaction; it must give back the address, or nothing is claimed. */
export async function keyFrom(t, address) {
  const key = await recoverPublicKey(signedPart(t));
  if (publicKeyToAddress(key).toLowerCase() !== address) throw new Error('the key does not fit the address');
  return key;
}
/** The transaction with which the address reached `target` sent ones: the chain says how many there were at any past block. */
async function transactionNumber(chain, address, target) {
  const at = async (block) => number(await ask(chain.old, 'eth_getTransactionCount', [address, hex(block)]));
  let low = 0, high = number(await ask(chain.old, 'eth_blockNumber', []));
  while (high - low > 1) {
    const step = Math.max(1, Math.floor((high - low) / 9)), marks = [];
    for (let b = low + step; b < high && marks.length < 8; b += step) marks.push(b);
    const counts = await Promise.all(marks.map(at)), i = counts.findIndex((n) => n >= target);
    if (i >= 0) high = marks[i];
    if (i !== 0) low = marks[i < 0 ? marks.length - 1 : i - 1];
  }
  const block = await ask(chain.old, 'eth_getBlockByNumber', [hex(high), true]);
  return block.transactions.find((t) => t.from?.toLowerCase() === address && number(t.nonce) === target - 1);
}
/** Work the public key out of one of the address's own transactions: { chain, key, hash, first } or null. */
export async function prove({ address, on }) {
  const one = async ({ chain, sent }) => {
    for (const target of sent > 1 ? [1, sent] : [1]) {
      try {
        const t = await transactionNumber(chain, address, target);
        if (/^0x[0-9a-f]{64}$/i.test(t.hash)) return { chain, key: await keyFrom(t, address), hash: t.hash, first: target === 1 };
      } catch { /* try the newest one */ }
    }
    throw new Error('not found here');
  };
  return Promise.any(on.filter((s) => s.chain.old.length).map(one)).catch(() => null); // whichever chain finds it first
}
