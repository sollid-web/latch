// Tries to break Latch Quantum (contracts/LatchQuantum.sol) on a throwaway local chain: signatures reused or bent in every way,
// verifiers that are missing or odd, calls back into the safe, too little gas, awkward tokens, taking over the template, losing
// keys one by one, and a safe owning real Latch vaults on the official Uniswap V3 code. Signatures are real; audit/quantum/verifier.mjs
// stands in for X Layer's two verifiers, and audit/quantum/live.test.mjs uses the real ones. No real money, no internet.
//   needs: anvil on PATH (or ANVIL=...), `npm i` here and in audit/swap (solc, Uniswap).   run: node audit/quantum/contracts.test.mjs
//   QUANTUM_SOL=<file> runs the same checks on a changed copy of the contract.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { concat, createPublicClient, createWalletClient, decodeErrorResult, encodeDeployData, encodeFunctionData, getAddress, getContractAddress, http, keccak256, pad, parseEventLogs, toHex, zeroAddress as Z, zeroHash } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { actDigest, backupKey, createDigest, quantumKey, recoverDigest } from '../../web/quantum.js';
import { ML, SLH, verifiers } from './verifier.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..'), swap = path.join(root, 'audit/swap');
const require = createRequire(path.join(swap, 'x.js')), solc = require('solc'), uni = (p) => require('@uniswap/' + p);
const text = (f) => fs.readFileSync(path.join(root, f), 'utf8'), C = (f) => ({ content: text('contracts/' + f) });
const out = JSON.parse(solc.compile(JSON.stringify({
  language: 'Solidity',
  sources: {
    'LatchQuantum.sol': process.env.QUANTUM_SOL ? { content: fs.readFileSync(process.env.QUANTUM_SOL, 'utf8') } : C('LatchQuantum.sol'), 'Hostile.sol': { content: text('audit/quantum/Hostile.sol') },
    'LatchVault.sol': C('LatchVault.sol'), 'LatchFactory2.sol': C('LatchFactory2.sol'), 'UniMath.sol': C('UniMath.sol'), 'Helpers.sol': { content: text('audit/swap/Helpers.sol') }
  },
  settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'cancun', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object'] } } }
})));
for (const e of out.errors || []) if (e.severity === 'error') { console.error(e.formattedMessage); process.exit(1); }
const art = (f, c) => ({ abi: out.contracts[f][c].abi, bytecode: '0x' + out.contracts[f][c].evm.bytecode.object, runtime: '0x' + out.contracts[f][c].evm.deployedBytecode.object });
const Safe = art('LatchQuantum.sol', 'LatchQuantumSafe'), Fac = art('LatchQuantum.sol', 'LatchQuantumFactory'), Chal = art('LatchQuantum.sol', 'LatchQuantumChallenge');
const H = Object.fromEntries(Object.keys(out.contracts['Hostile.sol']).map((n) => [n, art('Hostile.sol', n)]));
const Vault = art('LatchVault.sol', 'LatchVault'), VaultFac = art('LatchFactory2.sol', 'LatchFactory2'), ERC = art('Helpers.sol', 'TestERC20'), Proc = art('Helpers.sol', 'NetlistProcessor'), Driver = art('Helpers.sol', 'PoolDriver');
const ALL = [Safe, Fac, Chal, Vault, VaultFac].flatMap((a) => a.abi).filter((x) => x.type === 'error');

const PORT = 8810, RPC = `http://127.0.0.1:${PORT}`, CHAIN = 196;
const node = spawn(process.env.ANVIL || 'anvil', ['--port', PORT, '--chain-id', CHAIN, '--silent', '--auto-impersonate', '--code-size-limit', '100000', '--hardfork', 'prague'], { stdio: 'ignore' });
let over = false; process.on('exit', () => { over = true; node.kill(); });
node.on('error', () => { console.error('anvil was not found: put it on PATH or set ANVIL'); process.exit(1); });
node.on('exit', () => { if (!over) { console.error(`the local chain stopped: is port ${PORT} in use?`); process.exit(1); } });
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(1));

const chain = { id: CHAIN, name: 'local', nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };
const pub = createPublicClient({ chain, transport: http(RPC, { timeout: 60_000, retryCount: 0 }), pollingInterval: 20, cacheTime: 0 });
for (let i = 0; ; i++) { try { await pub.getChainId(); break; } catch (e) { if (i > 60) throw e; await new Promise((r) => setTimeout(r, 100)); } }
const rpc = (method, params = []) => pub.request({ method, params });
const V = await verifiers(RPC), vouched = [];
/** Backup signatures that count as valid without the 5 seconds each takes to make. A few checks below use real ones. */
const vouch = async (input) => { if (input) vouched.push(keccak256(input)); for (const k of vouched) await rpc('anvil_setStorageAt', [SLH, k, pad('0x1')]); };
const teach = async (to, data) => { await V.teach(to, data); await vouch(); };

