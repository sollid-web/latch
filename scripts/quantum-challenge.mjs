#!/usr/bin/env node
// The steps behind scripts/golive-quantum.sh. Use that script: it runs these in order, rehearses them and asks before anything is sent.
//   read only:   ready · proof [factory] · check-factory <address> · check-challenge · status · withdraw-plan <file>
//   files only:  save-factory <address> · keys · note-challenge <address> <tx> · note-badge <address> <tx> · publish
//   sends:       safe · withdraw-send <file>
//   local copy:  rehearse-try · rehearse-badge · rehearse-recover
// Settings come from the environment: RPC, WEB_CONFIG, KEYS_DIR, ARTIFACTS (forge's output folder), OWNER_PRIVATE_KEY,
// QUANTUM_PASSWORD, and LOCAL_COPY=1 on a local copy of mainnet, where a stand-in answers for the post-quantum verifiers.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { concat, createPublicClient, createWalletClient, defineChain, encodeFunctionData, erc20Abi, formatEther, formatUnits, getAddress, http, keccak256, pad, parseAbi, parseEventLogs, toHex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { BADGE, CHALLENGE, SAFE, SAFE_FACTORY, actDigest, backupKey, createDigest, openKey, quantumKey, recoverDigest, sealKey } from '../web/quantum.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), env = process.env;
const RPC = env.RPC || 'https://rpc.xlayer.tech', CONFIG = env.WEB_CONFIG || path.join(root, 'deployments/web-config.json');
const KEYS = env.KEYS_DIR || path.join(root, 'challenge-keys'), LOCAL = env.LOCAL_COPY === '1';
const EVERYDAY = path.join(KEYS, 'everyday-key.json'), BACKUP = path.join(KEYS, 'backup-key.json'), PROGRESS = path.join(KEYS, 'progress.json');
const chain = defineChain({ id: 196, name: 'X Layer', nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: http(RPC, { retryCount: 4, timeout: 30_000 }), pollingInterval: LOCAL ? 100 : 1000, cacheTime: 0 });
class Stop extends Error {}
const stop = (m) => { throw new Stop(m); };
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const config = () => readJson(CONFIG);
const read = (address, abi, functionName, args = [], more = {}) => pub.readContract({ address, abi, functionName, args, ...more });
const reason = (e) => e.walk?.((x) => x.data?.errorName)?.data?.errorName || e.shortMessage || e.message;
const chainTime = async () => (await pub.getBlock()).timestamp;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Public nodes can answer from just before a transaction: ask again until the answer is the expected one. */
async function settled(ask, expected) {
  for (let i = 0; ; i++) { const got = await ask(); if (expected(got) || i === 9) return got; await wait(LOCAL ? 100 : 2000); }
}
/** Replace a file in one step, so a stop halfway never leaves half a file. */
function put(file, text, mode) { fs.writeFileSync(file + '.new', text, { mode }); fs.renameSync(file + '.new', file); }
const progress = (more) => { const p = { ...readJson(PROGRESS), ...more }; if (more) put(PROGRESS, JSON.stringify(p, null, 2) + '\n', 0o600); return p; };
function saveConfig(more) {
  const was = fs.readFileSync(CONFIG, 'utf8'), text = JSON.stringify({ ...JSON.parse(was), ...more }, null, 2) + (was.endsWith('\n') ? '\n' : '');
  for (const { key } of privateKeys()) if (text.toLowerCase().includes(key.slice(2))) stop('the website settings would contain one of your private keys. Nothing was written');
  put(CONFIG, text, 0o644);
}
const owner = () => { try { return privateKeyToAccount(hexKey(env.OWNER_PRIVATE_KEY)); } catch { stop('OWNER_PRIVATE_KEY in keeper/.env is missing or not a private key'); } };
const hexKey = (k) => '0x' + String(k).trim().toLowerCase().replace(/^0x/, '');
const teacher = async () => {
  if (!LOCAL) return null;
  if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(RPC)) stop('the stand-in verifiers are only for a local copy');
  return (await import('../audit/quantum/verifier.mjs')).verifiers(RPC);
};
/** Try the transaction first, then send it from the owner's wallet and wait until it is on chain. */
async function send(address, abi, functionName, args, onSent) {
  const account = owner(), w = createWalletClient({ account, chain, transport: http(RPC, { retryCount: 0, timeout: 60_000 }) });
  await (await teacher())?.teach(address, encodeFunctionData({ abi, functionName, args }));
  let gas; try { await pub.simulateContract({ address, abi, functionName, args, account }); gas = await pub.estimateContractGas({ address, abi, functionName, args, account }); }
  catch (e) { stop(`X Layer would refuse this (${reason(e)}). Nothing was sent`); }
  const hash = await w.writeContract({ address, abi, functionName, args, gas: (gas * 13n) / 10n });
  onSent?.(hash);
  console.log(`sent: ${hash}`);
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (r.status !== 'success') stop(`the transaction failed on chain (${hash}). Nothing moved except gas`);
  return r;
}

