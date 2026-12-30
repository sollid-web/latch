// The Latch Quantum safe page, start to finish, in a real browser on a local chain with all of Latch's contracts:
// make a safe, save its key files and reopen them, put money in, take it out, vaults, wrong password, wrong file, wrong
// wallet, getting back in after losing each of the three keys, old keys no longer working, and a stranger's safe that names
// this wallet as its owner. Every signature the page makes is checked with
// the real cryptography (audit/quantum/verifier.mjs) before the local chain accepts it.
//   node web/safe.test.mjs     needs anvil on PATH (or ANVIL=…), `npm install` here and in keeper-worker, and Playwright.
//   It builds the site into a temporary folder. SITE=<dir> uses an index.html built elsewhere; SHOTS=<dir> also saves screenshots.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs'; import http from 'node:http'; import os from 'node:os'; import path from 'node:path';
import { createRequire } from 'node:module'; import { fileURLToPath, pathToFileURL } from 'node:url';
import { createPublicClient, createWalletClient, http as rpc, parseAbi, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { verifiers } from '../audit/quantum/verifier.mjs';
import { SAFE, SAFE_FACTORY, openKey, quantumKey, actDigest, createDigest } from './quantum.js';

const R = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), T = fs.mkdtempSync(path.join(os.tmpdir(), 'latch-safe-'));
const pwPath = process.env.PLAYWRIGHT || (() => {
  try { return createRequire(import.meta.url).resolve('playwright'); } catch { /* not local */ }
  try { return createRequire(path.join(process.execPath, '..', '..', 'lib', 'node_modules', 'x.js')).resolve('playwright'); } catch { /* not global */ }
  try { return createRequire('/opt/node-tools/x.js').resolve('playwright'); } catch { return 'playwright'; }
})();
const { chromium } = (await import(pwPath.startsWith('/') ? pathToFileURL(pwPath).href : pwPath)).default;
const PORT = 8820, WEB = 8821, RPC = `http://127.0.0.1:${PORT}`, HOME = `http://127.0.0.1:${WEB}/`, SHOTS = process.env.SHOTS;
const ok = (n, c, extra) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (c || extra === undefined ? '' : '  → ' + String(extra).replace(/\s+/g, ' ').slice(0, 400))); if (!c) process.exitCode = 1; };

/* ---- the chain, the contracts, the site ---- */
const chainP = spawn(process.execPath, [path.join(R, 'web/e2e-setup.mjs')], { env: { ...process.env, PORT: String(PORT), UI_DIR: T }, stdio: ['ignore', 'pipe', 'inherit'], detached: true });
let b, srv;
const stop = () => { try { process.kill(-chainP.pid); } catch { /* gone */ } srv?.close(); fs.rmSync(T, { recursive: true, force: true }); };
process.on('SIGINT', () => { stop(); process.exit(1); });
try {
await new Promise((yes, no) => { chainP.stdout.on('data', (d) => /READY/.test(d) && yes()); chainP.on('exit', () => no(new Error('the local chain stopped'))); });
const cfgFile = path.join(T, 'web-local.json'), cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
const chain = { id: 196, name: 'local', nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };
const pub = createPublicClient({ chain, transport: rpc(RPC) }), ask = (method, params) => pub.request({ method, params });
const solc = createRequire(path.join(R, 'keeper-worker/x.js'))('solc');
const built = JSON.parse(solc.compile(JSON.stringify({ language: 'Solidity', sources: { 'Q.sol': { content: fs.readFileSync(path.join(R, 'contracts/LatchQuantum.sol'), 'utf8') } },
  settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'cancun', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } } })));
