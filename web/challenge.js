// Latch Quantum: the challenge page (#/challenge). app.js draws view() inside <main>, calls enter() when the page opens, and passes
// clicks on [data-a="challenge:…"] to act(name, element). Everything else stays in this file.
// The wallet key shown here is published on purpose. Nothing on this page ever sends anything to that wallet.
import { encodeFunctionData, formatUnits, getAddress, isAddress, keccak256, parseAbi, parseAbiItem, parseEventLogs, recoverMessageAddress, stringToBytes, toFunctionSelector } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { C, ERC20, S, ZERO, connect, declined, esc, isMobile, link, pub, send, short } from './core.js';
import { BADGE, CHALLENGE, SAFE, SAFE_FACTORY, actDigest, quantumKey } from './quantum.js';

const Q = C.quantumChallenge || null;
const WALLET = Q && privateKeyToAccount(Q.walletKey);
const PRIZE = Q && getAddress(Q.prizeToken || C.usdt);
const BADGES = Q && isAddress(Q.badge || '') ? getAddress(Q.badge) : null; // no badge contract: the page says nothing about badges
const MORE = parseAbi(['function factory() view returns (address)', 'function symbol() view returns (string)', 'function decimals() view returns (uint8)']);
const TRIED = parseAbiItem('event Tried(uint256 indexed number, address indexed by, bool opened, bytes4 reason)');
const CREATED = SAFE_FACTORY.find((x) => x.name === 'SafeCreated');
const SPAN = 100n, PAGE = 5, EVERY = 30_000;
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

/* what this page knows: d is the last good reading of the chain, r the free check, sent the recorded try */
const X = { d: null, down: false, reading: false, mode: 'own', to: '', toErr: '', r: null, busy: '', err: '', sent: null, wants: false, normalFee: false,
  key: null, keyState: '', rows: new Map(), want: PAGE, rowsState: '', copied: false, badge: null, badgeErr: '', since: 0, account: null, late: false };

/* ---------------------------------------------------------------- reading the chain */
const read = (address, abi, functionName, args = [], more = {}) => pub.readContract({ address, abi, functionName, args, ...more });
let token = null;
async function prizeToken() {
  if (token) return token;
  if (same(PRIZE, C.usdt)) return (token = { symbol: 'USDT0', decimals: 6 });
  const [symbol, decimals] = await Promise.all([read(PRIZE, MORE, 'symbol'), read(PRIZE, MORE, 'decimals')]);
  return (token = { symbol: String(symbol).slice(0, 12), decimals: Number(decimals) });
}
/** What the safe holds, prize token first: [{ symbol, decimals, amount, address }]; OKB itself has no address. */
async function holdings() {
  const t = await prizeToken(), wokb = same(PRIZE, C.wokb);
  const [prize, okb, w] = await Promise.all([read(PRIZE, ERC20, 'balanceOf', [Q.safe]), pub.getBalance({ address: Q.safe }), wokb ? 0n : read(C.wokb, ERC20, 'balanceOf', [Q.safe])]);
  return [{ ...t, amount: prize, address: PRIZE }, { symbol: 'OKB', decimals: 18, amount: okb }, ...(wokb ? [] : [{ symbol: 'WOKB', decimals: 18, amount: w, address: C.wokb }])];
}
const safeState = async () => {
  const [owner, keyHash, nonce] = await Promise.all(['owner', 'keyHash', 'nonce'].map((f) => read(Q.safe, SAFE, f)));
  return { owner, keyHash, nonce };
};
async function readAll() {
  if (X.reading) return;
  X.reading = true; X.account = S.account;
  try {
    const count = (f) => read(Q.contract, CHALLENGE, f), me = S.account;
    const [head, held, state, safe, tries, people, opened, mine] = await Promise.all([pub.getBlockNumber(), holdings(), safeState(), count('safe'), count('tries'), count('people'), count('opened'), me ? read(Q.contract, CHALLENGE, 'triesBy', [me]) : null]);
    X.d = { head, held, ...state, safe, tries, people, opened, mine: mine == null ? null : { who: me, n: mine }, at: Date.now() };
    X.down = false;
  } catch { X.down = true; }
  X.reading = false;
  if (X.account !== S.account) return readAll(); // another wallet was connected meanwhile
  draw();
  if (!X.down) { loadRows(); readBadge(); }
}

/* Recent tries. The public X Layer nodes give event logs for 100 blocks at a time, so instead of scanning, ask the contract
 * how many tries it had counted at earlier blocks, and close in on the block of the try that is wanted. */
const counted = new Map();
async function rowsAround(n) {
  const ask = (b) => read(Q.contract, CHALLENGE, 'tries', [], { blockNumber: b }).catch((e) => { if (/returned no data/.test(e.shortMessage)) return 0n; throw e; }); // no data: not deployed yet
  const at = async (b) => { if (!counted.has(b)) counted.set(b, await ask(b)); return counted.get(b); };
  let lo = BigInt(Q.startBlock) - 1n, hi = X.d.head; // fewer than n tries at lo, at least n at hi
  for (const [b, c] of counted) { if (c < n && b > lo) lo = b; if (c >= n && b < hi) hi = b; }
  while (hi - lo > SPAN) {
    const step = (hi - lo) / 8n, marks = [1n, 2n, 3n, 4n, 5n, 6n, 7n].map((i) => lo + step * i), counts = await Promise.all(marks.map(at));
    const i = counts.findIndex((c) => c >= n);
    if (i >= 0) hi = marks[i]; if (i !== 0) lo = marks[i < 0 ? 6 : i - 1];
  }
  const logs = await pub.getLogs({ address: Q.contract, event: TRIED, fromBlock: lo + 1n, toBlock: hi });
  await Promise.all(logs.map(async (l) => {
    if (!same(l.address, Q.contract) || X.rows.has(l.args.number)) return;
    addRow(l, Number((await pub.getBlock({ blockNumber: l.blockNumber })).timestamp));
  }));
}
function addRow(l, at) { X.rows.set(l.args.number, { number: l.args.number, by: l.args.by, opened: l.args.opened, reason: l.args.reason, hash: l.transactionHash, at }); }
const wanted = () => { const n = X.d ? X.d.tries : 0n; return Array.from({ length: Number(n < BigInt(X.want) ? n : BigInt(X.want)) }, (_, i) => n - BigInt(i)); };
async function loadRows() {
  if (X.rowsState === 'busy') return;
  X.rowsState = 'busy'; draw();
  try {
    const looked = new Set(); // asked again on every turn: "Show more" may have been pressed meanwhile
    for (let n; (n = wanted().find((x) => !X.rows.has(x) && !looked.has(x))) !== undefined;) { looked.add(n); await rowsAround(n); draw(); }
    X.rowsState = '';
  } catch { X.rowsState = 'failed'; }
  draw();
}

