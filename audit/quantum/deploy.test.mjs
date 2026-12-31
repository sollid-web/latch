// Runs scripts/golive-quantum.sh from start to finish: factory, challenge, prize back. A local chain stands in for X Layer
// mainnet, and everything happens in a temporary copy of the files, so real settings and keys are never read or changed.
// The local chain has no post-quantum verifiers: the small relay in front of it checks each signature with the real
// cryptography library as it is asked about, and lets the stand-in (verifier.mjs) give that answer. Publishing the source is only recorded.
//   needs: forge, cast and anvil on PATH (or ANVIL=...), git, and `npm i` here.   run: node audit/quantum/deploy.test.mjs
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, createTestClient, createWalletClient, erc20Abi, getAddress, http as over, parseAbi, parseEther, parseTransaction, recoverTransactionAddress, slice } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { BADGE, CHALLENGE, SAFE, SAFE_FACTORY, actDigest, openKey, quantumKey } from '../../web/quantum.js';
import { ML, SLH, verifiers } from './verifier.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..'), PORT = 8840, RELAY = 8841, COPY = 8842;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'latch-quantum-')), at = (f) => path.join(dir, f);
let bad = 0; const ok = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '  → ' + x}`); if (!c) bad++; };
const which = (t) => execFileSync('sh', ['-c', `command -v ${t}`]).toString().trim(), ANVIL = process.env.ANVIL || which('anvil');
const ownerKey = generatePrivateKey(), keeperKey = generatePrivateKey(), me = privateKeyToAccount(ownerKey), PASS = 'correct horse battery';

// ---- the copy
for (const f of ['scripts/golive-quantum.sh', 'scripts/quantum-challenge.mjs', 'contracts/LatchQuantum.sol', 'contracts/LatchQuantumBadge.sol', 'web/quantum.js', 'audit/quantum/verifier.mjs', 'foundry.toml', 'package.json', 'deployments/web-config.json', 'deployments/pairs.json']) {
  fs.mkdirSync(path.dirname(at(f)), { recursive: true }); fs.copyFileSync(path.join(root, f), at(f));
}
fs.symlinkSync(path.join(root, 'node_modules'), at('node_modules'));
fs.mkdirSync(at('keeper')); fs.writeFileSync(at('keeper/.env'), `OWNER_PRIVATE_KEY=${ownerKey}\nKEEPER_PRIVATE_KEY=${keeperKey.slice(2).toUpperCase()}\n`);
fs.writeFileSync(at('.gitignore'), 'node_modules\nkeeper/.env\naudit/out\naudit/cache\nhome\n'); execFileSync('git', ['init', '-q', dir]);
fs.mkdirSync(at('home/.foundry/bin'), { recursive: true });
const wrap = (t, body) => fs.writeFileSync(at(`home/.foundry/bin/${t}`), `#!/usr/bin/env bash\nexport HOME="${process.env.HOME}"\n${body}\n`, { mode: 0o755 });
wrap('forge', `if [ "$1" = verify-contract ]; then echo "$*" >> "${at('home/published')}"; exit 0; fi\nexec "${which('forge')}" "$@"`);
wrap('cast', `exec "${which('cast')}" "$@"`); wrap('anvil', `exec "${ANVIL}" "$@"`);
const configText = () => fs.readFileSync(at('deployments/web-config.json'), 'utf8'), config = () => JSON.parse(configText());
const setConfig = (more, drop = []) => { const c = { ...config(), ...more }; for (const k of drop) delete c[k]; fs.writeFileSync(at('deployments/web-config.json'), JSON.stringify(c, null, 2) + '\n'); };
setConfig({}, ['quantumFactory', 'quantumChallenge']);