const Fac = built.contracts['Q.sol'].LatchQuantumFactory;
const admin = createWalletClient({ account: privateKeyToAccount('0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'), chain, transport: rpc(RPC) });
cfg.quantumFactory = (await pub.waitForTransactionReceipt({ hash: await admin.deployContract({ abi: Fac.abi, bytecode: '0x' + Fac.evm.bytecode.object }) })).contractAddress;
fs.writeFileSync(cfgFile, JSON.stringify(cfg));
const { teach } = await verifiers(RPC);
const site = process.env.SITE || path.join(T, 'site');
if (process.env.SITE) fs.writeFileSync(path.join(T, 'index.html'), fs.readFileSync(path.join(site, 'index.html'), 'utf8').replace(/window\.LATCH_CONFIG=\{.*?\};<\/script>/, () => `window.LATCH_CONFIG=${JSON.stringify(cfg)};</script>`));
else { execFileSync(process.execPath, [path.join(R, 'scripts/build-web.mjs')], { env: { ...process.env, OUT_DIR: site, WEB_CONFIG: cfgFile }, stdio: 'ignore' }); fs.copyFileSync(path.join(site, 'index.html'), path.join(T, 'index.html')); }
srv = http.createServer((q, r) => { if (new URL(q.url, 'http://x').pathname !== '/') { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': 'text/html' }); r.end(fs.readFileSync(path.join(T, 'index.html'))); }).listen(WEB, '127.0.0.1');

/* ---- the browser and its wallet: two accounts, signing for real ---- */
const A = privateKeyToAccount('0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6'), N = privateKeyToAccount('0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a');
const people = { [A.address.toLowerCase()]: A, [N.address.toLowerCase()]: N }, who = { now: A.address, connected: false, refuse: false }, asked = [];
b = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const ctx = await b.newContext({ viewport: { width: 375, height: 812 }, acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] });
const wrote = [], errs = [];
await ctx.route('**/*', async (r) => {
  const q = r.request(), url = q.url(); wrote.push(url + ' ' + (q.postData() || ''));
  if (url.startsWith(HOME) || /^(blob|data):/.test(url)) return r.continue();
  if (!url.startsWith(RPC)) return r.abort();
  for (const m of [JSON.parse(q.postData())].flat()) if (['eth_call', 'eth_estimateGas', 'eth_sendTransaction'].includes(m.method) && m.params[0]?.to) await teach(m.params[0].to, m.params[0].data || m.params[0].input || '0x');
  return r.continue();
});
await ctx.exposeFunction('__wallet', async (method, params) => {
  if (method === 'eth_requestAccounts') { who.connected = true; return [who.now]; }
  if (method === 'eth_accounts') return who.connected ? [who.now] : [];
  if (method === 'eth_chainId') return '0xc4';
  if (method === 'wallet_requestPermissions' || method === 'wallet_switchEthereumChain') return null;
  asked.push([method, params]);
  if (who.refuse) return { refused: true };
  if (method === 'personal_sign') return people[params[1].toLowerCase()].signMessage({ message: { raw: params[0] } });
  return { forward: true };
});
await ctx.addInitScript((url) => {
  window.okxwallet = { on(ev, fn) { (window.__on ||= {})[ev] = fn; }, request: async ({ method, params }) => {
    const x = await window.__wallet(method, params || []);
    if (x?.refused) throw Object.assign(new Error('User rejected the request.'), { code: 4001 });
    if (!x?.forward) return x;
    const j = await (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json();
    if (j.error) throw Object.assign(new Error(j.error.message), { code: j.error.code, data: j.error.data });
    return j.result;
  } };
}, RPC);
const page = await ctx.newPage(); page.on('pageerror', (e) => errs.push(String(e)));
page.setDefaultTimeout(20_000);
const $ = (name, extra = '') => page.locator(`#sf [data-a="safe:${name}"]${extra}`), text = () => page.locator('#sf').innerText();
const see = async (re, n, ms = 30_000) => { try { await page.waitForFunction(([s, f]) => new RegExp(s, f).test(document.getElementById('sf')?.innerText || ''), [re.source, re.flags], { timeout: ms }); ok(n, true); return true; } catch { ok(n, false, await text()); return false; } };
const idle = () => page.waitForFunction(() => !document.querySelector('#sf .sf-work'), null, { timeout: 60_000 });
const use = async (acct) => { who.now = acct.address; await page.evaluate((a) => window.__on.accountsChanged([a]), acct.address); await page.waitForFunction((a) => window.__latch.account === a, acct.address); };
let shotN = 0; const wide = [];
/** No sideways scroll at any width; with SHOTS, a picture on a phone and on a desktop. */
async function fits(name) {
  shotN++;
  for (const w of [320, 375, 768, 1280]) {
    await page.setViewportSize({ width: w, height: w < 700 ? 812 : 900 });
    const over = await page.evaluate(() => { const vw = document.documentElement.clientWidth, bad = [...document.querySelectorAll('#sf *')].filter((e) => e.getBoundingClientRect().right > vw + 1 || e.getBoundingClientRect().left < -1); return document.documentElement.scrollWidth > vw + 1 || bad.length ? (bad[0]?.className || bad[0]?.tagName || 'page') : ''; });
    if (over) wide.push(`${name} at ${w}: ${over}`);
    if (SHOTS && (w === 375 || w === 1280)) { fs.mkdirSync(SHOTS, { recursive: true }); await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(500); await page.screenshot({ path: path.join(SHOTS, `${String(shotN).padStart(2, '0')}-${name}-${w}.png`), fullPage: true }); }
  }
  await page.setViewportSize({ width: 375, height: 812 });
}
const PASS = 'correct horse battery 7', PASS2 = 'a second long password 8', dir = path.join(T, 'keys'); fs.mkdirSync(dir);
const saveKeys = async (tag) => {
  const out = {};
  for (const kind of ['everyday', 'backup']) { const [d] = await Promise.all([page.waitForEvent('download'), page.click(`#sf-save-${kind}`)]); out[kind] = path.join(dir, `${tag}-${d.suggestedFilename()}`); await d.saveAs(out[kind]); }
  return out;
};
const pick = async (slot, file) => { const [c] = await Promise.all([page.waitForEvent('filechooser'), page.click(`#sf-up-${slot}`)]); await c.setFiles(file); await page.waitForFunction(([s, f]) => document.getElementById('sf-up-' + s)?.closest('.sf-file').querySelector('.sf-chosen')?.textContent === f, [slot, path.basename(file)]); };
const pickBoth = async (k, password) => { await pick('new-everyday', k.everyday); await pick('new-backup', k.backup); await page.fill('#sf-pw-new', password); await $('prove').click(); };
const makeKeys = async (password, tag) => { await page.fill('#sf-pw1', password); await page.fill('#sf-pw2', password); await $('makeKeys').click(); await see(/Save both files/, `${tag}: two new files`); const k = await saveKeys(tag); await $('saved').click(); return k; };
const signWith = async (file, password) => { if (file) await pick('everyday', file); await page.fill('#sf-pw-everyday', password); await $('sign').click(); await page.waitForTimeout(50); await idle(); };
const erc = parseAbi(['function balanceOf(address) view returns (uint256)']), bal = (t, a) => (t ? pub.readContract({ address: t, abi: erc, functionName: 'balanceOf', args: [a] }) : pub.getBalance({ address: a }));

/* ---- before connecting ---- */
await page.goto(HOME + '#/safe'); await see(/stays yours, even if your wallet is stolen/, 'no wallet: the page says what the safe does');
ok('the lock: three keys, any two open it; a stolen wallet alone does not', /Three keys, and any two open it[\s\S]*Stays shut[\s\S]*stolen wallet is not enough/.test(await text()));
await page.click('#sf-t2'); ok('the lock: wallet and everyday key open it', /Opens/.test(await text()));
ok('the lock keeps keyboard focus on the key just pressed', await page.evaluate(() => document.activeElement?.id === 'sf-t2'));
await page.click('#sf-t2'); await page.click('#sf-t3'); ok('the lock: the backup with the wallet replaces the keys', /Keys replaced[\s\S]*These two get you back in/.test(await text()));
await page.click('#sf-t1'); ok('the lock: the backup alone does nothing', /Stays shut[\s\S]*stolen backup key file is not enough/.test(await text()));
await fits('start');
await $('connect').click(); await page.waitForTimeout(400); if (await page.locator('.picker [data-a=pick]').count()) await page.locator('.picker [data-a=pick]').first().click();
await see(/Quantum safe[\s\S]*Make a safe/, 'connected, no safe yet: offers to make one'); await page.waitForFunction(() => window.__latch.price && !window.__latch.refreshing);

/* ---- make a safe ---- */
await fits('first-time'); await $('make').click(); await fits('make-keys');
await page.fill('#sf-pw1', 'short'); await page.fill('#sf-pw2', 'short'); await $('makeKeys').click(); await see(/at least 10 characters\. A few words/, 'a short password is refused');
await page.fill('#sf-pw1', PASS); await page.fill('#sf-pw2', PASS + 'x'); await $('makeKeys').click(); await see(/two passwords are different/, 'two different passwords are refused');
{ await page.click('#sf-pw2'); await page.evaluate(() => { document.getElementById('sf-pw2').setSelectionRange(3, 3); window.__latchRender(); }); await page.waitForTimeout(30);
  ok('a background refresh keeps what was typed, the focus and the cursor', await page.evaluate(() => document.activeElement?.id === 'sf-pw2' && document.activeElement.selectionStart === 3 && document.getElementById('sf-pw1').value.length > 5)); }
await page.fill('#sf-pw2', PASS); await page.press('#sf-pw2', 'Enter');
await see(/Losing one key is fine\. Losing two is final/, 'Enter makes both keys; what losing two means is said'); await fits('save-keys');
ok('the everyday file: a copy elsewhere, away from the wallet and the backup', /keep a copy somewhere else, away from your wallet and the backup file/.test(await text()));
await $('saved').click(); await see(/Save the everyday key file first/, 'cannot go on without saving');
const keys = await saveKeys('first'); ok('both files download, and say what they are', /latch-everyday-key-/.test(keys.everyday) && /latch-backup-key-/.test(keys.backup), JSON.stringify(keys));
await $('saved').click(); await see(/Check that both files work/, 'saved: now both files have to open');
await $('prove').click(); await see(/Choose your everyday key file first/, 'nothing goes on without reopening them');
{ // the page redraws while the phone's file list is open
  const [c] = await Promise.all([page.waitForEvent('filechooser'), page.click('#sf-up-new-everyday')]); await page.evaluate(() => window.__latchRender()); await c.setFiles(keys.everyday); await see(/latch-everyday-key-\w+\.json[\s\S]*latch-everyday-key/, 'a file chosen while the page redrew is not lost'); }
await pick('new-backup', keys.everyday); await page.fill('#sf-pw-new', PASS); await $('prove').click(); await see(/That is the everyday key file/, 'the wrong file is named as such');
await pickBoth(keys, 'not the password'); await see(/password does not open/, 'a wrong password is refused');
await fits('check-files');
await page.evaluate(() => { window.__gap = 0; let t = performance.now(); window.__beat = setInterval(() => { const n = performance.now(); window.__gap = Math.max(window.__gap, n - t); t = n; }, 20); });
await page.fill('#sf-pw-new', PASS); await $('prove').click(); await see(/Create your safe/, 'both files open and sign', 60_000);
const gap = await page.evaluate(() => { clearInterval(window.__beat); return Math.round(window.__gap); });
ok('the page never freezes while the backup key signs (build-web.mjs must bundle web/quantum-worker.js)', gap < 1000, `${gap} ms without an answer`);
await fits('create');
who.refuse = true; await $('create').click(); await page.waitForTimeout(50); await idle(); await see(/cancelled it in your wallet/, 'saying no in the wallet is said plainly'); who.refuse = false;
await page.reload(); await $('make').click(); await page.locator('#sf summary', { hasText: 'already saved' }).click(); await $('haveFiles').click(); // a phone that reloads the page while the wallet app is open
await pickBoth(keys, PASS); await see(/Create your safe/, 'after a reload, the two saved files are enough to go on', 60_000);
await $('create').click(); await see(/Your safe is ready/, 'the safe is created on chain');
const [safe] = await pub.readContract({ address: cfg.quantumFactory, abi: SAFE_FACTORY, functionName: 'safesOf', args: [A.address] });
const st = (f) => pub.readContract({ address: safe, abi: SAFE, functionName: f });
ok('it belongs to the wallet and holds the keys of the two files', (await st('owner')) === A.address && (await st('keyHash')) === JSON.parse(fs.readFileSync(keys.everyday)).pub && (await st('backupKey')) === JSON.parse(fs.readFileSync(keys.backup)).pub);
await fits('safe');

/* ---- money in ---- */
ok('the address to send to is shown in full, with a copy button', (await text()).includes(safe) && (await page.locator('#sf .addrbox button').count()) === 1);
await page.locator('#sf .addrbox button').click(); ok('Copy copies the address', (await page.evaluate(() => navigator.clipboard.readText())) === safe);
await page.fill('#sf-amount', '5000'); await $('deposit').click(); await see(/Your wallet holds .*Enter that or less/, 'more than the wallet holds is refused');
await page.fill('#sf-amount', '3'); await $('deposit').click(); await see(/3 OKB is in the safe/, 'OKB goes in'); ok('3 OKB on chain', (await bal(null, safe)) === 3n * 10n ** 18n);
await page.selectOption('#sf-coin', cfg.usdt.toLowerCase()); await page.fill('#sf-amount', '40'); await $('deposit').click(); await see(/40 USDT0 is in the safe/, 'USDT0 goes in'); ok('40 USDT0 on chain', (await bal(cfg.usdt, safe)) === 40_000_000n);

/* ---- money out ---- */
await page.click('#sf-tab-out'); await page.selectOption('#sf-coin', 'okb'); await page.fill('#sf-amount', '1.25');
await page.fill('#sf-to', N.address.slice(0, -1) + (N.address.endsWith('A') ? 'B' : 'a')); await $('takeOut').click(); await see(/Enter the address that gets the money/, 'a mistyped address is caught');
await page.fill('#sf-to', cfg.usdt); await $('takeOut').click(); await see(/token’s own address/, 'a token’s own address is refused');
await page.fill('#sf-to', N.address); await fits('take-out'); await $('takeOut').click(); await see(/exactly what you sign/, 'the review opens');
{ const t = await text(); ok('the review shows the amount, the full address and the code', t.includes('1.25 OKB') && t.includes(N.address) && /0x[0-9a-f]{64}/.test(t), t); }
await fits('sign');
const foreign = path.join(dir, 'foreign.json'); { const { sealKey } = await import('./quantum.js'); fs.writeFileSync(foreign, await sealKey('everyday', quantumKey(), PASS)); }
asked.length = 0;
await signWith(foreign, PASS); await see(/belongs to another safe, or was replaced/, 'another safe’s key file is refused');
await signWith(keys.everyday, 'not the password'); await see(/password does not open/, 'wrong password: refused');
ok('the wallet is not asked for anything until the key file has opened', asked.length === 0);
const before = await bal(null, N.address), shown = (await text()).match(/0x[0-9a-f]{64}/)[0];
await signWith(null, PASS); await see(/1\.25 OKB went to/, 'the money goes out'); ok('exactly 1.25 OKB arrived', (await bal(null, N.address)) - before === 125n * 10n ** 16n);
ok('the wallet signed the code that was shown', asked.find(([m]) => m === 'personal_sign')?.[1][0] === shown);
await fits('done');
await page.click('#sf-tab-out'); await page.selectOption('#sf-coin', cfg.usdt.toLowerCase()); await page.fill('#sf-amount', '5'); await page.fill('#sf-to', N.address); await $('takeOut').click(); await see(/exactly what you sign/, 'a token withdrawal is reviewed too');
who.refuse = true; await signWith(null, PASS); await see(/cancelled it in your wallet/, 'refusing in the wallet stops it'); who.refuse = false;
const purse = await bal(null, A.address); await ask('anvil_setBalance', [A.address, '0x0']);
await signWith(null, PASS); await see(/too little OKB for the network fee[\s\S]*Both keys have signed/, 'an owner wallet with no OKB left: said, and the signatures are kept');
await use(N); await $('sign').click(); await see(/5 USDT0 went to/, 'and any other wallet can send them: tokens go out'); await ask('anvil_setBalance', [A.address, toHex(purse)]); await use(A); await see(/Yours/, 'back to the owner wallet'); ok('exactly 5 USDT0 arrived', (await bal(cfg.usdt, N.address)) === 5_000_000n);

{ const c = JSON.parse(solc.compile(JSON.stringify({ language: 'Solidity', sources: { 'T.sol': { content: 'pragma solidity ^0.8.24; contract T { string public symbol = "<b>ABC"; uint8 public decimals = 4; mapping(address => uint256) public balanceOf; constructor(address a) { balanceOf[a] = 70000; } function transfer(address t, uint256 n) external returns (bool) { balanceOf[msg.sender] -= n; balanceOf[t] += n; return true; } }' } }, settings: { evmVersion: 'cancun', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } } }))).contracts['T.sol'].T;
  const t = (await pub.waitForTransactionReceipt({ hash: await admin.deployContract({ abi: c.abi, bytecode: '0x' + c.evm.bytecode.object, args: [safe] }) })).contractAddress;
  await page.click('#sf-tab-out'); await page.locator('#sf summary', { hasText: 'another token' }).click(); await page.fill('#sf-token', t); await $('addToken').click(); await see(/<b>ABC/, 'any other token can be added by its address, its name shown as plain text'); await idle();
  await page.fill('#sf-amount', '2.5'); await page.fill('#sf-to', N.address); await $('takeOut').click(); await see(/2\.5 <b>ABC[\s\S]*Token address/, 'its review names the token’s address too'); await signWith(null, PASS); await see(/went to/, 'it goes out'); ok('exactly 2.5 arrived', (await bal(t, N.address)) === 25000n); }

/* ---- vaults ---- */
await page.click('#sf-tab-vaults'); await see(/None yet/, 'vaults: none yet'); await $('vform').click(); await fits('new-vault');
await page.fill('#sf-vbase', '2'); await $('newVault').click(); await see(/What it buys goes to\s*This safe/, 'a new vault: purchases go to the safe');
await signWith(null, PASS); await see(/vault is open and belongs to your safe/, 'the vault is created by the safe'); await see(/Buys OKB with USDT0[\s\S]*What it buys goes into this safe/, 'and listed as the safe’s');
const F2 = parseAbi(['function vaultsOf(address) view returns (address[])', 'function createVault(uint8,uint8,address,uint256,uint256,uint256,uint256,uint256,uint256,address) returns (address)']), V = parseAbi(['function owner() view returns (address)', 'function savings() view returns (address)', 'function paused() view returns (bool)']);
const vaultsOf = (a) => pub.readContract({ address: cfg.factory2, abi: F2, functionName: 'vaultsOf', args: [a] }), of = (v, f) => pub.readContract({ address: v, abi: V, functionName: f });
const [v1] = await vaultsOf(safe); ok('owner and savings are both the safe on chain', (await of(v1, 'owner')) === safe && (await of(v1, 'savings')) === safe);
await $('vadd').click(); await page.fill('#sf-vamount', '10'); await $('addToVault').click(); await signWith(null, PASS); await see(/10 USDT0 is in the vault/, 'the safe funds its vault'); ok('10 USDT0 in the vault', (await bal(cfg.usdt, v1)) === 10_000_000n);
await fits('vaults');
await $('vpause').click(); await signWith(null, PASS); await see(/vault is paused/, 'pause goes through the safe'); ok('paused on chain', await of(v1, 'paused'));
await $('vtake').click(); await signWith(null, PASS); await see(/money is back in the safe/, 'the vault’s money comes back to the safe'); ok('the vault is empty and the safe has 35 USDT0', (await bal(cfg.usdt, v1)) === 0n && (await bal(cfg.usdt, safe)) === 35_000_000n);
await pub.waitForTransactionReceipt({ hash: await ask('eth_sendTransaction', [{ from: A.address, to: cfg.factory2, data: (await import('viem')).encodeFunctionData({ abi: F2, functionName: 'createVault', args: [0, 0, A.address, 2_000_000n, 2_000_000n, 2_000_000n, 78_000_000n, 95_000_000n, 86400n, '0x0000000000000000000000000000000000000000'] }) }]) });
await page.click('#sf-tab-vaults'); await see(/Move one of your vaults in[\s\S]*savings address can never be changed/, 'an existing vault can move in, and its fixed savings address is explained');
const [v2] = await vaultsOf(A.address); await $('vmove').click(); await see(/Half done/, 'the wallet offers it'); await $('vaccept').click(); await signWith(null, PASS); await see(/now belongs to the safe/, 'the safe accepts it'); ok('the safe owns it on chain', (await of(v2, 'owner')) === safe);

{ // a vault that takes profit in OKB: the safe wraps its own OKB for it. The local WOKB cannot wrap at first, which shows a refused last step.
  await $('vform').click(); await $('vdir', '[data-k="1"]').click(); await $('newVault').click(); await see(/Sells OKB for USDT0/, 'a take-profit vault'); await signWith(null, PASS); await see(/vault is open/, 'is created too');
  const v3 = (await vaultsOf(safe))[1], add = async () => { await $('vadd', `[data-v="${v3}"]`).click(); await page.fill('#sf-vamount', '0.1'); await $('addToVault').click(); await see(/0\.1 OKB into WOKB/, 'the review says OKB is wrapped first'); await signWith(null, PASS); };
  await add(); await see(/Both signatures were fine, but the last step was refused.*Nothing left the safe/, 'a refused last step is explained'); await $('back').click();
  const w = JSON.parse(solc.compile(JSON.stringify({ language: 'Solidity', sources: { 'W.sol': { content: 'pragma solidity ^0.8.24; contract W { mapping(address => uint256) public balanceOf; function deposit() external payable { balanceOf[msg.sender] += msg.value; } function transfer(address t, uint256 n) external returns (bool) { balanceOf[msg.sender] -= n; balanceOf[t] += n; return true; } }' } }, settings: { evmVersion: 'cancun', outputSelection: { '*': { '*': ['evm.deployedBytecode.object'] } } } }))).contracts['W.sol'].W;
  await ask('anvil_setCode', [cfg.wokb, '0x' + w.evm.deployedBytecode.object]);
  await add(); await see(/0\.1 WOKB is in the vault/, 'the safe wraps and moves OKB in one go'); ok('0.1 WOKB in the vault', (await bal(cfg.wokb, v3)) === 10n ** 17n);
}

/* ---- the backup lost: replace the keys with the wallet and the everyday key ---- */
const holds = async (k) => (await st('keyHash')) === JSON.parse(fs.readFileSync(k.everyday)).pub && (await st('backupKey')) === JSON.parse(fs.readFileSync(k.backup)).pub;
await page.click('#sf-tab-keys'); ok('the three ways back in, and the rule', /any two control it[\s\S]*Lose two[\s\S]*wallet was lost[\s\S]*lost my everyday[\s\S]*lost my backup/.test(await text())); await fits('keys');
await $('replace').click(); const keys2 = await makeKeys(PASS2, 'second');
await pickBoth(keys, PASS); await see(/an older everyday key file\. Choose the one you just saved/, 'the new files must be the ones that open, not the old ones');
await pickBoth(keys2, PASS2); await see(/Replace the wallet and both key files/, 'the replacement is reviewed');
await signWith(keys2.everyday, PASS2); await see(/belongs to another safe, or was replaced/, 'the new file cannot sign its own replacement');
await signWith(keys.everyday, PASS); await see(/The keys are replaced/, 'the wallet and the everyday key sign it'); ok('the new keys are on chain', await holds(keys2));

/* ---- the everyday key lost: the backup key and the wallet ---- */
await page.click('#sf-tab-keys'); await $('lost', '[data-k="everyday"]').click(); const keys3 = await makeKeys(PASS, 'third'); await pickBoth(keys3, PASS); await see(/Sign with the backup and your wallet/, 'then the backup key and the wallet'); await fits('lost-everyday');
await pick('old-backup', keys.backup); await page.fill('#sf-pw-old', PASS); await $('doRecover').click(); await see(/does not belong to this safe, or it is the new one/, 'a backup key that was replaced no longer works');
const code3 = (await text()).match(/0x[0-9a-f]{64}/)[0]; asked.length = 0;
await pick('old-backup', keys2.backup); await page.fill('#sf-pw-old', PASS2); who.refuse = true; await $('doRecover').click(); await see(/cancelled it in your wallet/, 'the backup key alone is not enough: the wallet can still say no', 60_000); who.refuse = false; ok('nothing changed', await holds(keys2));
await see(/The backup key has signed\. Your wallet is next/, 'its signature is kept, so trying again is quick'); await $('doRecover').click(); await see(/You are back in/, 'back in with the backup key and the wallet', 60_000);
ok('the wallet signed the code that was shown', asked.find(([m]) => m === 'personal_sign')?.[1][0] === code3); ok('same wallet, new keys on chain', (await st('owner')) === A.address && await holds(keys3));

/* ---- the wallet lost: the backup key and the everyday key, from a new wallet ---- */
await page.click('#sf-tab-keys'); await $('lost', '[data-k="wallet"]').click(); await see(/Connect the new wallet/, 'the wallet that was lost cannot be its own replacement'); await $('back').click();
await use(N); await see(/Another wallet’s/, 'another wallet sees that the safe is not its own'); await page.click('#sf-tab-out');
ok('wrong wallet: said before anything is asked, with the way out', /belongs to the wallet[\s\S]*Get back in/.test(await text()) && !(await page.locator('#sf-to').count())); await fits('wrong-wallet');
await page.click('#sf [data-a="safe:tab"][data-k=keys]:not(#sf-tab-keys)'); await $('lost', '[data-k="wallet"]').click(); await fits('lost-wallet-start');
const keys4 = await makeKeys(PASS2, 'fourth'); await pickBoth(keys4, PASS2); await see(/Sign with the two keys you still have/, 'then the two old key files'); await fits('lost-wallet');
await page.locator('#sf .sf-file', { has: page.locator('#sf-up-old-backup') }).locator('summary').click(); await page.fill('#sf-paste-old-backup', fs.readFileSync(keys3.backup, 'utf8')); await see(/Pasted key/, 'a key file kept as text can be pasted');
await page.fill('#sf-pw-old', PASS); await $('doRecover').click(); await see(/Choose your everyday key file first/, 'the backup key file alone is not enough');
await pick('old-everyday', keys3.everyday); asked.length = 0; await $('doRecover').click(); await see(/now belongs to 0x15d3/, 'back in with both old key files, from the new wallet', 60_000);
ok('the new wallet and keys are on chain, and no wallet message was needed', (await st('owner')) === N.address && await holds(keys4) && !asked.some(([m]) => m === 'personal_sign')); ok('it is shown as this wallet’s, with its address', /Yours/.test(await text()) && (await text()).includes(safe));
await page.click('#sf-tab-out'); await page.selectOption('#sf-coin', 'okb'); await page.fill('#sf-amount', '0.5'); await page.fill('#sf-to', N.address); await $('takeOut').click(); await see(/exactly what you sign/, 'the new wallet can take money out');
await signWith(keys3.everyday, PASS); await see(/belongs to another safe, or was replaced/, 'the old everyday key file no longer works'); await signWith(keys4.everyday, PASS2); await see(/0\.5 OKB went to/, 'the new one does');
{ // and not only on the page: the safe itself refuses the old wallet with the old key
  const k = await openKey(fs.readFileSync(keys3.everyday, 'utf8'), PASS), calls = [{ to: A.address, value: 1n, data: '0x' }], deadline = (await pub.getBlock()).timestamp + 600n;
  const digest = actDigest({ chainId: 196, safe, nonce: await st('nonce'), deadline, calls });
  const why = await pub.simulateContract({ account: A.address, address: safe, abi: SAFE, functionName: 'act', args: [calls, deadline, k.pub, k.sign(digest), await A.signMessage({ message: { raw: digest } })] }).then(() => 'accepted', (e) => e.walk((x) => x.data?.errorName)?.data?.errorName);
  ok('on chain, the old wallet with the old key is refused', why === 'WrongKey', why);
}
await use(A); await page.reload(); await see(/Another wallet’s/, 'a reload comes back to the same safe'); await $('home').click(); await see(/Belongs to 0x15d3/, 'the first wallet still finds it, marked as another wallet’s'); await fits('list');
await use(N); await page.fill('#sf-find', safe); await $('find').click(); await see(/Yours/, 'the new wallet opens it by address'); await $('home').click();

/* ---- a stranger's safe that names this wallet as owner ---- */
{ const { backupKey } = await import('./quantum.js'), { encodeFunctionData } = await import('viem');
  const e = quantumKey(), k = backupKey(), args = (d) => [N.address, e.pub, k.pub, 0n, e.sign(d), k.sign(d)], digest = createDigest({ chainId: 196, factory: cfg.quantumFactory, owner: N.address, keyHash: e.hash, backup: k.pub, salt: 0n });
  const data = encodeFunctionData({ abi: SAFE_FACTORY, functionName: 'createSafe', args: args(digest) }); await teach(cfg.quantumFactory, data);
  await pub.waitForTransactionReceipt({ hash: await admin.sendTransaction({ to: cfg.quantumFactory, data }) });
  const bait = await pub.readContract({ address: cfg.quantumFactory, abi: SAFE_FACTORY, functionName: 'addressOf', args: [N.address, e.hash, k.pub, 0n] });
  ok('a stranger made a safe with this wallet as its owner', (await pub.readContract({ address: bait, abi: SAFE, functionName: 'owner' })) === N.address);
  const bare = async (n) => { const t = await text(); ok(n, /Not checked/.test(t) && !/Yours/.test(t) && !t.includes(bait) && !(await page.locator('#sf [data-a="safe:deposit"], #sf .addrbox').count()), t); };
  await page.fill('#sf-find', bait); await $('find').click(); await see(/Do not send money here yet[\s\S]*may hold them/, 'opened by address: the danger is explained'); await bare('not called yours, no deposit address, no way to put money in'); await fits('not-checked');
  await page.click('#sf-tab-vaults'); await see(/Do not send money here yet/, 'vaults cannot go in either'); ok('no vault can be opened or moved in', !(await page.locator('#sf [data-a="safe:vform"], #sf [data-a="safe:vmove"]').count())); await page.click('#sf-tab-in');
  await pick('everyday', keys4.everyday); await pick('check-backup', keys4.backup); await page.fill('#sf-pw-check', PASS2); await $('check').click(); await see(/does not belong to this safe.*do not send money to it/, 'key files of another safe do not make it yours'); await bare('still not trusted');
  await $('home').click(); await see(/Open a safe by its address/, 'back to the list'); await page.waitForTimeout(600); ok('it is not added to the list', !(await text()).includes(bait.slice(0, 6)));
  await page.goto('about:blank'); await page.goto(HOME + '#/safe?' + bait); await see(/Do not send money here yet/, 'opened by a link: the same'); await bare('a link does not make it trusted'); }
{ // the real one, in a browser that has never seen it
  await page.evaluate(() => localStorage.removeItem('latch.safes')); await page.goto('about:blank'); await page.goto(HOME + '#/safe?' + safe); await see(/Is this safe yours/, 'a recovered safe in a new browser has to be checked once');
  await pick('everyday', keys4.everyday); await pick('check-backup', keys4.backup); await page.fill('#sf-pw-check', 'not the password'); await $('check').click(); await see(/password does not open/, 'naming the right files is not enough: they have to open');
  await page.fill('#sf-pw-check', PASS2); await $('check').click(); await see(/Yours[\s\S]*Both key files are yours/, 'opening both proves it'); ok('and the deposit address appears', (await text()).includes(safe)); await $('home').click(); }
await page.fill('#sf-find', cfg.usdt); await $('find').click(); await see(/no Latch safe at that address/, 'an address that is not a safe is refused');

/* ---- nothing secret leaves the page or stays behind ---- */
{ const seeds = (await Promise.all([[keys, PASS], [keys2, PASS2], [keys3, PASS], [keys4, PASS2]].flatMap(([k, p]) => [openKey(fs.readFileSync(k.everyday, 'utf8'), p), openKey(fs.readFileSync(k.backup, 'utf8'), p)]))).map((k) => k.seed);
  const locked = [keys, keys2, keys3, keys4].flatMap((k) => Object.values(k)).map((f) => JSON.parse(fs.readFileSync(f)).data);
  const secrets = [PASS, PASS2, ...seeds.flatMap((s) => [toHex(s).slice(2), Buffer.from(s).toString('base64')]), ...locked], left = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + document.cookie), sent = wrote.join('\n');
  ok('no password, key or key file in any request', wrote.length > 50 && !secrets.some((s) => sent.includes(s)));
  ok('no password, key or key file left in the browser’s storage', !secrets.some((s) => left.includes(s)), left);
  ok('nothing is asked of any other server', wrote.every((x) => x.startsWith(HOME) || x.startsWith(RPC) || /^(blob|data):/.test(x)), wrote.find((x) => !x.startsWith(HOME) && !x.startsWith(RPC))); }
ok('no sideways scroll at 320, 375, 768 and 1280, in every state', !wide.length, wide.join('; '));
ok('no page errors', !errs.length, errs.join(' | '));
} catch (e) { ok('the test ran to the end', false, e.stack); } finally { await b?.close(); stop(); }