/** The safe's real quantum public key. It was in the transaction that made the safe; it counts only if it matches the safe's fingerprint. */
async function realKey(keyHash) {
  if (X.key && same(keccak256(X.key), keyHash)) return X.key;
  const find = async (hash) => {
    const input = (await pub.getTransaction({ hash })).input.slice(2), size = (1952).toString(16).padStart(64, '0');
    for (let i = input.indexOf(size); i >= 0; i = input.indexOf(size, i + 1)) { const k = '0x' + input.slice(i + 64, i + 64 + 3904); if (k.length === 3906 && same(keccak256(k), keyHash)) return k; }
    return null;
  };
  if (Q.keyTx) return (X.key = await find(Q.keyTx));
  const factory = await read(Q.safe, MORE, 'factory'), start = BigInt(Q.startBlock);
  for (let to = start + SPAN - 1n, i = 0; i < 20 && to >= 0n; i++, to -= SPAN) {
    const from = to >= SPAN ? to - SPAN + 1n : 0n, logs = await pub.getLogs({ address: factory, event: CREATED, args: { safe: Q.safe }, fromBlock: from, toBlock: to < X.d.head ? to : X.d.head });
    for (const l of logs) { const k = await find(l.transactionHash); if (k) return (X.key = k); }
  }
  return null;
}

/* ---------------------------------------------------------------- the badge */
let genuine = null; // whether the badge contract belongs to this challenge; null: not known yet
const data64 = (svg) => 'data:image/svg+xml;base64,' + btoa(Array.from(stringToBytes(svg), (b) => String.fromCharCode(b)).join(''));
/** The badge of the connected wallet: { who, number: of its first refused try signed with the published key, or 0, owned, src: the picture, once owned }. */
const badge = () => (genuine && X.badge && same(X.badge.who, S.account) ? X.badge : null);
async function readBadge() {
  if (!BADGES) return;
  const who = S.account;
  try {
    if (genuine === null) { genuine = same(await read(BADGES, BADGE, 'challenge'), Q.contract); draw(); }
    if (!genuine || !who) return;
    // a badge can never move and a first refusal never changes, so a node that lags behind cannot take back what is known
    if (!X.badge || !same(X.badge.who, who)) X.badge = { who, number: 0n, owned: false, src: '' };
    const b = X.badge;
    if (!b.number) b.number = await read(Q.contract, CHALLENGE, 'firstRefused', [who]);
    if (b.number && !b.owned) b.owned = (await read(BADGES, BADGE, 'balanceOf', [who])) === 1n;
    if (b.owned && !b.src) {
      const svg = await read(BADGES, BADGE, 'image', [b.number]);
      if (svg.startsWith('<svg ') && svg.length < 100_000) b.src = data64(svg);
    }
  } catch { /* asked again with the next reading */ }
  draw();
}
/** What contracts/LatchQuantumBadge.sol draws, for showing a badge before it exists. Without a wallet no square is red. */
function sketch(keyHash, who, number) {
  const own = BigInt(keyHash), seed = who && keccak256(who), red = who ? (own ^ BigInt(seed)) & BigInt(keccak256(seed)) : 0n, d = { on: '', off: '', diff: '' };
  for (let i = 0; i < 256; i++) { const bit = 255n - BigInt(i); d[(red >> bit) & 1n ? 'diff' : (own >> bit) & 1n ? 'on' : 'off'] += `M${(i % 16) * 10 + 1} ${(i >> 4) * 10 + 1}h8v8h-8z`; }
  return data64('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600" font-family="IBM Plex Sans,Segoe UI,Arial,sans-serif">'
    + '<rect width="600" height="600" fill="#0c1714"/><rect x="14" y="14" width="572" height="572" rx="18" fill="none" stroke="#e3b04b" stroke-width="2"/>'
    + '<text x="44" y="76" fill="#e9f1ec" font-size="33" font-weight="700">I had the key.</text>'
    + '<text x="44" y="116" fill="#e3b04b" font-size="33" font-weight="700">The safe still said no.</text>'
    + `<svg x="124" y="146" width="352" height="352" viewBox="0 0 160 160"><path fill="#e3b04b" d="${d.on}"/><path fill="#1d332d" d="${d.off}"/><path fill="#ff7a66" d="${d.diff}"/></svg>`
    + `<text x="44" y="551" fill="#e9f1ec" font-size="30" font-weight="700">Try #${number || '?'}</text><text x="556" y="551" text-anchor="end" fill="#93a89f" font-size="19">Latch Quantum on X Layer</text></svg>`);
}
const PUBLISHED = 'You are connected with the published wallet. Anything sent there to pay for a transaction can be taken by anyone. Connect your own wallet instead.';
async function claim() {
  const b = badge();
  if (X.busy || S.busy || !b?.number || b.owned) return;
  X.badgeErr = '';
  if (same(S.account, WALLET.address)) { X.badgeErr = PUBLISHED; return draw(true); }
  X.busy = 'claim'; draw(true);
  try {
    const got = await send('Your badge', { address: BADGES, abi: BADGE, functionName: 'claim' }, { normalFee: X.normalFee });
    const mine = got && parseEventLogs({ abi: BADGE, eventName: 'Transfer', logs: got.logs }).find((l) => same(l.address, BADGES) && same(l.args.to, b.who));
    if (mine) { b.number = mine.args.tokenId; b.owned = true; b.hash = got.transactionHash; X.normalFee = false; }
    else if (!got && errorOf(S.sendErr) !== 'AlreadyClaimed') { // already claimed: the reading below shows it
      X.badgeErr = S.error || 'Your badge was not claimed.';
      if (S.sendErr && !declined(S.sendErr)) X.normalFee = true;
    }
    S.error = '';
  } catch (e) { X.badgeErr = said(e); }
  X.busy = ''; draw(true);
  await readBadge();
}
/** The badge as a 1200 × 1200 PNG: to the share sheet on a phone (wallet browsers cannot download), else as a download. */
async function savePicture() {
  const b = badge(); if (!b?.src) return;
  X.badgeErr = '';
  try {
    // Firefox only draws an SVG on a canvas when it says how large it is
    const img = new Image(), svg = atob(b.src.split(',')[1]);
    img.src = 'data:image/svg+xml;base64,' + btoa(/^<svg [^>]*\bwidth=/.test(svg) ? svg : svg.replace('<svg ', '<svg width="1200" height="1200" '));
    await img.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: 1200, height: 1200 }); canvas.getContext('2d').drawImage(img, 0, 0, 1200, 1200);
    const png = await new Promise((ok, no) => canvas.toBlob((x) => (x ? ok(x) : no(new Error('empty'))), 'image/png')), name = `latch-quantum-try-${b.number}.png`;
    const file = new File([png], name, { type: 'image/png' });
    if (isMobile() && navigator.canShare?.({ files: [file] })) { try { return await navigator.share({ files: [file] }); } catch (e) { if (e?.name === 'AbortError') return; } }
    const url = URL.createObjectURL(png), a = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch { X.badgeErr = 'The picture could not be saved here. Take a screenshot of it instead.'; draw(true); }
}

/* ---------------------------------------------------------------- one try */
const amount = (h) => { const n = Number(formatUnits(h.amount, h.decimals)); return (h.amount > 0n && n < 1e-6 ? 'under 0.000001' : n.toLocaleString('en-US', { maximumFractionDigits: 6 })) + ' ' + h.symbol; };
const list = (a) => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
const inside = (held) => held.filter((h) => h.amount > 0n);
const contents = (held) => list((inside(held).length ? inside(held) : held.slice(0, 1)).map(amount));

/** What the page is about: 'prize' while the safe holds money, 'lock' while it holds nothing, 'opened' once a try got in; '' before the first reading. */
const story = () => (!X.d ? '' : X.d.opened > 0n ? 'opened' : inside(X.d.held).length ? 'prize' : 'lock');