// ---- the chain, and the relay that teaches its verifiers
const node = spawn(ANVIL, ['--port', PORT, '--chain-id', '196', '--silent'], { stdio: 'ignore' }), url = `http://127.0.0.1:${PORT}`;
const children = new Set([node]); process.on('exit', () => { children.forEach((c) => c.kill()); fs.rmSync(dir, { recursive: true, force: true }); });
const chain = { id: 196, name: 'local', nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: { default: { http: [url] } } }, transport = over(url);
const pub = createPublicClient({ chain, transport, pollingInterval: 50, cacheTime: 0 }), test = createTestClient({ chain, transport, mode: 'anvil' });
for (let i = 0; ; i++) { try { await pub.getChainId(); break; } catch (e) { if (i > 60) throw e; await new Promise((r) => setTimeout(r, 100)); } }
await test.setBalance({ address: me.address, value: parseEther('5') });
const v = await verifiers(url), known = new Set();
const ask = async (method, params) => (await (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json());
const questions = (t, out = []) => { if ([ML, SLH].includes(t.to?.toLowerCase())) out.push(t); for (const c of t.calls || []) questions(c, out); return out; };
async function learn(tx, block, stateOverrides) {
  for (;;) {
    const { result, error } = await ask('debug_traceCall', [tx, block || 'latest', { tracer: 'callTracer', ...(stateOverrides ? { stateOverrides } : {}) }]);
    if (error) throw new Error(error.message);
    const next = questions(result).filter((q) => !known.has(q.to + q.input)); if (!next.length) return;
    for (const { to, input } of next) {
      known.add(to + input);
      if (to.toLowerCase() === ML) await v.ml(slice(input, 0, 1952), slice(input, 1952, 5261), slice(input, 5261)); else await v.sl(slice(input, 0, 32), slice(input, 64), slice(input, 32, 64));
    }
  }
}
const relay = http.createServer(async (req, res) => {
  let text = ''; for await (const c of req) text += c;
  const answer = async (q) => {
    const [p, block, overrides] = q.params || [];
    if ((q.method === 'eth_call' || q.method === 'eth_estimateGas') && (p.data || p.input || '').length > 6000) await learn(p, block, overrides);
    if (q.method === 'eth_sendRawTransaction') { const t = parseTransaction(p); if (t.to && t.data?.length > 6000) await learn({ from: await recoverTransactionAddress({ serializedTransaction: p }), to: t.to, data: t.data }); }
    return { ...(await ask(q.method, q.params || [])), id: q.id };
  };
  try { const q = JSON.parse(text), out = Array.isArray(q) ? await Promise.all(q.map(answer)) : await answer(q); res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(out)); } catch (e) { res.statusCode = 500; res.end(String(e)); }
}).listen(RELAY, '127.0.0.1');

// ---- running things as the owner would
const { OWNER_PRIVATE_KEY: _a, KEEPER_PRIVATE_KEY: _b, PAIRS_KEEPER_PRIVATE_KEY: _c, ...clean } = process.env;
const env = { ...clean, HOME: at('home'), RPC: `http://127.0.0.1:${RELAY}`, FORK_PORT: String(COPY) };
const run = (cmd, args, lines = [], more = {}) => new Promise((done) => {
  const c = spawn(cmd, args, { cwd: dir, env: { ...env, ...more } }); children.add(c);
  let out = ''; c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
  c.stdin.on('error', () => {}); c.stdin.end(lines.map((l) => l + '\n').join(''));
  c.on('close', (code) => { children.delete(c); if (process.env.SHOW) console.log(out); done({ code, out }); });
});
const golive = (mode, lines, more) => run('bash', ['scripts/golive-quantum.sh', ...(mode ? [mode] : [])], lines, more);
const tool = (args, more) => run('node', ['scripts/quantum-challenge.mjs', ...args], [], { OWNER_PRIVATE_KEY: ownerKey, ...more });
const sent = () => pub.getTransactionCount({ address: me.address });
const tail = (r) => `exit ${r.code}\n${r.out.slice(-900)}`;
const read = (address, abi, functionName, args = []) => pub.readContract({ address, abi, functionName, args });
const progress = () => JSON.parse(fs.readFileSync(at('challenge-keys/progress.json'), 'utf8')), setProgress = (p) => fs.writeFileSync(at('challenge-keys/progress.json'), JSON.stringify(p));
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const only = process.argv[2]; // a quick look at one part while working on it: `factory`
const began = configText(), real = () => fs.readFileSync(path.join(root, 'deployments/web-config.json'), 'utf8') + fs.existsSync(path.join(root, 'challenge-keys')), realBefore = real(); let r;