// ---- the published wallet key must never be one that matters

/** Every private key in keeper/.env and the environment, whatever it is called. */
function privateKeys() {
  const file = env.KEEPER_ENV || path.join(root, 'keeper/.env'), found = new Map();
  const texts = [...Object.entries(env), ...(fs.existsSync(file) ? [['keeper/.env', fs.readFileSync(file, 'utf8')]] : [])];
  for (const [where, text] of texts) for (const m of String(text).matchAll(/(?<![0-9a-fA-F])(?:0x)?([0-9a-fA-F]{64})(?![0-9a-fA-F])/g)) {
    const key = hexKey(m[1]);
    try { if (!found.has(key)) found.set(key, { key, where, address: privateKeyToAccount(key).address }); } catch { /* not a private key */ }
  }
  return [...found.values()];
}
const ROLES = parseAbi(['function hostedKeeper() view returns (address)', 'function treasury() view returns (address)', 'function admin() view returns (address)']);
/** Stops unless this key controls nothing of Latch's: not the owner, not a keeper, not any address in deployments/, and never used on chain. */
async function harmless(key) {
  const { address } = privateKeyToAccount(key);
  const no = (why) => stop(`the wallet key for the challenge ${why}. It will not be published. Nothing was sent`);
  if (!env.OWNER_PRIVATE_KEY) stop('OWNER_PRIVATE_KEY is needed, to make sure it is not the key being published');
  owner();
  for (const k of privateKeys()) if (same(k.key, key) || same(k.address, address)) no(`is the same as the one in ${k.where}`);
  for (const f of new Set([CONFIG, ...fs.readdirSync(path.join(root, 'deployments')).filter((x) => x.endsWith('.json')).map((x) => path.join(root, 'deployments', x))]))
    if (new RegExp(address.slice(2) + '(?![0-9a-f])', 'i').test(fs.readFileSync(f, 'utf8'))) no(`belongs to an address listed in ${path.basename(f)}`);
  const c = config();
  for (const f of [c.factory, c.factory2, c.factory2Old].filter(Boolean)) {
    if (!(await pub.getCode({ address: f }))) continue;
    for (const role of ['hostedKeeper', 'treasury', ...(f === c.factory ? [] : ['admin'])]) if (same(await read(f, ROLES, role), address)) no(`is the ${role} of ${f}`);
  }
  const [used, balance, code] = await Promise.all([pub.getTransactionCount({ address }), pub.getBalance({ address }), pub.getCode({ address })]);
  if (used || balance || code) no('has already been used or holds OKB, so it is not brand new');
}

// ---- the contracts: exact code, and a dry run against X Layer's own verifiers

const artifact = (name) => readJson(path.join(env.ARTIFACTS || stop('ARTIFACTS is not set'), name === 'LatchQuantumBadge' ? 'LatchQuantumBadge.sol' : 'LatchQuantum.sol', name + '.json'));
/** A contract's code as it will be on chain: the compiled code with its fixed values filled in, in the order they are declared. */
function codeOf(name, ...fixed) {
  const { deployedBytecode: d } = artifact(name); let h = d.object.slice(2);
  const all = Object.entries(d.immutableReferences || {}).sort(([x], [y]) => x - y);
  if (all.length !== fixed.length) stop(`${name} does not have ${fixed.length} fixed value${fixed.length === 1 ? '' : 's'}`);
  all.forEach(([, refs], i) => { for (const r of refs) h = h.slice(0, r.start * 2) + fixed[i].slice(2).toLowerCase().padStart(64, '0') + h.slice((r.start + r.length) * 2); });
  return '0x' + h;
}
async function exactCode(what, address, name, ...fixed) {
  const want = codeOf(name, ...fixed), file = name === 'LatchQuantumBadge' ? 'LatchQuantumBadge.sol' : 'LatchQuantum.sol', got = await settled(() => pub.getCode({ address }), Boolean);
  if (!same(got, want)) stop(`${what} at ${address} is not exactly the code in contracts/${file}. Do not use it`);
  console.log(`OK    ${what}: exactly the code in contracts/${file} · ${address}`);
}
const TEMPLATE = parseAbi(['function template() view returns (address)', 'function factory() view returns (address)', 'function start(address,bytes32,bytes32)']);
async function checkFactory(factory) {
  await settled(() => pub.getCode({ address: factory }), Boolean) || stop(`there is no contract at ${factory}`);
  const template = await read(factory, TEMPLATE, 'template').catch(() => stop(`${factory} is not a Latch Quantum factory`));
  await exactCode('factory', factory, 'LatchQuantumFactory', template);
  await exactCode('safe template', template, 'LatchQuantumSafe', factory);
  if (await read(template, SAFE, 'keyHash') !== toHex(1, { size: 32 })) stop('the template could be started by someone. Do not use this factory');
  console.log('OK    the template itself can never be started or hold keys');
}