function recipient() {
  const t = X.to.trim();
  if (!t) return S.account || null;
  if (!isAddress(t)) throw new Error('That is not a wallet address. It starts with 0x and has 42 characters.');
  if (same(t, WALLET.address)) throw new Error('That is the wallet with the published key: anyone can empty it. Use your own address.');
  if (same(t, Q.safe) || same(t, ZERO)) throw new Error('Anything sent there would not reach you. Use your own address.');
  return getAddress(t);
}
/** Builds and really signs an order to pay out everything in the safe. Returns what is needed to show and to send it. */
async function makeTry(step = () => {}) {
  const typed = recipient(), to = typed || privateKeyToAccount(generatePrivateKey()).address;
  const [held, state, block] = await Promise.all([holdings(), safeState(), pub.getBlock()]);
  const full = inside(held), pay = full.length ? full : held.slice(0, 1);
  const calls = pay.map((h) => (h.address ? { to: h.address, value: 0n, data: encodeFunctionData({ abi: ERC20, functionName: 'transfer', args: [to, h.amount] }) } : { to, value: h.amount, data: '0x' }));
  const deadline = block.timestamp + 3600n, digest = actDigest({ chainId: C.chainId, safe: Q.safe, nonce: state.nonce, deadline, calls });
  const t = { mode: X.mode, to, made: !typed, held, asked: contents(held), empty: !full.length, state };
  const walletSig = await WALLET.signMessage({ message: { raw: digest } }), signer = await recoverMessageAddress({ message: { raw: digest }, signature: walletSig });
  t.wallet = { signer, ok: same(signer, state.owner) }; step(t);
  await new Promise((r) => setTimeout(r)); // let the page show the step before the slower quantum signature
  const mine = quantumKey(), key = X.mode === 'forged' ? await realKey(state.keyHash) : mine.pub;
  if (!key) throw new Error('The safe’s public key could not be found on the chain. Choose “A new key of my own” instead.');
  t.quantum = { hash: keccak256(key), match: same(keccak256(key), state.keyHash) }; step(t);
  return { t, args: [calls, deadline, key, mine.sign(digest), walletSig] };
}
const errorOf = (e) => e?.walk?.((x) => x?.name === 'ContractFunctionRevertedError')?.data?.errorName;
/** The safe's own answer to act(), without sending anything: { accepted } or { refused: name }. Throws when nothing answered. */
async function ask(args) {
  try { await pub.simulateContract({ address: Q.safe, abi: SAFE, functionName: 'act', args }); return { accepted: true }; }
  catch (e) {
    const why = errorOf(e);
    if (!why) throw new Error('X Layer did not answer, so this try has no result. Try again in a moment.');
    return { refused: why };
  }
}
const said = (e) => { const m = String(e?.shortMessage || e?.message || e).split('\n')[0]; return e?.shortMessage || /fetch|network|timeout|http/i.test(m) ? 'X Layer did not answer. Check your connection and try again.' : m; };

async function check() {
  if (X.busy || S.busy) return;
  X.toErr = ''; X.err = ''; X.sent = null;
  try { recipient(); } catch (e) { X.toErr = e.message; draw(true); return document.getElementById('qc-to')?.focus(); }
  X.busy = 'check'; X.r = { t: null }; draw(true);
  document.getElementById('qc-result')?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
  const r = X.r;
  try {
    const { t, args } = await makeTry((x) => { r.t = x; draw(); });
    r.t = t; r.answer = await ask(args); draw();
    [r.after, r.now] = await Promise.all([holdings(), safeState()]);
  } catch (e) { r.err = said(e); }
  X.busy = ''; draw();
}
async function record() {
  if (X.busy || S.busy) return;
  X.toErr = ''; X.err = '';
  if (!S.account) { X.wants = true; await connect(); if (!S.account) return; }
  X.wants = false;
  if (same(S.account, WALLET.address)) { X.err = PUBLISHED; return draw(true); }
  try { recipient(); } catch (e) { X.toErr = e.message; draw(true); return document.getElementById('qc-to')?.focus(); }
  X.busy = 'send'; X.r = null; X.sent = null; draw(true);
  try {
    const { t, args } = await makeTry();
    const got = await send('Your try', { address: Q.contract, abi: CHALLENGE, functionName: 'tryToOpen', args }, { normalFee: X.normalFee });
    if (!got) {
      const why = UNCOUNTED[errorOf(S.sendErr)];
      X.err = why || S.error || 'Your try was not sent.'; S.error = '';
      if (S.sendErr && !why && !declined(S.sendErr)) X.normalFee = true;
    } else {
      const l = parseEventLogs({ abi: CHALLENGE, eventName: 'Tried', logs: got.logs }).find((x) => same(x.address, Q.contract));
      if (!l) throw new Error('Your try was sent, but the chain gave back no try number. Look at it in your wallet’s history.');
      X.sent = { number: l.args.number, opened: l.args.opened, reason: l.args.reason, hash: got.transactionHash, asked: t.asked, empty: t.empty };
      X.normalFee = false;
      addRow(l, Math.floor(Date.now() / 1000));
      // the contract alone decides whether this try earns a badge; asked at the try's own block, because another node may lag behind
      const b = badge(); if (b && !b.number) b.number = await read(Q.contract, CHALLENGE, 'firstRefused', [b.who], { blockNumber: got.blockNumber }).catch(() => 0n);
    }
  } catch (e) { X.err = said(e); }
  X.busy = ''; draw(true);
  readAll();
}

/* ---------------------------------------------------------------- drawing */
const REASONS = {
  WrongKey: 'That was not the safe’s quantum key', BadQuantumSignature: 'The quantum signature was not valid', BadWalletSignature: 'The wallet signature was not valid',
  Expired: 'The try had run out of time', NothingToDo: 'It asked for nothing', CallFailed: 'Both signatures were right, but the payment itself failed'
};
/** Answers of the challenge contract that leave nothing on record. */
const UNCOUNTED = {
  NotARefusal: 'Both signatures were right, but the payment itself failed, so nothing was recorded.',
  TooLittleGas: 'The try ran out of gas before the safe could answer, so nothing was recorded. Try again.'
};
const BY_CODE = Object.fromEntries(Object.entries(REASONS).filter(([n]) => n !== 'CallFailed').map(([n, text]) => [toFunctionSelector(n + '()'), text]));
const reasonText = (code) => BY_CODE[code] || `The safe refused with code ${/^0x[0-9a-f]{8}$/i.test(code) ? code : 'unknown'}`;
const txLink = (hash, text) => (/^0x[0-9a-f]{64}$/i.test(hash) ? link(hash, 'tx', text) : '');
const ago = (at) => { const s = Math.max(0, Date.now() / 1000 - at); return s < 60 ? 'just now' : s < 3600 ? Math.floor(s / 60) + ' min ago' : s < 172800 ? Math.floor(s / 3600) + ' h ago' : Math.floor(s / 86400) + ' days ago'; };
const count = (n) => Number(n).toLocaleString('en-US');
const times = (n) => (n === 1n ? 'once' : n === 2n ? 'twice' : count(n) + ' times');

