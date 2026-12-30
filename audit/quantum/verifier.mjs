// Local chains have no post-quantum verifiers, so tests put a stand-in at X Layer's two addresses. It answers 1 only for
// inputs that the real cryptography library has checked and accepted here first, and 0 for everything else.
// audit/quantum/live.test.mjs runs the same contracts against X Layer's real verifiers.
import { concat, createPublicClient, decodeFunctionData, hexToBytes, http, keccak256, toHex } from 'viem';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { slh_dsa_sha2_128s as slh } from '@noble/post-quantum/slh-dsa.js';
import { SAFE, SAFE_FACTORY, CHALLENGE, actDigest, createDigest, recoverDigest } from '../../web/quantum.js';

export const ML = '0x786c617965720000000000000000000000000100', SLH = '0x786c617965720000000000000000000000000101';
// returns sload(keccak256(calldata))
const STAND_IN = '0x365f5f37365f20545f5260205ff3';

/** Use on an anvil chain. Call teach(to, data) with a transaction's calldata before sending or simulating it. */
export async function verifiers(rpcUrl) {
  const pub = createPublicClient({ transport: http(rpcUrl) }), ask = (method, params) => pub.request({ method, params });
  for (const a of [ML, SLH]) await ask('anvil_setCode', [a, STAND_IN]);
  const say = (at, input, yes) => ask('anvil_setStorageAt', [at, keccak256(input), toHex(yes ? 1 : 0, { size: 32 })]);
  /** Checks a signature for real, then lets the stand-in give that answer. Returns the answer. */
  const ml = async (key, sig, digest) => { let yes = false; try { yes = ml_dsa65.verify(hexToBytes(sig), hexToBytes(digest), hexToBytes(key)); } catch { /* wrong sizes: no */ } await say(ML, concat([key, sig, digest]), yes); return yes; };
  const sl = async (key, sig, digest) => { let yes = false; try { yes = slh.verify(hexToBytes(sig), hexToBytes(digest), hexToBytes(key)); } catch { /* wrong sizes: no */ } await say(SLH, concat([key, digest, sig]), yes); return yes; };
  const read = (address, abi, functionName) => pub.readContract({ address, abi, functionName });
  async function teach(to, data) {
    let d; try { d = decodeFunctionData({ abi: [...SAFE, ...SAFE_FACTORY, ...CHALLENGE].filter((x) => x.type === 'function'), data }); } catch { return; }
    const a = d.args, chainId = await pub.getChainId();
    if (d.functionName === 'createSafe') {
      const digest = createDigest({ chainId, factory: to, owner: a[0], keyHash: keccak256(a[1]), backup: a[2], salt: a[3] });
      await ml(a[1], a[4], digest); await sl(a[2], a[5], digest);
    } else if (d.functionName === 'act' || d.functionName === 'tryToOpen') {
      const safe = d.functionName === 'act' ? to : await read(to, CHALLENGE, 'safe');
      await ml(a[2], a[3], actDigest({ chainId, safe, nonce: await read(safe, SAFE, 'nonce'), deadline: a[1], calls: a[0] }));
    } else if (d.functionName === 'recover') {
      const digest = recoverDigest({ chainId, safe: to, nonce: await read(to, SAFE, 'nonce'), deadline: a[3], owner: a[0], keyHash: a[1], backup: a[2] });
      await sl(await read(to, SAFE, 'backupKey'), a[4], digest); if (a[5] !== '0x') await ml(a[5], a[6], digest);
    }
  }
  return { ml, sl, teach };
}
