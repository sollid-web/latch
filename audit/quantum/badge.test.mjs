// Tries to break the challenge badge (contracts/LatchQuantumBadge.sol) and the record it relies on, on a throwaway local chain:
// badges nobody earned, claimed twice, moved or approved; tries that opened the safe, were undone, or came from inside another
// try; and whether the picture and its text are valid for every length. No real money, no internet.
//   needs: anvil on PATH (or ANVIL=...), `npm i` here and in audit/swap (solc).   run: node audit/quantum/badge.test.mjs
//   QUANTUM_SOL=<file> and BADGE_SOL=<file> run the same checks on changed copies of the contracts.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { concat, createPublicClient, decodeErrorResult, encodeDeployData, encodeFunctionData, getAddress, http, keccak256, pad, parseEventLogs, toHex, zeroAddress as Z, zeroHash } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { BADGE, actDigest, createDigest, quantumKey } from '../../web/quantum.js';
import { SLH, verifiers } from './verifier.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..'), solc = createRequire(path.join(root, 'audit/swap/x.js'))('solc'), from = (f, env) => ({ content: fs.readFileSync(process.env[env] || path.join(root, f), 'utf8') });
const out = JSON.parse(solc.compile(JSON.stringify({
  language: 'Solidity', sources: { 'LatchQuantum.sol': from('contracts/LatchQuantum.sol', 'QUANTUM_SOL'), 'LatchQuantumBadge.sol': from('contracts/LatchQuantumBadge.sol', 'BADGE_SOL'), 'Hostile.sol': from('audit/quantum/Hostile.sol') },
  settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'cancun', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } }
})));
for (const e of out.errors || []) if (e.severity === 'error') { console.error(e.formattedMessage); process.exit(1); }
const art = (f, c) => ({ abi: out.contracts[f][c].abi, bytecode: '0x' + out.contracts[f][c].evm.bytecode.object });
const Safe = art('LatchQuantum.sol', 'LatchQuantumSafe'), Fac = art('LatchQuantum.sol', 'LatchQuantumFactory'), Chal = art('LatchQuantum.sol', 'LatchQuantumChallenge'), Badge = art('LatchQuantumBadge.sol', 'LatchQuantumBadge');
const Heavy = art('Hostile.sol', 'Heavy'), CallsBack = art('Hostile.sol', 'CallsBack'), AnyNumber = art('Hostile.sol', 'AnyNumber'), Pinch = art('Hostile.sol', 'Pinch'), ALL = [Safe, Fac, Chal, Badge].flatMap((a) => a.abi).filter((x) => x.type === 'error');

const PORT = 8811, CHAIN = 196, RPC = `http://127.0.0.1:${PORT}`;
const node = spawn(process.env.ANVIL || 'anvil', ['--port', PORT, '--chain-id', CHAIN, '--silent', '--auto-impersonate', '--hardfork', 'prague'], { stdio: 'ignore' });
let over = false; process.on('exit', () => { over = true; node.kill(); });
node.on('error', () => { console.error('anvil was not found: put it on PATH or set ANVIL'); process.exit(1); });
node.on('exit', () => { if (!over) { console.error(`the local chain stopped: is port ${PORT} in use?`); process.exit(1); } });
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(1));
const chain = { id: CHAIN, name: 'local', nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };
const pub = createPublicClient({ chain, transport: http(RPC, { timeout: 60_000, retryCount: 0 }), pollingInterval: 20, cacheTime: 0 });
for (let i = 0; ; i++) { try { await pub.getChainId(); break; } catch (e) { if (i > 60) throw e; await new Promise((r) => setTimeout(r, 100)); } }
const rpc = (method, params = []) => pub.request({ method, params }), V = await verifiers(RPC);