// ---- 1. the factory
r = await golive('challenge'); ok('the challenge needs the factory first', r.code && r.out.includes('deploy the factory first'), tail(r));
r = await golive('prize'); ok('an unknown command is refused', r.code && r.out.includes('say nothing, challenge or withdraw'), tail(r));
r = await golive('', [], { REHEARSE_ONLY: '1' });
ok('rehearsal: the dry run and the whole story on a copy pass', r.code === 0 && r.out.includes('REHEARSAL OK') && r.out.includes('recorded and refused') && r.out.includes('earned badge #1') && r.out.includes('backup key and the everyday key replaced'), tail(r));
ok('rehearsal: sends nothing and saves nothing', (await sent()) === 0 && configText() === began && !fs.existsSync(at('challenge-keys')));
r = await golive('', ['yes']);
ok('anything but YES stops before the factory', r.code && r.out.includes('stopped by you') && (await sent()) === 0 && configText() === began, tail(r));
r = await golive('', ['YES']);
const factory = config().quantumFactory;
ok('YES deploys the factory, checks it and saves it', r.code === 0 && !!factory && (await sent()) === 1 && r.out.includes('factory: exactly the code'), tail(r));
ok('the rest of the settings file is unchanged', configText() === began.replace(/\n}\n$/, `,\n  "quantumFactory": "${factory}"\n}\n`));
const published = () => (fs.existsSync(at('home/published')) ? fs.readFileSync(at('home/published'), 'utf8') : '');
const template = await read(factory, parseAbi(['function template() view returns (address)']), 'template');
ok('the source of the factory and the template goes to Sourcify and OKLink', published().split('\n').filter((l) => l.includes(factory) || l.includes(template)).length === 4, published());
r = await golive('', ['YES']); ok('a second factory is refused', r.code && r.out.includes('already deployed') && (await sent()) === 1, tail(r));
setConfig({}, ['quantumFactory']);
r = await golive('', [], { NEW_FACTORY: factory }); ok('a stopped run resumes with NEW_FACTORY and sends nothing again', r.code === 0 && config().quantumFactory === factory && (await sent()) === 1, tail(r));
setConfig({}, ['quantumFactory']);
r = await golive('', [], { NEW_FACTORY: template }); ok('a contract that is not the factory is never saved', r.code && !config().quantumFactory, tail(r));
setConfig({ quantumFactory: factory });
r = await golive('', [], { OWNER_PRIVATE_KEY: '' }); ok('settings in keeper/.env win over the environment', r.out.includes('already deployed'), tail(r));
if (only === 'factory') { console.log(bad ? `\n${bad} FAILED` : '\nFACTORY PART PASSED'); process.exit(bad ? 1 : 0); }