/** Creates, uses and recovers a throwaway safe in dry runs (eth_call) against the verifiers of the chain at RPC. Changes nothing. */
async function proof(deployed) {
  const factory = deployed || '0x00000000000000000000000000000000000f4c70', template = deployed ? await read(factory, TEMPLATE, 'template') : '0x00000000000000000000000000000000000f4c71';
  const contracts = deployed ? [] : [{ address: factory, code: codeOf('LatchQuantumFactory', template) }, { address: template, code: codeOf('LatchQuantumSafe', factory) }];
  const wallet = privateKeyToAccount(generatePrivateKey()), other = privateKeyToAccount(generatePrivateKey()), q = quantumKey(), thief = quantumKey(), b = backupKey(), salt = 1n;
  const dry = (address, abi, functionName, args, stateOverride) => pub.simulateContract({ address, abi, functionName, args, stateOverride, account: other.address });
  const yes = async (what, call) => { try { const r = await call; console.log(`OK    ${what}`); return r.result; } catch (e) { stop(`dry run: ${what} did not work (${reason(e)})`); } };
  const no = async (what, error, call) => { let why = 'it was allowed'; try { await call; } catch (e) { why = reason(e); } if (why !== error) stop(`dry run: ${what} should be refused with ${error}, but: ${why}`); console.log(`OK    refused: ${what}`); };

  const digest = createDigest({ chainId: 196, factory, owner: wallet.address, keyHash: q.hash, backup: b.pub, salt }), made = b.sign(digest);
  const create = (quantumSig) => dry(factory, SAFE_FACTORY, 'createSafe', [wallet.address, q.pub, b.pub, salt, quantumSig, made], contracts);
  const safe = await yes('create a safe with both kinds of key', create(q.sign(digest)));
  await no('create a safe with a forged quantum signature', 'BadQuantumSignature', create(thief.sign(digest)));

  const slot = (n, value) => ({ slot: toHex(n, { size: 32 }), value });
  const state = [...contracts, { address: safe, code: concat(['0x363d3d373d3d3d363d73', template, '0x5af43d82803e903d91602b57fd5bf3']), balance: 10n ** 18n, stateDiff: [slot(0, pad(wallet.address)), slot(1, q.hash), slot(2, b.pub)] }];
  const deadline = (await chainTime()) + 3600n, calls = [{ to: other.address, value: 10n ** 17n, data: '0x' }];
  const d = actDigest({ chainId: 196, safe, nonce: 0n, deadline, calls }), sig = q.sign(d), walletSig = await wallet.signMessage({ message: { raw: d } });
  const act = (key, quantumSig, w, c = calls) => dry(safe, SAFE, 'act', [c, deadline, key, quantumSig, w], state);
  await yes('send OKB from it with both signatures', act(q.pub, sig, walletSig));
  await no('the wallet key with another quantum key', 'WrongKey', act(thief.pub, thief.sign(d), walletSig));
  await no('the wallet key with a forged quantum signature', 'BadQuantumSignature', act(q.pub, thief.sign(d), walletSig));
  await no('the quantum key without the wallet', 'BadWalletSignature', act(q.pub, sig, await other.signMessage({ message: { raw: d } })));
  await no('a changed amount', 'BadQuantumSignature', act(q.pub, sig, walletSig, [{ ...calls[0], value: 2n * 10n ** 17n }]));
  const rd = recoverDigest({ chainId: 196, safe, nonce: 0n, deadline, owner: other.address, keyHash: thief.hash, backup: b.pub }), backupSig = b.sign(rd);
  const recover = (key, second, to = other.address) => dry(safe, SAFE, 'recover', [to, thief.hash, b.pub, deadline, backupSig, key, second], state);
  await yes('replace the wallet and keys with the backup key and the quantum key (the wallet is gone)', recover(q.pub, q.sign(rd)));
  await yes('replace the wallet and keys with the backup key and the wallet (the quantum key is gone)', recover('0x', await wallet.signMessage({ message: { raw: rd } })));
  await no('the backup key with another wallet', 'BadWalletSignature', recover('0x', await other.signMessage({ message: { raw: rd } })));
  await no('the backup key with another quantum key', 'WrongKey', recover(thief.pub, thief.sign(rd)));
  await no('a changed recovery instruction', 'BadBackupSignature', recover(q.pub, q.sign(rd), factory));
}