const bits = (hash) => BigInt(hash).toString(2).padStart(256, '0');
/** A 32-byte fingerprint as 16 × 16 squares, one per bit. With `other`, the squares where the two differ stand out. */
function print(hash, label, other) {
  const own = bits(hash), not = other && bits(other), cells = { off: '', on: '', diff: '' };
  for (let i = 0; i < 256; i++) cells[not && own[i] !== not[i] ? 'diff' : own[i] === '1' ? 'on' : 'off'] += `M${(i % 16) + 0.08} ${(i >> 4) + 0.08}h.84v.84h-.84z`;
  return `<svg class="qc-print ${other ? 'cmp' : ''}" viewBox="0 0 16 16" role="img" aria-label="${esc(label)}">${Object.entries(cells).map(([k, p]) => (p ? `<path class="${k}" d="${p}"/>` : '')).join('')}</svg>`;
}
const differ = (a, b) => { const x = bits(a), y = bits(b); let n = 0; for (let i = 0; i < 256; i++) n += x[i] !== y[i]; return n; };

/** The key, as large as fits: its 66 characters make two lines of 33 on a wide screen and three of 22 on a phone. */
function keyBlock() {
  const k = Q.walletKey.toLowerCase(), age = Date.now() - X.since, fresh = X.since && age < 1100;
  return `<div class="qc-key ${fresh ? 'fresh' : ''}" ${fresh ? `style="--t:-${age}ms"` : ''}><code id="qc-k">${esc(k)}</code>${fresh ? `<div class="qc-mask" aria-hidden="true">${'•'.repeat(66)}</div>` : ''}</div>`;
}
const TITLE = { '': 'Its safe asks for a second key.', prize: 'Take the money if you can.', lock: 'Its safe still will not open.', opened: 'The safe has been opened.' };
function hero() {
  const d = X.d, now = story();
  return `<section class="wrap qc-hero">
    <h1><span>Here is the key to this wallet.</span></h1>
    ${keyBlock()}
    <div class="qc-under"><button class="btn quiet sm" id="qc-copy" data-a="challenge:copy">${X.copied ? 'Copied' : 'Copy the key'}</button>
      <p>It is the real private key of wallet ${link(WALLET.address)}, published on purpose. <b>Do not send anything to that wallet:</b> anyone can take it.</p></div>
    <div class="qc-ask"><div><h2 class="qc-h">${TITLE[now]}</h2>
      <p class="lead">${now === 'opened' ? 'A try got through, so its money went where that try said.' : 'That wallet owns a safe on X Layer. The key above is enough to empty any normal wallet. This safe asks for one more signature.'}</p>
      ${now === 'opened' ? '' : `<div class="cta-row qc-cta"><button class="btn primary lg" id="qc-check-top" data-a="challenge:check" ${X.busy || S.busy ? 'aria-disabled="true"' : ''}>${X.busy === 'check' ? 'Checking…' : 'Check for free'}</button><span class="muted">No wallet needed</span></div>`}</div>
      <div class="qc-pot">${now === 'lock' ? nextTry(d) : pot(d, now)}<p class="qc-safe">Safe ${link(Q.safe)}${d && now !== 'opened' && d.nonce > 0n ? `. ${outside(d.nonce)}` : ''}</p>
        ${X.down ? '<button class="btn quiet sm" id="qc-again" data-a="challenge:again">Read again</button>' : ''}</div></div>
    ${X.down && d ? `<p class="err" role="status">X Layer is not answering. These numbers were read ${ago(d.at / 1000)}.</p>` : ''}
    ${d ? notes(d) : ''}</section>`;
}
/** Orders the safe carried out that did not come through the challenge contract. Each needed two of the three keys. */
const outside = (n) => `Outside this challenge it has accepted ${n === 1n ? 'one order' : count(n) + ' orders'}, signed with two of its keys. ${link(Q.safe, 'address', 'See its history')}`;
function pot(d, now) {
  if (!d) return `<p class="qc-prize wait" role="status">${X.down ? 'X Layer is not answering' : 'Reading the safe…'}</p>${X.down ? '<p class="muted">The challenge cannot be shown until the chain answers. This page keeps trying.</p>' : ''}`;
  const has = inside(d.held);
  return has.length ? `<p class="qc-prize num">${has.map((h) => `<span>${esc(amount(h))}</span>`).join('')}</p><p class="muted">In the safe right now, read from X Layer.</p>`
    : '<p class="qc-prize num none">The safe is empty</p><p class="muted">Read from X Layer just now.</p>';
}
/** While the safe holds nothing: the number the next try will get, and the badge that comes with it. */
function nextTry(d) {
  const b = badge(), mine = b?.number ? b : null, earns = genuine && same(d.owner, WALLET.address);
  const src = mine ? mine.src || sketch(d.keyHash, mine.who, String(mine.number)) : earns ? sketch(d.keyHash, S.account) : '';
  const so = d.tries === 0n ? '' : ` So far: ${count(d.tries)} ${d.tries === 1n ? 'try' : 'tries'} by ${count(d.people)} ${d.people === 1n ? 'person' : 'people'}, and none opened it.`;
  return `<div class="qc-next ${src ? '' : 'plain'}">${src ? `<img class="qc-pic" src="${esc(src)}" width="600" height="600" alt="${mine ? `Your badge, try number ${String(mine.number)}` : 'How a badge looks'}">` : ''}
    <div><p class="qc-prize num">${mine ? `You are try #${count(mine.number)}` : `Be try #${count(d.tries + 1n)}`}</p>
      <p class="muted">${mine ? (mine.owned ? 'Your badge is further down this page.' : 'Your badge is waiting further down this page.')
        : `The next try on the blockchain gets this number. If someone is faster, yours will be higher.${earns ? ' A refused try made with the key earns a badge that carries your number.' : ''}`}${so}</p></div></div>`;
}
/** Things that must be said plainly when the chain shows them. */
function notes(d) {
  const out = [], first = [...X.rows.values()].filter((r) => r.opened).sort((a, b) => (a.number < b.number ? -1 : 1))[0];
  if (d.opened > 0n) out.push(`The safe was opened ${times(d.opened)} through this challenge. Both signatures on that order were right, so whoever sent it had a valid signature from the quantum key too.${first ? ` It was try number ${count(first.number)}, by ${link(first.by)}: ${txLink(first.hash, 'see the transaction')}.` : ''}`);
  if (d.opened > 0n && d.nonce > d.opened) out.push(outside(d.nonce - d.opened) + '.');
  if (!same(d.owner, WALLET.address)) out.push(`This safe now belongs to another wallet, ${link(d.owner)}. The key above no longer signs for it.`);
  if (!same(d.safe, Q.safe)) out.push('The challenge contract points at a different safe than the one shown here. Do not rely on this page until that is fixed.');
  return out.map((t) => `<p class="note qc-note" role="status">${t}</p>`).join('');
}
function locks() {
  const d = X.d, w = X.r?.t?.wallet, stopped = X.r?.answer && /^(WrongKey|BadQuantumSignature)$/.test(X.r.answer.refused), mine = d && same(d.owner, WALLET.address);
  return `<section class="wrap block"><h2>Every payment has two locks</h2>
    <div class="qc-door">
      <div class="qc-lock open"><div class="qc-state">${d && !mine ? 'Changed' : 'Open to everyone'}</div><h3>The wallet key</h3>
        <p>${d && !mine ? 'The key above used to fit this lock.' : 'The key above fits this lock. You have it now, and so does everyone else.'}</p>
        ${w ? `<p class="qc-you ${w.ok ? 'ok' : 'bad'}">${w.ok ? 'Your last try passed this lock' : 'Your last try did not fit this lock'}</p>` : ''}</div>
      <div class="qc-lock shut"><div><div class="qc-state">Not published</div><h3>The quantum key</h3>
        <p>A second signature must come from a key built to resist quantum computers. The safe shows only a fingerprint of it, drawn here as 256 squares.</p>
        ${stopped ? '<p class="qc-you bad">Your last try was stopped by this lock</p>' : ''}</div>
        ${d ? print(d.keyHash, 'Fingerprint of the safe’s quantum key: ' + d.keyHash) : '<div class="qc-print none"></div>'}</div>
    </div></section>`;
}
function tryPanel() {
  const busy = X.busy || S.busy, off = busy ? 'aria-disabled="true"' : '', sent = X.busy === 'send' && S.txs[0]?.label === 'Your try' && S.txs[0].state === 'sent';
  const mode = (id, title, text) => `<button role="radio" id="qc-m-${id}" aria-checked="${X.mode === id}" class="mode ${X.mode === id ? 'sel' : ''}" data-a="challenge:mode" data-m="${id}"><b>${title}</b><span>${text}</span></button>`;
  const empty = X.d && !inside(X.d.held).length, what = X.d && !empty ? `an order that pays out everything in the safe (${esc(contents(X.d.held))})` : 'an order to the safe';
  return `<section class="wrap block"><h2>Try it yourself</h2>
    <p class="qc-in">Your browser writes ${what}. It signs the order with the published key, then with a quantum key.${empty ? ` The safe holds nothing right now, so the order asks for ${esc(contents(X.d.held))}. Both signatures are checked just the same.` : ''} Choose the quantum key:</p>
    <div class="modes" role="radiogroup" aria-label="Which quantum key to use">
      ${mode('own', 'A new key of my own', 'Your browser makes a fresh quantum key and signs with it properly.')}
      ${mode('forged', 'Pretend to be the real key', 'Show the safe its own public key, taken from the chain, with a signature made by another key.')}</div>
    <div class="form qc-form"><label for="qc-to">${empty || !X.d ? 'Which address should the order name?' : 'Where should the money go?'}<input id="qc-to" data-keep inputmode="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="0x…" value="${esc(X.to)}" aria-describedby="qc-to-h" ${X.toErr ? 'aria-invalid="true"' : ''}>
      <small id="qc-to-h" class="${X.toErr ? 'bad' : ''}">${X.toErr ? esc(X.toErr) : S.account ? `Leave it empty to use your connected wallet, ${esc(short(S.account))}.` : 'Your own X Layer address. Leave it empty and the free check uses a made-up one.'}</small></label></div>
    <div class="qc-ways"><div><button class="btn primary lg" id="qc-check" data-a="challenge:check" ${off}>${X.busy === 'check' ? 'Checking…' : 'Check for free'}</button>
        <p>No wallet needed. The real safe gives its real answer, and nothing is saved.</p></div>
      <div><button class="btn quiet lg" id="qc-send" data-a="challenge:send" ${off}>${sent ? 'Waiting for X Layer…' : X.busy === 'send' ? 'Confirm in your wallet…' : 'Put my try on the blockchain'}</button>
        <p>Your wallet pays a tiny network cost. Your try gets a number and stays on record for good, with your address.${X.d?.mine && same(X.d.mine.who, S.account) && X.d.mine.n > 0n ? ` You have tried ${times(X.d.mine.n)}.` : ''}</p></div></div>
    ${X.wants && S.account ? '<p class="note" role="status">Wallet connected. Press “Put my try on the blockchain” again to send it.</p>' : ''}
    ${X.err ? `<p class="err" role="alert">${esc(X.err)}${X.normalFee ? ' Press the button again to send it as a normal paid transaction.' : ''}</p>` : ''}
    <div id="qc-result">${sentCard()}${checkCard()}</div>${badgeCard()}</section>`;
}
const shareLink = (text) => esc('https://x.com/intent/post?text=' + encodeURIComponent(text));
/** What a try can earn, the badge waiting to be claimed, or the badge itself. */
function badgeCard() {
  if (!genuine || !X.d) return '';
  const b = badge(), n = b?.number ? String(b.number) : '', off = X.busy || S.busy ? 'aria-disabled="true"' : '';
  const picture = (src, alt) => `<img class="qc-pic" src="${esc(src)}" width="600" height="600" alt="${esc(alt)}">`, err = X.badgeErr ? `<p class="err" role="alert">${esc(X.badgeErr)}${X.normalFee ? ' Press the button again to send it as a normal paid transaction.' : ''}</p>` : '';
  if (b?.owned) {
    const text = `I had the private key to this wallet. The safe still said no.\n\nTry #${n} in the Latch Quantum challenge on X Layer.\n\nYour turn: ${SHARE}`;
    return `<div class="qc-badge own" id="qc-badge">${b.src ? picture(b.src, `Your badge: I had the key. The safe still said no. Try number ${n}.`) : '<div class="qc-pic none" role="status">Reading the picture from the chain…</div>'}
      <div><h3>Your badge, try #${n}</h3><p>The badge contract on X Layer draws this picture. The red squares come from your wallet address, and the badge stays with that wallet for good.</p>
        <div class="cta-row"><a class="btn primary" id="qc-badge-share" href="${shareLink(text)}" target="_blank" rel="noopener">Share on X</a>${b.src ? '<button class="btn quiet" id="qc-badge-save" data-a="challenge:save">Save the picture</button>' : ''}</div>
        <p class="qc-fine">${(b.hash && txLink(b.hash, 'See it on OKLink')) || link(BADGES, 'address', 'See the badge contract on OKLink')}</p>${err}</div></div>`;
  }
  const waiting = X.busy === 'claim' ? (S.txs[0]?.label === 'Your badge' && S.txs[0].state === 'sent' ? 'Waiting for X Layer…' : 'Confirm in your wallet…') : 'Get your badge';
  if (n) return `<div class="qc-badge own" id="qc-badge">${picture(sketch(X.d.keyHash, b.who, n), `How your badge will look, with try number ${n}`)}
      <div><h3>You earned a badge</h3><p>The safe refused you, and try #${n} is on record. Your badge carries that number, with red squares drawn from your wallet address. It is free apart from the tiny network cost, and it can never be moved or sold.</p>
        <div class="cta-row"><button class="btn primary lg" id="qc-claim" data-a="challenge:claim" ${off}>${waiting}</button></div>${err}</div></div>`;
  if (!same(X.d.owner, WALLET.address)) return ''; // the published key no longer signs for the safe, so a try earns nothing
  return `<div class="qc-badge" id="qc-badge">${picture(sketch(X.d.keyHash, S.account), 'How a badge looks. The number is yours once you try.')}
      <div><h3>Try with the key and get a badge</h3><p>Put a try on the blockchain, signed with the published key as this page does. When the safe refuses it, you can claim a badge with its number, one per wallet. It is free apart from the tiny network cost, and it can never be moved or sold.</p></div></div>`;
}
const stepRow = (state, title, text, more = '') => `<li class="${state}"><div><b>${title}</b><p>${text}</p></div>${more}</li>`;
function checkCard() {
  const r = X.r; if (!r) return '';
  const { t, answer: a, after } = r, q = t?.quantum, rows = [];
  if (t) {
    rows.push(stepRow(t.wallet.ok ? 'ok' : 'no', t.wallet.ok ? 'The wallet signature is right' : 'The wallet signature does not fit',
      `The order ${t.empty ? 'asks for' : 'pays'} ${esc(t.asked)} to ${link(t.to)}${t.made ? ' (a made-up address)' : ''}. Your browser signed it with the published key and checked the result: it was signed by ${link(t.wallet.signer)}, ${t.wallet.ok ? 'the owner of the safe' : 'which does not own the safe any more'}.`));
  }
  if (q) {
    rows.push(t.mode === 'own'
      ? stepRow(q.match ? 'ok' : 'no', q.match ? 'The quantum key fits' : 'The quantum key is not the safe’s', q.match ? 'Your new key has the same fingerprint as the safe’s.' : `Your browser made a new key and signed the order with it. The new key’s fingerprint is different in ${differ(q.hash, t.state.keyHash)} of 256 squares.`,
        `<div class="qc-two"><figure>${print(t.state.keyHash, 'Fingerprint of the safe’s key')}<figcaption>The safe’s key</figcaption></figure><figure>${print(q.hash, 'Fingerprint of your key', t.state.keyHash)}<figcaption>Your key</figcaption></figure></div>`)
      : stepRow('ok', 'The public key is the safe’s own', 'It was read from the chain, and its fingerprint matches in all 256 squares. The signature next to it was made by a different key.',
        `<div class="qc-two"><figure>${print(t.state.keyHash, 'Fingerprint of the safe’s key')}<figcaption>The safe’s key</figcaption></figure><figure>${print(q.hash, 'Fingerprint of the key you showed')}<figcaption>The key you showed</figcaption></figure></div>`));
  }
  if (a?.accepted) rows.push(stepRow('ok', 'The safe would accept this order', 'Both signatures passed. This was only a check, so nothing was sent.'));
  else if (a?.refused === 'CallFailed') rows.push(stepRow('no', 'The payment failed', `${REASONS.CallFailed}. This was only a check, so nothing was sent.`));
  else if (a) {
    const early = a.refused === 'WrongKey' || a.refused === 'BadQuantumSignature';
    rows.push(stepRow('no', 'The safe refused', `${REASONS[a.refused] || 'It gave the reason ' + esc(a.refused)}. This is the real safe’s own answer (<code>${esc(a.refused)}</code>).${early ? ' It checks the quantum key first, so it stopped there. The right wallet signature did not help.' : ''}`));
  }
  if (after && t.empty) {
    const as = r.now.nonce === t.state.nonce && same(r.now.owner, t.state.owner) && same(r.now.keyHash, t.state.keyHash);
    rows.push(as ? stepRow('ok', 'Nothing in the safe changed', 'It was read again after the check: the same owner, the same quantum key, and no new order accepted.')
      : stepRow('no', 'The safe changed a moment ago', `This check sends nothing, so something else changed it: ${link(Q.safe, 'address', 'see its history')}.`));
  } else if (after) {
    const less = after.some((h, i) => h.amount < t.held[i].amount);
    rows.push(less ? stepRow('no', 'The safe holds less than a moment ago', `It now holds ${esc(contents(after))}. This check sends nothing, so something else moved it: ${link(Q.safe, 'address', 'see its history')}.`)
      : stepRow('ok', 'The money did not move', `The safe was read again after the check: ${esc(contents(after))}.`));
  }
  const word = r.err ? 'No answer' : !a ? 'Checking…' : a.accepted ? 'It would open' : a.refused === 'CallFailed' ? 'Payment failed' : 'Refused';
  return `<div class="qc-out ${a?.accepted ? 'yes' : a ? 'no' : ''}" role="status"><p class="qc-word">${word}</p><ol class="qc-steps">${rows.join('')}</ol>${r.err ? `<p class="err">${esc(r.err)}</p>` : ''}</div>`;
}
const SHARE = 'https://okblatch.xyz/#/challenge';
function sentCard() {
  const s = X.sent; if (!s) return '';
  const text = s.opened ? `I opened the safe in the Latch challenge on X Layer. Try number ${count(s.number)}.\n\n${SHARE}`
    : `The private key to this wallet is public, and the safe it owns still will not open.\n\nI tried to ${s.empty ? 'open it' : 'take ' + s.asked} on X Layer. The safe refused. I am try number ${count(s.number)}.\n\nYour turn: ${SHARE}`;
  return `<div class="qc-out ${s.opened ? 'yes' : 'no'}" role="status"><p class="qc-word">${s.opened ? 'It opened' : 'Refused'}</p>
    <p class="qc-num">You are try number <b class="num">${count(s.number)}</b></p>
    <p>${s.opened ? `Both signatures were right and the safe ${s.empty ? 'carried out your order' : 'paid out ' + esc(s.asked)}.` : esc(reasonText(s.reason)) + (s.empty ? '. The safe stayed shut.' : '. The money did not move.')} It is on record: ${txLink(s.hash, 'see your transaction')}.</p>
    <div class="cta-row"><a class="btn ${badge()?.number && !badge().owned ? 'quiet' : 'primary'}" id="qc-share" href="${shareLink(text)}" target="_blank" rel="noopener">Share on X</a></div></div>`;
}
function onRecord() {
  const d = X.d, cell = (n, one, many) => `<div><dd class="num">${d ? count(n) : '–'}</dd><dt>${d && n === 1n ? one : many}</dt></div>`;
  const rows = wanted().map((n) => X.rows.get(n)).filter(Boolean), left = d && d.tries > BigInt(X.want);
  const body = !d ? `<p class="muted">${X.down ? 'The list comes back when X Layer answers.' : 'Reading the tries…'}</p>`
    : d.tries === 0n ? '<p class="empty-note">Nobody has put a try on record yet. Yours would be number 1.</p>'
    : `${rows.length ? `<ol class="feed qc-feed">${rows.map((r) => `<li><span class="num qc-no">${count(r.number)}</span><span class="what">${r.opened ? '<b class="ok">Opened</b>' : `<b>Refused.</b> ${esc(reasonText(r.reason))}`}</span><span class="meta"><span>${link(r.by)}</span><span>${ago(r.at)}</span>${txLink(r.hash, 'View')}</span></li>`).join('')}</ol>` : ''}
      ${X.rowsState === 'failed' ? `<p class="muted qc-more">Some tries could not be read just now. ${link(Q.contract, 'address', 'See them all on OKLink')}.</p>` : X.rowsState === 'busy' && rows.length < wanted().length ? '<p class="muted qc-more" role="status">Finding the tries on the chain…</p>' : left ? '<p class="qc-more"><button class="btn quiet sm" id="qc-more" data-a="challenge:more">Show more tries</button></p>' : ''}`;
  return `<section class="wrap block"><h2>On record so far</h2><dl class="qc-counts">${cell(d?.tries, 'try', 'tries')}${cell(d?.people, 'person', 'people')}${cell(d?.opened, 'time opened', 'times opened')}</dl>${body}</section>`;
}
function why() {
  const now = story(), open = now === 'opened';
  return `<section class="wrap block split"><div><h2>${open ? 'How the safe decides' : now === 'prize' ? 'Why nobody can take it' : 'Why one key does not open it'}</h2><ul class="plain qc-why">
      <li><b>One key is never enough.</b> This safe has three: the wallet key, the quantum key and a backup key. It takes two of them to do anything. Only the wallet key is published.</li>
      <li><b>The blockchain does the checking.</b> X Layer itself verifies the quantum signature, a type called ML-DSA-65. This website has no say in it.</li>
      <li><b>There is no way around.</b> The safe has no admin, no pause and no upgrade. Whoever made it needs two of the keys as well.</li></ul></div>
    <div><h2>What this proves, and what it does not</h2><p>${open ? 'The refusals show that a stolen wallet key alone does not move money out of this safe. The opening shows that a valid quantum signature does.' : `It shows that a stolen wallet key alone does not ${now === 'prize' ? 'move money out of' : 'open'} this safe.`} It does not show that a quantum computer would fail: no known machine is strong enough to test that. The second key uses a US government standard designed for that day, and this challenge does not put that design to the test.</p>
      ${C.quantumFactory ? '<p><a class="btn quiet" href="#/safe">Make a safe of your own</a></p>' : ''}
      <p><a href="/check">Is your own wallet exposed to quantum computers?</a></p></div></section>`;
}
const devs = () => `<section class="wrap block"><details data-k="qc:dev" ${S.open['qc:dev'] ? 'open' : ''}><summary>For developers: try without this page</summary><div class="qc-dev">
    <p>Nothing here depends on this website, and tries from your own code are welcome. Ask the safe for <code>actDigest(calls, deadline)</code>, sign it with the published key (<code>personal_sign</code> over the 32 bytes) and with ML-DSA-65, then call the challenge. It passes your try to the safe and records the answer:</p>
    <pre class="cmd"><code>tryToOpen(
  (address to, uint256 value, bytes data)[] calls,
  uint256 deadline,
  bytes key,         // 1952 bytes, ML-DSA-65
  bytes quantumSig,  // 3309 bytes
  bytes walletSig    // 65 bytes
)</code></pre>
    <p>The quantum keys on this page are made and used with <a href="https://github.com/okx/xlayer-sdk" target="_blank" rel="noopener">X Layer’s official SDK</a>, <code>xlayer-pqc</code>. You can use it too.</p>
    <p>You can also call <code>act</code> on the safe directly, with the same five values. That is not counted here.</p>
    <ul class="qc-links"><li>Challenge contract ${link(Q.contract, 'address', Q.contract)}</li><li>Safe ${link(Q.safe, 'address', Q.safe)}</li>${genuine ? `<li>Badge ${link(BADGES, 'address', BADGES)}</li>` : ''}<li><a href="${esc(C.repo)}/blob/main/contracts/LatchQuantum.sol" target="_blank" rel="noopener">Source code</a></li></ul></div></details></section>`;

