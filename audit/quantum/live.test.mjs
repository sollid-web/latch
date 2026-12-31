// Runs Latch Quantum against the real X Layer, read-only: every story below is one eth_call on both public nodes. Nothing is
// deployed or sent; the contracts' code is placed only inside the call (state overrides). X Layer's own two verifiers check the
// signatures, and the real USDT0, WOKB and Latch vault factory answer.
//   needs: internet, `npm i` here and in audit/swap (solc).   run: node audit/quantum/live.test.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { concat, createPublicClient, decodeAbiParameters, decodeErrorResult, decodeFunctionResult, encodeAbiParameters, encodeFunctionData, getAddress, getContractAddress, http, keccak256, pad, parseAbi, parseUnits, toHex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { BADGE, actDigest, backupKey, createDigest, quantumKey, recoverDigest } from '../../web/quantum.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..'), solc = createRequire(path.join(root, 'audit/swap/x.js'))('solc');
const text = (f) => fs.readFileSync(path.join(root, f), 'utf8'), site = JSON.parse(text('deployments/web-config.json'));
const out = JSON.parse(solc.compile(JSON.stringify({
  language: 'Solidity', sources: { 'LatchQuantum.sol': { content: process.env.QUANTUM_SOL ? fs.readFileSync(process.env.QUANTUM_SOL, 'utf8') : text('contracts/LatchQuantum.sol') }, 'LatchQuantumBadge.sol': { content: process.env.BADGE_SOL ? fs.readFileSync(process.env.BADGE_SOL, 'utf8') : text('contracts/LatchQuantumBadge.sol') }, 'Hostile.sol': { content: text('audit/quantum/Hostile.sol') } },
  settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'cancun', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode'] } } }
})));
for (const e of out.errors || []) if (e.severity === 'error') { console.error(e.formattedMessage); process.exit(1); }
const Q = out.contracts['LatchQuantum.sol'], Safe = Q.LatchQuantumSafe, Fac = Q.LatchQuantumFactory, Chal = Q.LatchQuantumChallenge, Runner = out.contracts['Hostile.sol'].Runner, Badge = out.contracts['LatchQuantumBadge.sol'].LatchQuantumBadge;
/** Deployed code with its immutable address filled in, as the constructor would. */
const code = (c, address) => { const d = c.evm.deployedBytecode; let h = d.object; for (const refs of Object.values(d.immutableReferences || {})) for (const r of refs) h = h.slice(0, r.start * 2) + pad(address).slice(2) + h.slice((r.start + r.length) * 2); return '0x' + h; };