let bad = 0, count = 0;
const ok = (n, c, x = '') => { count++; console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '  → ' + x}`); if (!c) bad++; };
const is = (n, got, want) => ok(n, got === want, `${got}, expected ${want}`);
const title = (t) => console.log(`\n${t}`);

// ---- sending: every sender is an unlocked account, so contracts can send too
const OKB = 10n ** 18n, U = 10n ** 6n, GAS = 12_000_000n;
const rich = async (a, v = 1000n * OKB) => { await rpc('anvil_setBalance', [a, toHex(v)]); return a; };
const submit = async (from, to, data, value = 0n, gas = GAS) => pub.waitForTransactionReceipt({ hash: await rpc('eth_sendTransaction', [{ from, ...(to ? { to } : {}), data, value: toHex(value), gas: toHex(gas) }]) });
const anyone = await rich(privateKeyToAccount(generatePrivateKey()).address), thief = await rich(privateKeyToAccount(generatePrivateKey()).address);
const deploy = async (a, args = []) => { const r = await submit(anyone, null, encodeDeployData({ abi: a.abi, bytecode: a.bytecode, args })); if (r.status !== 'success') throw new Error('deploy failed'); return getAddress(r.contractAddress); };
const read = (address, a, functionName, args = []) => pub.readContract({ address, abi: a.abi, functionName, args });
const enc = (a, functionName, args = []) => encodeFunctionData({ abi: a.abi, functionName, args });
const name = (data) => { if (!data || data === '0x') return 'empty'; try { const e = decodeErrorResult({ abi: ALL, data }); return e.errorName === 'CallFailed' ? `CallFailed(${e.args[0]}) ${name(e.args[1])}` : e.errorName; } catch { return data.slice(0, 10); } };
/** What this call would do: 'OK', or the contract's reason for refusing. */
async function why(from, to, a, fn, args = [], { gas = GAS, learn = true, value = 0n } = {}) {
  const data = enc(a, fn, args); if (learn) await teach(to, data);
  try { await pub.call({ account: from, to, data, gas, value }); return 'OK'; } catch (e) { for (let x = e; x; x = x.cause) { const d = typeof x.data === 'string' ? x.data : x.data?.data; if (d) return name(d); } return /revert/i.test(e.message) ? 'empty' : /gas/i.test(e.message) ? 'out of gas' : e.message.slice(0, 200); }
}
async function run(from, to, a, fn, args = [], { gas = GAS, value = 0n } = {}) {
  const data = enc(a, fn, args); await teach(to, data);
  const r = await submit(from, to, data, value, gas); if (r.status !== 'success') throw new Error(`${fn}: ${await why(from, to, a, fn, args, { gas, value })}`);
  return r;
}
const events = (r, a, eventName) => parseEventLogs({ abi: a.abi, logs: r.logs, eventName }).map((l) => l.args);
const balance = (address) => pub.getBalance({ address }), now = async () => (await pub.getBlock()).timestamp;

// ---- keys and safes
const FAR = 2n ** 64n, person = (w = privateKeyToAccount(generatePrivateKey()), q = quantumKey(), b = null) => ({ w, q, b, owner: w.address });
const quickBackup = () => toHex(crypto.getRandomValues(new Uint8Array(32))), quickSig = () => toHex(crypto.getRandomValues(new Uint8Array(7856)));
const factory = await deploy(Fac), template = await read(factory, Fac, 'template');
const real = async (p, salt) => { const d = createDigest({ chainId: CHAIN, factory, owner: p.owner, keyHash: p.q.hash, backup: p.b.pub, salt }); return [p.owner, p.q.pub, p.b.pub, salt, p.q.sign(d), p.b.sign(d)]; };
/** A safe made with a vouched-for backup signature, already holding some OKB. */
async function quickSafe(p, { salt = 0n, holds = 10n * OKB } = {}) {
  const backup = quickBackup(), d = createDigest({ chainId: CHAIN, factory, owner: p.owner, keyHash: p.q.hash, backup, salt }), sig = quickSig(), qs = p.q.sign(d);
  await rich(p.owner); await V.ml(p.q.pub, qs, d); await vouch(concat([backup, d, sig]));
  const r = await submit(p.owner, factory, enc(Fac, 'createSafe', [p.owner, p.q.pub, backup, salt, qs, sig])); if (r.status !== 'success') throw new Error('createSafe failed');
  const at = events(r, Fac, 'SafeCreated')[0].safe; await rich(at, holds); return at;
}
/** The arguments of act() for these calls, signed by both keys, for this safe as it stands. `o` bends one thing. */
async function sign(p, safe, calls, o = {}) {
  const deadline = o.deadline ?? FAR, d = o.digest ?? actDigest({ chainId: o.chainId ?? CHAIN, safe: o.safe ?? safe, nonce: o.nonce ?? await read(safe, Safe, 'nonce'), deadline, calls });
  return [calls, deadline, (o.q ?? p.q).pub, (o.q ?? p.q).sign(d), await (o.w ?? p.w).signMessage({ message: { raw: d } })];
}
const pay = (to, value) => ({ to, value, data: '0x' }), call = (to, a, fn, args = [], value = 0n) => ({ to, value, data: enc(a, fn, args) });
const act = async (p, safe, calls, o) => run(anyone, safe, Safe, 'act', await sign(p, safe, calls, o), o);
const tryAct = async (p, safe, calls, o) => why(anyone, safe, Safe, 'act', await sign(p, safe, calls, o), o);
/** The arguments of recover(): the backup key's signature (vouched for, or `o.bs`) and one more, from the quantum key or the wallet. */
async function rescue(p, safe, next, second, o = {}) {
  const backup = o.next ?? quickBackup(), deadline = o.deadline ?? FAR, d = recoverDigest({ chainId: o.chainId ?? CHAIN, safe: o.safe ?? safe, nonce: o.nonce ?? await read(safe, Safe, 'nonce'), deadline, owner: next.owner, keyHash: next.q.hash, backup }), bs = o.bs ?? quickSig();
  if (!o.bs) await vouch(concat([await read(safe, Safe, 'backupKey'), d, bs]));
  return [next.owner, next.q.hash, backup, deadline, bs, ...(second === 'quantum' ? [p.q.pub, p.q.sign(d)] : ['0x', await p.w.signMessage({ message: { raw: d } })])];
}
const with_ = (args, i, v) => args.map((x, j) => (j === i ? v : x)), flip = (h, i) => { const b = Buffer.from(h.slice(2), 'hex'); b[i] ^= 1; return '0x' + b.toString('hex'); };
const nonceOf = (s) => read(s, Safe, 'nonce'), shop = privateKeyToAccount(generatePrivateKey()).address;

title('Making a safe');
const ann = person(); ann.b = backupKey(); await rich(ann.owner);
const A = await read(factory, Fac, 'addressOf', [ann.owner, ann.q.hash, ann.b.pub, 1n]), madeA = await real(ann, 1n);
await rich(A, 5n * OKB); // money can arrive before the safe exists
const proxy = concat(['0x363d3d373d3d3d363d73', template, '0x5af43d82803e903d91602b57fd5bf3']);
is('the address known in advance is the standard CREATE2 one', A, getContractAddress({ opcode: 'CREATE2', from: factory, salt: keccak256(concat([pad(ann.owner), ann.q.hash, ann.b.pub, pad('0x1')])), bytecode: concat(['0x3d602d80600a3d3981f3', proxy]) }));
const other = quantumKey(), createWhy = (args, from = args[0]) => why(from, factory, Fac, 'createSafe', args);
is('a changed quantum signature is refused', await createWhy(with_(madeA, 4, flip(madeA[4], 100))), 'BadQuantumSignature');
is('a changed backup signature is refused', await createWhy(with_(madeA, 5, flip(madeA[5], 100))), 'BadBackupSignature');
is('a backup signature one byte short is refused', await createWhy(with_(madeA, 5, madeA[5].slice(0, -2))), 'BadBackupSignature');
is('an empty quantum signature is refused', await createWhy(with_(madeA, 4, '0x')), 'BadQuantumSignature');
is('signatures for one number do not make another safe', await createWhy(with_(madeA, 3, 2n)), 'BadQuantumSignature');
is('signatures for one wallet do not make a safe for another', await createWhy(with_(madeA, 0, thief)), 'BadQuantumSignature');
is('a different quantum key is refused', await createWhy(with_(madeA, 1, other.pub)), 'BadQuantumSignature');
is('a different backup key is refused', await createWhy(with_(madeA, 2, toHex(7, { size: 32 }))), 'BadQuantumSignature');
const wrongPlace = createDigest({ chainId: 1, factory, owner: ann.owner, keyHash: ann.q.hash, backup: ann.b.pub, salt: 1n });
is('a signature made for another chain is refused', await createWhy(with_(madeA, 4, ann.q.sign(wrongPlace))), 'BadQuantumSignature');
is('a signature made for another factory is refused', await createWhy(with_(madeA, 4, ann.q.sign(createDigest({ chainId: CHAIN, factory: template, owner: ann.owner, keyHash: ann.q.hash, backup: ann.b.pub, salt: 1n })))), 'BadQuantumSignature');
{
  const r = await run(ann.owner, factory, Fac, 'createSafe', madeA), e = events(r, Fac, 'SafeCreated')[0], k = events(r, Safe, 'KeysReplaced')[0];
  ok('the safe is made where it was promised, and says so', e.safe === A && e.owner === ann.owner && e.keyHash === ann.q.hash && e.backupKey === ann.b.pub && k.byBackup === false && r.logs.length === 2);
  is('money sent there earlier is still there', await balance(A), 5n * OKB);
  is('its code is exactly the ERC-1167 proxy to the template', await pub.getCode({ address: A }), proxy.toLowerCase());
  ok('wallet, keys, factory and number are right', await read(A, Safe, 'owner') === ann.owner && await read(A, Safe, 'keyHash') === ann.q.hash && await read(A, Safe, 'backupKey') === ann.b.pub && await read(A, Safe, 'factory') === factory && await nonceOf(A) === 0n);
  ok('the factory lists it once', await read(factory, Fac, 'isSafe', [A]) && (await read(factory, Fac, 'safesOf', [ann.owner])).join() === A && await read(factory, Fac, 'safeCount') === 1n && await read(factory, Fac, 'safes', [0n]) === A);
}
is('the same safe cannot be made again', await createWhy(madeA), 'CloneFailed');
{
  // the list of a wallet's safes must not hold one that somebody else has the keys of
  const b = quickBackup(), q = quantumKey(), d = createDigest({ chainId: CHAIN, factory, owner: ann.owner, keyHash: q.hash, backup: b, salt: 9n }), s = quickSig(); await vouch(concat([b, d, s]));
  const trap = [ann.owner, q.pub, b, 9n, q.sign(d), s], at = events(await run(thief, factory, Fac, 'createSafe', trap), Fac, 'SafeCreated')[0].safe, listed = (await read(factory, Fac, 'safesOf', [ann.owner])).includes(at);
  is('[F-1] a safe a stranger makes in your name is not in the list of safes your wallet made', listed, false);
  is('that list holds only your own', (await read(factory, Fac, 'safesOf', [ann.owner])).join(), A);
  is('nor is it in the stranger\'s list', (await read(factory, Fac, 'safesOf', [thief])).length, 0);
  is('known limit: such a safe still names your wallet as its owner, so pages must not call every safe that does "yours"', await read(at, Safe, 'owner'), ann.owner);
  // somebody copies your creation and sends it first: the same safe, with your keys, only not in the list
  const p = person(), pb = quickBackup(), pd = createDigest({ chainId: CHAIN, factory, owner: p.owner, keyHash: p.q.hash, backup: pb, salt: 0n }), ps = quickSig(), copied = [p.owner, p.q.pub, pb, 0n, p.q.sign(pd), ps]; await vouch(concat([pb, pd, ps]));
  const same = events(await run(thief, factory, Fac, 'createSafe', copied), Fac, 'SafeCreated')[0].safe;
  ok('your own creation, copied and sent first by a stranger, still makes your safe with your keys', same === await read(factory, Fac, 'addressOf', [p.owner, p.q.hash, pb, 0n]) && await read(same, Safe, 'keyHash') === p.q.hash && await read(same, Safe, 'backupKey') === pb && await tryAct(p, same, [pay(shop, 0n)]) === 'OK' && await createWhy(copied) === 'CloneFailed');
  const z = createDigest({ chainId: CHAIN, factory, owner: Z, keyHash: q.hash, backup: b, salt: 9n }), s0 = quickSig(); await vouch(concat([b, z, s0]));
  is('a safe for nobody is refused', await createWhy([Z, q.pub, b, 9n, q.sign(z), s0]), 'BadKeys');
}

title('Taking over a safe or the template');
const keys3 = [thief, toHex(5, { size: 32 }), toHex(6, { size: 32 })];
is('start() on a safe is refused to anyone', await why(thief, A, Safe, 'start', keys3), 'OnlyFactory');
is('start() on the template is refused to anyone', await why(thief, template, Safe, 'start', keys3), 'OnlyFactory');
is('a safe cannot be started twice, even by the factory', await why(factory, A, Safe, 'start', keys3), 'AlreadyStarted');
is('the template cannot be started, even by the factory', await why(factory, template, Safe, 'start', keys3), 'AlreadyStarted');
is('act() on the template is refused', await tryAct(ann, template, [pay(shop, 0n)]), 'WrongKey');
is('recover() on the template is refused', await why(thief, template, Safe, 'recover', [...keys3, FAR, quickSig(), '0x', '0x' + '00'.repeat(65)]), 'BadBackupSignature');
is('replaceKeys() from outside is refused, to the owner too', await why(ann.owner, A, Safe, 'replaceKeys', keys3), 'OnlySafe');
{
  const imp = await deploy(H.Imposter), r = await pub.simulateContract({ account: thief, address: imp, abi: H.Imposter.abi, functionName: 'clone', args: [template] });
  await run(thief, imp, H.Imposter, 'clone', [template]);
  is('a look-alike proxy to the template cannot be started', await why(thief, imp, H.Imposter, 'forward', [r.result, enc(Safe, 'start', keys3)]), 'OnlyFactory');
  is('and the factory does not know it', await read(factory, Fac, 'isSafe', [r.result]), false);
}

title('Two signatures, for exactly one thing');
const B = await quickSafe(ann, { salt: 2n }); // same wallet, same quantum key
{
  const calls = [pay(shop, OKB)], good = await sign(ann, A, calls), t = (args, from = anyone) => why(from, A, Safe, 'act', args), n = await nonceOf(A);
  const mallory = person(), d = actDigest({ chainId: CHAIN, safe: A, nonce: n, deadline: FAR, calls });
  is('both signatures: allowed, whoever sends it', await t(good, thief), 'OK');
  is('wallet key alone, with another quantum key', await tryAct(ann, A, calls, { q: mallory.q }), 'WrongKey');
  is('wallet key alone, naming the right quantum key', await t(with_(good, 3, mallory.q.sign(d))), 'BadQuantumSignature');
  is('wallet key alone, no quantum signature', await t(with_(good, 3, '0x')), 'BadQuantumSignature');
  is('wallet key alone, sending from the wallet itself', await t(with_(good, 3, '0x' + '00'.repeat(3309)), ann.owner), 'BadQuantumSignature');
  is('quantum key alone, with another wallet', await tryAct(ann, A, calls, { w: mallory.w }), 'BadWalletSignature');
  is('quantum key alone, no wallet signature', await t(with_(good, 4, '0x')), 'BadWalletSignature');
  is('quantum key alone, sending from the wallet itself', await t(with_(good, 4, '0x'), ann.owner), 'BadWalletSignature');
  for (const [what, c] of [['a larger amount', [pay(shop, OKB + 1n)]], ['another receiver', [pay(thief, OKB)]], ['added data', [{ ...calls[0], data: '0x00' }]], ['a call added', [...calls, pay(thief, 1n)]], ['the call twice', [...calls, ...calls]]]) is(`changed after signing: ${what}`, await t(with_(good, 0, c)), 'BadQuantumSignature');
  is('changed after signing: a later deadline', await t(with_(good, 1, FAR - 1n)), 'BadQuantumSignature');
  is('changed after signing: no calls', await t(with_(good, 0, [])), 'NothingToDo');
  const two = await sign(ann, A, [pay(shop, 1n), pay(thief, 2n)]);
  is('changed after signing: the order', await t(with_(two, 0, [...two[0]].reverse())), 'BadQuantumSignature');
  const diff = await sign(ann, A, [pay(shop, 1n)]);
  is('quantum signature of one action with the wallet signature of another', await t(with_(good, 4, diff[4])), 'BadWalletSignature');
  is('and the other way round', await t(with_(good, 3, diff[3])), 'BadQuantumSignature');
  is('for another chain', await tryAct(ann, A, calls, { chainId: 1 }), 'BadQuantumSignature');
  is('for another safe with the same wallet and quantum key', await tryAct(ann, A, calls, { safe: B }), 'BadQuantumSignature');
  is('for a later turn', await tryAct(ann, A, calls, { nonce: n + 1n }), 'BadQuantumSignature');
  is('signatures over a "recover" message', await tryAct(ann, A, calls, { digest: recoverDigest({ chainId: CHAIN, safe: A, nonce: n, deadline: FAR, owner: ann.owner, keyHash: ann.q.hash, backup: ann.b.pub }) }), 'BadQuantumSignature');
  is('signatures over a "create" message', await tryAct(ann, A, calls, { digest: createDigest({ chainId: CHAIN, factory, owner: ann.owner, keyHash: ann.q.hash, backup: ann.b.pub, salt: 1n }) }), 'BadQuantumSignature');
  const at = await now(); await rpc('anvil_setBlockTimestampInterval', [0]);
  is('a deadline that has passed', await tryAct(ann, A, calls, { deadline: at - 1n }), 'Expired'); await rpc('anvil_removeBlockTimestampInterval');
  const r = await run(thief, A, Safe, 'act', good), e = events(r, Safe, 'Acted');
  ok('it is done once: paid, counted, written down', await balance(shop) === OKB && await nonceOf(A) === n + 1n && e.length === 1 && e[0].nonce === n && e[0].digest === d && e[0].calls === 1n);
  is('the same instruction again is refused', await t(good), 'BadQuantumSignature');
  is('and on the other safe', await why(anyone, B, Safe, 'act', good), 'BadQuantumSignature');
}
{
  // any single byte of a good instruction changed, wherever it is: refused, or it still says exactly the same thing
  const good = await sign(ann, A, [pay(shop, 3n), call(shop, ERC, 'transfer', [shop, 5n])]), data = enc(Safe, 'act', good), size = (data.length - 2) / 2; await teach(A, data);
  const plain = (d) => pub.call({ account: anyone, to: A, data: d, gas: GAS }).then(() => true, () => false);
  let passed = 0, tried = 0; const spots = [...Array(4 + 32 * 5 + 700).keys(), ...Array.from({ length: 300 }, () => Math.floor(Math.random() * size))];
  // padding after the last real byte of a field carries no meaning; the test names those that got through and checks they mean the same
  const { decodeFunctionData } = await import('viem'), same = (d) => { try { return JSON.stringify(decodeFunctionData({ abi: Safe.abi, data: d }).args, (k, v) => typeof v === 'bigint' ? String(v) : v) === JSON.stringify(good, (k, v) => typeof v === 'bigint' ? String(v) : v); } catch { return false; } };
  let wrong = 0; for (let i = 0; i < spots.length; i += 40) await Promise.all(spots.slice(i, i + 40).map(async (s) => { const d = flip(data, s); tried++; if (await plain(d)) { passed++; if (!same(d)) wrong++; } }));
  ok(`${tried} instructions with one bit changed: none does anything else (${passed} changed only empty padding)`, wrong === 0 && await plain(data), `${wrong} got through`);
}

title('Wallet signatures');
{
  const N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141n, good = await sign(ann, A, [pay(shop, 1n)]), s = good[4], t = (sig) => why(anyone, A, Safe, 'act', with_(good, 4, sig));
  const r = s.slice(2, 66), S = BigInt('0x' + s.slice(66, 130)), v = parseInt(s.slice(130), 16), hex = (n) => n.toString(16).padStart(64, '0');
  is('the signature as made', await t(s), 'OK');
  is('its mirror twin (high s)', await t('0x' + r + hex(N - S) + (v === 27 ? '1c' : '1b')), 'BadWalletSignature');
  is('the other v', await t(s.slice(0, 130) + '' + s.slice(130, 132).replace(/1b|1c/, (x) => (x === '1b' ? '1c' : '1b'))), 'BadWalletSignature');
  is('v written as 0 or 1 (the page must send 27 or 28)', await t(s.slice(0, 130) + '0' + (v - 27) + ''), 'BadWalletSignature');
  for (const [what, x] of [['all zeros', '0x' + '00'.repeat(65)], ['zeros with v 27', '0x' + '00'.repeat(64) + '1b'], ['r too large', '0x' + 'ff'.repeat(32) + hex(1n) + '1b'], ['64 bytes', s.slice(0, -2)], ['66 bytes', s + '00'], ['10,000 bytes', '0x' + '11'.repeat(10_000)]]) is(`${what}: refused`, await t(x), 'BadWalletSignature');
  const plainSig = await ann.w.sign({ hash: actDigest({ chainId: CHAIN, safe: A, nonce: await nonceOf(A), deadline: FAR, calls: good[0] }) });
  is('a signature of the bare digest, not as a personal message', await t(plainSig), 'BadWalletSignature');
}
{
  const { hashMessage } = await import('viem'), smart = await deploy(H.SmartWallet), p = { ...person(), owner: smart }, s = await quickSafe(p), calls = [pay(shop, 7n)], good = with_(await sign(p, s, calls), 4, '0x1234');
  const signed = hashMessage({ raw: actDigest({ chainId: CHAIN, safe: s, nonce: 0n, deadline: FAR, calls }) }), t = async (a, h = signed, args = good) => { await run(anyone, smart, H.SmartWallet, 'allow', [h, a]); return why(anyone, s, Safe, 'act', args); };
  is('a smart account as the wallet: its yes counts', await t(0), 'OK');
  is('its yes for something else does not', await t(0, zeroHash), 'BadWalletSignature');
  for (const [i, what] of ['', 'a no', 'a revert', 'a yes with extra bytes', 'a yes cut short', 'a yes with dirt in it'].entries()) if (i) is(`${what}: refused`, await t(i), 'BadWalletSignature');
  is('its yes without the quantum key', await t(0, signed, with_(good, 3, '0x' + '11'.repeat(3309))), 'BadQuantumSignature');
  is('its yes to a 65-byte signature too', await t(0, signed, with_(good, 4, '0x' + '22'.repeat(65))), 'OK');
}
{
  // EIP-7702: a stolen wallet key can turn the wallet into code that says yes to everything
  const p = person(), s = await quickSafe(p), yes = await deploy(H.YesWallet), w = createWalletClient({ account: p.w, chain, transport: http(RPC) });
  const authorization = await w.signAuthorization({ contractAddress: yes, executor: 'self' });
  await pub.waitForTransactionReceipt({ hash: await w.sendTransaction({ to: p.owner, authorizationList: [authorization], gas: 200_000n }) });
  is('the wallet now runs code (EIP-7702)', (await pub.getCode({ address: p.owner })).toLowerCase(), concat(['0xef0100', yes]).toLowerCase());
  is('its own signature still works', await tryAct(p, s, [pay(shop, 1n)]), 'OK');
  is('code that says yes to everything still needs the quantum key', await tryAct(p, s, [pay(thief, OKB)], { q: person().q }), 'WrongKey');
  is('and a forged quantum signature is still refused', await why(p.owner, s, Safe, 'act', with_(await sign(p, s, [pay(thief, OKB)]), 3, '0x' + '33'.repeat(3309))), 'BadQuantumSignature');
}

title('Verifiers that are missing or answer oddly');
{
  const good = await sign(ann, A, [pay(shop, 1n)]), was = await pub.getCode({ address: ML }), n = await nonceOf(A); await teach(A, enc(Safe, 'act', good));
  for (const [what, code] of [['no verifier at all', '0x'], ['it reverts', '0x5f5ffd'], ['it runs out of gas', '0xfe'], ['it answers nothing', '0x00'], ['it answers 2', '0x60025f5260205ff3'], ['it answers -1', '0x5f195f5260205ff3'], ['one byte 01', '0x60015f5360015ff3'], ['64 bytes starting with 1', '0x60015f5260405ff3'], ['1 in the first byte', '0x60015f5360205ff3']]) {
    await rpc('anvil_setCode', [ML, code]); const got = await why(anyone, A, Safe, 'act', good, { learn: false }); ok(`${what}: refused`, ['BadQuantumSignature', 'NoAnswer'].includes(got), got);
  }
  await rpc('anvil_setCode', [ML, was]);
  ok('with the verifier back, the same instruction still works', await why(anyone, A, Safe, 'act', good, { learn: false }) === 'OK' && await nonceOf(A) === n);
}

title('Calls back into the safe while it acts');
{
  const p = person(), s = await quickSafe(p), cb = await deploy(H.CallsBack), start = async (d) => run(anyone, cb, H.CallsBack, 'set', [s, d]), seen = async () => [await read(cb, H.CallsBack, 'worked'), name(await read(cb, H.CallsBack, 'reason'))].join();
  const one = await sign(p, s, [pay(cb, OKB)]);
  await start(enc(Safe, 'act', one)); const b0 = await balance(cb); await run(anyone, s, Safe, 'act', one);
  ok('the receiver sends the same instruction again from inside: refused, paid once', await seen() === 'false,BadQuantumSignature' && await balance(cb) === b0 + OKB && await nonceOf(s) === 1n, await seen());
  for (const [what, d, r] of [['replaceKeys', enc(Safe, 'replaceKeys', keys3), 'OnlySafe'], ['start', enc(Safe, 'start', keys3), 'OnlyFactory']]) { await start(d); await act(p, s, [pay(cb, 1n)]); is(`${what}() from inside: refused`, await seen(), `false,${r}`); }
  // the next instruction, already signed by the owner, sent from inside this one
  const n = await nonceOf(s), next = await sign(p, s, [pay(shop, 11n)], { nonce: n + 1n }); await V.ml(next[2], next[3], actDigest({ chainId: CHAIN, safe: s, nonce: n + 1n, deadline: FAR, calls: next[0] }));
  await start(enc(Safe, 'act', next)); const h0 = await balance(shop); await act(p, s, [pay(cb, 1n), pay(shop, 100n)]);
  ok('an instruction signed in advance can run inside the one before it: both are done, once each', await balance(shop) === h0 + 111n && await nonceOf(s) === n + 2n && await seen() === 'true,0x00000000', await seen());
  is('and cannot run again', await why(anyone, s, Safe, 'act', next), 'BadQuantumSignature');
  // recovery from inside: the rest of the batch was signed by the old keys and still finishes
  const m = await nonceOf(s), q = person();
  await start(enc(Safe, 'recover', await rescue(p, s, q, 'wallet', { nonce: m + 1n }))); await act(p, s, [pay(cb, 1n), pay(shop, 1n)]);
  ok('a signed recovery sent from inside works once, and the old keys are out', await seen() === 'true,0x00000000' && await read(s, Safe, 'owner') === q.owner && await nonceOf(s) === m + 2n && await tryAct(p, s, [pay(shop, 1n)]) === 'WrongKey' && await tryAct(q, s, [pay(shop, 1n)]) === 'OK');
}

title('Replacing keys');
{
  const p = person(), s = await quickSafe(p), q = person(), nb = quickBackup(), pending = await sign(p, s, [pay(thief, 1n)], { nonce: 1n });
  const h0 = await balance(shop), r = await act(p, s, [call(s, Safe, 'replaceKeys', [q.owner, q.q.hash, nb]), pay(shop, 21n)]), k = events(r, Safe, 'KeysReplaced')[0];
  ok('through act(): new wallet and keys, and the rest of the same batch is done', k.owner === q.owner && k.keyHash === q.q.hash && k.backupKey === nb && k.byBackup === false && await balance(shop) === h0 + 21n);
  is('the old wallet and quantum key are refused', await tryAct(p, s, [pay(shop, 1n)]), 'WrongKey');
  is('what they signed in advance is refused', await why(anyone, s, Safe, 'act', pending), 'WrongKey');
  is('old wallet with the new quantum key', await tryAct(q, s, [pay(shop, 1n)], { w: p.w }), 'BadWalletSignature');
  is('the new pair works', await tryAct(q, s, [pay(shop, 1n)]), 'OK');
  const o = q.owner, h = q.q.hash;
  for (const [what, a] of [['no wallet', [Z, h, nb]], ['the safe as its own wallet', [s, h, nb]], ['no quantum key', [o, zeroHash, nb]], ['no backup key', [o, h, zeroHash]]]) is(`${what}: refused`, await tryAct(q, s, [call(s, Safe, 'replaceKeys', a)]), 'CallFailed(0) BadKeys');
  is('start() through act(): refused', await tryAct(q, s, [call(s, Safe, 'start', [o, h, nb])]), 'CallFailed(0) OnlyFactory');
  // known limit: keys are proved when a safe is made, not when they are replaced
  is('known limit: a new key nobody holds is accepted, so the page must prove new keys first', await tryAct(q, s, [call(s, Safe, 'replaceKeys', [o, toHex(1, { size: 32 }), toHex(2, { size: 32 })])]), 'OK');
}

title('Recovery: the backup key and one of the other two');
{
  const neu = person(), next = quickBackup(), n = await nonceOf(A), d = recoverDigest({ chainId: CHAIN, safe: A, nonce: n, deadline: FAR, owner: neu.owner, keyHash: neu.q.hash, backup: next }), bs = ann.b.sign(d), t = (a) => why(thief, A, Safe, 'recover', a), own = person();
  const Q = await rescue(ann, A, neu, 'quantum', { bs, next }), W = await rescue(ann, A, neu, 'wallet', { bs, next }), calls = [pay(thief, 1n)], signed = await sign(ann, A, calls), ahead = await sign(ann, A, calls, { nonce: n + 1n });
  is('backup and quantum key, whoever sends it', await t(Q), 'OK'); is('backup key and wallet, whoever sends it', await t(W), 'OK');
  for (const [form, g] of [['with the quantum key', Q], ['with the wallet', W]]) {
    for (const [what, i, v] of [['another wallet', 0, thief], ['another quantum key', 1, ann.q.hash], ['another backup key', 2, ann.b.pub], ['another deadline', 3, FAR - 1n], ['one bit of the backup signature', 4, flip(bs, 5000)], ['a short backup signature', 4, bs.slice(0, -2)], ['no backup signature', 4, '0x']]) is(`${form}, changed after signing: ${what}`, await t(with_(g, i, v)), 'BadBackupSignature');
    is(`${form}, too late`, await t(with_(g, 3, 1n)), 'Expired'); is(`${form}, on another safe with the same wallet and quantum key`, await why(thief, B, Safe, 'recover', g), 'BadBackupSignature');
  }
  // the second signature must be the named key's own, over this recovery
  const zeros = (k) => '0x' + '00'.repeat(k), strangerQ = own.q.sign(d), strangerW = await own.w.signMessage({ message: { raw: d } });
  for (const [what, key, sig, want] of [
    ['nothing at all', '0x', '0x', 'BadWalletSignature'], ['65 zeros', '0x', zeros(65), 'BadWalletSignature'], ['zeros with v 27', '0x', zeros(64) + '1b', 'BadWalletSignature'], ['junk', '0x', '0x' + 'ab'.repeat(500), 'BadWalletSignature'],
    ['another wallet\'s signature', '0x', strangerW, 'BadWalletSignature'], ['the new wallet\'s signature', '0x', await neu.w.signMessage({ message: { raw: d } }), 'BadWalletSignature'], ['the wallet\'s signature of an act()', '0x', signed[4], 'BadWalletSignature'],
    ['the backup signature again, as the wallet\'s', '0x', bs, 'BadWalletSignature'], ['the backup signature again, as the quantum key\'s', ann.q.pub, bs, 'BadQuantumSignature'], ['the first 3,309 bytes of the backup signature', ann.q.pub, bs.slice(0, 2 + 3309 * 2), 'BadQuantumSignature'], ['the backup key as the quantum key', ann.b.pub, bs, 'WrongKey'],
    ['the right quantum signature, its key left out', '0x', Q[6], 'BadWalletSignature'], ['the right wallet signature with the quantum key named', ann.q.pub, W[6], 'BadQuantumSignature'], ['the quantum key named, no signature', ann.q.pub, '0x', 'BadQuantumSignature'],
    ['another quantum key and its signature', own.q.pub, strangerQ, 'WrongKey'], ['the new quantum key and its signature', neu.q.pub, neu.q.sign(d), 'WrongKey'], ['the right key with another key\'s signature', ann.q.pub, strangerQ, 'BadQuantumSignature'],
    ['the quantum key\'s signature of an act()', ann.q.pub, signed[3], 'BadQuantumSignature'], ['one bit of the quantum signature', ann.q.pub, flip(Q[6], 9), 'BadQuantumSignature'], ['the key with a byte cut off', ann.q.pub.slice(0, -2), Q[6], 'WrongKey'], ['one byte as the key', '0x00', W[6], 'WrongKey']
  ]) is(`backup key plus ${what}`, await t([...Q.slice(0, 5), key, sig]), want);
  for (const [what, x] of [['turn', { nonce: n + 1n }], ['chain', { chainId: 1 }]]) for (const second of ['quantum', 'wallet']) { const g = await rescue(ann, A, neu, second, { ...x, next, bs: quickSig() }); is(`signed for another ${what}: the ${second} signature does not count here`, await t([...Q.slice(0, 5), ...g.slice(5)]), second === 'quantum' ? 'BadQuantumSignature' : 'BadWalletSignature'); }
  is('two good second signatures without the backup key', `${await t(with_(Q, 4, Q[6]))} ${await t(with_(W, 4, zeros(7856)))}`, 'BadBackupSignature BadBackupSignature');
  is('recovery signatures do not pay anyone: refused by act()', await why(thief, A, Safe, 'act', [calls, FAR, ann.q.pub, Q[6], W[6]]), 'BadQuantumSignature');
  is('nor does the backup signature', await why(thief, A, Safe, 'act', with_(signed, 3, bs)), 'BadQuantumSignature');

  const bal = await balance(A), r = await run(thief, A, Safe, 'recover', Q), k = events(r, Safe, 'KeysReplaced')[0];
  ok('recovery: new wallet and keys, marked as made by the backup key, no money moved, one turn used', k.byBackup === true && await read(A, Safe, 'owner') === neu.owner && await read(A, Safe, 'keyHash') === neu.q.hash && await read(A, Safe, 'backupKey') === next && await balance(A) === bal && await nonceOf(A) === n + 1n);
  is('the same recovery again, in either form, is refused', `${await t(Q)} ${await t(W)}`, 'BadBackupSignature BadBackupSignature');
  is('everything the old keys signed is void', `${await why(anyone, A, Safe, 'act', signed)} ${await why(anyone, A, Safe, 'act', ahead)}`, 'WrongKey WrongKey');
  is('the old wallet and quantum key cannot recover it back', `${await t(await rescue(ann, A, ann, 'quantum', { bs: quickSig() }))} ${await t(await rescue(ann, A, ann, 'wallet', { bs: quickSig() }))}`, 'BadBackupSignature BadBackupSignature');
  is('even with the new backup key they do not count', `${await t(await rescue(ann, A, ann, 'quantum'))} ${await t(await rescue(ann, A, ann, 'wallet'))}`, 'WrongKey BadWalletSignature');
  is('the new keys work', await tryAct(neu, A, [pay(shop, 1n)]), 'OK');
}
{
  for (const [what, a, want] of [['no wallet', { owner: Z }, 'BadKeys'], ['the safe as its own wallet', { owner: B }, 'BadKeys'], ['no quantum key', { q: { hash: zeroHash } }, 'BadKeys'], ['no backup key', {}, 'BadKeys']]) is(`recovering to ${what}: refused`, await why(anyone, B, Safe, 'recover', await rescue(ann, B, { ...person(), ...a }, 'wallet', what === 'no backup key' ? { next: zeroHash } : {})), want);
  // a thief with the wallet races a recovery made with the backup and quantum key: nothing the thief sends first gets in the way
  const p = person(), s = await quickSafe(p), next = person(), go = await rescue(p, s, next, 'quantum'), bad = person(), w = createWalletClient({ account: p.w, chain, transport: http(RPC) });
  const tries = [await why(p.owner, s, Safe, 'act', await sign(p, s, [pay(thief, OKB)], { q: bad.q })), await why(p.owner, s, Safe, 'replaceKeys', keys3), await why(p.owner, s, Safe, 'recover', await rescue(p, s, bad, 'wallet', { bs: quickSig() })), await why(p.owner, s, Safe, 'recover', await rescue(p, s, bad, 'wallet', { next: go[2], bs: go[4] }))];
  is('a wallet thief racing the recovery: act, replaceKeys, recover, and reusing the backup signature just seen', tries.join(), 'WrongKey,OnlySafe,BadBackupSignature,BadBackupSignature');
  const authorization = await w.signAuthorization({ contractAddress: await deploy(H.YesWallet), executor: 'self' }); await pub.waitForTransactionReceipt({ hash: await w.sendTransaction({ to: p.owner, authorizationList: [authorization], gas: 200_000n }) });
  is('turning the stolen wallet into code that says yes to everything does not help the thief', await why(p.owner, s, Safe, 'recover', await rescue(p, s, bad, 'wallet', { bs: quickSig() })), 'BadBackupSignature');
  // the thief may finish the owner's own recovery with the wallet's signature: it still sets the owner's new keys
  const asMine = await rescue(p, s, next, 'wallet', { next: go[2], bs: go[4] }), snap = await rpc('evm_snapshot'); await run(thief, s, Safe, 'recover', asMine); is('completing the owner\'s recovery for them only sets the owner\'s new keys', await read(s, Safe, 'owner'), next.owner); await rpc('evm_revert', [snap]);
  await run(anyone, s, Safe, 'recover', go); ok('the recovery goes through and the thief is out', await read(s, Safe, 'owner') === next.owner && await nonceOf(s) === 1n && await tryAct(p, s, [pay(thief, 1n)]) === 'WrongKey' && await tryAct(next, s, [pay(shop, 1n)]) === 'OK');
}
{
  // a smart account as the wallet
  const { hashMessage } = await import('viem'), smart = await deploy(H.SmartWallet), p = { ...person(), owner: smart }, s = await quickSafe(p), next = person(), good = with_(await rescue(p, s, next, 'wallet'), 6, '0x1234'), hash = hashMessage({ raw: recoverDigest({ chainId: CHAIN, safe: s, nonce: 0n, deadline: FAR, owner: next.owner, keyHash: next.q.hash, backup: good[2] }) });
  const t = async (h, a, args = good) => { await run(anyone, smart, H.SmartWallet, 'allow', [h, a]); return why(anyone, s, Safe, 'recover', args); };
  is('recovery with a smart account: its yes counts, with the backup key', await t(hash, 0), 'OK'); is('its yes for something else does not', await t(zeroHash, 0), 'BadWalletSignature');
  for (const [i, what] of ['', 'a no', 'a revert', 'a yes with extra bytes', 'a yes cut short', 'a yes with dirt in it'].entries()) if (i) is(`${what}: refused`, await t(hash, i), 'BadWalletSignature');
  is('its yes without the backup key', await t(hash, 0, with_(good, 4, quickSig())), 'BadBackupSignature');
}
{
  // odd answers from the backup verifier, then from the other one
  const p = person(), s = await quickSafe(p), good = await rescue(p, s, person(), 'quantum'), data = enc(Safe, 'recover', good); await teach(s, data);
  for (const [at, want] of [[SLH, 'BadBackupSignature'], [ML, 'BadQuantumSignature']]) { const was = await pub.getCode({ address: at }), got = []; for (const code of ['0x', '0x5f5ffd', '0xfe', '0x00', '0x60025f5260205ff3', '0x60015f5360015ff3', '0x60015f5260405ff3']) { await rpc('anvil_setCode', [at, code]); got.push(await why(anyone, s, Safe, 'recover', good, { learn: false })); } await rpc('anvil_setCode', [at, was]); ok(`the ${at === SLH ? 'backup' : 'quantum'} verifier missing, reverting or answering oddly: recovery refused`, got.every((x) => x === want), got.join()); }
  ok('afterwards the same recovery still works, no turn used', await why(anyone, s, Safe, 'recover', good, { learn: false }) === 'OK' && await nonceOf(s) === 0n);
  const pinch = await deploy(H.Pinch); let half = 0, no = 0, done = 0; for (let g = 30_000n; g < 400_000n; g += 6_000n) { const snap = await rpc('evm_snapshot'), r = await submit(anyone, pinch, enc(H.Pinch, 'pass', [s, g, data])); if (r.status === 'success') { const n = await nonceOf(s), changed = await read(s, Safe, 'owner') === good[0] && await read(s, Safe, 'keyHash') === good[1] && await read(s, Safe, 'backupKey') === good[2]; if (n === 1n && changed) done++; else if (n === 0n && await read(s, Safe, 'owner') === p.owner) no++; else half++; } await rpc('evm_revert', [snap]); }
  ok(`any amount of gas: recovered whole or not at all (${done} done, ${no} refused)`, half === 0 && done > 3 && no > 3, `${half} half done`);
}
{
  // which keys are enough for what. A key that is not held is replaced by one of the thief's own, and every way in is tried
  const p = person(), s = await quickSafe(p), own = person(), junk = quickSig(), got = [];
  for (const [held, w, q, b] of [['nothing', 0, 0, 0], ['wallet', 1, 0, 0], ['quantum', 0, 1, 0], ['backup', 0, 0, 1], ['wallet+quantum', 1, 1, 0], ['wallet+backup', 1, 0, 1], ['quantum+backup', 0, 1, 1]]) {
    const have = { w: w ? p.w : own.w, q: q ? p.q : own.q, owner: own.owner }, any = async (list) => { for (const x of list) if (await x === 'OK') return true; return false; }, forged = '0x' + '44'.repeat(3309);
    const pays = await sign(have, s, [pay(shop, 1n)]), swap = await sign(have, s, [call(s, Safe, 'replaceKeys', keys3)]), o = b ? {} : { bs: junk }, viaQ = await rescue(have, s, own, 'quantum', o), viaW = await rescue(have, s, own, 'wallet', o);
    const both = (a) => (q ? [a] : [a, with_(with_(a, 2, p.q.pub), 3, forged)]), go = (fn, a) => why(have.w.address, s, Safe, fn, a);
    const move = await any(both(pays).map((a) => go('act', a))), viaAct = await any(both(swap).map((a) => go('act', a))), viaRecover = await any([viaQ, viaW, with_(with_(viaQ, 5, p.q.pub), 6, q ? viaQ[6] : forged), with_(viaW, 6, '0x')].map((a) => go('recover', a)));
    got.push(`${held}: ${[move && 'pay', viaAct && 'replace', viaRecover && 'recover'].filter(Boolean).join('+') || '-'}`);
  }
  is('one key does nothing, any two are enough, so losing any two is final', got.join(' | '), 'nothing: - | wallet: - | quantum: - | backup: - | wallet+quantum: pay+replace | wallet+backup: recover | quantum+backup: recover');
  is('with only the backup key lost, the other two set a new one', await tryAct(p, s, [call(s, Safe, 'replaceKeys', [p.owner, p.q.hash, quickBackup()])]), 'OK');
}

title('Batches, gas and size');
const heavy = await deploy(H.Heavy);
{
  const p = person(), s = await quickSafe(p), h0 = await balance(shop);
  is('one call failing', await tryAct(p, s, [pay(shop, OKB), pay(shop, 1000n * OKB)]), 'CallFailed(1) empty');
  const args = await sign(p, s, [pay(shop, OKB), pay(shop, 1000n * OKB)]), data = enc(Safe, 'act', args); await teach(s, data); const r = await submit(anyone, s, data);
  ok('undoes the whole batch and does not use the turn', r.status === 'reverted' && await balance(shop) === h0 && await nonceOf(s) === 0n);
  await rich(s, 2000n * OKB); is('known limit: an instruction that failed can still be sent until its deadline', await why(thief, s, Safe, 'act', args), 'OK'); await rich(s, 10n * OKB);
  // whoever sends it chooses the gas: every amount must give all of it or nothing
  const work = await sign(p, s, [pay(shop, 1n), call(heavy, H.Heavy, 'work', [20n])]), wd = enc(Safe, 'act', work), pinch = await deploy(H.Pinch); await teach(s, wd);
  const snap = await rpc('evm_snapshot'); let half = 0, done = 0, no = 0, id = snap;
  for (let g = 5_000n; g < 700_000n; g += g < 80_000n ? 3_000n : 20_000n) {
    const b = await balance(shop), d = await read(heavy, H.Heavy, 'done'), q = await submit(anyone, pinch, enc(H.Pinch, 'pass', [s, g, wd])), n = await nonceOf(s), paid = await balance(shop) - b, did = await read(heavy, H.Heavy, 'done') - d;
    if (q.status !== 'success') continue; if (n === 1n && paid === 1n && did === 1n) { done++; await rpc('evm_revert', [id]); id = await rpc('evm_snapshot'); } else if (n === 0n && !paid && !did) no++; else half++;
  }
  ok(`any amount of gas: all or nothing, never a used turn with work undone (${done} done, ${no} refused)`, half === 0 && done > 3 && no > 10, `${half} half done`);
  const swallow = await sign(p, s, [call(heavy, H.Heavy, 'tryWork', [20n])]), sd = enc(Safe, 'act', swallow); await teach(s, sd); let empty = false;
  for (let g = 60_000n; g < 700_000n && !empty; g += 5_000n) { const d = await read(heavy, H.Heavy, 'done'); await submit(thief, pinch, enc(H.Pinch, 'pass', [s, g, sd])); if (await nonceOf(s) === 1n) empty = await read(heavy, H.Heavy, 'done') === d; }
  ok('known limit: a called contract that hides its own failures can be starved of gas by the sender', empty);
  await act(p, s, [call(heavy, H.Heavy, 'size', ['0x' + '5a'.repeat(100_000)])], { gas: 25_000_000n }); is('100,000 bytes of data arrive whole', await read(heavy, H.Heavy, 'done'), 100_000n);
  is('a call that returns a megabyte', await tryAct(p, s, [call(heavy, H.Heavy, 'flood', [1_000_000n, true])], { gas: 25_000_000n }), 'OK');
  is('a call that reverts with a lot of data', (await tryAct(p, s, [call(heavy, H.Heavy, 'flood', [100_000n, false])], { gas: 25_000_000n })).slice(0, 13), 'CallFailed(0)');
  is('60 payments in one instruction', await tryAct(p, s, Array.from({ length: 60 }, (_, i) => pay(toHex(0xabc000 + i, { size: 20 }), 1n))), 'OK');
  is('known limit: a call to an address without code does nothing and is counted as done', await tryAct(p, s, [call(shop, ERC, 'transfer', [shop, 1n])]), 'OK');
}

title('Tokens and OKB');
const ft = await deploy(ERC, ['USDT0', 6]);
{
  const p = person(), s = await quickSafe(p), t = await deploy(H.FalseToken), silent = await deploy(H.SilentToken), wrapped = await deploy(H.Wrapped), nft = await deploy(H.Nft);
  for (const x of [ft, silent, t]) await run(anyone, x, H.SilentToken, 'mint', [s, 100n]);
  await act(p, s, [call(ft, ERC, 'transfer', [shop, 30n]), call(silent, H.SilentToken, 'transfer', [shop, 40n])]);
  ok('a normal token and one that returns nothing', await read(ft, ERC, 'balanceOf', [shop]) === 30n && await read(silent, H.SilentToken, 'balanceOf', [shop]) === 40n);
  is('more than the safe has: refused', (await tryAct(p, s, [call(ft, ERC, 'transfer', [shop, 71n])])).slice(0, 13), 'CallFailed(0)');
  await act(p, s, [call(t, H.FalseToken, 'transfer', [shop, 100n])]);
  ok('known limit: a token that says "false" moves nothing, stays in the safe, and the turn is used', await read(t, H.FalseToken, 'balanceOf', [s]) === 100n && await nonceOf(s) === 2n);
  const r = await submit(anyone, s, '0x', 5n); ok('OKB in: accepted and written down', events(r, Safe, 'Received')[0]?.amount === 5n);
  is('OKB with unknown data: refused', await pub.call({ account: anyone, to: s, data: '0x12345678', value: 1n }).then(() => 'OK', () => 'refused'), 'refused');
  await act(p, s, [call(wrapped, H.Wrapped, 'deposit', [], OKB)]); const b0 = await balance(s); await act(p, s, [call(wrapped, H.Wrapped, 'withdraw', [OKB])]);
  is('the safe can wrap OKB and unwrap it (paid back with 2,300 gas)', await balance(s), b0 + OKB);
  is('known limit: another contract paying the safe with only 2,300 gas is refused', await why(anyone, wrapped, H.Wrapped, 'pay', [s], { value: 1n }), 'empty');
  await run(anyone, nft, H.Nft, 'mint', [anyone, 1n]);
  is('NFTs: a "safe" transfer in is refused, so none gets there by that road', (await why(anyone, nft, H.Nft, 'safeTransferFrom', [anyone, s, 1n])) === 'OK', false);
  await run(anyone, nft, H.Nft, 'transferFrom', [anyone, s, 1n]); await act(p, s, [call(nft, H.Nft, 'transferFrom', [s, shop, 1n])]);
  is('and one sent the plain way can be moved out again', await read(nft, H.Nft, 'ownerOf', [1n]), shop);
}

title('A safe that owns Latch vaults');
{
  const Factory = uni('v3-core/artifacts/contracts/UniswapV3Factory.sol/UniswapV3Factory.json'), Pool = uni('v3-core/artifacts/contracts/UniswapV3Pool.sol/UniswapV3Pool.json'), Router = uni('swap-router-contracts/artifacts/contracts/SwapRouter02.sol/SwapRouter02.json');
  const usdt = await deploy(ERC, ['USDT0', 6]), wokb = await deploy(ERC, ['WOKB', 18]), uf = await deploy(Factory), router = await deploy(Router, [anyone, uf, anyone, wokb]), driver = await deploy(Driver), bot = await rich(privateKeyToAccount(generatePrivateKey()).address), treasury = privateKeyToAccount(generatePrivateKey()).address;
  await run(anyone, uf, Factory, 'createPool', [usdt, wokb, 500]); const pool = await read(uf, Factory, 'getPool', [usdt, wokb, 500]), first = BigInt(usdt) < BigInt(wokb);
  await run(anyone, pool, Pool, 'initialize', [BigInt(Math.floor(Math.sqrt(first ? 1e12 / 80 : 80 / 1e12) * 2 ** 48)) * 2n ** 48n]); await run(anyone, pool, Pool, 'increaseObservationCardinalityNext', [50]);
  for (const t of [usdt, wokb]) { await run(anyone, t, ERC, 'mint', [anyone, 10n ** 30n]); await run(anyone, t, ERC, 'approve', [driver, 2n ** 256n - 1n]); }
  await run(anyone, driver, Driver, 'addLiquidity', [pool, -887270, 887270, 10n ** 16n]);
  const proc = await deploy(Proc); await run(anyone, proc, Proc, 'tape', [2n, JSON.parse(text('circuits/circuit2.json')).netlist, 16, 3]);
  const vf = await deploy(VaultFac, [{ processor: proc, circuitId: 2n, router, pool, quoteToken: usdt, baseToken: wokb, treasury, hostedKeeper: bot, twapWindow: 1800, slippageBps: 100n, minBuy: U, minSell: 10n ** 16n }]);
  const wait = async (s) => { await rpc('evm_increaseTime', [s]); await rpc('evm_mine'); }; await wait(2100);
  const p = person(), s = await quickSafe(p), usd = (a) => read(usdt, ERC, 'balanceOf', [a]), okb = (a) => read(wokb, ERC, 'balanceOf', [a]);
  const rules = (savings, base = 2n * U) => [0, 0, savings, base, base, 10n * U, 100n * U, 120n * U, 0n, Z];
  await run(anyone, usdt, ERC, 'mint', [s, 100n * U]);

  await act(p, s, [call(vf, VaultFac, 'createVault', rules(s))]); const [v] = await read(vf, VaultFac, 'vaultsOf', [s]);
  ok('the safe creates a vault: it owns it, and what is bought comes to the safe', await read(v, Vault, 'owner') === s && await read(v, Vault, 'savings') === s && await read(vf, VaultFac, 'isVault', [v]));
  await act(p, s, [call(usdt, ERC, 'transfer', [v, 20n * U])]); is('adding money', await usd(v), 20n * U);
  await run(bot, v, Vault, 'tick'); const bought = await okb(s); ok('the bot trades and the OKB lands in the safe', bought > 0n && await usd(v) < 18n * U);
  await act(p, s, [call(wokb, ERC, 'transfer', [shop, bought])]); is('from where it can be sent on, with both signatures', await okb(shop), bought);
  await act(p, s, [call(v, Vault, 'setStrategy', [U, U, 5n * U, 90n * U, 110n * U, 60n, 1]), call(v, Vault, 'setMaxSlippage', [50n])]);
  ok('changing rules', await read(v, Vault, 'baseAmount') === U && await read(v, Vault, 'mode') === 1 && await read(v, Vault, 'maxSlippageBps') === 50n);
  is('limits still only go down', await tryAct(p, s, [call(v, Vault, 'setStrategy', [U, 9n * U, 9n * U, 90n * U, 110n * U, 60n, 1])]), 'CallFailed(0) CapRaised');
  await act(p, s, [call(v, Vault, 'setPaused', [true])]); ok('pausing stops the bot', await read(v, Vault, 'paused') && await why(bot, v, Vault, 'tick') !== 'OK');
  for (const [who, a] of [['the stolen wallet', p.owner], ['the bot', bot], ['a stranger', thief]]) is(`${who} cannot take money out of the safe's vault`, await why(a, v, Vault, 'withdraw', [usdt, a, U]), 'NotOwner');
  is('nor hand the vault to itself', `${await why(p.owner, v, Vault, 'transferOwnership', [p.owner])} ${await why(p.owner, v, Vault, 'acceptOwnership')}`, 'NotOwner NotOwner');
  const left = await usd(v), u0 = await usd(s); await act(p, s, [call(v, Vault, 'withdraw', [usdt, s, 2n ** 256n - 1n])]); ok('taking everything out, back to the safe', await usd(v) === 0n && await usd(s) === u0 + left);

  // a vault made earlier with a plain wallet, moved to the safe
  const w = p.owner; await run(w, vf, VaultFac, 'createVault', rules(w)); const [old] = await read(vf, VaultFac, 'vaultsOf', [w]); await run(anyone, usdt, ERC, 'mint', [old, 30n * U]);
  is('the safe cannot accept a vault nobody offered', await tryAct(p, s, [call(old, Vault, 'acceptOwnership')]), 'CallFailed(0) NotOwner');
  await run(w, old, Vault, 'transferOwnership', [s]);
  is('until the safe accepts, the wallet still owns it', await read(old, Vault, 'owner'), getAddress(w)); is('and could offer it to someone else', await why(w, old, Vault, 'transferOwnership', [thief]), 'OK');
  await act(p, s, [call(old, Vault, 'acceptOwnership')]);
  ok('the safe accepts: now only the safe owns it', await read(old, Vault, 'owner') === s && await read(old, Vault, 'pendingOwner') === Z && await why(w, old, Vault, 'withdraw', [usdt, w, U]) === 'NotOwner' && await why(w, old, Vault, 'transferOwnership', [w]) === 'NotOwner');
  await run(bot, old, Vault, 'tick'); ok('known limit: a moved vault still sends what it buys to the wallet it was made with', await okb(w) > 0n && await okb(s) === 0n && await read(old, Vault, 'savings') === getAddress(w));
  await act(p, s, [call(old, Vault, 'setPaused', [true]), call(old, Vault, 'withdraw', [usdt, s, 2n ** 256n - 1n])]); is('so pause it and take the money into the safe, in one instruction', await usd(old), 0n);
  // the vault comes along when the keys are replaced
  const q = person(); await run(anyone, s, Safe, 'recover', await rescue(p, s, q, 'quantum')); await act(q, s, [call(v, Vault, 'transferOwnership', [q.owner])]); await run(await rich(q.owner), v, Vault, 'acceptOwnership');
  is('after a recovery the new keys control the vaults, and can hand one back to a wallet', await read(v, Vault, 'owner'), q.owner);
}