const CSS = `<style>
.qc-hero{padding-top:52px;padding-bottom:20px}
.qc-hero h1,.qc-h{font-weight:600;font-size:clamp(1.75rem,4.4vw,3rem);line-height:1.1;letter-spacing:-.025em;max-width:none}
.qc-key{position:relative;container-type:inline-size;margin:20px 0 18px;color:var(--gold)}
.qc-key code,.qc-mask{display:block;word-break:break-all;font:500 4.2vw/1.18 var(--mono);font-size:5.02cqw;letter-spacing:0}
.qc-key code{user-select:all;-webkit-user-select:all}
.qc-mask{position:absolute;inset:0;pointer-events:none;user-select:none;color:var(--line-2)}
.qc-key.fresh code{animation:qc-in 1.1s cubic-bezier(.6,0,.2,1) var(--t) both}.qc-key.fresh .qc-mask{animation:qc-out 1.1s cubic-bezier(.6,0,.2,1) var(--t) both}
@keyframes qc-in{from{clip-path:inset(0 100% 0 0)}to{clip-path:inset(0)}}@keyframes qc-out{from{clip-path:inset(0)}to{clip-path:inset(0 0 0 100%)}}
.qc-under{display:flex;gap:16px;align-items:center}.qc-under .btn{flex:none;min-width:116px}.qc-under p{font-size:.95rem;color:#c9d8d1;max-width:none}.qc-under b{color:var(--paper);font-weight:600}
.qc-ask{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:40px;align-items:start;margin-top:52px}
.qc-ask .lead{margin:14px 0 0}.qc-cta{margin-top:24px;align-items:center}
.qc-pot{border-left:2px solid var(--gold);padding:2px 0 2px 24px}
.qc-prize{display:grid;font-size:clamp(1.75rem,4.4vw,3rem);font-weight:600;line-height:1.1;letter-spacing:-.025em;overflow-wrap:anywhere}
.qc-prize span+span{font-size:.5em;letter-spacing:-.01em;margin-top:6px;color:#c9d8d1}.qc-prize:is(.wait,.none){font-size:1.6rem;line-height:1.25}.qc-prize.wait{color:var(--muted)}.qc-pot .btn{margin-top:14px}
.qc-pot .muted{margin-top:8px;font-size:.92rem}.qc-safe{font-size:.92rem;color:var(--muted)}
.qc-next{display:grid;grid-template-columns:120px minmax(0,1fr);gap:20px;align-items:start;margin-bottom:12px}.qc-next.plain{grid-template-columns:1fr}.qc-next .qc-prize{font-size:clamp(1.75rem,3vw,2.25rem)}
.qc-note{max-width:none;margin-top:16px}
.qc-door{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.55fr);gap:16px}
.qc-lock{border:1px solid var(--line-2);border-radius:var(--r-l);padding:22px 24px;background:rgba(17,33,29,.7)}
.qc-lock.open{border:1px dashed rgba(121,224,190,.5);background:none}
.qc-lock.shut{display:flex;justify-content:space-between;gap:28px;border-color:rgba(227,176,75,.6)}
.qc-lock h3{font-size:1.3rem;margin:2px 0 8px}.qc-lock p{color:#c9d8d1;font-size:.96rem}
.qc-state{font-size:.9rem;font-weight:500;color:var(--gold-hi)}.open .qc-state{color:var(--pass)}
.qc-lock .qc-you{margin-top:14px;font-weight:500;font-size:.92rem}.qc-lock .qc-you.ok{color:var(--pass)}.qc-lock .qc-you.bad{color:var(--deny)}
.qc-print{flex:none;display:block;width:172px;aspect-ratio:1}.qc-print.none{background:var(--mask-2);border-radius:4px}
.qc-print .off{fill:#1e342e}.qc-print .on{fill:var(--gold)}.qc-print.cmp .on{fill:#5d7a70}.qc-print .diff{fill:var(--deny)}
.qc-in{color:#c9d8d1;margin:-6px 0 18px}
.qc-form{margin:16px 0 22px;max-width:560px}.qc-form input{font-family:var(--mono);font-size:1rem}.qc-form input[aria-invalid]{border-color:var(--deny)}
.qc .modes{margin-bottom:0}
.qc-ways{display:grid;grid-template-columns:1fr 1fr;gap:12px}.qc-ways .btn{width:100%}.qc-ways p{margin-top:8px;font-size:.88rem;color:var(--muted)}
.qc .btn[aria-disabled]{opacity:.6;cursor:progress}
#qc-result{scroll-margin:84px 0 80px}
.qc-out{margin-top:24px;padding:24px;border:1px solid var(--line-2);border-radius:var(--r-l);background:rgba(10,20,17,.75)}
.qc-out.no{border-color:rgba(255,138,112,.5)}.qc-out.yes{border-color:rgba(121,224,190,.5)}
.qc-word{font-size:2rem;font-weight:700;letter-spacing:-.02em;line-height:1.1}.qc-out.no .qc-word{color:var(--deny)}.qc-out.yes .qc-word{color:var(--pass)}
.qc-num{font-size:1.25rem;margin:10px 0 6px}.qc-num b{color:var(--gold-hi)}.qc-out .cta-row{margin-top:18px}
.qc-steps{list-style:none;margin-top:12px}
.qc-steps li{position:relative;display:flex;justify-content:space-between;gap:28px;padding:16px 0 16px 34px;border-top:1px solid var(--line)}
.qc-steps li:first-child{border-top:0}.qc-steps li{color:var(--paper)}.qc-steps b{font-weight:600}.qc-steps p{color:#c9d8d1;font-size:.94rem;margin-top:2px}
.qc-steps li::before,.qc-steps li::after{content:"";position:absolute}
.qc-steps .ok::before{left:5px;top:21px;width:7px;height:12px;border:solid var(--pass);border-width:0 2.5px 2.5px 0;transform:rotate(45deg)}
.qc-steps .no::before,.qc-steps .no::after{left:0;top:27px;width:16px;height:2.5px;background:var(--deny);transform:rotate(45deg)}.qc-steps .no::after{transform:rotate(-45deg)}
.qc-two{display:flex;gap:16px;flex:none}.qc-two .qc-print{width:112px}.qc-two figcaption{font-size:.82rem;color:var(--muted);margin-top:6px}
.qc-badge{display:grid;grid-template-columns:132px minmax(0,1fr);gap:24px;align-items:center;margin-top:28px}
.qc-badge.own{grid-template-columns:minmax(0,340px) minmax(0,1fr);gap:36px}
.qc-pic{display:block;width:100%;height:auto;aspect-ratio:1;border-radius:3%}.qc-pic.none{display:grid;place-items:center;padding:20px;text-align:center;background:var(--mask-2);color:var(--muted)}
.qc-badge p{color:#c9d8d1;margin-top:6px}.qc-badge.own h3{font-size:1.6rem;letter-spacing:-.015em}.qc-badge.own p{margin-top:10px}.qc-badge .cta-row{margin-top:20px}.qc-badge .qc-fine{font-size:.92rem;margin-top:16px}.qc-badge .err{color:#ffc2b3}
.qc-counts{display:flex;flex-wrap:wrap;gap:10px 44px;margin-bottom:20px}.qc-counts div{display:flex;align-items:baseline;gap:10px}.qc-counts dd{font-size:2rem;font-weight:600;letter-spacing:-.02em}.qc-counts dt{color:var(--muted)}
.qc-feed>li{grid-template-columns:3.2em 1fr auto}.qc-no{color:var(--gold-hi);font-weight:600}.qc-more{margin-top:14px}
.qc-why{gap:16px}.qc-why b{color:var(--paper)}
.qc-dev{padding-top:12px;color:#c9d8d1}.qc-dev p+p,.qc-dev pre+p{margin-top:12px}.qc-dev code{font-family:var(--mono);font-size:.88em;color:var(--gold-hi)}.qc-dev .cmd{margin:14px 0}
.qc-links{list-style:none;display:grid;gap:6px;margin-top:14px;overflow-wrap:anywhere}
@media (max-width:760px){
  .qc-hero{padding-top:32px}.qc-key{margin:16px 0 14px}.qc-key code,.qc-mask{font-size:7.53cqw;line-height:1.22}
  .qc-under{flex-direction:column;align-items:flex-start;gap:12px}.qc-ask{grid-template-columns:1fr;gap:24px;margin-top:36px}
  .qc-ask>div:first-child{order:0}.qc-pot{padding-left:16px}
  .qc-next{grid-template-columns:96px minmax(0,1fr);gap:16px}
  .qc-door,.qc-ways{grid-template-columns:1fr}.qc-ways{gap:20px}.qc-ways .btn{padding:0 12px}.qc .modes{grid-template-columns:1fr}
  .qc-lock{padding:18px}.qc-lock.shut{flex-direction:column;gap:18px}.qc-lock .qc-print{width:100%;max-width:220px}
  .qc-badge{grid-template-columns:104px minmax(0,1fr);gap:16px;align-items:start}.qc-badge.own{grid-template-columns:1fr;gap:20px}.qc-badge.own .btn{width:100%}
  .qc-out{padding:18px 16px}.qc-steps li{flex-direction:column;gap:14px;padding-left:30px}
  .qc-feed>li{grid-template-columns:2.6em 1fr}.qc-counts{gap:4px 28px}
}
@media (max-width:360px){.qc-two .qc-print{width:98px}}
@media (prefers-reduced-motion:reduce){.qc-key.fresh code,.qc-key.fresh .qc-mask{animation:none}.qc-mask{display:none}}
</style>`;

