// Latch Quantum signs with X Layer's official SDK (vendor/xlayer-pqc). This checks that the copy is unchanged, that our keys
// and signatures are the SDK's, and that X Layer's real verifiers accept them and refuse altered ones. Reads only.
//   run: node audit/quantum/sdk.test.mjs
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createPublicClient, hexToBytes, http, toHex } from 'viem';
import * as mlDsa from 'xlayer-pqc/ml-dsa';
import * as slhDsa from 'xlayer-pqc/slh-dsa';
import { backupKey, quantumKey } from '../../web/quantum.js';

let bad = 0; const ok = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '  → ' + x}`); if (!c) bad++; };
const dir = new URL('../../vendor/xlayer-pqc/', import.meta.url), sha = (f) => createHash('sha256').update(fs.readFileSync(new URL(f, dir))).digest('hex');
const KNOWN = {
  'ml-dsa/index.js': '7f091d8aaa269a82f3d1d912a3d4939ea737b1a1696072e431fce5fe68177d05',
  'ml-dsa/index.d.ts': '11ca93b776d2a63348b72d8cb297404cbd350cdeea3cd5c1ee68ec055655df48',
  'slh-dsa/index.js': '4df6b9fbbd323b488125691932ffaca2d132ba1e3b2198763587d26db7bca2e6',
  'slh-dsa/index.d.ts': 'acf6d3ea13a5b6b94a99db93d5464dcee37aa19582ebb55f688aa81ece5dbabf',
  'package.json': 'eac176d0331aad9c446d17f64327cf8a08e02b7198c2cbbcd66f395bee2b3157'
};
for (const [f, h] of Object.entries(KNOWN)) ok(`${f} is X Layer's file, unchanged`, sha(f) === h, sha(f));
const solidity = fs.readFileSync(new URL('../../contracts/LatchQuantum.sol', import.meta.url), 'utf8').toLowerCase();
ok('the contract calls the addresses the SDK names', solidity.includes(mlDsa.ML_DSA_PRECOMPILE_ADDRESS_HEX) && solidity.includes(slhDsa.SLH_DSA_PRECOMPILE_ADDRESS_HEX));

const digest = toHex(crypto.getRandomValues(new Uint8Array(32))), d = hexToBytes(digest), q = quantumKey(), b = backupKey();
ok('our everyday key is the SDK’s key for the same seed', toHex(mlDsa.keygenFromSeed(q.seed).publicKey) === q.pub);
ok('our backup key is the SDK’s key for the same seed', toHex(slhDsa.keygenFromSeed(b.seed).publicKey) === b.pub);
const sigs = { everyday: hexToBytes(q.sign(digest)), backup: hexToBytes(b.sign(digest)) }, flip = (s) => { const x = s.slice(); x[1000] ^= 1; return x; };
const calls = (s) => ({ everyday: mlDsa.ethCallRequest(mlDsa.encodeVerifyInput(hexToBytes(q.pub), s.everyday, d)), backup: slhDsa.ethCallRequest(slhDsa.encodeVerifyInput(hexToBytes(b.pub), d, s.backup)) });
const good = calls(sigs), altered = calls({ everyday: flip(sigs.everyday), backup: flip(sigs.backup) }), read = { everyday: mlDsa.decodeOutput, backup: slhDsa.decodeOutput };
for (const url of ['https://rpc.xlayer.tech', 'https://xlayerrpc.okx.com']) {
  const pub = createPublicClient({ transport: http(url, { retryCount: 5, retryDelay: 400 }) });
  ok(`${new URL(url).host} is X Layer mainnet`, await pub.getChainId() === 196);
  for (const k of ['everyday', 'backup']) {
    ok(`X Layer accepts the ${k} key’s signature`, read[k]((await pub.call(good[k])).data) === true);
    ok(`X Layer refuses it when one bit is changed`, read[k]((await pub.call(altered[k])).data) === false);
  }
}
console.log(bad ? `${bad} FAILED` : 'ALL PASS'); process.exit(bad ? 1 : 0);