// ---- the challenge

const password = () => env.QUANTUM_PASSWORD || stop('the password for the key files is needed');
async function openFile(file) {
  if (!fs.existsSync(file)) stop(`${file} is missing. Copy it back from where you kept it`);
  try { return await openKey(fs.readFileSync(file, 'utf8'), password()); } catch (e) { stop(`${path.basename(file)}: ${e.message}`); }
}
/** Key files must never reach the public repository: the folder ignores itself, and git has to agree. */
function hiddenFromGit(dir) {
  try { execFileSync('git', ['-C', path.dirname(dir), 'rev-parse', '--is-inside-work-tree'], { stdio: 'ignore' }); } catch { return; }
  try { execFileSync('git', ['-C', dir, 'check-ignore', '-q', path.join(dir, 'everyday-key.json')], { stdio: 'ignore' }); } catch { stop('git would publish the key folder, so no keys were made'); }
}
async function makeKeys() {
  if (fs.existsSync(KEYS)) stop(`${KEYS} already exists. Its keys may guard money, so nothing was changed`);
  if (password().length < 10) stop('use a password of at least 10 characters');
  const walletKey = generatePrivateKey(); await harmless(walletKey);
  const tmp = `${KEYS}.making`; fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(tmp, '.gitignore'), '*\n'); hiddenFromGit(tmp);
  const q = quantumKey(), b = backupKey(), put1 = (name, text) => fs.writeFileSync(path.join(tmp, name), text, { mode: 0o600, flag: 'wx' });
  put1('everyday-key.json', await sealKey('everyday', q, password()) + '\n'); put1('backup-key.json', await sealKey('backup', b, password()) + '\n');
  put1('progress.json', JSON.stringify({ walletKey, salt: toHex(crypto.getRandomValues(new Uint8Array(32))) }, null, 2) + '\n');
  fs.renameSync(tmp, KEYS);
  await openFile(EVERYDAY); await openFile(BACKUP); // read back from disk: the password really opens both
  console.log(`Two locked key files were made in ${KEYS}:\n  everyday-key.json  takes the prize back\n  backup-key.json    gives the safe new keys if everyday-key.json is ever lost\nA safe needs two of its three keys, and this one's wallet key will be public. So EITHER file is enough to take the prize: keep BOTH secret.`);
}
async function theSafe() {
  const p = progress(), factory = config().quantumFactory || stop('deploy the factory first: ./scripts/golive-quantum.sh');
  await harmlessOnce(p);
  const wallet = privateKeyToAccount(p.walletKey).address, salt = BigInt(p.salt), keyHash = readJson(EVERYDAY).pub, backup = readJson(BACKUP).pub;
  return { p, factory, wallet, salt, keyHash, backup, safe: await read(factory, SAFE_FACTORY, 'addressOf', [wallet, keyHash, backup, salt]) };
}
// once the key is public anyone can use the wallet, so "never used" can only be asked before
const harmlessOnce = async (p) => (same(config().quantumChallenge?.walletKey || '', p.walletKey) ? null : harmless(p.walletKey));
async function makeSafe() {
  const { factory, wallet, salt, keyHash, backup, safe } = await theSafe();
  if (await read(factory, SAFE_FACTORY, 'isSafe', [safe])) console.log('The safe is already on chain; nothing to send.');
  else {
    const q = await openFile(EVERYDAY), b = await openFile(BACKUP), digest = createDigest({ chainId: 196, factory, owner: wallet, keyHash, backup, salt });
    console.log('Signing with both keys (about 10 seconds)…');
    progress({ keyFrom: Number(await pub.getBlockNumber()) });
    await send(factory, SAFE_FACTORY, 'createSafe', [wallet, q.pub, backup, salt, q.sign(digest), b.sign(digest)], (keyTx) => progress({ keyTx }));
    if (!(await settled(() => read(factory, SAFE_FACTORY, 'isSafe', [safe]), Boolean))) stop(`the safe is not at ${safe}, where it should be`);
  }
  await checkSafe(safe, wallet, keyHash, backup);
  progress({ safe, keyTx: await creationOf(factory, safe) });
  console.log(`safe: ${safe}`);
}
/** The transaction that created the safe; it holds the safe's full public key. Found again on chain if a stop lost it. */
async function creationOf(factory, safe) {
  const { keyTx, keyFrom } = progress(), made = (logs) => logs.find((l) => same(l.args.safe, safe))?.transactionHash;
  const r = keyTx && await settled(() => pub.getTransactionReceipt({ hash: keyTx }).catch(() => null), Boolean);
  if (r && made(parseEventLogs({ abi: SAFE_FACTORY, eventName: 'SafeCreated', logs: r.logs.filter((l) => same(l.address, factory)) }))) return keyTx;
  const last = await pub.getBlockNumber();
  for (let from = BigInt(keyFrom ?? stop(`${PROGRESS} does not say when the safe was made`)); from <= last; from += 100n) {
    const hit = made(await pub.getContractEvents({ address: factory, abi: SAFE_FACTORY, eventName: 'SafeCreated', args: { safe }, fromBlock: from, toBlock: from + 99n < last ? from + 99n : last }));
    if (hit) return hit;
  }
  stop(`the transaction that created the safe ${safe} was not found. Run the same command again in a minute`);
}
async function checkSafe(safe, wallet, keyHash, backup) {
  const got = await settled(() => Promise.all(['owner', 'keyHash', 'backupKey'].map((f) => read(safe, SAFE, f))), (g) => same(g, [wallet, keyHash, backup]));
  if (!same(got, [wallet, keyHash, backup])) stop(`the safe at ${safe} does not hold the keys in ${KEYS}`);
}
async function noteChallenge(contract, tx) {
  const { p, safe } = await theSafe(), r = await settled(() => pub.getTransactionReceipt({ hash: tx }).catch(() => null), Boolean);
  if (!r || !same(r.contractAddress, contract)) stop(`transaction ${tx} did not make ${contract}`);
  progress({ ...p, safe, contract: getAddress(contract), startBlock: Number(r.blockNumber) });
}
const BOUND = parseAbi(['function fingerprint() view returns (bytes32)', 'function locked(uint256) view returns (bool)', 'function approve(address,uint256)', 'function setApprovalForAll(address,bool)', 'function transferFrom(address,address,uint256)', 'function safeTransferFrom(address,address,uint256)', 'function safeTransferFrom(address,address,uint256,bytes)', 'error CannotBeMoved()']);
/** The badge: its exact code, for this challenge and the key the safe was made with. */
async function checkBadge(badge, challenge, keyHash) {
  await exactCode('badge', badge, 'LatchQuantumBadge', challenge, keyHash);
  const [of, fingerprint] = await Promise.all([read(badge, BADGE, 'challenge'), read(badge, BOUND, 'fingerprint')]);
  if (!same(of, challenge) || fingerprint !== keyHash) stop(`the badge at ${badge} is not for this challenge and its key`);
  console.log("OK    the badge belongs to this challenge and shows the fingerprint of the safe's quantum key");
}
async function noteBadge(badge, tx) {
  const { p, keyHash } = await theSafe(), r = await settled(() => pub.getTransactionReceipt({ hash: tx }).catch(() => null), Boolean);
  if (!r || !same(r.contractAddress, badge)) stop(`transaction ${tx} did not make ${badge}`);
  if (!p.contract) stop('the challenge contract is not deployed yet');
  await checkBadge(getAddress(badge), p.contract, keyHash);
  progress({ badge: getAddress(badge) });
}
async function publish() {
  const { p, factory, wallet, keyHash, backup, safe } = await theSafe();
  if (!p.contract) stop('the challenge contract is not deployed yet');
  if (!(await read(factory, SAFE_FACTORY, 'isSafe', [safe]))) stop('the safe was not made by the factory');
  await checkSafe(safe, wallet, keyHash, backup);
  await exactCode('challenge', p.contract, 'LatchQuantumChallenge', safe);
  const [of, opened] = await Promise.all([read(p.contract, CHALLENGE, 'safe'), read(p.contract, CHALLENGE, 'opened')]);
  if (!same(of, safe) || opened) stop('the challenge contract is not a fresh one for this safe');
  if (!p.badge) stop('the badge is not deployed yet');
  await checkBadge(p.badge, p.contract, keyHash);
  await walletAlone(safe, p.walletKey);
  const keyTx = await creationOf(factory, safe);
  await harmlessOnce(p); // again, right before the key becomes public
  saveConfig({ quantumChallenge: { contract: p.contract, safe, walletKey: p.walletKey, startBlock: p.startBlock, keyTx, badge: p.badge } });
  console.log(`saved in ${CONFIG}: the challenge contract, the badge, the safe and the wallet key to publish (${wallet}, a new wallet that holds nothing)`);
}
/** What anyone can check about the live challenge, without any key of ours. */
async function checkChallenge() {
  const { quantumFactory: factory, quantumChallenge: c } = config();
  if (!factory || !c) stop('there is no live challenge in the settings yet');
  await checkFactory(factory);
  if (!(await read(factory, SAFE_FACTORY, 'isSafe', [c.safe]))) stop('the safe was not made by the factory');
  console.log(`OK    the safe was made by the factory · ${c.safe}`);
  await exactCode('challenge', c.contract, 'LatchQuantumChallenge', c.safe);
  const made = parseEventLogs({ abi: SAFE_FACTORY, eventName: 'SafeCreated', logs: (await pub.getTransactionReceipt({ hash: c.keyTx })).logs }).find((l) => same(l.address, factory) && same(l.args.safe, c.safe));
  if (!made) stop(`transaction ${c.keyTx} did not create the safe`);
  await checkBadge(c.badge, c.contract, made.args.keyHash);
  const wallet = privateKeyToAccount(c.walletKey).address;
  if (!same(await read(c.safe, SAFE, 'owner'), wallet)) stop('the published key is not the wallet the safe answers to');
  console.log(`OK    the published key's wallet ${wallet} is the wallet the safe answers to`);
  await walletAlone(c.safe, c.walletKey);
  const [tries, people, opened, badges] = await Promise.all([...['tries', 'people', 'opened'].map((f) => read(c.contract, CHALLENGE, f)), read(c.badge, BADGE, 'claimed')]);
  console.log(`tries ${tries} · people ${people} · opened ${opened} · badges ${badges} · in the safe now: ${(await holds(c.safe)).map((x) => `${x.text} ${x.symbol}`).join(', ') || 'nothing'}`);
}
/** The wallet key by itself, tried against the real safe in dry runs. */
async function walletAlone(safe, walletKey) {
  const w = privateKeyToAccount(walletKey), thief = quantumKey(), to = w.address, deadline = (await chainTime()) + 3600n, nonce = await read(safe, SAFE, 'nonce');
  const calls = [{ to, value: 1n, data: '0x' }], d = actDigest({ chainId: 196, safe, nonce, deadline, calls });
  let why; try { await pub.simulateContract({ address: safe, abi: SAFE, functionName: 'act', args: [calls, deadline, thief.pub, thief.sign(d), await w.signMessage({ message: { raw: d } })], account: to }); why = 'it was allowed'; } catch (e) { why = reason(e); }
  if (why !== 'WrongKey') stop(`the wallet key alone should be refused with WrongKey, but: ${why}`);
  console.log('OK    refused: opening the safe with the wallet key alone');
}

