// The challenge page (#/challenge) in a real browser against the real contracts on a throwaway local chain. Quantum signatures
// are checked with real cryptography (audit/quantum/verifier.mjs), and event logs are refused over 100 blocks, as on X Layer.
//   needs: anvil on PATH (or ANVIL=...), `npm i` here and in audit/swap (solc).   run: node web/challenge.test.mjs
//   SHOTS=<folder> also saves pictures of every state there.
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createPublicClient, createWalletClient, encodeErrorResult, encodeFunctionData, encodeFunctionResult, http, parseAbi, toFunctionSelector } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { verifiers } from '../audit/quantum/verifier.mjs';
import { BADGE, CHALLENGE, SAFE, SAFE_FACTORY, actDigest, backupKey, createDigest, quantumKey } from './quantum.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'latch-challenge-'));
const solc = createRequire(path.join(root, 'audit/swap/x.js'))('solc'), { chromium } = createRequire(import.meta.url)('playwright');
const PORT = process.env.PORT || '8830', RPC = `http://127.0.0.1:${PORT}`, SHOTS = process.env.SHOTS;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const ok = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '  → ' + String(x).slice(-500)}`); if (!c) process.exitCode = 1; };

/* ---- chain ---- */
const node = spawn(process.env.ANVIL || 'anvil', ['--port', PORT, '--chain-id', '196', '--silent', '--auto-impersonate', '--code-size-limit', '100000', '--max-persisted-states', '100000'], { stdio: 'ignore' });
let browser; process.on('exit', () => { node.kill(); fs.rmSync(dir, { recursive: true, force: true }); });
const pub = createPublicClient({ transport: http(RPC), pollingInterval: 50 }), mine = async (n) => { for (; n > 0; n -= 250) await pub.request({ method: 'anvil_mine', params: ['0x' + Math.min(n, 250).toString(16)] }); };
for (let i = 0; i < 50; i++) { try { await pub.getChainId(); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }
const chain = { id: 196, name: 'a', nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };
const [admin, other] = ['0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80', '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d'].map((k) => createWalletClient({ account: privateKeyToAccount(k), chain, transport: http(RPC), pollingInterval: 50 }));
const user = '0x90F79bf6EB2c4f870365E785982E1f101E93b906', user2 = '0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65', forger = '0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc';
const src = (f) => ({ content: fs.readFileSync(path.join(root, f), 'utf8') });
const out = JSON.parse(solc.compile(JSON.stringify({ language: 'Solidity', sources: { 'LatchQuantum.sol': src('contracts/LatchQuantum.sol'), 'B.sol': src('contracts/LatchQuantumBadge.sol'), 'H.sol': src('audit/swap/Helpers.sol') }, settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'cancun', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } } })));
for (const e of out.errors || []) if (e.severity === 'error') throw new Error(e.formattedMessage);
const receipt = async (hash) => { const r = await pub.waitForTransactionReceipt({ hash }); if (r.status !== 'success') throw new Error('transaction failed'); return r; };
const deploy = async (f, c, args = []) => receipt(await admin.deployContract({ abi: out.contracts[f][c].abi, bytecode: '0x' + out.contracts[f][c].evm.bytecode.object, args }));
const { teach } = await verifiers(RPC);
const call = async (w, address, abi, functionName, args) => { const data = encodeFunctionData({ abi, functionName, args }); await teach(address, data); return receipt(await w.sendTransaction({ to: address, data, gas: 6_000_000n })); };
const TRY = toFunctionSelector(CHALLENGE.find((x) => x.name === 'tryToOpen'));
const TOKEN = parseAbi(['function mint(address,uint256)', 'function balanceOf(address) view returns (uint256)']);
const usdt = (await deploy('H.sol', 'TestERC20', ['USDT0', 6])).contractAddress, wokb = (await deploy('H.sol', 'TestERC20', ['WOKB', 18])).contractAddress;
const evil = (await deploy('H.sol', 'TestERC20', ['<img src=x onerror=window.__pwned=1>', 0])).contractAddress;
const factory = (await deploy('LatchQuantum.sol', 'LatchQuantumFactory')).contractAddress;
const walletKey = '0x7d4a1f0c93be52a86de1370fb4c8952e6a0bd71c3f58e29407acb6d15e8f2390', wallet = privateKeyToAccount(walletKey), quantum = quantumKey(), backup = backupKey();
async function newSafe(salt) {
  const digest = createDigest({ chainId: 196, factory, owner: wallet.address, keyHash: quantum.hash, backup: backup.pub, salt });
  await call(admin, factory, SAFE_FACTORY, 'createSafe', [wallet.address, quantum.pub, backup.pub, salt, quantum.sign(digest), backup.sign(digest)]);
  const safe = await pub.readContract({ address: factory, abi: SAFE_FACTORY, functionName: 'safes', args: [salt] });
  await mine(150); // the safe is made some time before its challenge
  const r = await deploy('LatchQuantum.sol', 'LatchQuantumChallenge', [safe]);
  const badge = (await deploy('B.sol', 'LatchQuantumBadge', [r.contractAddress])).contractAddress;
  return { contract: r.contractAddress, safe, walletKey, startBlock: Number(r.blockNumber), badge };
}
const main = await newSafe(0n), empty = await newSafe(1n);

/* ---- site ---- */
const config = { ...JSON.parse(fs.readFileSync(path.join(root, 'deployments/web-config.json'), 'utf8')), rpc: ['http://rpc.test/'], usdt, wokb, quantumFactory: factory, quantumChallenge: main };
delete config.keeperUrl;
fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(config));
execFileSync('node', [path.join(root, 'scripts/build-web.mjs')], { env: { ...process.env, OUT_DIR: dir, WEB_CONFIG: path.join(dir, 'config.json') }, stdio: 'pipe' });
const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8'), at = JSON.stringify(config);
const site = (name, change) => { const f = path.join(dir, name + '.html'); if (!html.includes(at)) throw new Error('config not found in the page'); fs.writeFileSync(f, html.replace(at, () => JSON.stringify({ ...config, ...change }))); return pathToFileURL(f).href + '#/challenge'; };
const url = site('main', {});

browser = await chromium.launch();
const errors = [], asked = { logs: 0, widest: 0 };
/** A page whose X Layer is the local chain. page.down cuts the chain off; page.lie rewrites answers. */
async function open(address, { width = 1280, account = null, lie = null } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: width < 700 ? 812 : 900 }, acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] });
  if (account) await ctx.addInitScript((who) => {
    window.okxwallet = { isOkxWallet: true, on() {}, request: async ({ method, params }) => {
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [who];
      if (method === 'eth_chainId') return '0xc4';
      if (/^wallet_/.test(method)) return null;
      if (method === 'eth_sendTransaction') { if (window.__decline) { const e = new Error('User rejected the request.'); e.code = 4001; throw e; } window.__sent = params[0]; params[0].from = who; }
      const j = await (await fetch('http://rpc.test/', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json();
      if (j.error) throw Object.assign(new Error(j.error.message), j.error); return j.result;
    } };
  }, account);
  const page = await ctx.newPage(); page.lie = lie; page.outside = []; page.on('pageerror', (e) => errors.push(e.message));
  const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
  await ctx.route((u) => u.protocol.startsWith('http'), async (route) => {
    const req = route.request();
    if (!req.url().startsWith('http://rpc.test/')) { if (/evil/.test(req.url())) page.outside.push(req.url()); return route.abort(); }
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (page.down) return route.abort();
    const q = JSON.parse(req.postData()), [p] = q.params || [];
    if (/^eth_(call|estimateGas|sendTransaction)$/.test(q.method) && p?.to && (p.data || p.input)) await teach(p.to, p.data || p.input);
    if (q.method === 'eth_getLogs') {
      asked.logs++; asked.widest = Math.max(asked.widest, Number(p.toBlock) - Number(p.fromBlock) + 1);
      if (Number(p.toBlock) - Number(p.fromBlock) > 100) return route.fulfill({ headers, json: { jsonrpc: '2.0', id: q.id, error: { code: -32602, message: 'block range greater than 100 max' } } });
    }
    const a = await (await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(q) })).json();
    return route.fulfill({ headers, json: page.lie ? page.lie(q, a) : a }).catch(() => {});
  });
  await page.goto(address); await page.waitForSelector('#qc');
  page.text = (sel = '#qc') => page.locator(sel).innerText();
  page.see = async (re, sel, ms = 12_000) => { const end = Date.now() + ms; let t = ''; while (Date.now() < end) { t = (await page.locator(sel || '#qc').allInnerTexts()).join('\n'); if (re.test(t)) return true; await page.waitForTimeout(80); } page.last = t; return false; };
  page.shot = async (name) => { if (SHOTS) { await page.waitForTimeout(1200); await page.screenshot({ path: path.join(SHOTS, `${name}-${width}.png`), fullPage: true }); } };
  return page;
}
/** An order signed with the two real keys, sent to the safe (act) or through the challenge (tryToOpen). */
async function openWith(w, to, abi, name, calls) {
  const deadline = (await pub.getBlock()).timestamp + 999n, digest = actDigest({ chainId: 196, safe: main.safe, nonce: await pub.readContract({ address: main.safe, abi: SAFE, functionName: 'nonce' }), deadline, calls });
  await call(w, to, abi, name, [calls, deadline, quantum.pub, quantum.sign(digest), await wallet.signMessage({ message: { raw: digest } })]);
}
const tidy = async (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const both = async (address, name, wait) => { if (SHOTS) for (const width of [375, 1280]) { const q = await open(address, { width }); await q.see(wait); await q.shot(name); await q.context().close(); } };

/** The badge picture on the page, as SVG text. */
const picture = async (page, where = '#qc-badge') => Buffer.from((await page.locator(where + ' img').getAttribute('src')).replace('data:image/svg+xml;base64,', ''), 'base64').toString();
const badgeShots = async (account, name, wait) => { if (SHOTS) for (const width of [375, 1280]) { const q = await open(url, { width, account }); await q.see(wait, '#qc-badge'); await q.evaluate(() => { document.querySelector('.hdr').style.position = 'static'; document.querySelector('.nav-m').style.display = 'none'; }); await q.waitForTimeout(900); await q.locator('#qc-badge').screenshot({ path: path.join(SHOTS, `${name}-${width}.png`) }); await q.context().close(); } };

try {
  /* ---- an empty safe, as at launch: the makers have used it once, with both keys ---- */
  await receipt(await admin.sendTransaction({ to: main.safe, value: 5n })); await openWith(admin, main.safe, SAFE, 'act', [{ to: user2, value: 5n, data: '0x' }]);
  const NO_MONEY = /prize|money|is empty|audit|unbreakable/i, number1 = /Be try #1\b/;
  let p = await open(url);
  ok('empty safe: the story is the key and the lock', await p.see(/Here is the key to this wallet\.[\s\S]*Its safe still will not open\.[\s\S]*Be try #1\b[\s\S]*If someone is faster, yours will be higher/, '.qc-hero'), p.last);
  ok('its one earlier order is not hidden', /Outside this challenge it has accepted one order, signed with two of its keys/.test(await p.text('.qc-hero')));
  ok('the small preview carries no number', await p.see(/earns a badge/, '.qc-hero') && /Try #\?</.test(await picture(p, '.qc-next')));
  ok('nobody tried: 0 tries, and an invitation', await p.see(/^On record so far\s+0\s+tries[\s\S]*Yours would be number 1/, 'section:has(.qc-counts)'), p.last);
  ok('it says once that the order asks for 0 because the safe holds nothing', ((await p.text()).match(/holds nothing/g) || []).length === 1 && /so the order asks for 0 USDT0\. Both signatures are checked just the same\./.test(await p.text()));
  await p.click('#qc-check');
  ok('empty safe: the free check still gets the real refusal', await p.see(/^Refused[\s\S]*The order asks for 0 USDT0 to[\s\S]*WrongKey[\s\S]*Nothing in the safe changed/, '#qc-result'), p.last);
  ok('empty safe: no word about a prize, money or an audit', !NO_MONEY.test(await p.text()), (await p.text()).match(NO_MONEY));
  ok('one quiet link to the wallet check', (await p.locator('#qc a[href="/check"]').count()) === 1);
  for (const width of [320, 375, 768, 1280]) { await p.setViewportSize({ width, height: 800 }); ok(`${width} wide with an empty safe: nothing slides sideways`, await tidy(p)); }
  await p.context().close(); await both(url, 'empty', number1);
  if (SHOTS) for (const width of [375, 1280]) { const q = await open(url, { width }); await q.see(/earns a badge/, '.qc-hero'); await q.waitForTimeout(1200); await q.screenshot({ path: path.join(SHOTS, `empty-first-${width}.png`) }); await q.context().close(); }
  {
    const before = await pub.request({ method: 'evm_snapshot', params: [] });
    p = await open(url, { account: user }); await p.see(number1); await p.see(/connected wallet, 0x90F7/); await p.click('#qc-send');
    ok('empty safe: a recorded try is refused and the safe stayed shut', await p.see(/^Refused\s+You are try number 1\s+[\s\S]*The safe stayed shut\./, '#qc-result'), p.last);
    const text = decodeURIComponent(await p.locator('#qc-share').getAttribute('href'));
    ok('empty safe: the share text asks for no money', /I tried to open it on X Layer\. The safe refused\. I am try number 1\./.test(text) && !NO_MONEY.test(text), text);
    ok('the top now shows your number and the counts', await p.see(/You are try #1\b[\s\S]*waiting further down[\s\S]*So far: 1 try by 1 person, and none opened it/, '.qc-hero') && !NO_MONEY.test(await p.text()), p.last);
    if (SHOTS) for (const width of [375, 1280]) { await p.setViewportSize({ width, height: 900 }); await p.waitForTimeout(600); await p.screenshot({ path: path.join(SHOTS, `empty-sent-${width}.png`), fullPage: true }); }
    await p.context().close();
    p = await open(url); ok('the next visitor is offered number 2', await p.see(/Be try #2\b[\s\S]*So far: 1 try by 1 person/, '.qc-hero'), p.last); await p.context().close();
    p = await open(site('no-badge', { quantumChallenge: { ...main, badge: undefined } })); ok('without a badge contract: the number stands alone', await p.see(/Be try #2/, '.qc-hero') && !/badge/i.test(await p.text())); await p.context().close();
    await pub.request({ method: 'evm_revert', params: [before] });
  }

  const waiting = await open(url); await waiting.see(number1);
  await call(admin, usdt, TOKEN, 'mint', [main.safe, 25_500_000n]); await call(admin, wokb, TOKEN, 'mint', [main.safe, 10n ** 17n]);
  await receipt(await admin.sendTransaction({ to: main.safe, value: 25n * 10n ** 16n }));
  await waiting.evaluate(() => { location.hash = '#/safety'; }); await waiting.waitForTimeout(200); await waiting.evaluate(() => { location.hash = '#/challenge'; });
  ok('once money is in the safe, the prize version comes by itself', await waiting.see(/Take the money if you can\.[\s\S]*25\.5 USDT0[\s\S]*In the safe right now[\s\S]*Where should the money go\?[\s\S]*Why nobody can take it/) && !/Be try #|holds nothing/.test(await waiting.text()), waiting.last);
  await waiting.context().close();

  /* ---- the free check, without a wallet ---- */
  p = await open(url);
  ok('the prize matches the chain: 25.5 USDT0, 0.25 OKB, 0.1 WOKB', await p.see(/25\.5 USDT0\s+0\.25 OKB\s+0\.1 WOKB/, '.qc-prize'), p.last);
  ok('the published key and its wallet are shown', (await p.text('#qc-k')) === walletKey && (await p.locator(`.qc-under a[href$="${wallet.address}"]`).count()) === 1);
  await p.click('#qc-copy'); ok('Copy the key copies exactly the key', (await p.evaluate(() => navigator.clipboard.readText())) === walletKey);
  ok('visitors are told not to send anything to that wallet', /Do not send anything to that wallet/.test(await p.text()));
  await p.fill('#qc-to', user.toLowerCase()); await p.evaluate(() => { document.getElementById('qc-to').setSelectionRange(5, 5); window.__latchRender(); }); await p.waitForTimeout(50);
  ok('a full redraw keeps what is typed, the focus and the cursor', await p.evaluate((v) => { const e = document.activeElement; return e.id === 'qc-to' && e.value === v && e.selectionStart === 5; }, user.toLowerCase()));
  await p.click('#qc-check');
  ok('own key: wallet signature right, key not the safe’s, refused with WrongKey, money still there',
    await p.see(/^Refused[\s\S]*The wallet signature is right[\s\S]*pays 25\.5 USDT0, 0\.25 OKB and 0\.1 WOKB to 0x90F7…b906[\s\S]*The quantum key is not the safe’s[\s\S]*different in \d+ of 256[\s\S]*The safe refused[\s\S]*WrongKey[\s\S]*The money did not move[\s\S]*25\.5 USDT0/, '#qc-result'), p.last);
  await p.click('#qc-m-forged'); await p.click('#qc-check');
  ok('real public key with a forged signature: refused with BadQuantumSignature', await p.see(/^Refused[\s\S]*The public key is the safe’s own[\s\S]*matches in all 256 squares[\s\S]*BadQuantumSignature[\s\S]*did not move/, '#qc-result'), p.last);
  ok('and the chain agrees: nothing moved, nothing recorded', (await pub.readContract({ address: usdt, abi: TOKEN, functionName: 'balanceOf', args: [main.safe] })) === 25_500_000n && (await pub.readContract({ address: main.contract, abi: CHALLENGE, functionName: 'tries' })) === 0n);
  for (const [v, re, n] of [['hello', /not a wallet address/, 'a wrong address'], [wallet.address, /anyone can empty it/, 'the published wallet as the destination'], [main.safe, /would not reach you/, 'the safe itself as the destination']]) {
    await p.fill('#qc-to', v); await p.click('#qc-check'); ok(`${n} is stopped, with the reason`, await p.see(re, '#qc-to-h'), p.last);
  }
  await p.fill('#qc-to', ''); await p.click('#qc-m-own'); await p.click('#qc-check'); ok('no address: a made-up one is used and named as such', await p.see(/made-up address[\s\S]*did not move/, '#qc-result'), p.last);
  p.down = true; await p.click('#qc-check');
  ok('chain cut off during a check: no answer, never a made-up refusal', await p.see(/^No answer[\s\S]*did not answer/, '#qc-result', 20_000) && !/refused/i.test(await p.text('#qc-result')), p.last);
  p.down = false; await p.click('#qc-check'); ok('and it works again afterwards', await p.see(/^Refused[\s\S]*did not move/, '#qc-result'), p.last);
  await p.context().close();

  /* ---- tries on record ---- */
  p = await open(url, { account: user }); await p.see(/25\.5 USDT0/); await p.see(/connected wallet, 0x90F7…b906/);
  ok('before a try: a small mention of the badge, with no number', await p.see(/^Try with the key and get a badge/, '#qc-badge') && /Try #\?</.test(await picture(p)) && !(await p.locator('#qc-claim').count()), p.last);
  await p.evaluate(() => { window.__decline = true; }); await p.click('#qc-send');
  ok('declined in the wallet: said so, nothing recorded', await p.see(/You cancelled it in your wallet/, '.err'), p.last);
  await p.evaluate(() => { window.__decline = false; });
  p.lie = (q, a) => (q.method === 'eth_call' && String(q.params[0].data).startsWith(TRY) ? { jsonrpc: '2.0', id: q.id, error: { code: 3, message: 'execution reverted', data: encodeErrorResult({ abi: CHALLENGE, errorName: 'NotARefusal', args: ['0x'] }) } } : a);
  await p.click('#qc-send'); ok('right signatures but a failed payment: said so, nothing recorded', await p.see(/^Both signatures were right, but the payment itself failed, so nothing was recorded\.$/, '.err'), p.last);
  p.lie = null; await p.click('#qc-send');
  ok('first try on record: refused, number 1, with its transaction', await p.see(/^Refused\s+You are try number 1\s+That was not the safe’s quantum key/, '#qc-result') && (await p.locator('#qc-result a[href*="/tx/0x"]').count()) === 1, p.last);
  const share = decodeURIComponent(await p.locator('#qc-share').getAttribute('href'));
  ok('Share on X: true words, the number and the link', /^https:\/\/x\.com\/intent\/post\?text=/.test(share) && /take 25\.5 USDT0, 0\.25 OKB and 0\.1 WOKB[\s\S]*refused[\s\S]*number 1\.[\s\S]*okblatch\.xyz\/#\/challenge/.test(share) && share.length < 330, share);
  ok('1 try, 1 person, 0 times opened', await p.see(/^1\s+try\s+1\s+person\s+0\s+times opened/, '.qc-counts'), p.last);
  ok('the order went to the challenge contract, with no money attached', await p.evaluate((c) => window.__sent.to.toLowerCase() === c.toLowerCase() && !Number(window.__sent.value || 0), main.contract));

  /* ---- its badge ---- */
  ok('a refused try offers the badge', await p.see(/^You earned a badge[\s\S]*try #1 is on record[\s\S]*Get your badge/, '#qc-badge'), p.last);
  const drawn = await picture(p); await badgeShots(user, 'badge-ready', /Get your badge/);
  await p.evaluate(() => { window.__decline = true; }); await p.click('#qc-claim');
  ok('badge declined in the wallet: said so, still on offer', await p.see(/Get your badge[\s\S]*You cancelled it in your wallet/, '#qc-badge'), p.last);
  await p.evaluate(() => { window.__decline = false; }); await p.click('#qc-claim');
  ok('claimed: the badge with its number, a link and a share button', await p.see(/^Your badge, try #1\b[\s\S]*Save the picture[\s\S]*See it on OKLink/, '#qc-badge') && (await p.locator('#qc-badge a[href*="/tx/0x"]').count()) === 1, p.last);
  const chainPicture = await pub.readContract({ address: main.badge, abi: BADGE, functionName: 'image', args: [1n] });
  ok('the picture is the one on the chain, and the preview was exactly it', (await picture(p)) === chainPicture && drawn === chainPicture);
  ok('the chain agrees: badge 1 belongs to that wallet', (await pub.readContract({ address: main.badge, abi: BADGE, functionName: 'ownerOf', args: [1n] })) === user);
  const boast = decodeURIComponent(await p.locator('#qc-badge-share').getAttribute('href'));
  ok('sharing the badge: true words, the number and the link', /I had the private key to this wallet\. The safe still said no\.[\s\S]*Try #1 [\s\S]*okblatch\.xyz\/#\/challenge$/.test(boast) && boast.length < 330, boast);
  const [file] = await Promise.all([p.waitForEvent('download'), p.click('#qc-badge-save')]), png = fs.readFileSync(await file.path());
  ok('Save the picture gives a 1200 × 1200 PNG', file.suggestedFilename() === 'latch-quantum-try-1.png' && png.toString('latin1', 1, 4) === 'PNG' && png.readUInt32BE(16) === 1200 && png.readUInt32BE(20) === 1200 && png.length > 20_000, png.length);
  if (SHOTS) fs.copyFileSync(await file.path(), path.join(SHOTS, 'badge.png'));
  await p.reload(); ok('after a reload the badge is there, and cannot be claimed twice', await p.see(/^Your badge, try #1\b[\s\S]*Save the picture/, '#qc-badge') && !(await p.locator('#qc-claim').count()) && (await picture(p)) === chainPicture, p.last);
  for (const width of [320, 375, 768, 1280]) { await p.setViewportSize({ width, height: 900 }); ok(`${width} wide with a badge: nothing slides sideways`, await tidy(p)); }
  await badgeShots(user, 'badge', /Save the picture/);
  await mine(1500);
  await p.click('#qc-m-forged'); await p.click('#qc-send');
  ok('the same person again: 2 tries, still 1 person, the same badge', await p.see(/^2\s+tries\s+1\s+person\s+0\s+times opened/, '.qc-counts') && await p.see(/number 2\s+The quantum signature was not valid/, '#qc-result') && await p.see(/You have tried twice/) && /^Your badge, try #1\b/.test(await p.text('#qc-badge')), p.last);
  if (SHOTS) await p.shot('sent');
  await p.context().close();
  for (let i = 0; i < 6; i++) { // tries from other code, far apart
    await mine(400);
    const now = (await pub.getBlock()).timestamp, late = i === 0, calls = i === 1 ? [] : [{ to: user2, value: 1n, data: '0x' }];
    const deadline = late ? now - 9n : now + 999n, digest = actDigest({ chainId: 196, safe: main.safe, nonce: 1n, deadline, calls });
    // one wallet signs with the published key, the other only sends junk
    await call(i % 2 ? admin : other, main.contract, CHALLENGE, 'tryToOpen', [calls, deadline, quantum.pub, '0x00', i % 2 ? '0x00' : await wallet.signMessage({ message: { raw: digest } })]);
  }
  asked.logs = asked.widest = 0;
  p = await open(url);
  ok('the list: newest first, reasons in plain words', await p.see(/^8\s+Refused\. The quantum signature was not valid[\s\S]*\n7\s[\s\S]*\n4\s+Refused\. It asked for nothing/, '.qc-feed') && (await p.locator('.qc-feed li').count()) === 5, p.last);
  await p.click('#qc-more');
  ok('Show more tries goes back to the first one', await p.see(/\n3\s+Refused\. The try had run out of time[\s\S]*\n1\s+Refused\. That was not the safe’s quantum key/, '.qc-feed'), p.last);
  ok(`found over ${await pub.getBlockNumber()} blocks with ${asked.logs} log requests of at most 100 blocks`, asked.logs <= 8 && asked.widest <= 100, JSON.stringify(asked));
  ok('numbers match the chain: 8 tries, 3 people', await p.see(/^8\s+tries\s+3\s+people\s+0\s+times opened/, '.qc-counts'), p.last);
  await p.click('#qc-check'); await p.see(/did not move/, '#qc-result');
  for (const width of [320, 375, 768, 1280]) { await p.setViewportSize({ width, height: 800 }); ok(`${width} wide: nothing slides sideways`, await tidy(p)); }
  await p.context().close();
  if (SHOTS) for (const width of [375, 1280]) { const q = await open(url, { width }); await q.see(/8\s+Refused/, '.qc-feed'); await q.locator('summary', { hasText: 'For developers' }).click(); await q.locator('.qc-dev').scrollIntoViewIfNeeded(); await q.waitForTimeout(900); await q.screenshot({ path: path.join(SHOTS, `developers-${width}.png`) }); await q.context().close(); }
  if (SHOTS) for (const width of [375, 1280]) for (const mode of ['own', 'forged']) {
    const q = await open(url, { width }); await q.see(/8\s+Refused/, '.qc-feed'); if (mode === 'own') { await q.waitForTimeout(1200); await q.screenshot({ path: path.join(SHOTS, `first-${width}.png`) }); }
    await q.click('#qc-m-' + mode); await q.click('#qc-check'); await q.see(/did not move/, '#qc-result'); await q.shot('refused-' + mode); await q.context().close();
  }

  /* ---- the chain is down ---- */
  p = await open(url); await p.see(/^8\s+tries/, '.qc-counts'); p.down = true;
  await p.evaluate(() => { location.hash = '#/safety'; }); await p.waitForTimeout(200); await p.evaluate(() => { location.hash = '#/challenge'; });
  ok('chain down after a good reading: old numbers stay, with their age', await p.see(/not answering\. These numbers were read/, '#qc', 20_000) && /25\.5 USDT0/.test(await p.text()), p.last);
  p.down = false; await p.click('#qc-again'); ok('Read again brings it back', await p.see(/In the safe right now/) && !/not answering/.test(await p.text()), p.last);
  await p.context().close();
  p = await open(url); p.down = true; await p.reload();
  ok('chain down from the start: said plainly, no numbers made up', await p.see(/X Layer is not answering[\s\S]*Read again/, '#qc', 20_000) && !/USDT0|\b0 tries/.test(await p.text()), p.last);
  await p.shot('down'); await p.context().close();
  if (SHOTS) { p = await open(url, { width: 375 }); p.down = true; await p.reload(); await p.see(/not answering/, '#qc', 20_000); await p.shot('down'); await p.context().close(); }

  /* ---- answers that try to do harm ---- */
  await call(admin, evil, TOKEN, 'mint', [main.safe, 7n]);
  p = await open(site('evil', { quantumChallenge: { ...main, prizeToken: evil } }));
  p.lie = (q, a) => { if (q.method === 'eth_getLogs' && a.result) for (const l of a.result) l.transactionHash = '"><img src=x onerror=window.__pwned=1>'; return a; };
  ok('a token name full of HTML is shown as text', await p.see(/7 <img src=x o/, '.qc-prize'), p.last);
  await p.see(/8\s+Refused/, '.qc-feed'); await p.click('#qc-check'); await p.see(/did not move/, '#qc-result'); await p.waitForTimeout(300);
  ok('nothing from the chain runs or becomes markup', (await p.evaluate(() => !window.__pwned && !document.querySelector('#qc img:not([src^="data:image/svg+xml;base64,"])'))) && (await p.locator('.qc-feed a[href*="/tx/"]').count()) === 0);
  await p.context().close();
  p = await open(site('mismatch', { quantumChallenge: { ...main, safe: empty.safe } }));
  ok('a challenge that points at another safe is called out', await p.see(/points at a different safe/), p.last);
  await p.context().close();
  p = await open(url, { account: wallet.address }); await p.see(/25\.5 USDT0/); await p.see(/connected wallet/); await p.click('#qc-send');
  ok('connected with the published wallet: told to use another, nothing sent', await p.see(/connected with the published wallet/, '.err') && !(await p.evaluate(() => window.__sent)), p.last);
  await p.context().close();

  p = await open(url, { account: forger }); await p.see(/connected wallet, 0x/); await p.click('#qc-m-forged');
  const snapshot = await pub.request({ method: 'evm_snapshot', params: [] }); await p.click('#qc-send');
  ok('a try with the forged quantum signature is signed with the key too, and earns a badge', await p.see(/try #9 is on record[\s\S]*Get your badge/, '#qc-badge'), p.last);
  await pub.request({ method: 'evm_revert', params: [snapshot] }); await p.context().close();

  /* ---- badges: claimed elsewhere, missing, someone else's, hostile ---- */
  p = await open(url, { account: other.account.address });
  ok('a wallet that tried from other code is offered its badge on opening the page', await p.see(/try #3 is on record[\s\S]*Get your badge/, '#qc-badge'), p.last);
  await call(other, main.badge, BADGE, 'claim', []); await p.click('#qc-claim');
  ok('already claimed elsewhere: the badge is shown, not an error', await p.see(/^Your badge, try #3\b[\s\S]*Save the picture/, '#qc-badge') && !(await p.locator('#qc-badge .err').count()) && !(await p.evaluate(() => window.__sent)), p.last);
  await p.context().close();
  p = await open(url, { account: admin.account.address }); await p.see(/You have tried 3 times/);
  ok('refused tries that were not signed with the published key earn no badge, and none is promised', await p.see(/^Try with the key/, '#qc-badge') && !(await p.locator('#qc-claim').count()) && (await pub.readContract({ address: main.contract, abi: CHALLENGE, functionName: 'firstRefused', args: [admin.account.address] })) === 0n, p.last);
  // the page signs its own tries with the key; if the chain still gives a try no badge number, the page must not offer one
  const FIRST = toFunctionSelector(CHALLENGE.find((x) => x.name === 'firstRefused'));
  p.lie = (q, a) => (q.method === 'eth_call' && String(q.params[0].data).startsWith(FIRST) ? { jsonrpc: '2.0', id: q.id, result: '0x' + '0'.repeat(64) } : a);
  await p.click('#qc-send'); await p.see(/You are try number 9/, '#qc-result'); await p.see(/You have tried 4 times/);
  ok('a refusal the contract gives no badge for: refused, and no badge offered', /^Refused/.test(await p.text('#qc-result')) && /^Try with the key/.test(await p.text('#qc-badge')) && !(await p.locator('#qc-claim').count()));
  ok('yet that try was signed with the key: the contract did give it number 9', (await pub.readContract({ address: main.contract, abi: CHALLENGE, functionName: 'firstRefused', args: [admin.account.address] })) === 9n);
  await p.context().close();
  for (const [name, badge] of [['none', undefined], ['wrong', empty.badge], ['no-contract', user]]) {
    p = await open(site('badge-' + name, { quantumChallenge: { ...main, badge } }), { account: user }); await p.see(/^9\s+Refused/, '.qc-feed'); await p.waitForTimeout(500);
    ok(`badge ${name === 'none' ? 'not set up' : name === 'wrong' ? 'of another challenge' : 'address without a contract'}: no word about badges, the rest works`, !/badge/i.test(await p.text()) && /25\.5 USDT0/.test(await p.text())); await p.context().close();
  }
  const IMAGE = toFunctionSelector(BADGE.find((x) => x.name === 'image')), nasty = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9" onload="top.__pwned=1"><script>top.__pwned=1</script><image href="http://evil.test/x.png"/></svg>';
  p = await open(url, { account: user, lie: (q, a) => (q.method === 'eth_call' && String(q.params[0].data).startsWith(IMAGE) ? { ...a, result: encodeFunctionResult({ abi: BADGE, functionName: 'image', result: nasty }) } : a) });
  await p.see(/Save the picture/, '#qc-badge'); await p.waitForTimeout(300);
  ok('a hostile badge picture stays inside an image: no script, no outside request', (await picture(p)) === nasty && await p.evaluate(() => !window.__pwned && !document.querySelector('#qc script, #qc-badge svg')) && !p.outside.length, p.outside.join());
  await p.context().close();

  /* ---- opened, with the real quantum key ---- */
  await openWith(createWalletClient({ account: user2, chain, transport: http(RPC) }), main.contract, CHALLENGE, 'tryToOpen', [{ to: usdt, value: 0n, data: encodeFunctionData({ abi: parseAbi(['function transfer(address,uint256)']), functionName: 'transfer', args: [user2, 25_500_000n] }) }]);
  ok('the real keys do open the safe', (await pub.readContract({ address: usdt, abi: TOKEN, functionName: 'balanceOf', args: [user2] })) === 25_500_000n);
  p = await open(url);
  ok('opened: said plainly at the top, with who and which try', await p.see(/The safe has been opened\.[\s\S]*opened once through this challenge[\s\S]*try number 10, by 0x15d3…6A65/), p.last);
  ok('opened: the counts and the list show it, and the claim is gone', await p.see(/^10\s+tries\s+4\s+people\s+1\s+time opened/, '.qc-counts') && await p.see(/^10\s+Opened/, '.qc-feed') && !/Why nobody can take it/.test(await p.text()), p.last);
  await p.context().close();
  p = await open(url, { account: user2 }); await p.see(/You have tried once/);
  ok('a wallet whose only try opened the safe has no badge to claim', await p.see(/^Try with the key/, '#qc-badge') && !(await p.locator('#qc-claim').count()), p.last);
  await p.context().close(); await both(url, 'opened', /try number 10/);
} catch (e) { ok('the test ran to its end', false, e.stack); }
ok('no errors in any page', !errors.length, errors.join(' | '));
await browser.close(); node.kill(); process.exit();