// ---- 2. the challenge
r = await golive('challenge', [PASS, PASS + '!']);
ok('two different passwords: nothing is made', r.code && r.out.includes('two passwords are different') && !fs.existsSync(at('challenge-keys')) && (await sent()) === 1, tail(r));
r = await golive('challenge', [PASS, PASS, 'no']);
ok('stop before the safe: the keys are made, nothing is sent', r.code && r.out.includes('stopped by you') && fs.existsSync(at('challenge-keys/progress.json')) && (await sent()) === 1, tail(r));
ok('the password is never shown', !r.out.includes(PASS));
ok('says that either key file is enough to take the prize', r.out.includes('EITHER file is enough to take the prize: keep BOTH secret'));
const everydayText = fs.readFileSync(at('challenge-keys/everyday-key.json'), 'utf8'), backupText = fs.readFileSync(at('challenge-keys/backup-key.json'), 'utf8');
const everyday = await openKey(everydayText, PASS), backup = await openKey(backupText, PASS);
ok('both key files open with the password', everyday.kind === 'everyday' && backup.kind === 'backup');
ok('the key files are private to the owner', ['everyday-key.json', 'backup-key.json', 'progress.json'].every((f) => (fs.statSync(at('challenge-keys/' + f)).mode & 0o77) === 0));
ok('git does not see the key folder', !execFileSync('git', ['-C', dir, 'add', '-A', '-n']).toString().includes('challenge-keys'));
r = await tool(['keys'], { QUANTUM_PASSWORD: PASS }); ok('keys are never overwritten', r.code && r.out.includes('already exists') && fs.readFileSync(at('challenge-keys/everyday-key.json'), 'utf8') === everydayText, tail(r));
r = await tool(['safe'], { QUANTUM_PASSWORD: 'not the password' }); ok('a wrong password sends nothing', r.code && r.out.includes('does not open') && (await sent()) === 1, tail(r));

r = await golive('challenge', [PASS, 'YES', 'no']);
let p = progress();
ok('resume: the same keys make the safe; stop before the contract', r.code && (await sent()) === 2 && !!p.safe && await read(factory, SAFE_FACTORY, 'isSafe', [p.safe]) && !config().quantumChallenge, tail(r));
const created = p.keyTx, makes = async (hash) => { const t = await pub.getTransaction({ hash }); return same(t.to, factory) && t.input.includes(everyday.pub.slice(2)); };
ok("the creation's transaction is kept, and holds the safe's full public key", !!created && await makes(created));
await test.mine({ blocks: 250 });
setProgress({ walletKey: p.walletKey, salt: p.salt, keyFrom: p.keyFrom }); // as if it stopped right after sending
r = await tool(['safe'], { QUANTUM_PASSWORD: PASS }); ok('resume: a safe already on chain is found, not made twice', r.code === 0 && r.out.includes('already on chain') && progress().safe === p.safe && progress().keyTx === created && (await sent()) === 2, tail(r));
r = await golive('challenge', ['YES', 'no']);
p = progress();
ok('resume: the contract is deployed; stop before the badge', r.code && (await sent()) === 3 && !!p.contract && p.startBlock > 0 && !p.badge && !config().quantumChallenge, tail(r));
const build = at('home/out'), forge = (...a) => execFileSync(which('forge'), ['build', ...a, '--out', build, '--cache-path', at('home/cache')], { cwd: dir, stdio: 'ignore' });
forge('contracts/LatchQuantum.sol', 'contracts/LatchQuantumBadge.sol', '--optimize', '--optimizer-runs', '200', '--evm-version', 'cancun');
r = await tool(['publish'], { ARTIFACTS: build }); ok('nothing is published before the badge exists', r.code && r.out.includes('the badge is not deployed yet') && !config().quantumChallenge, tail(r));
r = await golive('challenge', ['YES', 'no']);
p = progress();
ok('resume: the badge is deployed for this challenge; stop before publishing', r.code && (await sent()) === 4 && !!p.badge && r.out.includes('badge: exactly the code in contracts/LatchQuantumBadge.sol') && same(await read(p.badge, BADGE, 'challenge'), p.contract) && !config().quantumChallenge, tail(r));
r = await tool(['note-badge', p.contract, created], { ARTIFACTS: build }); ok('a contract that is not the badge is never saved as one', r.code && progress().badge === p.badge, tail(r));