// ---- taking the prize back: everything in the safe, to the owner's wallet

async function holds(safe) {
  const list = [], c = config(), okb = await pub.getBalance({ address: safe });
  if (okb) list.push({ symbol: 'OKB', amount: okb, text: formatEther(okb), call: (to) => ({ to, value: okb, data: '0x' }) });
  for (const token of [c.usdt, c.wokb]) {
    if (!(await pub.getCode({ address: token }))) continue;
    const [amount, decimals, symbol] = await Promise.all([read(token, erc20Abi, 'balanceOf', [safe]), read(token, erc20Abi, 'decimals'), read(token, erc20Abi, 'symbol')]);
    if (amount) list.push({ symbol, amount, text: formatUnits(amount, decimals), call: (to) => ({ to: token, value: 0n, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, amount] }) }) });
  }
  return list;
}
async function withdrawPlan(file) {
  const p = fs.existsSync(PROGRESS) ? progress() : {}, c = config().quantumChallenge || {}, safe = c.safe || p.safe, walletKey = c.walletKey || p.walletKey, to = owner().address;
  if (!safe || !walletKey) stop('there is no challenge safe yet');
  const wallet = privateKeyToAccount(walletKey);
  if (same(wallet.address, to)) stop('your wallet and the public challenge wallet are the same. Nothing was sent');
  const q = await openFile(EVERYDAY), [now, hash, nonce, deadline] = await Promise.all([read(safe, SAFE, 'owner'), read(safe, SAFE, 'keyHash'), read(safe, SAFE, 'nonce'), chainTime()]);
  if (q.kind !== 'everyday' || !same(now, wallet.address) || hash !== q.hash) stop(`everyday-key.json does not belong to the safe ${safe}`);
  const items = await holds(safe);
  if (!items.length) stop(`the safe ${safe} is empty: there is nothing to take back`);
  const until = deadline + 1800n, calls = items.map((x) => x.call(to)), d = actDigest({ chainId: 196, safe, nonce, deadline: until, calls });
  const args = [calls, until, q.pub, q.sign(d), await wallet.signMessage({ message: { raw: d } })];
  await (await teacher())?.teach(safe, encodeFunctionData({ abi: SAFE, functionName: 'act', args }));
  try { await pub.simulateContract({ address: safe, abi: SAFE, functionName: 'act', args, account: to }); } catch (e) { stop(`X Layer would refuse this (${reason(e)}). Nothing was sent`); }
  fs.writeFileSync(file, JSON.stringify({ safe, to, args }, (_, v) => (typeof v === 'bigint' ? { big: String(v) } : v)), { mode: 0o600 });
  console.log(`Tried first without sending: X Layer accepts it. This will happen, all or nothing:\n  from the safe  ${safe}\n  to your wallet ${to}`);
  for (const x of items) console.log(`  ${x.text} ${x.symbol}`);
  console.log('Afterwards the safe holds none of these. It stays usable, and the signatures stop working after 30 minutes.');
}
async function withdrawSend(file) {
  const { safe, to, args } = JSON.parse(fs.readFileSync(file, 'utf8'), (_, v) => (v && typeof v === 'object' && v.big !== undefined ? BigInt(v.big) : v));
  if (!same(to, owner().address)) stop('this was signed for another wallet');
  const r = await send(safe, SAFE, 'act', args);
  const left = await settled(() => holds(safe), (l) => !l.length);
  console.log(left.length ? `The prize was sent, and the safe now holds ${left.map((x) => `${x.text} ${x.symbol}`).join(' and ')}, which arrived in the meantime.` : 'The prize is in your wallet and the safe is empty.');
  if (!LOCAL) console.log(`${config().explorer}/tx/${r.transactionHash}`);
}