title('The public challenge');
{
  const p = person(), s = await quickSafe(p, { holds: 5n * OKB }), ch = await deploy(Chal, [s]), take = [pay(thief, 5n * OKB)], stats = async () => [await read(ch, Chal, 'tries'), await read(ch, Chal, 'people'), await read(ch, Chal, 'opened')].join();
  const forged = with_(await sign(p, s, take), 3, '0x' + '55'.repeat(3309)), r = await run(thief, ch, Chal, 'tryToOpen', forged), e = events(r, Chal, 'Tried')[0];
  ok('the published wallet key is not enough: the prize stays and the refusal is written down', e.opened === false && e.by === thief && e.number === 1n && name(e.reason) === 'BadQuantumSignature' && await balance(s) === 5n * OKB && await nonceOf(s) === 0n);
  for (const [what, args, want] of [['another quantum key', await sign(p, s, take, { q: person().q }), 'WrongKey'], ['an old deadline', with_(forged, 1, 1n), 'Expired'], ['nothing', with_(forged, 0, []), 'NothingToDo']]) is(`${what}: refused as ${want}`, name(events(await run(thief, ch, Chal, 'tryToOpen', args), Chal, 'Tried')[0].reason), want);
  await run(anyone, ch, Chal, 'tryToOpen', forged); is('tries and people are counted', await stats(), '5,2,0'); is('tries of one person', await read(ch, Chal, 'triesBy', [thief]), 4n);
  is('the first refused try of each person is kept, for the badge', [await read(ch, Chal, 'firstRefused', [thief]), await read(ch, Chal, 'firstRefused', [anyone]), await read(ch, Chal, 'firstRefused', [ann.owner])].join(), '1,5,0');
  is('the challenge contract has no power over the safe', await why(ch, s, Safe, 'act', forged), 'BadQuantumSignature');

  // a good try, sent with too little gas, must not be written down as "the safe said no"
  await rpc('anvil_setCode', [ML, H.SlowVerifier.runtime]);
  const good = await sign(p, s, [pay(shop, 1n), call(heavy, H.Heavy, 'work', [60n])]), data = enc(Chal, 'tryToOpen', good), pinch = await deploy(H.Pinch); await teach(ch, data);
  const wrong = new Set(), t0 = await stats(); let opened = 0, undone = 0;
  const gases = []; for (let g = 30_000n; g < 110_000n; g += 211n) gases.push(g); for (let g = 110_000n; g < 2_400_000n; g += 15_000n) gases.push(g);
  for (let i = 0; i < gases.length; i += 40) await Promise.all(gases.slice(i, i + 40).map(async (g) => {
    const { data: raw } = await pub.call({ account: thief, to: pinch, data: enc(H.Pinch, 'pass', [ch, g, data]), gas: 20_000_000n }), { decodeFunctionResult } = await import('viem'), [did, res] = decodeFunctionResult({ abi: H.Pinch.abi, functionName: 'pass', data: raw });
    if (!did) undone++; else if (BigInt(res) === 1n) opened++; else wrong.add(g);
  }));
  ok(`[F-2] a good try sent with too little gas is never recorded as a refusal (${undone} undone, ${opened} opened)`, wrong.size === 0 && opened > 10, `${wrong.size} amounts of gas, from ${[...wrong].reduce((a, b) => (a < b ? a : b), 10n ** 9n)} to ${[...wrong].reduce((a, b) => (a > b ? a : b), 0n)}, record a refusal`);
  const guess = BigInt(await rpc('eth_estimateGas', [{ from: thief, to: ch, data }])), est = await pub.simulateContract({ account: thief, address: ch, abi: Chal.abi, functionName: 'tryToOpen', args: good, gas: guess }).then((x) => x.result, () => 'reverts');
  is('[F-2] a good try sent with the gas a wallet suggests opens the safe', est, true);
  is('[F-2] both signatures right but the payment impossible: not recorded as a refusal', await why(thief, ch, Chal, 'tryToOpen', await sign(p, s, [pay(shop, 100n * OKB)])) === 'OK' ? 'recorded' : 'undone', 'undone');
  is('none of that changed the record', `${await stats()} ${await read(ch, Chal, 'firstRefused', [thief])}`, `${t0} 1`);
  const h0 = await balance(shop), w = await run(thief, ch, Chal, 'tryToOpen', good), we = events(w, Chal, 'Tried')[0];
  ok('with both keys the safe opens, and that is recorded too', we.opened === true && we.reason === '0x00000000' && await balance(shop) === h0 + 1n && await read(ch, Chal, 'opened') === 1n);
  await act(p, s, [pay(shop, 1n)]); is('known limit: opening the safe directly is not counted by the challenge', await read(ch, Chal, 'opened'), 1n);
}

console.log(bad ? `\n${bad} of ${count} checks FAILED` : `\nall ${count} checks passed`); process.exit(bad ? 1 : 0);