// ---- 3. a key that matters can never be published
const before = configText(), poor = generatePrivateKey(), used = generatePrivateKey();
await test.setBalance({ address: privateKeyToAccount(poor).address, value: 1n });
await test.setNonce({ address: privateKeyToAccount(used).address, nonce: 1 });
const refuses = async (what, walletKey, words, more = {}) => {
  setProgress({ ...p, walletKey }); const x = await tool(['publish'], { ARTIFACTS: build, ...more });
  ok(`never published: ${what}`, x.code && x.out.includes(words) && configText() === before, tail(x));
};
const mark = generatePrivateKey();
await refuses("the owner's key", ownerKey, 'is the same as the one in');
await refuses("the owner's key, written another way", ownerKey.slice(2).toUpperCase(), 'STOP');
await refuses("an agent's key from keeper/.env", keeperKey, 'is the same as the one in keeper/.env');
await refuses('a key set under any other name', mark, 'is the same as the one in SOME_NAME', { SOME_NAME: mark });
await refuses('a wallet that holds money', poor, 'not brand new');
await refuses('a wallet that was used', used, 'not brand new');
await refuses('a new key that is not the one of this safe', generatePrivateKey(), 'was not made by the factory');
const listed = generatePrivateKey(), pairs = fs.readFileSync(at('deployments/pairs.json'), 'utf8');
fs.writeFileSync(at('deployments/pairs.json'), pairs.replace(/"hostedKeeper": "0x[0-9a-fA-F]{40}"/, `"hostedKeeper": "${privateKeyToAccount(listed).address.toLowerCase()}"`));
await refuses("the pairs agent's key", listed, 'listed in pairs.json'); fs.writeFileSync(at('deployments/pairs.json'), pairs);
setProgress(p);
r = await tool(['publish'], { ARTIFACTS: build, OWNER_PRIVATE_KEY: '' }); ok("nothing is published without knowing the owner's key", r.code && configText() === before, tail(r));

r = await golive('challenge', ['YES']);
const c = config().quantumChallenge, wallet = privateKeyToAccount(p.walletKey);
ok('YES publishes exactly the contract, the safe, the new wallet key, the block, the creation and the badge', r.code === 0 && JSON.stringify(c) === JSON.stringify({ contract: p.contract, safe: p.safe, walletKey: p.walletKey, startBlock: p.startBlock, keyTx: created, badge: p.badge }) && (await sent()) === 4, tail(r));
ok('the published key is the one the safe answers to, and no other key is in the settings', (await read(c.safe, SAFE, 'owner')) === wallet.address && ![ownerKey, keeperKey].some((k) => configText().toLowerCase().includes(k.slice(2))) && (configText().match(/0x[0-9a-f]{64}(?![0-9a-f])/gi) || []).length === 3);
ok('the instructions name the safe and a small test first', r.out.includes(c.safe) && r.out.includes('very small test amount') && r.out.includes('Only then send the real prize'));
ok('the source of the challenge and the badge is published too', published().includes(`${c.contract} contracts/LatchQuantum.sol:LatchQuantumChallenge`) && published().includes(`${c.badge} contracts/LatchQuantumBadge.sol:LatchQuantumBadge`));
r = await tool(['check-challenge'], { ARTIFACTS: build, OWNER_PRIVATE_KEY: '' }); ok('anyone can check the live challenge, without a key', r.code === 0 && r.out.includes('is the wallet the safe answers to') && r.out.includes('refused: opening the safe') && r.out.includes('the badge belongs to this challenge') && r.out.includes('badges 0'), tail(r));
r = await golive('challenge'); ok('a second challenge is refused', r.code && r.out.includes('already live') && (await sent()) === 4, tail(r));

// ---- 4. the prize
r = await golive('withdraw', [PASS]); ok('an empty safe has nothing to take back', r.code && r.out.includes('is empty'), tail(r));
const w = createWalletClient({ chain, transport, account: me }), mined = (hash) => pub.waitForTransactionReceipt({ hash });
await mined(await w.sendTransaction({ to: c.safe, value: parseEther('0.001') }));
r = await golive('withdraw', ['not the password']); ok('withdraw: a wrong password stops', r.code && r.out.includes('does not open'), tail(r));
r = await golive('withdraw', [PASS, 'no']);
ok('withdraw: shows what would happen, and stops without YES', r.code && r.out.includes('0.001 OKB') && r.out.includes(me.address) && (await pub.getBalance({ address: c.safe })) === parseEther('0.001'), tail(r));
r = await golive('withdraw', [PASS, 'YES']); ok('withdraw: the test amount comes back', r.code === 0 && r.out.includes('the safe is empty') && (await pub.getBalance({ address: c.safe })) === 0n, tail(r));

