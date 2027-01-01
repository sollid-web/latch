// Checks the quantum check (/check) in a real browser against made-up chains: the right answer for each kind of address, the
// public key worked out from every kind of transaction, silence never read as "hidden", and every width. No internet.
//   npm run build && node web/check.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { parseTransaction, toHex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
const { chromium } = createRequire(import.meta.url)('playwright');
const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..'), html = fs.readFileSync(path.join(root, 'public/check.html'), 'utf8');
const ok = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '  ' + x}`); if (!c) process.exitCode = 1; };
const b = await chromium.launch(), errs = [], CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
const chainOf = (h) => (/xlayer/.test(h) ? 'X Layer' : /mevblocker|ethereum-rpc|eth\.drpc/.test(h) ? 'Ethereum' : /bsc/.test(h) ? 'BNB Chain' : /base/.test(h) ? 'Base' : /arb/.test(h) ? 'Arbitrum' : /optimism/.test(h) ? 'Optimism' : 'Polygon');
const HEAD = 80_000_000;

/** chains: { name: { sent: [{ block, tx }], code, down, lies } } */
async function open(chains, { page = html, width = 1280 } = {}) {
  const p = await b.newPage({ viewport: { width, height: 900 } }), asked = []; p.on('pageerror', (e) => errs.push(e.message)); p.asked = asked;
  await p.route('**/*', async (r) => {
    const u = new URL(r.request().url());
    if (u.href === 'https://okblatch.xyz/check') return r.fulfill({ contentType: 'text/html', body: page });
    if (r.request().method() === 'OPTIONS') return r.fulfill({ headers: CORS });
    if (r.request().method() !== 'POST') return r.abort();
    const { method, params } = JSON.parse(r.request().postData()), c = chains[chainOf(u.hostname)] || {}, sent = c.sent || []; asked.push([u.hostname, method, params]);
    if (c.down === true || (c.down && u.hostname.includes(c.down))) return r.abort();
    const at = params[1] === 'latest' ? HEAD : parseInt(params[1], 16);
    const result = method === 'eth_getTransactionCount' ? (c.lies ?? toHex(c.extra && at === HEAD ? c.extra : sent.filter((t) => t.block <= at).length)) : method === 'eth_getCode' ? c.code || '0x' : method === 'eth_blockNumber' ? toHex(HEAD)
      : { transactions: [{ hash: '0x' + '1'.repeat(64), from: '0x' + '9'.repeat(40), nonce: '0x0' }, ...sent.filter((t) => t.block === parseInt(params[0], 16)).map((t) => t.tx)] };
    return r.fulfill({ headers: CORS, contentType: 'application/json', body: JSON.stringify({ jsonrpc: '2.0', id: 1, result }) });
  });
  await p.goto('https://okblatch.xyz/check'); return p;
}
const ask = async (p, address) => { await p.fill('#a', address); await p.click('#go'); await p.waitForSelector('#out h2'); return p.locator('#out h2').innerText(); };
const proof = async (p) => { await p.waitForFunction(() => !/Working out/.test(document.querySelector('#proof').textContent)); return p.locator('#proof').innerText(); };

const me = privateKeyToAccount(generatePrivateKey()), to = '0x' + '2'.repeat(40);
/** A really signed transaction, in the form a node returns it. */
async function signed(nonce, more) {
  const auth = more.type === 'eip7702' ? { authorizationList: [await me.signAuthorization({ contractAddress: to, chainId: 196, nonce: nonce + 1 })] } : {};
  const fees = ['eip1559', 'eip7702'].includes(more.type) ? { maxFeePerGas: 30n, maxPriorityFeePerGas: 0n } : { gasPrice: 20_000_001n };
  const t = parseTransaction(await me.signTransaction({ nonce, to, gas: 21000n, value: 5n, data: '0xabcd', chainId: 196, ...fees, ...auth, ...more }));
  const v = t.type === 'legacy' ? toHex(t.v) : toHex(t.yParity), h = (x) => (x === undefined ? undefined : toHex(x));
  return { hash: '0x' + String(nonce + 3).repeat(64).slice(0, 64), from: me.address.toLowerCase(), nonce: h(t.nonce ?? 0), to: t.to, gas: h(t.gas), value: h(t.value ?? 0n), input: t.data, type: { legacy: '0x0', eip2930: '0x1', eip1559: '0x2', eip7702: '0x4' }[t.type], chainId: h(t.chainId),
    gasPrice: h(t.gasPrice ?? 30n), maxFeePerGas: h(t.maxFeePerGas), maxPriorityFeePerGas: h(t.maxPriorityFeePerGas ?? 0n), accessList: t.accessList || [], v, yParity: v, r: toHex(BigInt(t.r)), s: toHex(BigInt(t.s)),
    authorizationList: t.authorizationList?.map((a) => ({ address: a.address, chainId: h(a.chainId), nonce: h(a.nonce), r: a.r, s: a.s, yParity: h(a.yParity) })) };
}

for (const [name, more] of [['old-style', { type: 'legacy' }], ['old-style without a chain number', { type: 'legacy', chainId: undefined }], ['EIP-2930', { type: 'eip2930' }], ['EIP-1559', { type: 'eip1559' }], ['EIP-7702', { type: 'eip7702' }]]) {
  const first = { block: 41_234_567, tx: await signed(0, more) }, p = await open({ 'X Layer': { sent: [first, { block: 60_000_000, tx: await signed(1, more) }] } });
  const h = await ask(p, me.address), t = await proof(p);
  ok(`the right public key is worked out from a first transaction (${name})`, /is showing/.test(h) && t.includes(me.publicKey) && (await p.locator('#proof a').getAttribute('href')).endsWith('/xlayer/tx/' + first.tx.hash) && /your first X Layer/.test(t), h + ' ' + t);
  await p.close();
}
{
  const p = await open({ Base: { sent: [{ block: 7, tx: { ...(await signed(0, { type: 'legacy' })), r: '0x0', s: '0x0', v: '0x0' } }, { block: HEAD - 1, tx: await signed(1, { type: 'eip1559' }) }] } });
  await ask(p, me.address); const t = await proof(p);
  ok('a first transaction without a signature: the newest one is used', /your latest Base transaction/.test(t) && t.includes(me.publicKey), t); await p.close();
}
{
  const other = privateKeyToAccount(generatePrivateKey()), wrong = { ...(await signed(0, { type: 'eip1559' })), from: other.address.toLowerCase() };
  const p = await open({ 'X Layer': { sent: [{ block: 9, tx: wrong }] } }); await ask(p, other.address); const t = await proof(p);
  ok('a key that does not give the address is never shown', !/0x04/.test(t) && /could not look up/.test(t), t); await p.close();
}
{
  const p = await open({ 'BNB Chain': { extra: 1234 }, Ethereum: { extra: 2 } }), h = await ask(p, me.address);
  const chips = await p.locator('.chains li').allInnerTexts(), href = decodeURIComponent(await p.locator('#share').getAttribute('href'));
  ok('every network with sent transactions is named, with its count', /is showing/.test(h) && chips.join() === 'Ethereum 2 sent,BNB Chain 1,234 sent', chips.join());
  ok('the post to share does not contain the address or key', /okblatch\.xyz\/check/.test(href) && !/0x/i.test(href), href); await p.close();
}
{
  const p = await open({}), h = await ask(p, me.address);
  ok('a wallet that never sent anything is hidden', /still hidden/.test(h) && /any of the 7 networks/.test(await p.locator('#out').innerText()), h);
  ok('the address goes only to the public nodes', p.asked.every(([host]) => !/okblatch/.test(host)) && new Set(p.asked.map(([host]) => chainOf(host))).size === 7);
  ok('an XKO address is understood', /still hidden/.test(await ask(p, 'XKO' + me.address.slice(2))) && p.asked.at(-1)[2][0] === me.address.toLowerCase());
  await p.fill('#a', '0x123'); await p.click('#go'); ok('a wrong address gets a clear message', /not a wallet address/.test(await p.locator('#err').innerText()));
  await p.fill('#a', ' '); await p.click('#go'); ok('an empty box too', /Paste a wallet address/.test(await p.locator('#err').innerText())); await p.close();
}
{
  const nodes = { Polygon: { down: true } }, p = await open(nodes), h = await ask(p, me.address);
  ok('a network that does not answer is never read as hidden', /No clear answer/.test(h) && /Polygon did not answer/.test(await p.locator('#out').innerText()), h);
  nodes.Polygon.down = false; await p.click('#again'); await p.waitForFunction(() => /still hidden/.test(document.querySelector('#out').textContent)); ok('checking again works', true); await p.close();
  const q = await open({ Polygon: { down: 'publicnode' } }); ok('a second node is asked when the first fails', /still hidden/.test(await ask(q, me.address))); await q.close();
  const l = await open({ Polygon: { lies: '<img src=x onerror=alert(1)>' } }); ok('nonsense from a node counts as no answer', /No clear answer/.test(await ask(l, me.address)) && !(await l.content()).includes('onerror=alert')); await l.close();
}
{
  const p = await open({ 'X Layer': { code: '0x6080', extra: 1 } }); ok('a contract is called a contract', /a contract, not a normal wallet/.test(await ask(p, me.address))); await p.close();
  const q = await open({ 'X Layer': { code: '0xef0100' + '2'.repeat(40), extra: 3 } }); ok('a wallet that borrows a contract’s code is still a wallet', /is showing/.test(await ask(q, me.address))); await q.close();
  const m = await open({ 'X Layer': { code: '0x6080', extra: 1 }, Ethereum: { extra: 5 } }); ok('a wallet on one network and a contract on another: the wallet counts', /is showing/.test(await ask(m, me.address)) && (await m.locator('.chains li').count()) === 1); await m.close();
}
const withLive = (safe, challenge) => html.replace(/(<script type="application\/json" id="live">)[^<]*/, `$1${JSON.stringify({ safe, challenge })}`);
for (const [safe, challenge, want] of [[false, false, ''], [true, false, '/#/safe'], [true, true, '/#/challenge,/#/safe']]) {
  const p = await open({ 'X Layer': { extra: 1 } }, { page: withLive(safe, challenge) }); await ask(p, me.address);
  const got = (await p.locator('.go a:not(#share)').evaluateAll((e) => e.map((x) => x.getAttribute('href')))).join(); ok(`links to what is live: ${want || 'nothing yet'}`, got === want, got); await p.close();
}
{
  const p = await open({ 'X Layer': { sent: [{ block: 5, tx: await signed(0, { type: 'eip1559' }) }] }, Ethereum: { extra: 4 }, Base: { extra: 4 }, Arbitrum: { extra: 4 } }, { page: withLive(true, true) }), bad = []; await ask(p, me.address); await proof(p);
  for (const w of [320, 360, 390, 414, 640, 768, 1024, 1440]) {
    await p.setViewportSize({ width: w, height: 800 });
    const m = await p.evaluate(() => { const i = document.querySelector('#a'); return [document.documentElement.scrollWidth > innerWidth && 'page slides', i.scrollWidth > i.clientWidth + 1 && 'address is cut', ...[...document.querySelectorAll('.btn')].filter((x) => x.getBoundingClientRect().height < 44).map((x) => 'small button ' + x.textContent)].filter(Boolean).join(); });
    if (m) bad.push(`${w}: ${m}`);
  }
  ok('it fits every width, with the whole address visible', !bad.length, bad.join(' | ')); await p.close();
}
ok('the preview picture exists and is named', fs.existsSync(path.join(root, 'public/og-check.png')) && html.includes('https://okblatch.xyz/og-check.png'));
ok('no page errors', !errs.length, errs.join(' | '));
await b.close();