// ---- only on a local copy of mainnet

async function rehearseTry() {
  LOCAL || stop('this step is only for the rehearsal');
  const { contract, safe, walletKey } = config().quantumChallenge, w = privateKeyToAccount(walletKey), thief = quantumKey(), file = readJson(EVERYDAY), before = await pub.getBalance({ address: safe });
  const deadline = (await chainTime()) + 3600n, calls = [{ to: w.address, value: before, data: '0x' }], d = actDigest({ chainId: 196, safe, nonce: await read(safe, SAFE, 'nonce'), deadline, calls });
  if (same(thief.hash, file.pub)) stop('rehearsal: two random keys are equal');
  await send(contract, CHALLENGE, 'tryToOpen', [calls, deadline, thief.pub, thief.sign(d), await w.signMessage({ message: { raw: d } })]);
  const [tries, opened, after] = await Promise.all([read(contract, CHALLENGE, 'tries'), read(contract, CHALLENGE, 'opened'), pub.getBalance({ address: safe })]);
  if (tries !== 1n || opened || after !== before) stop('rehearsal: a try with the wallet key alone was not refused');
  console.log('OK    a try with the public wallet key was recorded and refused');
}
async function rehearseBadge() {
  LOCAL || stop('this step is only for the rehearsal');
  const { badge } = config().quantumChallenge, me = owner().address, other = privateKeyToAccount(generatePrivateKey()).address;
  const refused = async (what, error, abi, functionName, args, account = me) => {
    let why = 'it was allowed'; try { await pub.simulateContract({ address: badge, abi, functionName, args, account }); } catch (e) { why = reason(e); }
    if (why !== error) stop(`rehearsal: ${what} should be refused with ${error}, but: ${why}`);
  };
  await refused('a badge without a try', 'NoRefusedTry', BADGE, 'claim', [], other);
  await send(badge, BADGE, 'claim', []);
  await refused('a second badge', 'AlreadyClaimed', BADGE, 'claim', []);
  const [who, count, locked, uri] = await Promise.all([read(badge, BADGE, 'ownerOf', [1n]), read(badge, BADGE, 'balanceOf', [me]), read(badge, BOUND, 'locked', [1n]), read(badge, BADGE, 'tokenURI', [1n])]);
  const open = (x, kind) => { const start = `data:${kind};base64,`; if (!x?.startsWith(start)) stop('rehearsal: the badge has no readable picture'); return Buffer.from(x.slice(start.length), 'base64').toString(); };
  const card = JSON.parse(open(uri, 'application/json')), picture = open(card.image, 'image/svg+xml');
  if (!same(who, me) || count !== 1n || !locked || !card.name.endsWith('#1') || !picture.startsWith('<svg') || !picture.includes('Try #1<')) stop('rehearsal: the badge is not right');
  await refused('sending the badge', 'CannotBeMoved', BOUND, 'transferFrom', [me, other, 1n]);
  await refused('sending the badge', 'CannotBeMoved', BOUND, 'safeTransferFrom', [me, other, 1n]);
  await refused('sending the badge', 'CannotBeMoved', BOUND, 'safeTransferFrom', [me, other, 1n, '0x']);
  await refused('approving the badge', 'CannotBeMoved', BOUND, 'approve', [other, 1n]);
  await refused('approving the badge', 'CannotBeMoved', BOUND, 'setApprovalForAll', [other, true]);
  console.log('OK    the refused try earned badge #1, its picture is readable, and it cannot be sent or approved');
}
async function rehearseRecover() {
  LOCAL || stop('this step is only for the rehearsal');
  const { safe } = config().quantumChallenge, b = await openFile(BACKUP), left = await openFile(EVERYDAY), q = quantumKey(), next = privateKeyToAccount(generatePrivateKey()).address, deadline = (await chainTime()) + 3600n;
  const d = recoverDigest({ chainId: 196, safe, nonce: await read(safe, SAFE, 'nonce'), deadline, owner: next, keyHash: q.hash, backup: b.pub });
  await send(safe, SAFE, 'recover', [next, q.hash, b.pub, deadline, b.sign(d), left.pub, left.sign(d)]);
  await checkSafe(safe, next, q.hash, b.pub);
  console.log('OK    the backup key and the everyday key replaced the wallet, without the wallet');
}