let bad = 0, count = 0; const ok = (n, c, x = '') => { count++; console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '  → ' + x}`); if (!c) bad++; }, is = (n, got, want) => ok(n, got === want, `${got}, expected ${want}`), title = (t) => console.log(`\n${t}`);
const OKB = 10n ** 18n, FAR = 2n ** 64n, GAS = 20_000_000n, rich = async (a) => { await rpc('anvil_setBalance', [a, toHex(100n * OKB)]); return a; }, who = () => rich(privateKeyToAccount(generatePrivateKey()).address);
const submit = async (sender, to, data) => pub.waitForTransactionReceipt({ hash: await rpc('eth_sendTransaction', [{ from: sender, ...(to ? { to } : {}), data, gas: toHex(GAS) }]) });
const maker = await who(), read = (address, a, functionName, args = []) => pub.readContract({ address, abi: a.abi, functionName, args }), enc = (a, functionName, args = []) => encodeFunctionData({ abi: a.abi, functionName, args });
const deploy = async (a, args = []) => { const r = await submit(maker, null, encodeDeployData({ ...a, args })); if (r.status !== 'success') throw new Error('deploy failed'); return getAddress(r.contractAddress); };
const errorOf = (e) => { for (let x = e; x; x = x.cause) { const d = typeof x.data === 'string' ? x.data : x.data?.data; if (d && d !== '0x') { try { return decodeErrorResult({ abi: ALL, data: d }).errorName; } catch { return d.slice(0, 10); } } } return /revert/i.test(e.message) ? 'empty' : e.message.slice(0, 160); };
const whyRaw = (sender, to, data) => pub.call({ account: sender, to, data, gas: GAS }).then(() => 'OK', errorOf), why = async (sender, to, a, fn, args = []) => { const d = enc(a, fn, args); await V.teach(to, d); return whyRaw(sender, to, d); };
const run = async (sender, to, a, fn, args = []) => { const d = enc(a, fn, args); await V.teach(to, d); const r = await submit(sender, to, d); if (r.status !== 'success') throw new Error(`${fn}: ${await whyRaw(sender, to, d)}`); return r; };
const events = (r, a, eventName) => parseEventLogs({ abi: a.abi, logs: r.logs, eventName }).map((l) => l.args);

// ---- a real safe, its challenge and its badge
const w = privateKeyToAccount(generatePrivateKey()), q = quantumKey(), factory = await deploy(Fac), backup = keccak256('0x01'), made = createDigest({ chainId: CHAIN, factory, owner: w.address, keyHash: q.hash, backup, salt: 0n }), qs = q.sign(made), bs = '0x' + 'ab'.repeat(7856);
await V.ml(q.pub, qs, made); await rpc('anvil_setStorageAt', [SLH, keccak256(concat([backup, made, bs])), pad('0x1')]);
const safe = events(await submit(maker, factory, enc(Fac, 'createSafe', [w.address, q.pub, backup, 0n, qs, bs])), Fac, 'SafeCreated')[0].safe; await rich(safe);
const ch = await deploy(Chal, [safe]), badge = await deploy(Badge, [ch]), heavy = await deploy(Heavy);
const pay = (to, value) => ({ to, value, data: '0x' }), sign = async (calls, k = q, nonce) => { const d = actDigest({ chainId: CHAIN, safe, nonce: nonce ?? await read(safe, Safe, 'nonce'), deadline: FAR, calls }); return [calls, FAR, k.pub, k.sign(d), await w.signMessage({ message: { raw: d } })]; };
const refusedTry = async (x) => run(x, ch, Chal, 'tryToOpen', await sign([pay(x, OKB)], quantumKey())), first = (x) => read(ch, Chal, 'firstRefused', [x]), claim = (x) => why(x, badge, Badge, 'claim'), stats = async () => [await read(ch, Chal, 'tries'), await read(ch, Chal, 'people'), await read(ch, Chal, 'opened')].join();
const ann = await who(), bob = await who(), eve = await who();

title('Who gets a badge');
is('without a try: none', await claim(ann), 'NoRefusedTry');
await refusedTry(ann); await refusedTry(ann); await refusedTry(bob); await refusedTry(ann);
is('its number is the first refused try, and later tries do not change it', `${await first(ann)} ${await first(bob)} ${await first(eve)}`, '1 3 0');
is('someone who did not try still gets none', await claim(eve), 'NoRefusedTry');
{
  const before = [await rpc('eth_getStorageAt', [ch, '0x0', 'latest']), await stats(), await read(safe, Safe, 'nonce'), await pub.getBalance({ address: safe })].join(), r = await run(bob, badge, Badge, 'claim'), t = events(r, Badge, 'Transfer')[0], l = events(r, Badge, 'Locked')[0];
  ok('claiming gives exactly that number to exactly that wallet, with the Transfer and Locked events', r.logs.length === 2 && t.from === Z && t.to === bob && t.tokenId === 3n && l.tokenId === 3n && await read(badge, Badge, 'ownerOf', [3n]) === bob && await read(badge, Badge, 'claimed') === 1n);
  is('the challenge, the safe and the prize are as before', [await rpc('eth_getStorageAt', [ch, '0x0', 'latest']), await stats(), await read(safe, Safe, 'nonce'), await pub.getBalance({ address: safe })].join(), before);
  is('twice: refused', await claim(bob), 'AlreadyClaimed'); await refusedTry(bob); is('and after another refused try', await claim(bob), 'AlreadyClaimed');
  is('nobody takes a number that is not claimed yet: it still belongs to who earned it', `${await claim(eve)} ${await why(eve, badge, Badge, 'ownerOf', [1n])} ${await claim(ann)}`, 'NoRefusedTry NoSuchBadge OK');
  is('balances', [await read(badge, Badge, 'balanceOf', [bob]), await read(badge, Badge, 'balanceOf', [ann]), await read(badge, Badge, 'balanceOf', [eve]), await read(badge, Badge, 'balanceOf', [badge])].join(), '1,0,0,0');
  await run(ann, badge, Badge, 'claim'); is('and once claimed', `${await read(badge, Badge, 'balanceOf', [ann])} ${await read(badge, Badge, 'ownerOf', [1n])}`, `1 ${ann}`);
}
{
  // the badge says "This wallet had the published key of a safe on X Layer and tried to open it"
  const nothing = [[], 0n, '0x', '0x', '0x'], got = [];
  for (const [what, args] of [['an empty try', nothing], ['no signatures at all', [[pay(eve, 1n)], FAR, '0x', '0x', '0x']], ['the right quantum key named, both signatures junk', [[pay(eve, 1n)], FAR, q.pub, '0x' + '11'.repeat(3309), '0x' + '22'.repeat(65)]]]) { const x = await who(); await run(x, ch, Chal, 'tryToOpen', args); if (await claim(x) === 'OK') got.push(what); }
  is('[B-1] no badge for a try that never used the published wallet key', got.join('; ') || 'none', 'none');
}

title('Tries that opened the safe, were undone, or came from inside');
{
  const x = await who(), t0 = await read(ch, Chal, 'tries'); await run(x, ch, Chal, 'tryToOpen', await sign([pay(maker, 1n)]));
  ok('only an opened try: counted, but no refused number and no badge', await first(x) === 0n && await read(ch, Chal, 'triesBy', [x]) === 1n && await claim(x) === 'NoRefusedTry' && await read(ch, Chal, 'opened') === 1n);
  await refusedTry(x); is('opened first, then refused: the number is the refused one', await first(x), t0 + 2n);
  const y = await who(), s0 = await stats(), poor = await sign([pay(maker, 10_000n * OKB)]);
  is('both signatures right but the payment impossible: undone', await why(y, ch, Chal, 'tryToOpen', poor), 'NotARefusal');
  await submit(y, ch, enc(Chal, 'tryToOpen', poor)); ok('no trace of it, no number, no badge', await stats() === s0 && await first(y) === 0n && await read(ch, Chal, 'triesBy', [y]) === 0n && await claim(y) === 'NoRefusedTry');
  const pinch = await deploy(Pinch), data = enc(Chal, 'tryToOpen', await sign([pay(y, 1n)], quantumKey())); let short = 0, whole = 0, odd = 0;
  for (let g = 15_000n; g < 260_000n; g += 3_000n) {
    const snap = await rpc('evm_snapshot'); await submit(y, pinch, enc(Pinch, 'pass', [ch, g, data])); const n = await first(pinch), t = await read(ch, Chal, 'tries'), by = await read(ch, Chal, 'triesBy', [pinch]);
    if (n === 0n && by === 0n && await stats() === s0) short++; else if (by === 1n && n === t && t === BigInt(s0.split(',')[0]) + 1n) whole++; else odd++; await rpc('evm_revert', [snap]);
  }
  ok(`any amount of gas: a refusal is written down whole or not at all (${short} not, ${whole} whole)`, !odd && short > 5 && whole > 5, `${short} not, ${whole} whole, ${odd} in between`);
}
{
  // a contract that is paid by the safe tries again from inside its own successful try
  const c = await rich(await deploy(CallsBack)), other = await rich(await deploy(CallsBack)), inside = async () => enc(Chal, 'tryToOpen', await sign([pay(c, OKB)], quantumKey(), await read(safe, Safe, 'nonce') + 1n)), tried = (r) => events(r, Chal, 'Tried').map((e) => `${e.number}:${e.by === c ? 'c' : e.by === other ? 'other' : '?'}:${e.opened ? 'opened' : 'refused'}`).join();
  await run(maker, c, CallsBack, 'set', [ch, await inside()]); const n = await read(ch, Chal, 'tries'), p = await read(ch, Chal, 'people'), r = await run(c, ch, Chal, 'tryToOpen', await sign([pay(c, 1n)]));
  is('a refused try inside an opened one, by the same caller: numbered in the order they ended', tried(r), `${n + 1n}:c:refused,${n + 2n}:c:opened`);
  ok('one person, two tries, and the refused number is the refused try', await read(ch, Chal, 'people') === p + 1n && await read(ch, Chal, 'triesBy', [c]) === 2n && await read(ch, Chal, 'tries') === n + 2n && await first(c) === n + 1n && await read(c, CallsBack, 'worked'));
  is('a contract can claim too', events(await run(c, badge, Badge, 'claim'), Badge, 'Transfer')[0].tokenId, n + 1n);
  // two openings, one inside the other, by two callers
  const nonce = await read(safe, Safe, 'nonce'), next = await sign([pay(maker, 1n)], q, nonce + 1n); await V.ml(next[2], next[3], actDigest({ chainId: CHAIN, safe, nonce: nonce + 1n, deadline: FAR, calls: next[0] }));
  await run(maker, other, CallsBack, 'set', [ch, enc(Chal, 'tryToOpen', next)]); const o = await read(ch, Chal, 'opened'), r2 = await run(c, ch, Chal, 'tryToOpen', await sign([pay(other, 1n)]));
  ok('two openings, one inside the other: both counted once, no refused number for either', tried(r2) === `${n + 3n}:other:opened,${n + 4n}:c:opened` && await read(ch, Chal, 'opened') === o + 2n && await first(other) === 0n && await first(c) === n + 1n, tried(r2));
  // a refused try inside a try that is then undone leaves nothing
  await run(maker, other, CallsBack, 'set', [ch, await inside()]); const s0 = await stats(), lost = await sign([pay(other, 1n), pay(maker, 10_000n * OKB)]); await V.teach(ch, enc(Chal, 'tryToOpen', lost)); const r3 = await submit(c, ch, enc(Chal, 'tryToOpen', lost));
  ok('a refused try inside one that is undone is undone with it', r3.status === 'reverted' && await stats() === s0 && await first(other) === 0n && await claim(other) === 'NoRefusedTry');
  const claimed = await read(badge, Badge, 'claimed'), d = await who(); await refusedTry(d); await run(maker, other, CallsBack, 'set', [badge, enc(Badge, 'claim')]); await run(d, ch, Chal, 'tryToOpen', await sign([pay(other, 1n)]));
  ok('claiming from inside a try gives nothing that was not earned', await read(other, CallsBack, 'worked') === false && await read(badge, Badge, 'claimed') === claimed);
}

title('Bound to its wallet (ERC-721, ERC-165, ERC-5192)');
for (const [who_, a] of [['its wallet', bob], ['a stranger', eve], ['the challenge', ch], ['the safe\'s published wallet', w.address]]) {
  const got = []; for (const [fn, args] of [['transferFrom(address,address,uint256)', [bob, eve, 3n]], ['safeTransferFrom(address,address,uint256)', [bob, eve, 3n]], ['safeTransferFrom(address,address,uint256,bytes)', [bob, eve, 3n, '0x']], ['approve(address,uint256)', [eve, 3n]], ['setApprovalForAll(address,bool)', [eve, true]]]) {
    const item = Badge.abi.find((x) => x.type === 'function' && `${x.name}(${x.inputs.map((i) => i.type)})` === fn); got.push(await whyRaw(a, badge, encodeFunctionData({ abi: [item], args })));
  }
  is(`${who_} cannot move or approve it, in any of the five ways`, new Set(got).size === 1 && got[0], 'CannotBeMoved');
}
is('it is still where it was, approved to nobody', `${await read(badge, Badge, 'ownerOf', [3n])} ${await read(badge, Badge, 'getApproved', [3n])} ${await read(badge, Badge, 'isApprovedForAll', [bob, eve])} ${await read(badge, Badge, 'locked', [3n])}`, `${bob} ${Z} false true`);
for (const id of [0n, 2n, 2n ** 256n - 1n]) is(`number ${id > 9n ? 'too large' : id} belongs to nobody: ownerOf, locked, getApproved, tokenURI and image all refuse`, (await Promise.all(['ownerOf', 'locked', 'getApproved', 'tokenURI', 'image'].map((f) => why(eve, badge, Badge, f, [id])))).join(), Array(5).fill('NoSuchBadge').join());
is('balanceOf the zero address refuses, as ERC-721 asks', await why(eve, badge, Badge, 'balanceOf', [Z]), 'NoSuchBadge');
{
  const { toFunctionSelector } = await import('viem'), id = (...f) => toHex(f.reduce((x, s) => x ^ BigInt(toFunctionSelector(s)), 0n), { size: 4 }), t = (x) => read(badge, Badge, 'supportsInterface', [x]);
  const four = [id('supportsInterface(bytes4)'), id('balanceOf(address)', 'ownerOf(uint256)', 'approve(address,uint256)', 'getApproved(uint256)', 'setApprovalForAll(address,bool)', 'isApprovedForAll(address,address)', 'transferFrom(address,address,uint256)', 'safeTransferFrom(address,address,uint256)', 'safeTransferFrom(address,address,uint256,bytes)'), id('name()', 'symbol()', 'tokenURI(uint256)'), id('locked(uint256)')];
  ok('it names exactly its four interfaces, worked out here from their functions', (await Promise.all(four.map(t))).every(Boolean) && !(await t('0xffffffff')) && !(await t('0x00000000')) && !(await t('0x780e9d63')) && !(await t('0x80ac58ce')), four.join());
  ok('and has every function they list', ['ownerOf', 'balanceOf', 'tokenURI', 'name', 'symbol', 'locked', 'supportsInterface'].every((f) => Badge.abi.some((x) => x.name === f)));
  const mine = new Set(Badge.abi.filter((x) => x.type === 'function').map(toFunctionSelector)); ok('the page\'s list of functions matches the contract', BADGE.filter((x) => x.type === 'function').every((x) => mine.has(toFunctionSelector(x))));
}
is('OKB cannot get stuck in it', await pub.call({ account: maker, to: badge, value: 1n }).then(() => 'accepted', () => 'refused'), 'refused');

title('The picture and its words');
const strict = (s) => { const b = Buffer.from(s, 'base64'); if (b.toString('base64') !== s) throw new Error('not standard base64'); return b.toString('utf8'); };
/** Well-formed: one root, every tag closed in order, attributes quoted and not repeated, no stray < or &. */
function xml(s) {
  const open = []; let at = 0, roots = 0;
  for (const m of s.matchAll(/<(\/?)([a-z]+)((?: [a-zA-Z][\w:-]*="[^"<&]*")*)(\/?)>/g)) { const between = s.slice(at, m.index); if (/[<>&]/.test(between) || (between && !open.length)) return false; at = m.index + m[0].length; const names = [...m[3].matchAll(/ ([\w:-]+)=/g)].map((x) => x[1]); if (new Set(names).size !== names.length) return false; if (m[1]) { if (open.pop() !== m[2]) return false; } else { if (!open.length) roots++; if (!m[4]) open.push(m[2]); } }
  return at === s.length && !open.length && roots === 1;
}
/** The 256 squares, worked out here. */
function squares(svg, print, wallet) {
  const [gold, dark, red] = ['#e3b04b', '#1d332d', '#ff7a66'].map((c) => new Set((svg.match(new RegExp(`<path fill="${c}" d="([^"]*)"`))?.[1] ?? 'none').split('M').slice(1).map((x) => x.match(/^(\d+ \d+)h8v8h-8z$/)?.[1]))), h = keccak256(wallet), own = BigInt(print), diff = (own ^ BigInt(h)) & BigInt(keccak256(h));
  for (let i = 0; i < 256; i++) { const b = BigInt(255 - i), at = `${(i % 16) * 10 + 1} ${Math.floor(i / 16) * 10 + 1}`, want = diff >> b & 1n ? red : own >> b & 1n ? gold : dark; if (!want.has(at) || [gold, dark, red].filter((s) => s.has(at)).length !== 1) return false; }
  return gold.size + dark.size + red.size === 256;
}
async function look(at, number, wallet, print) {
  const uri = await read(at, Badge, 'tokenURI', [number]), head = 'data:application/json;base64,', j = JSON.parse(strict(uri.slice(head.length))), pic = 'data:image/svg+xml;base64,', svg = strict(j.image.slice(pic.length));
  return { j, svg, pads: [uri.match(/=*$/)[0].length, j.image.match(/=*$/)[0].length], good: uri.startsWith(head) && j.image.startsWith(pic) && j.name === `Latch Quantum Challenge #${number}` && uri.length > 0 && strict(uri.slice(head.length)).includes(`"value":${number}}`) && j.attributes[1].value === 'Refused' && svg === await read(at, Badge, 'image', [number]) && svg.includes(`>Try #${number}</text>`) && xml(svg) && squares(svg, print, wallet) };
}
ok('the checker itself notices broken pictures', xml('<svg a="1"><g/></svg>') && !xml('<svg><g></svg>') && !xml('<svg a="1" a="2"></svg>') && !xml('<svg>a & b</svg>'));
is('the fingerprint is the safe\'s quantum key', await read(badge, Badge, 'fingerprint'), q.hash);
ok('a real badge: valid data, valid picture, every square right', (await look(badge, 3n, bob, q.hash)).good && (await look(badge, 1n, ann, q.hash)).good);
{
  const pads = [new Set(), new Set()], wrong = []; let most = 0n;
  for (const [i, print] of [q.hash, zeroHash, '0x' + 'ff'.repeat(32)].entries()) {
    const any = await deploy(AnyNumber, [print]), b = await deploy(Badge, [any]);
    for (const n of i ? [7n] : [1n, 9n, 10n, 99n, 100n, 1234n, 98_765n, 1_000_000n, 2n ** 64n, 2n ** 256n - 1n]) { const x = await who(); await run(maker, any, AnyNumber, 'give', [x, n]); await run(x, b, Badge, 'claim'); const l = await look(b, n, x, print); if (!l.good) wrong.push(n); l.pads.forEach((p, k) => pads[k].add(p)); const g = await pub.estimateGas({ account: x, to: b, data: enc(Badge, 'tokenURI', [n]) }); if (g > most) most = g; }
  }
  ok('numbers of 1 to 78 digits, and fingerprints of all zeros and all ones: all valid', !wrong.length, wrong.join());
  ok('both base64 texts were seen with 0, 1 and 2 "=" at the end', pads.every((p) => p.size === 3), pads.map((p) => [...p]).join(' / '));
  ok(`reading a badge takes at most ${most} gas`, most < 10_000_000n);
}

title('A badge made for the wrong address');
{
  const tryMake = (a) => pub.call({ account: maker, data: encodeDeployData({ ...Badge, args: [a] }), gas: GAS }).then(() => 'made', () => 'refused'), dead = await deploy(Chal, [eve]);
  is('no contract there, the safe itself, a token-like contract, or a challenge for an empty address: it cannot be made', [await tryMake(eve), await tryMake(Z), await tryMake(safe), await tryMake(heavy), await tryMake(dead)].join(), Array(5).fill('refused').join());
}

console.log(bad ? `\n${bad} of ${count} checks FAILED` : `\nall ${count} checks passed`); process.exit(bad ? 1 : 0);