let bad = 0, count = 0; const ok = (n, c, x = '') => { count++; console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '  → ' + x}`); if (!c) bad++; }, is = (n, got, want) => ok(n, got === want, `${got}, expected ${want}`);
const flip = (h, i) => { const b = Buffer.from(h.slice(2), 'hex'); b[i] ^= 1; return '0x' + b.toString('hex'); }, with_ = (args, i, v) => args.map((x, j) => (j === i ? v : x));
const enc = (abi, functionName, args = []) => encodeFunctionData({ abi: abi.abi ?? abi, functionName, args }), OKB = 10n ** 18n, U = 10n ** 6n, FAR = 2n ** 64n, CHAIN = 196;
const ML = '0x786c617965720000000000000000000000000100', SLH = '0x786c617965720000000000000000000000000101', YES = pad('0x1'), NO = pad('0x0');
const TOKEN = parseAbi(['function balanceOf(address) view returns (uint256)', 'function transfer(address,uint256) returns (bool)', 'function deposit() payable', 'function withdraw(uint256)']);
const VAULTS = parseAbi(['function createVault(uint8,uint8,address,uint256,uint256,uint256,uint256,uint256,uint256,address) returns (address)', 'function vaultsOf(address) view returns (address[])']);
const usdt = getAddress(site.usdt), wokb = getAddress(site.wokb), vaults = getAddress(site.factory2);
const ALL = [Safe, Fac, Chal, Badge].flatMap((c) => c.abi).filter((x) => x.type === 'error');
const name = (d) => { if (!d || d === '0x') return 'empty'; try { const e = decodeErrorResult({ abi: ALL, data: d }); return e.errorName === 'CallFailed' ? `CallFailed(${e.args[0]}) ${name(e.args[1])}` : e.errorName; } catch { return d.slice(0, 10); } };

// ---- made once, used on both nodes
const fresh = () => privateKeyToAccount(generatePrivateKey()), me = fresh(), q = quantumKey(), b = backupKey(), thief = { w: fresh(), q: quantumKey() }, neu = { w: fresh(), q: quantumKey() }, neuBackup = toHex(crypto.getRandomValues(new Uint8Array(32))), shop = fresh().address, sender = fresh().address;
const factory = fresh().address, template = fresh().address, challenge = fresh().address, salt = 7n;
const proxy = concat(['0x3d602d80600a3d3981f3363d3d373d3d3d363d73', template, '0x5af43d82803e903d91602b57fd5bf3']);
const safe = getContractAddress({ opcode: 'CREATE2', from: factory, salt: keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }], [me.address, q.hash, b.pub, salt])), bytecode: proxy });
const madeOf = createDigest({ chainId: CHAIN, factory, owner: me.address, keyHash: q.hash, backup: b.pub, salt }), make = [me.address, q.pub, b.pub, salt, q.sign(madeOf), b.sign(madeOf)];
const sign = async (nonce, calls, { w = me, k = q, deadline = FAR, chainId = CHAIN } = {}) => { const d = actDigest({ chainId, safe, nonce, deadline, calls }); return [calls, deadline, k.pub, k.sign(d), await w.signMessage({ message: { raw: d } })]; };
const call = (to, abi, fn, args = [], value = 0n) => ({ to, value, data: enc(abi, fn, args) });

let recovery; // takes seconds to make, so once
for (const url of site.rpc) {
  console.log(`\n${new URL(url).host}`);
  const pub = createPublicClient({ transport: http(url, { timeout: 60_000, retryCount: 0 }) });
  /** Waits and asks again when the node is busy; a contract saying no is an answer, not a reason to retry. */
  const ask = async (f) => { for (let i = 0; ; i++) { try { return await f(); } catch (e) { if (i >= 7 || /revert/i.test(e.message)) throw e; await new Promise((r) => setTimeout(r, Math.min(800 * 2 ** i, 12_000))); } } };
  is('this is X Layer', await ask(() => pub.getChainId()), CHAIN);

  // ---- the two verifiers themselves
  const verdict = async (to, data) => (await ask(() => pub.call({ to, data }))).data ?? 'nothing', d = make[4], hash = madeOf, m = [q.pub, d, hash], s = [b.pub, hash, make[5]];
  ok('both verifiers are part of the chain itself: no code at their addresses that somebody could change', !(await ask(() => pub.getCode({ address: ML }))) && !(await ask(() => pub.getCode({ address: SLH }))));
  is('ML-DSA-65: key, signature, message in that order → exactly 1', await verdict(ML, concat(m)), YES);
  is('SLH-DSA: key, message, signature in that order → exactly 1', await verdict(SLH, concat(s)), YES);
  for (const [what, to, x] of [
    ['ML-DSA-65, signature changed', ML, [m[0], flip(m[1], 3000), m[2]]], ['ML-DSA-65, message changed', ML, [m[0], m[1], flip(m[2], 0)]], ['ML-DSA-65, key changed', ML, [flip(m[0], 9), m[1], m[2]]], ['ML-DSA-65, another order', ML, [m[0], m[2], m[1]]],
    ['ML-DSA-65, signature all zeros', ML, [m[0], '0x' + '00'.repeat(3309), m[2]]], ['ML-DSA-65, signature all ff', ML, [m[0], '0x' + 'ff'.repeat(3309), m[2]]], ['ML-DSA-65, a byte short', ML, [m[0], m[1], m[2].slice(0, -2)]], ['ML-DSA-65, a byte long', ML, [...m, '0x00']], ['ML-DSA-65, nothing sent', ML, []],
    ['SLH-DSA, signature changed', SLH, [s[0], s[1], flip(s[2], 7000)]], ['SLH-DSA, message changed', SLH, [s[0], flip(s[1], 0), s[2]]], ['SLH-DSA, all zeros', SLH, ['0x' + '00'.repeat(32 + 32 + 7856)]], ['SLH-DSA, a byte short', SLH, [s[0], s[1], s[2].slice(0, -2)]], ['SLH-DSA, a byte long', SLH, [...s, '0x00']], ['SLH-DSA, nothing sent', SLH, []]
  ]) is(`${what} → 0`, await verdict(to, x.length ? concat(x) : '0x'), NO);

  // ---- where USDT0 keeps balances, so the safe can hold some inside the call
  let usdtSlot = null;
  for (let i = 0; i < 120 && usdtSlot === null; i += 20) {
    const slots = Array.from({ length: 20 }, (_, j) => keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [safe, BigInt(i + j)])));
    const got = await ask(() => pub.call({ to: usdt, data: enc(TOKEN, 'balanceOf', [safe]), stateOverride: [{ address: usdt, stateDiff: slots.map((slot, j) => ({ slot, value: toHex(1000 + j, { size: 32 }) })) }] }));
    const v = Number(BigInt(got.data)); if (v >= 1000 && v < 1020) usdtSlot = slots[v - 1000];
  }
  ok('real USDT0 found', usdtSlot !== null, 'its balances were not found'); if (usdtSlot === null) continue;

  // ---- whole stories: the wallet's address runs them, step after step, inside one call
  const world = [
    { address: factory, code: code(Fac, template) }, { address: template, code: code(Safe, factory), stateDiff: [{ slot: pad('0x1'), value: YES }] }, { address: challenge, code: code(Chal, safe) },
    { address: me.address, code: code(Runner), balance: 100n * OKB }, { address: usdt, stateDiff: [{ slot: usdtSlot, value: toHex(50n * U, { size: 32 }) }] }
  ];
  const RESULT = [{ type: 'tuple[]', components: [{ type: 'bool', name: 'ok' }, { type: 'bytes', name: 'out' }, { type: 'uint256', name: 'gasUsed' }] }];
  const story = async (steps) => decodeAbiParameters(RESULT, (await ask(() => pub.call({ account: sender, to: me.address, data: enc(Runner, 'go', [steps]), gas: 40_000_000n, stateOverride: world }))).data)[0].map((r) => ({ ...r, why: r.ok ? 'OK' : name(r.out) }));
  const create = (a = make) => call(factory, Fac, 'createSafe', a), act = (a) => call(safe, Safe, 'act', a), at = (x) => getAddress('0x' + x.out.slice(-40)), num = (x) => BigInt(x.out), usd = (a) => call(usdt, TOKEN, 'balanceOf', [a]), see = (f) => call(safe, Safe, f);

  let r = await story([create(with_(make, 4, flip(make[4], 5))), create(with_(make, 5, flip(make[5], 5))), create(with_(make, 3, 8n)), call(factory, Fac, 'addressOf', [me.address, q.hash, b.pub, salt]), create(), create(), see('owner'), see('keyHash'), see('backupKey'), see('nonce'), see('factory')]);
  is('making a safe: a changed quantum signature, backup signature or number is refused', r.slice(0, 3).map((x) => x.why).join(), 'BadQuantumSignature,BadBackupSignature,BadQuantumSignature');
  ok('with both real signatures it is made, at the address known in advance', r[4].ok && at(r[3]) === safe && at(r[4]) === safe, r[4].why); is('only once', r[5].why, 'CloneFailed');
  ok('with the right wallet, keys and factory', at(r[6]) === me.address && r[7].out === q.hash && r[8].out === b.pub && num(r[9]) === 0n && at(r[10]) === factory);
  console.log(`      making it uses ${r[4].gasUsed} gas, before the cost of its data`);

  const pay = [call(usdt, TOKEN, 'transfer', [shop, 30n * U])], good = await sign(0n, pay), forged = with_(good, 3, thief.q.sign(actDigest({ chainId: CHAIN, safe, nonce: 0n, deadline: FAR, calls: pay })));
  const refused = [['wallet key alone, another quantum key', await sign(0n, pay, { k: thief.q }), 'WrongKey'], ['wallet key alone, a forged quantum signature', forged, 'BadQuantumSignature'], ['wallet key alone, a quantum signature of zeros', with_(good, 3, '0x' + '00'.repeat(3309)), 'BadQuantumSignature'], ['quantum key alone', await sign(0n, pay, { w: thief.w }), 'BadWalletSignature'],
    ['another amount', with_(good, 0, [call(usdt, TOKEN, 'transfer', [shop, 31n * U])]), 'BadQuantumSignature'], ['another receiver', with_(good, 0, [call(usdt, TOKEN, 'transfer', [thief.w.address, 30n * U])]), 'BadQuantumSignature'], ['another deadline', with_(good, 1, FAR + 1n), 'BadQuantumSignature'],
    ['one bit of the quantum signature', with_(good, 3, flip(good[3], 1000)), 'BadQuantumSignature'], ['one bit of the wallet signature', with_(good, 4, flip(good[4], 10)), 'BadWalletSignature'], ['too late', await sign(0n, pay, { deadline: 1n }), 'Expired'], ['signed for another chain', await sign(0n, pay, { chainId: 1 }), 'BadQuantumSignature'], ['signed for a later turn', await sign(1n, pay), 'BadQuantumSignature']];
  r = await story([create(), ...refused.map(([, a]) => act(a)), usd(safe), act(good), usd(safe), usd(shop), see('nonce'), act(good), act(await sign(1n, [call(usdt, TOKEN, 'transfer', [shop, 21n * U])]))]);
  refused.forEach(([what, , want], i) => is(`act: ${what} → refused`, r[i + 1].why, want)); const k = refused.length + 1;
  ok('real USDT0 leaves the safe with both signatures: 30 of 50', num(r[k]) === 50n * U && r[k + 1].ok && num(r[k + 2]) === 20n * U && num(r[k + 3]) === 30n * U && num(r[k + 4]) === 1n, r[k + 1].why);
  is('the same instruction again', r[k + 5].why, 'BadQuantumSignature'); is('more USDT0 than it has: refused, not half done', r[k + 6].why.slice(0, 13), 'CallFailed(0)');
  console.log(`      sending USDT0 uses ${r[k + 1].gasUsed} gas, before the cost of its data`);

  const V = [0, 0, safe, 2n * U, 2n * U, 10n * U, parseUnits('80', 6), parseUnits('200', 6), 86_400n, '0x0000000000000000000000000000000000000000'];
  r = await story([create(), { to: safe, value: 3n * OKB, data: '0x' }, act(await sign(0n, [call(wokb, TOKEN, 'deposit', [], 2n * OKB)])), call(wokb, TOKEN, 'balanceOf', [safe]), act(await sign(1n, [call(wokb, TOKEN, 'withdraw', [2n * OKB]), { to: shop, value: 3n * OKB, data: '0x' }])), call(wokb, TOKEN, 'balanceOf', [safe]),
    act(await sign(2n, [call(vaults, VAULTS, 'createVault', V)])), call(vaults, VAULTS, 'vaultsOf', [safe])]);
  ok('OKB in, wrapped and unwrapped with the real WOKB, and out', r[1].ok && r[2].ok && num(r[3]) === 2n * OKB && r[4].ok && num(r[5]) === 0n, r.slice(1, 6).map((x) => x.why).join());
  const made = r[6].ok ? decodeAbiParameters([{ type: 'address[]' }], r[7].out)[0] : []; is('the safe creates a vault in the live Latch factory', `${r[6].why} ${made.length}`, 'OK 1');

  // recovery: the backup key and one of the other two
  const next = [neu.w.address, neu.q.hash, neuBackup, FAR], digest = recoverDigest({ chainId: CHAIN, safe, nonce: 1n, deadline: FAR, owner: next[0], keyHash: next[1], backup: next[2] });
  const bs = (recovery ??= b.sign(digest)), viaQ = [...next, bs, q.pub, q.sign(digest)], viaW = [...next, bs, '0x', await me.signMessage({ message: { raw: digest } })], rec = (a) => call(safe, Safe, 'recover', a);
  const wrong = [['the backup signature changed', with_(viaQ, 4, flip(bs, 77)), 'BadBackupSignature'], ['another wallet named', with_(viaW, 0, thief.w.address), 'BadBackupSignature'], ['too late', with_(viaQ, 3, 1n), 'Expired'], ['backup key alone, nothing else', with_(viaW, 6, '0x'), 'BadWalletSignature'], ['backup key alone, its signature used twice', [...next, bs, q.pub, bs], 'BadQuantumSignature'],
    ['backup key alone, a thief\'s quantum key', [...next, bs, thief.q.pub, thief.q.sign(digest)], 'WrongKey'], ['backup key alone, a forged quantum signature', [...next, bs, q.pub, thief.q.sign(digest)], 'BadQuantumSignature'], ['backup key alone, a thief\'s wallet', [...next, bs, '0x', await thief.w.signMessage({ message: { raw: digest } })], 'BadWalletSignature'],
    ['quantum key alone', with_(viaQ, 4, '0x' + '00'.repeat(7856)), 'BadBackupSignature'], ['wallet alone', with_(viaW, 4, '0x' + '00'.repeat(7856)), 'BadBackupSignature']];
  const rest = [call(usdt, TOKEN, 'transfer', [shop, 20n * U])], after = [act(await sign(2n, rest)), act(await sign(2n, rest, { w: neu.w, k: neu.q })), usd(shop)];
  for (const [what, good, tries] of [['quantum key', viaQ, wrong], ['wallet', viaW, []]]) {
    r = await story([create(), act(await sign(0n, pay)), ...tries.map(([, a]) => rec(a)), rec(good), see('owner'), see('keyHash'), see('backupKey'), see('nonce'), rec(good), ...after]);
    tries.forEach(([name_, , want], i) => is(`recover: ${name_} → refused`, r[i + 2].why, want)); const z = r.slice(tries.length + 2);
    ok(`recover: the backup key and the ${what} replace all three`, z[0].ok && at(z[1]) === neu.w.address && z[2].out === neu.q.hash && z[3].out === neuBackup && num(z[4]) === 2n, z[0].why);
    is('once', z[5].why, 'BadBackupSignature'); is('the old wallet and quantum key are refused afterwards', z[6].why, 'WrongKey'); ok('the new ones send the rest', z[7].ok && num(z[8]) === 50n * U, z[7].why);
    console.log(`      recovering uses ${z[0].gasUsed} gas, before the cost of its data`);
  }

  const ask1 = (f) => call(challenge, Chal, f), attempt = (a) => call(challenge, Chal, 'tryToOpen', a);
  r = await story([create(), attempt(forged), attempt(refused[0][1]), ask1('tries'), ask1('people'), ask1('opened'), usd(safe), see('nonce'), attempt(good), ask1('opened'), usd(shop)]);
  ok('challenge: the wallet key alone is refused and written down, the prize stays', r[1].ok && num(r[1]) === 0n && r[2].ok && num(r[2]) === 0n && num(r[3]) === 2n && num(r[4]) === 1n && num(r[5]) === 0n && num(r[6]) === 50n * U && num(r[7]) === 0n, r.map((x) => x.why).join());
  ok('and if both signatures ever come, it opens and that is written down', num(r[8]) === 1n && num(r[9]) === 1n && num(r[10]) === 30n * U, r[8].why);

  // the badge, made by its own constructor, then claimed and read
  const init = concat(['0x' + Badge.evm.bytecode.object, pad(challenge)]), badge = getContractAddress({ opcode: 'CREATE2', from: me.address, salt: pad('0x0'), bytecode: init }), on = (f, a) => call(badge, Badge, f, a), make1 = [create(), call(me.address, Runner, 'make', [init])];
  r = await story([...make1, on('claim'), attempt(refused[0][1]), attempt(forged), on('claim'), on('claim'), on('ownerOf', [1n]), on('balanceOf', [me.address]), on('fingerprint'), on('transferFrom', [me.address, shop, 1n]), on('ownerOf', [2n]), usd(safe), see('nonce')]);
  is('badge: none before a try, one after a refused try, not two', `${r[2].why} ${r[5].why} ${r[6].why}`, 'NoRefusedTry OK AlreadyClaimed'); ok('number 1, bound to the wallet that tried', num(r[5]) === 1n && at(r[7]) === me.address && num(r[8]) === 1n && r[9].out === q.hash && r[10].why === 'CannotBeMoved' && r[11].why === 'NoSuchBadge'); ok('the safe and the prize are as before', num(r[12]) === 50n * U && num(r[13]) === 0n);
  // the wallet's page asks for the picture in a plain eth_call, without saying how much gas it may use
  const slot = keccak256(encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }], [1n, 1n]));
  const runtime = decodeAbiParameters([{ type: 'bytes' }], (await ask(() => pub.call({ account: sender, to: me.address, stateOverride: [...world, { address: safe, code: code(Safe, factory), stateDiff: [{ slot: pad('0x1'), value: q.hash }] }], data: enc(Runner, 'codeOf', [init]) }))).data)[0];
  const got = await ask(() => pub.call({ to: badge, data: enc(Badge, 'tokenURI', [1n]), stateOverride: [{ address: badge, code: runtime, stateDiff: [{ slot, value: pad(me.address) }] }] })), uri = decodeFunctionResult({ abi: BADGE, functionName: 'tokenURI', data: got.data }), json = JSON.parse(Buffer.from(uri.split(',')[1], 'base64').toString()), svg = Buffer.from(json.image.split(',')[1], 'base64').toString();
  ok('this node returns the whole badge in one ordinary read', json.name === 'Latch Quantum Challenge #1' && svg.startsWith('<svg ') && svg.endsWith('</svg>') && svg.split('h8v8h-8z').length === 257);
}
console.log(bad ? `\n${bad} of ${count} checks FAILED` : `\nall ${count} checks passed`); process.exit(bad ? 1 : 0);