// the real prize: OKB and USDT0 (a stand-in token at its real address)
execFileSync(which('forge'), ['build', path.join(root, 'audit/swap/Helpers.sol'), '--root', path.join(root), '--out', build, '--cache-path', at('home/cache2')], { cwd: dir, stdio: 'ignore' });
const erc = JSON.parse(fs.readFileSync(path.join(build, 'Helpers.sol/TestERC20.json'), 'utf8')), token = getAddress((await mined(await w.deployContract({ abi: erc.abi, bytecode: erc.bytecode.object, args: ['USDT0', 6] }))).contractAddress);
setConfig({ usdt: token });
await mined(await w.writeContract({ address: token, abi: erc.abi, functionName: 'mint', args: [c.safe, 25_000_000n] }));
await mined(await w.sendTransaction({ to: c.safe, value: parseEther('1') }));
const thief = privateKeyToAccount(generatePrivateKey()), tw = createWalletClient({ chain, transport, account: thief }), theirs = quantumKey();
await test.setBalance({ address: thief.address, value: parseEther('1') });
const calls = [{ to: thief.address, value: parseEther('1'), data: '0x' }], deadline = (await pub.getBlock()).timestamp + 3600n;
const d = actDigest({ chainId: 196, safe: c.safe, nonce: await read(c.safe, SAFE, 'nonce'), deadline, calls });
await mined(await tw.writeContract({ address: c.contract, abi: CHALLENGE, functionName: 'tryToOpen', args: [calls, deadline, theirs.pub, theirs.sign(d), await privateKeyToAccount(c.walletKey).signMessage({ message: { raw: d } })] }));
ok('a stranger with the published key is refused, and counted', (await pub.getBalance({ address: c.safe })) === parseEther('1') && (await read(c.contract, CHALLENGE, 'tries')) === 1n && (await read(c.contract, CHALLENGE, 'opened')) === 0n);
await mined(await tw.writeContract({ address: c.badge, abi: BADGE, functionName: 'claim' }));
ok('the stranger gets the badge of that try', (await read(c.badge, BADGE, 'ownerOf', [1n])) === thief.address && (await read(c.badge, BADGE, 'claimed')) === 1n);

fs.renameSync(at('challenge-keys'), at('home/kept')); fs.mkdirSync(at('challenge-keys')); fs.copyFileSync(at('home/kept/everyday-key.json'), at('challenge-keys/everyday-key.json')); // another computer: only the key file was kept
const hadOkb = await pub.getBalance({ address: me.address });
r = await golive('withdraw', [PASS, 'YES']);
ok('withdraw: OKB and USDT0 come back together, with only the kept key file', r.code === 0 && r.out.includes('1 OKB') && r.out.includes('25 USDT0') && (await pub.getBalance({ address: c.safe })) === 0n && (await read(token, erc20Abi, 'balanceOf', [me.address])) === 25_000_000n && (await pub.getBalance({ address: me.address })) > hadOkb + parseEther('0.99'), tail(r));
ok("the owner's withdrawal does not count as an opened challenge", (await read(c.contract, CHALLENGE, 'opened')) === 0n);
fs.copyFileSync(at('home/kept/backup-key.json'), at('challenge-keys/everyday-key.json')); await mined(await w.sendTransaction({ to: c.safe, value: 1n }));
r = await golive('withdraw', [PASS, 'YES']); ok('withdraw: the wrong key file is refused', r.code && r.out.includes('does not belong'), tail(r));
ok('the real settings and keys were never touched', real() === realBefore);

relay.close(); console.log(bad ? `\n${bad} FAILED` : '\nALL PASSED'); process.exit(bad ? 1 : 0);