async function ready() {
  const id = await pub.getChainId().catch(() => stop('X Layer does not answer; check your internet and run again'));
  if (id !== 196) stop(`this is chain ${id}, not X Layer (196)`);
  const address = owner().address, [balance, price] = await Promise.all([pub.getBalance({ address }), pub.getGasPrice()]), need = price * 9_000_000n;
  if (balance < need) stop(`your wallet ${address} holds ${formatEther(balance)} OKB. Keep at least ${formatEther(need)} OKB in it for gas, then run again`);
  console.log(`owner ${address} · ${formatEther(balance)} OKB, enough for gas (at most about ${formatEther(need)} OKB)`);
}
function status() { // for the shell script: what already exists
  const address = (x) => (x ? getAddress(x) : '');
  const c = config(), p = fs.existsSync(PROGRESS) ? progress() : {};
  console.log(`HAS_FACTORY=${address(c.quantumFactory)} HAS_KEYS=${p.walletKey ? 1 : ''} HAS_SAFE=${address(p.safe)} HAS_CHALLENGE=${address(p.contract)} HAS_BADGE=${address(p.badge)} IS_PUBLIC=${c.quantumChallenge ? 1 : ''}`);
}

const [name, a, b] = process.argv.slice(2);
const steps = {
  ready, status, publish, 'check-challenge': checkChallenge, keys: makeKeys, safe: makeSafe, proof: () => proof(a && getAddress(a)), 'check-factory': () => checkFactory(getAddress(a)),
  'save-factory': () => saveConfig({ quantumFactory: getAddress(a) }), 'note-challenge': () => noteChallenge(a, b), 'note-badge': () => noteBadge(a, b),
  'withdraw-plan': () => withdrawPlan(a), 'withdraw-send': () => withdrawSend(a), 'rehearse-try': rehearseTry, 'rehearse-badge': rehearseBadge, 'rehearse-recover': rehearseRecover
};
try { await (steps[name] || (() => stop('use ./scripts/golive-quantum.sh')))(); } catch (e) { console.error(`\nSTOP: ${e instanceof Stop ? e.message : e.shortMessage || e.stack}`); process.exit(1); }