const body = () => hero() + locks() + tryPanel() + onRecord() + why() + devs();
const field = () => { const el = document.activeElement; return el?.id === 'qc-to' ? el : null; };
/** Put the cursor back where it was, once the new input is in the page. */
function keepCursor(el) {
  const at = [el.selectionStart, el.selectionEnd];
  queueMicrotask(() => { const now = document.getElementById('qc-to'); if (!now) return; now.focus({ preventScroll: true }); try { now.setSelectionRange(...at); } catch { /* not a text field */ } });
}
export function view() {
  if (!Q) return '';
  const el = field(); if (el) keepCursor(el);
  if (S.account !== X.account) queueMicrotask(readAll); // the wallet changed: its own number of tries is another one
  return `${CSS}<div id="qc" class="qc">${body()}</div>`;
}
/** Redraws only this page. While someone types it waits, because a redraw closes a phone's keyboard. */
function draw(now) {
  const root = document.getElementById('qc'); if (!root || S.page !== 'challenge') return;
  if (field() && !now) { X.late = true; return; }
  X.late = false;
  const id = root.contains(document.activeElement) ? document.activeElement.id : '';
  root.innerHTML = body();
  if (id) document.getElementById(id)?.focus({ preventScroll: true });
}
if (Q) {
  document.addEventListener('input', (e) => { if (e.target.id === 'qc-to') { X.to = e.target.value; X.toErr = ''; } });
  document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.id === 'qc-to') { e.preventDefault(); check(); } });
  document.addEventListener('focusout', (e) => {
    if (e.target.id !== 'qc-to' || !e.target.isConnected) return;
    const bad = X.toErr; try { recipient(); X.toErr = ''; } catch (x) { X.toErr = x.message; }
    // after the click that took the focus away, so its button is still there to be clicked
    if (X.toErr !== bad || X.late) setTimeout(() => draw(), 250);
  });
}

let timer = 0;
export async function enter() {
  if (!Q) return;
  if (!X.since && !matchMedia('(prefers-reduced-motion:reduce)').matches) { X.since = Date.now(); draw(); }
  clearInterval(timer);
  timer = setInterval(() => { if (S.page !== 'challenge') clearInterval(timer); else if (!document.hidden && !X.busy) readAll(); }, EVERY);
  await readAll();
}
export async function act(name, el) {
  if (!Q) return;
  if (name === 'check') return check();
  if (name === 'send') return record();
  if (name === 'again') { X.reading || (X.down = false); draw(); return readAll(); }
  if (name === 'more') { X.want += PAGE; return loadRows(); }
  if (name === 'mode') { if (X.busy) return; X.mode = el.dataset.m === 'forged' ? 'forged' : 'own'; X.r = null; X.err = ''; return draw(true); }
  if (name === 'claim') return claim();
  if (name === 'save') return savePicture();
  if (name === 'copy') {
    try { await navigator.clipboard.writeText(Q.walletKey); X.copied = true; setTimeout(() => { X.copied = false; draw(); }, 2500); } catch { window.prompt('Copy the key:', Q.walletKey); }
    return draw(true);
  }
}
