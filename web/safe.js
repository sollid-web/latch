// Latch Quantum: the safe page (#/safe, or #/safe?0x… for one safe). app.js draws view() inside <main>, calls enter()
// when the page opens, and passes clicks on [data-a="safe:…"] to act(name, element). Everything else stays in this file.
// Keys exist only inside a job of quantum-worker.js; this file handles locked key files, public halves and signatures.
import { decodeErrorResult, encodeFunctionData, formatUnits, getAddress, hexToBytes, bytesToHex, parseAbi, parseUnits } from 'viem';
import { C, MAX, ZERO, pub, FACTORY2, VAULT2, ERC20, WOKB_ABI, S, connect, send, declined, plain, esc, short, link, PAIRS, pairOf, pairName, tokenIn, spacingText } from './core.js';
import { MODES, curve } from './strategy.js';
import { SAFE as SAFE_ABI, SAFE_FACTORY, actDigest, createDigest, recoverDigest } from './quantum.js';
import { quantumJob } from './quantum-worker.js';

const VAULT = [...VAULT2, ...parseAbi(['function transferOwnership(address next)', 'function acceptOwnership()', 'function pendingOwner() view returns (address)'])];
const TOKEN = parseAbi(['function symbol() view returns (string)', 'function decimals() view returns (uint8)']);
const GOOD_FOR = 1200n; // seconds a signed instruction can be used
const OKB = { id: 'okb', symbol: 'OKB', decimals: 18 };

/* ---------------------------------------------------------------- state */
const q = {
  acct: null, list: null, open: null, safe: null, at: 0, tab: 'in', vaults: null, vform: '',
  keys: null,  // making new keys: { why: 'create'|'replace'|'wallet'|'everyday' (the one that was lost), step, files, saved, ready }
  plan: null,  // an instruction to look at and sign: { title, rows, calls, deadline, nonce, digest, args }
  f: {}, up: {}, // typed fields and opened key files, by field id
  tried: { wallet: true, everyday: false, backup: false }, // the lock on the first screen
  err: '', ok: null, work: '', copied: '', focus: ''
};
const same = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
const mine = () => same(q.safe?.owner, S.account);
const say = (text) => Object.assign(new Error(text), { said: true });
const store = (k, v) => { try { if (v === undefined) return JSON.parse(localStorage.getItem(k) || '[]'); localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } return []; };
/** Safes made, recovered or checked in this browser, with the keys they had then (public halves only). */
const known = () => store('latch.safes').filter((x) => /^0x[0-9a-fA-F]{40}$/.test(x?.address));
const knows = (s) => known().some((x) => same(x.address, s.address) && x.keyHash === s.keyHash && x.backupKey === s.backupKey);
const extras = () => store('latch.safe.tokens').filter((t) => /^0x[0-9a-fA-F]{40}$/.test(t?.address) && Number.isInteger(t.decimals));
const remember = ({ address, keyHash, backupKey }) => store('latch.safes', [{ address, keyHash, backupKey }, ...known().filter((x) => !same(x.address, address))].slice(0, 20));
/** OKB, USDT0, WOKB, the tokens of every pair, then the ones added here. */
function coins() {
  const all = [{ symbol: 'USDT0', address: C.usdt, decimals: 6 }, { symbol: 'WOKB', address: C.wokb, decimals: 18 }, ...PAIRS.flatMap((p) => [p.base, p.quote]), ...extras().map((t) => ({ ...t, added: true }))];
  const out = [OKB], had = new Set();
  for (const t of all) { const id = t.address.toLowerCase(); if (!had.has(id)) { had.add(id); out.push({ id, symbol: t.symbol, address: t.address, decimals: t.decimals, added: t.added }); } }
  return out;
}
const coinOf = (id) => coins().find((c) => c.id === id) || OKB;

/** An X Layer address as typed or pasted: 0x… or OKX Wallet's XKO… form. '' when it is not one, or has a typo its capitals reveal. */
function toAddr(x) {
  const raw = String(x || '').replace(/\s+/g, ''), t = raw.replace(/^xko/i, '0x');
  if (!/^0x[0-9a-f]{40}$/i.test(t)) return '';
  const sum = getAddress(t.toLowerCase()), hex = t.slice(2);
  return /^0x/i.test(raw) && hex !== hex.toLowerCase() && hex !== hex.toUpperCase() && hex !== sum.slice(2) ? '' : sum;
}
function toAmount(text, coin, max, whose) {
  const t = String(text || '').trim();
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(t)) throw say('Enter the amount as a number, such as 1.5.');
  if ((t.split('.')[1] || '').length > coin.decimals) throw say(`${coin.symbol} has at most ${coin.decimals} decimals. Shorten the amount.`);
  const v = parseUnits(t, coin.decimals);
  if (v <= 0n) throw say('Enter an amount above 0.');
  if (max != null && v > max) throw say(`${whose} holds ${formatUnits(max, coin.decimals)} ${coin.symbol}. Enter that or less.`);
  return v;
}
/** Shown balances: rounded down, never rounding something to nothing. */
function amount(v, coin) {
  if (v == null) return '…';
  const [whole, part = ''] = formatUnits(v, coin.decimals).split('.'), cut = part.slice(0, Math.min(coin.decimals, 6)).replace(/0+$/, '');
  if (v > 0n && whole === '0' && !cut) return 'under 0.000001';
  return BigInt(whole).toLocaleString('en-US') + (cut ? '.' + cut : '');
}

/* ---------------------------------------------------------------- errors, in words that say what to do */
const PLAIN = {
  Expired: 'This took longer than 20 minutes, so the safe no longer accepts it. Start again and sign once more.',
  WrongKey: 'That key file no longer belongs to this safe. If the keys were replaced, use the newest everyday key file.',
  BadQuantumSignature: 'The safe did not accept the signature from the key file. Check that you used the newest key file of this safe, then try again.',
  BadWalletSignature: 'The safe did not accept the wallet’s signature. Connect the wallet that owns this safe and sign again.',
  BadBackupSignature: 'The safe did not accept the signature from the backup key file. Check that you used the newest backup file of this safe, then try again.',
  CloneFailed: 'A safe with these two key files already exists. Make new key files for another safe.',
  BadKeys: 'The safe cannot be given to that wallet. Choose another wallet.',
  NothingToDo: 'There is nothing to do in this instruction.'
};
function words(e) {
  if (e?.said) return e.message;
  const hit = e?.walk?.((x) => x.data?.errorName)?.data;
  if (hit?.errorName === 'CallFailed') {
    let why = '';
    try { const d = decodeErrorResult({ abi: VAULT, data: hit.args[1] }); why = d.errorName === 'Error' ? String(d.args[0]) : plain({ cause: { data: d } }); } catch { /* the token gave no reason */ }
    return `Both signatures were fine, but the last step was refused${why && why !== '[object Object]' ? ': ' + why.replace(/\.?$/, '.') : '.'} Nothing left the safe. Check the amount and the address.`;
  }
  if (hit && PLAIN[hit.errorName]) return PLAIN[hit.errorName];
  if (declined(e)) return 'You cancelled it in your wallet. Nothing was sent.';
  if (/insufficient funds|exceeds the balance/i.test(e?.message || '')) return 'This wallet has too little OKB for the network fee. Send it a small amount of OKB and try again.';
  if (/fetch failed|failed to fetch|http request failed|took too long/i.test(e?.message || '')) return 'X Layer did not answer. Check your internet connection and try again.';
  return plain(e);
}

/* ---------------------------------------------------------------- drawing */
/** Redraws this page only. app.js redraws everything, which also lands in view(). */
function draw() { const el = document.getElementById('sf'); if (el) el.outerHTML = view(); }
const typing = () => !!document.activeElement?.matches?.('#sf input:not([type=file])');
const go = (patch) => { Object.assign(q, { err: '', ok: null, focus: 'sf-h' }, patch); S.error = ''; draw(); };
/** Runs one piece of work: shows its text, and any problem in plain words. */
async function busy(text, fn) {
  if (q.work) return false;
  q.err = ''; q.ok = null; S.error = ''; q.work = text; draw();
  try { return (await fn()) ?? true; } catch (e) { q.err = words(e); return false; } finally { q.work = ''; draw(); if (q.err) document.querySelector('#sf .err')?.scrollIntoView({ block: 'nearest' }); }
}
const step = (text) => { q.work = text; draw(); };
/** Redrawing replaces the field someone is typing in: put the cursor back where it was. */
function keepPlace() {
  const a = document.activeElement, id = a?.id, at = a?.closest?.('#sf') && 'selectionStart' in a ? [a.selectionStart, a.selectionEnd] : null;
  const move = q.focus; q.focus = '';
  if (!move && !(id && a.closest('#sf'))) return;
  queueMicrotask(() => {
    const el = document.getElementById(move || id); if (!el) return;
    if (document.activeElement !== el) el.focus({ preventScroll: !move });
    if (move) el.scrollIntoView({ block: 'start' });
    else if (at && at[0] != null) try { el.setSelectionRange(...at); } catch { /* not a text field */ }
  });
}
document.addEventListener('input', (e) => {
  const el = e.target; if (!el.dataset?.sf || el.type === 'file') return;
  q.f[el.dataset.sf] = el.value;
  if (el.dataset.paste) { const t = el.value.trim(); if (t) takeFile(el.dataset.paste, t, 'Pasted key'); }
  else if (el.dataset.sf === 'vpair') { startVault(q.f.vdir, el.value); draw(); }
  else if (el.dataset.live) draw();
});
async function chosen(el) {
  const file = el.files?.[0]; if (!file) return;
  if (file.size > 20_000) { q.err = 'This is not a Latch key file.'; return draw(); }
  takeFile(el.dataset.up, await file.text(), file.name);
}
// the page may redraw while the phone's file list is open, which takes this field off the page: listen on the field itself
document.addEventListener('click', (e) => { const el = e.target; if (el.dataset?.up) el.onchange = () => chosen(el); }, true);
document.addEventListener('change', (e) => { if (e.target.dataset?.up && !e.target.onchange) chosen(e.target); });
document.addEventListener('submit', (e) => { if (e.target.closest('#sf')) e.preventDefault(); });

/** Keeps a chosen key file if it is one. Which safe it belongs to is checked where it is used. */
function takeFile(slot, text, name) {
  let f; try { f = JSON.parse(text); } catch { /* said below */ }
  q.err = '';
  if (f?.latch !== 'quantum-key' || !['everyday', 'backup'].includes(f.kind) || !/^0x[0-9a-f]{64}$/.test(f.pub)) { q.err = 'This is not a Latch key file. It starts with “latch-” and ends with “.json”.'; delete q.up[slot]; }
  else q.up[slot] = { text, name, kind: f.kind, pub: f.pub };
  delete q.f['paste-' + slot];
  draw();
}
/** The key file for a job, or words about what is wrong with it, before any password is tried. */
function needFile(slot, kind, pubHalf, wrong) {
  const f = q.up[slot], name = kind === 'backup' ? 'backup' : 'everyday';
  if (!f) throw say(`Choose your ${name} key file first.`);
  if (f.kind !== kind) throw say(`That is the ${f.kind} key file. Choose the ${name} one: its name starts with “latch-${name}-key”.`);
  if (pubHalf && f.pub !== pubHalf) throw say(wrong);
  return f;
}
const needPassword = (id) => { if (!q.f[id]) throw say('Enter the password of the key file.'); return q.f[id]; };

/* ---------------------------------------------------------------- reading the chain */
const read = (address, abi, functionName, args) => pub.readContract({ address, abi, functionName, args });
const balances = async (who) => Object.fromEntries(await Promise.all(coins().map(async (c) =>
  [c.id, await (c.address ? read(c.address, ERC20, 'balanceOf', [who]) : pub.getBalance({ address: who })).catch(() => null)])));
async function readSafe(address) {
  const [owner, keyHash, backupKey, nonce] = await Promise.all(['owner', 'keyHash', 'backupKey', 'nonce'].map((f) => read(address, SAFE_ABI, f)));
  return { address, owner, keyHash, backupKey, nonce };
}
let turn = 0;
async function load() {
  const now = ++turn, acct = S.account, open = q.open, first = open ? !q.safe || q.acct !== acct : !q.list; q.acct = acct; q.at = Date.now();
  try {
    if (open) {
      const [safe, bal, held, own] = await Promise.all([readSafe(open), balances(open), acct ? balances(acct) : null, acct ? read(C.quantumFactory, SAFE_FACTORY, 'safesOf', [acct]) : []]);
      if (now !== turn) return;
      // Anyone can make a safe that names this wallet as its owner and keep the keys. Trusted: made by this wallet itself,
      // or made, recovered or checked here with the keys it has now.
      q.safe = { ...safe, bal, held, trusted: (same(safe.owner, acct) && own.some((x) => same(x, open))) || knows(safe) };
      if (q.tab === 'vaults') await loadVaults(now);
    } else {
      const own = acct ? await read(C.quantumFactory, SAFE_FACTORY, 'safesOf', [acct]) : [];
      const all = [...own, ...known().map((x) => x.address).filter((x) => !own.some((o) => same(o, x)))].slice(0, 30);
      const list = (await Promise.all(all.map(async (address) => {
        try {
          const [safe, okb, usdt] = await Promise.all([readSafe(address), pub.getBalance({ address }), read(C.usdt, ERC20, 'balanceOf', [address])]);
          return { address, owner: safe.owner, okb, usdt, mine: same(safe.owner, acct) && (own.some((x) => same(x, address)) || knows(safe)) };
        } catch { return { address, owner: null, okb: null, usdt: null }; }
      })));
      if (now !== turn) return;
      q.list = list;
    }
    if (q.err === LOST) q.err = '';
  } catch { if (now === turn) q.err ||= LOST; }
  if (first || q.work || !typing()) draw(); // on phones a redraw closes the keyboard
}
const LOST = 'Could not read X Layer just now. Check your internet connection; this page tries again by itself.';

/** Vaults this safe owns, and the connected wallet's vaults that could move in. A vault moved in stays listed under the
 *  wallet that made it, so ownership is read from the vaults themselves (the newest 600 of each pair). */
async function loadVaults(now = ++turn) {
  const safe = q.open, found = [], ask = [];
  for (const pair of PAIRS) {
    const [made, count] = await Promise.all([read(pair.factory, FACTORY2, 'vaultsOf', [safe]), read(pair.factory, FACTORY2, 'vaultCount')]);
    const pages = []; for (let end = count; end > 0n && pages.length < 3; end -= 200n) { const from = end > 200n ? end - 200n : 0n; pages.push(read(pair.factory, FACTORY2, 'vaultsPage', [from, end - from])); }
    for (const v of new Set([...made, ...(await Promise.all(pages)).flat()])) ask.push([v, pair]);
  }
  for (let i = 0; i < ask.length; i += 20) {
    const part = ask.slice(i, i + 20), owners = await Promise.all(part.map(([v]) => read(v, VAULT, 'owner')));
    part.forEach(([v, pair], j) => { if (same(owners[j], safe)) found.push({ v, pair, in: true }); else if (S.account && same(owners[j], S.account)) found.push({ v, pair, in: false }); });
  }
  const list = await Promise.all(found.map(async (x) => {
    const [dir, mode, paused, savings, pending, trades] = await Promise.all(['direction', 'mode', 'paused', 'savings', 'pendingOwner', 'trades'].map((f) => read(x.v, VAULT, f)));
    const d = Number(dir), tin = tokenIn(d, x.pair), tout = tokenIn(1 - d, x.pair);
    const [inn, out] = await Promise.all([tin, tout].map((t) => read(t.address, ERC20, 'balanceOf', [x.v])));
    return { ...x, dir: d, mode: Number(mode), paused, savings, trades, tin, tout, inn, out, coming: same(pending, safe) };
  }));
  if (now === turn && same(q.open, safe)) q.vaults = list;
}

/* ---------------------------------------------------------------- instructions: look, unlock, sign, send */
/** Prepares an instruction for the open safe. calls and rows come from the same values, so what is shown is what is signed. */
async function plan(title, rows, calls, more = {}) {
  const safe = await readSafe(q.open), { timestamp } = await pub.getBlock();
  if (!same(safe.owner, S.account)) throw say(`This safe belongs to the wallet ${short(safe.owner)}. Connect that wallet first.`);
  Object.assign(q.safe, safe);
  const deadline = timestamp + GOOD_FOR;
  q.plan = { title, rows, calls, deadline, more, safe: safe.address, owner: safe.owner, keyHash: safe.keyHash, nonce: safe.nonce, args: null, lit: {},
    digest: actDigest({ chainId: C.chainId, safe: safe.address, nonce: safe.nonce, deadline, calls }) };
  q.focus = 'sf-h';
}
async function signPlan() {
  const p = q.plan;
  if (!p.args) {
    const f = needFile('everyday', 'everyday', p.keyHash, 'That everyday key file belongs to another safe, or was replaced. Choose the newest one for this safe.'), password = needPassword('pw-everyday');
    if (!S.account) { await connect(); return; }
    if (!same(S.account, p.owner)) throw say(`The connected wallet changed. Connect ${short(p.owner)}, which owns this safe.`);
    const [safe, { timestamp }] = await Promise.all([readSafe(p.safe), pub.getBlock()]);
    if (safe.nonce !== p.nonce || safe.keyHash !== p.keyHash || !same(safe.owner, p.owner) || timestamp + 120n > p.deadline) {
      await plan(p.title, p.rows, p.calls, p.more);
      throw say('This was open for a while, so it has a new time limit and code. Check it again, then sign.');
    }
    step('Opening your key file and signing');
    const k = await quantumJob('use', { text: f.text, password, digest: p.digest });
    p.lit.everyday = true;
    step('Now approve the message in your wallet');
    const w = await walletSign(p.digest);
    p.lit.wallet = true;
    p.args = [p.calls, p.deadline, k.pub, k.sig, w];
    delete q.f['pw-everyday'];
  } else if ((await readSafe(p.safe)).nonce !== p.nonce) {
    q.plan = null; await load();
    throw say('The safe has already used this instruction. Check the balances below before you do it again.');
  }
  step('Sending it to X Layer: approve it in your wallet');
  // anyone may send it: the two signatures carry the authority, not the wallet that pays the network fee
  const r = await send(p.title, { address: p.safe, abi: SAFE_ABI, functionName: 'act', args: p.args });
  if (!r) throw failed();
  const done = p.more;
  q.plan = null; q.f = {}; q.vform = '';
  if (done.newKeys) { q.keys = null; q.up = {}; remember({ address: p.safe, keyHash: done.newKeys.keyHash, backupKey: done.newKeys.backup }); }
  await load();
  q.ok = { text: done.done || 'Done.', hash: r.transactionHash }; q.focus = 'sf-h';
}
/** What core.js's send() ran into, in this page's words. */
function failed() { const e = S.sendErr; S.error = S.error && !e ? S.error : ''; return e ? say(words(e)) : say(S.error || 'It was not sent. Connect your wallet and try again.'); }

const SLOW = 'The backup key is signing. This can take half a minute on a phone; keep this page open';
/** The wallet's personal_sign of a digest, shown there as the same code as here. */
async function walletSign(digest) {
  const b = hexToBytes(await S.provider.request({ method: 'personal_sign', params: [digest, S.account] }));
  if (b.length === 65 && b[64] < 27) b[64] += 27; // some wallets count from 0
  return bytesToHex(b);
}
const newKeys = (why) => ({ why, step: 1, files: null, saved: {}, ready: null });
/** Replacing a lost wallet takes another wallet; replacing a lost everyday key takes the owner's. */
function checkWallet(why, safe) {
  const own = same(S.account, safe.owner);
  if (why === 'wallet' && own) throw say('This is the wallet the safe has now. Connect the new wallet that should own it.');
  if (why !== 'wallet' && !own) throw say(`Connect the wallet that owns this safe, ${short(safe.owner)}. If that wallet is lost too, two keys are gone and nobody can open the safe.`);
}
async function prepRecover({ owner, keyHash, backup }) {
  const now = await readSafe(q.open), deadline = (await pub.getBlock()).timestamp + GOOD_FOR;
  return { owner, keyHash, backup, nonce: now.nonce, deadline, args: null, digest: recoverDigest({ chainId: C.chainId, safe: now.address, nonce: now.nonce, deadline, owner, keyHash, backup }) };
}
/** Money and vaults only go into a safe whose keys are known to be this person's. */
const needTrust = () => { if (!q.safe?.trusted) throw say('Check first that this safe is yours: open both of its key files here.'); };

/* ---------------------------------------------------------------- the clicks */
export async function enter() {
  const a = toAddr(location.hash.split('?')[1]);
  if (a && !same(a, q.open)) return openSafe(a);
  if (!a && q.open && !q.keys && !q.plan) { leave(); q.list = null; } // the menu link: back to the list
  await load();
}
function leave() { q.keys = q.plan = q.safe = q.open = q.vaults = null; q.f = {}; q.up = {}; q.vform = ''; q.tab = 'in'; }
const showIn = (hash) => history.replaceState(null, '', hash);
async function openSafe(address, note) {
  await busy('Opening the safe', async () => {
    if (!(await read(C.quantumFactory, SAFE_FACTORY, 'isSafe', [address]))) throw say('There is no Latch safe at that address. Do not send money to it. Check the address, or open the safe from the wallet that made it.');
    leave(); q.open = address; showIn('#/safe?' + address); await load(); q.focus = 'sf-h';
  });
  if (note && !q.err) { q.ok = note; draw(); }
}
async function copy(text, key) {
  try { await navigator.clipboard.writeText(text); } catch { window.prompt('Copy this:', text); }
  q.copied = key; draw(); setTimeout(() => { if (q.copied === key) { q.copied = ''; draw(); } }, 2500);
}
const fileName = (kind) => `latch-${kind}-key-${q.keys.files[kind].pub.slice(2, 10)}.json`;
const asFile = (kind) => new File([q.keys.files[kind].text], fileName(kind), { type: 'application/json' });
const canShare = (kind) => { try { return !!navigator.canShare?.({ files: [asFile(kind)] }); } catch { return false; } };
const CLICKS = {
  connect: () => connect(),
  try: (el) => { q.tried[el.dataset.k] = !q.tried[el.dataset.k]; draw(); },
  copy: (el) => copy(el.dataset.text, el.dataset.key || el.dataset.text),
  home: () => { leave(); showIn('#/safe'); q.list = null; go({}); return load(); },
  open: (el) => openSafe(el.dataset.to),
  find: () => { const a = toAddr(q.f.find); if (!a) { q.err = 'That is not a valid address. It is 0x followed by 40 letters and numbers. Copy it again.'; return draw(); } return openSafe(a); },
  tab: (el) => { go({ tab: el.dataset.k, vform: '', focus: '' }); if (q.tab === 'vaults') return load(); },
  back: () => {
    if (q.plan) return go({ plan: null });
    if (q.keys?.step > 1 && !(q.keys.step === 3 && !q.keys.files)) { delete q.up['new-backup']; delete q.up['new-everyday']; return go({ keys: { ...q.keys, step: q.keys.step - 1, ready: null } }); }
    q.f = {}; q.up = {}; go({ keys: null });
  },
  all: (el) => { const c = coinOf(q.f.coin); const v = (el.dataset.from === 'safe' ? q.safe.bal : q.safe.held)?.[c.id]; if (v != null) { q.f.amount = formatUnits(v, c.decimals); draw(); } },
  toMe: () => { q.f.to = S.account; draw(); },

  /* -- new keys, for a new safe or to replace the ones of the open safe -- */
  make: () => { leave(); go({ keys: newKeys('create') }); },
  replace: () => { q.f = { owner: S.account || '' }; go({ keys: newKeys('replace') }); },
  lost: (el) => { q.f = {}; go({ keys: newKeys(el.dataset.k) }); },
  haveFiles: () => { q.f.pw1 = q.f.pw2 = ''; go({ keys: { ...q.keys, step: 3, files: null } }); },
  makeKeys: () => busy('Making your two key files', async () => {
    const k = q.keys;
    if (k.why === 'replace') { const o = toAddr(q.f.owner); if (!o || same(o, q.open)) throw say('Enter the wallet that will own the safe: 0x followed by 40 letters and numbers.'); }
    if ((q.f.pw1 || '').length < 10) throw say('Use a password of at least 10 characters. A few words in a row work well.');
    if (q.f.pw1 !== q.f.pw2) throw say('The two passwords are different. Type the same one twice.');
    k.files = await quantumJob('make', { password: q.f.pw1 });
    k.saved = {}; delete q.f.pw1; delete q.f.pw2; delete q.up['new-backup']; delete q.up['new-everyday']; k.step = 2; q.focus = 'sf-h';
  }),
  save: (el) => {
    const kind = el.dataset.k, a = document.createElement('a'), url = URL.createObjectURL(asFile(kind));
    a.href = url; a.download = fileName(kind); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60_000);
    q.keys.saved[kind] = 'saved'; q.err = ''; draw();
  },
  share: async (el) => { try { await navigator.share({ files: [asFile(el.dataset.k)] }); q.keys.saved[el.dataset.k] = 'saved'; q.err = ''; draw(); } catch { /* closed without sharing */ } },
  copyFile: async (el) => { const kind = el.dataset.k; await copy(q.keys.files[kind].text, 'file-' + kind); q.keys.saved[kind] ||= 'copied'; q.err = ''; draw(); },
  saved: () => {
    const s = q.keys.saved;
    if (!s.everyday || !s.backup) { q.err = `Save the ${s.everyday ? 'backup' : 'everyday'} key file first.`; return draw(); }
    go({ keys: { ...q.keys, step: 3 } });
  },
  prove: () => busy('Opening both key files', async () => {
    const k = q.keys, older = (kind) => (k.files ? `That is an older ${kind} key file. Choose the one you just saved: ${fileName(kind)}` : '');
    if (!S.account) { await connect(); return; }
    const everyday = needFile('new-everyday', 'everyday', k.files?.everyday.pub, older('everyday')), backup = needFile('new-backup', 'backup', k.files?.backup.pub, older('backup')), password = needPassword('pw-new');
    if (k.why !== 'create') {
      const now = await readSafe(q.open); checkWallet(k.why, now);
      if (everyday.pub === now.keyHash || backup.pub === now.backupKey) throw say('These are the keys the safe already uses. Make new key files instead.');
    }
    const owner = k.why === 'replace' ? toAddr(q.f.owner) : S.account, ready = { owner, keyHash: everyday.pub, backup: backup.pub };
    let digest = null;
    if (k.why === 'create') {
      digest = createDigest({ chainId: C.chainId, factory: C.quantumFactory, owner, keyHash: everyday.pub, backup: backup.pub, salt: 0n });
      step(SLOW);
    }
    const [e, b] = await Promise.all([everyday, backup].map((f) => quantumJob('use', { text: f.text, password, digest })));
    delete q.f['pw-new'];
    if (k.why === 'create') Object.assign(ready, { address: await read(C.quantumFactory, SAFE_FACTORY, 'addressOf', [owner, everyday.pub, backup.pub, 0n]), args: [owner, e.pub, backup.pub, 0n, e.sig, b.sig] });
    if (k.why === 'replace') {
      await plan('Replace the wallet and both key files', [['New owner wallet', owner], ['New everyday key', everyday.pub.slice(2, 10)], ['New backup key', backup.pub.slice(2, 10)]],
        [{ to: q.open, value: 0n, data: encodeFunctionData({ abi: SAFE_ABI, functionName: 'replaceKeys', args: [owner, everyday.pub, backup.pub] }) }],
        { newKeys: ready, note: 'Sign with the everyday key file you used <b>until now</b>, not the new one. After this, the old key files stop working.', done: 'The keys are replaced. From now on only the new key files work; delete the old ones.' });
      return;
    }
    k.ready = k.why === 'create' ? ready : await prepRecover(ready);
    k.step = 4; q.focus = 'sf-h';
  }),
  create: () => busy('Creating the safe: approve it in your wallet', async () => {
    const r = q.keys.ready;
    if (!same(S.account, r.owner)) throw say(`These signatures are for the wallet ${short(r.owner)}. Connect it again, or go back one step to use the wallet connected now.`);
    let hash = null;
    if (!(await read(C.quantumFactory, SAFE_FACTORY, 'isSafe', [r.address]))) { // a page that reloaded while the wallet was open may have made it already
      const done = await send('Creating the safe', { address: C.quantumFactory, abi: SAFE_FACTORY, functionName: 'createSafe', args: r.args });
      if (!done) throw failed();
      hash = done.transactionHash;
    }
    leave(); q.open = r.address; remember({ address: r.address, keyHash: r.keyHash, backupKey: r.backup }); showIn('#/safe?' + r.address); await load();
    q.ok = { text: 'Your safe is ready. Put in a small amount first and take it out again. When both work, move in the rest.', hash }; q.focus = 'sf-h';
  }),
  doRecover: () => busy('Checking your key files', async () => {
    const k = q.keys, lostWallet = k.why === 'wallet';
    if (!S.account) { await connect(); return; }
    const now = await readSafe(q.open);
    if (!k.ready.args) {
      checkWallet(k.why, now);
      if (lostWallet && !same(S.account, k.ready.owner)) { k.ready = await prepRecover({ ...k.ready, owner: S.account }); throw say('You connected another wallet, so that one will own the safe. Check the details, then sign.'); }
      const old = (kind) => `That ${kind} key file does not belong to this safe, or it is the new one. Choose the one the safe has now: its name has ${(kind === 'backup' ? now.backupKey : now.keyHash).slice(2, 10)} in it.`;
      const kept = k.ready.signed, backup = kept || needFile('old-backup', 'backup', now.backupKey, old('backup')), everyday = lostWallet && !kept ? needFile('old-everyday', 'everyday', now.keyHash, old('everyday')) : null, password = kept || needPassword('pw-old');
      const { timestamp } = await pub.getBlock(), r = k.ready;
      if (now.nonce !== r.nonce || timestamp + 180n > r.deadline) { k.ready = await prepRecover(r); throw say('This was open for a while, so it has a new time limit' + (lostWallet ? '. Sign again.' : ' and code. Sign again.')); }
      if (!kept) {
        step(SLOW);
        r.signed = await Promise.all([backup, everyday].map((f) => f && quantumJob('use', { text: f.text, password, digest: r.digest }))); // kept, so saying no in the wallet does not cost the wait again
        delete q.f['pw-old'];
      }
      const [b, e] = r.signed;
      let second = e?.sig;
      if (!lostWallet) { step('Now approve the message in your wallet'); second = await walletSign(r.digest); }
      r.args = [r.owner, r.keyHash, r.backup, r.deadline, b.sig, e?.pub ?? '0x', second];
    } else if (now.nonce !== k.ready.nonce) { q.keys = null; await load(); throw say('This has already gone through, or the safe did something else meanwhile. Check the owner and the keys below.'); }
    const r = k.ready;
    step('Sending it to X Layer: approve it in your wallet');
    const done = await send('Getting back into the safe', { address: q.open, abi: SAFE_ABI, functionName: 'recover', args: r.args });
    if (!done) throw failed();
    remember({ address: q.open, keyHash: r.keyHash, backupKey: r.backup });
    q.keys = null; q.f = {}; q.up = {}; q.tab = 'in'; await load();
    q.ok = { text: lostWallet ? `You are back in. The safe now belongs to ${short(r.owner)}. The old wallet and the old key files no longer work for it; delete the old files.` : 'You are back in. Only the new key files work now; delete the old ones.', hash: done.transactionHash }; q.focus = 'sf-h';
  }),
  /** Opening both key files proves that the keys the safe has now are in this person's hands. */
  check: () => busy('Opening both key files', async () => {
    const now = await readSafe(q.open), not = 'That file does not belong to this safe. If you have no file that does, someone else holds its keys: do not send money to it.';
    const files = [needFile('everyday', 'everyday', now.keyHash, not), needFile('check-backup', 'backup', now.backupKey, not)], password = needPassword('pw-check');
    await Promise.all(files.map((f) => quantumJob('use', { text: f.text, password })));
    remember(now); q.f = {}; delete q.up['check-backup']; await load();
    q.ok = { text: 'Both key files are yours and fit this safe.' }; q.focus = 'sf-h';
  }),

  /* -- money -- */
  addToken: () => busy('Looking up the token', async () => {
    const address = toAddr(q.f.token);
    if (!address) throw say('Enter the token’s address: 0x followed by 40 letters and numbers.');
    if (coins().some((c) => same(c.address, address))) { q.f.token = ''; throw say('That token is already in the list.'); }
    let symbol, decimals;
    try { [symbol, decimals] = await Promise.all([read(address, TOKEN, 'symbol'), read(address, TOKEN, 'decimals'), read(address, ERC20, 'balanceOf', [q.open])]); } catch { throw say('There is no token at that address on X Layer.'); }
    store('latch.safe.tokens', [...extras(), { address, symbol: symbol.slice(0, 16), decimals }].slice(-20)); q.f.token = ''; q.f.coin = address.toLowerCase(); await load();
  }),
  deposit: () => busy('Putting money in: approve it in your wallet', async () => {
    needTrust();
    const c = coinOf(q.f.coin), v = toAmount(q.f.amount, c, q.safe.held?.[c.id], 'Your wallet');
    let hash;
    if (c.address) {
      const r = await send(`Sending ${c.symbol} to the safe`, { address: c.address, abi: ERC20, functionName: 'transfer', args: [q.open, v] }, { normalFee: !!q.f.retry });
      if (!r) {
        const no = declined(S.sendErr), e = failed();
        if (no || q.f.retry) throw no ? e : say(`Your wallet could not send it. Copy the safe’s address below and send ${c.symbol} to it from your wallet app, on X Layer.`);
        q.f.retry = true; throw say(e.message + ' Try once more: it now goes with a normal network fee. Or send it from your wallet app to the address below.');
      }
      hash = r.transactionHash;
    } else {
      if (v === q.safe.held?.okb) throw say('Keep a little OKB in your wallet for the network fee.');
      if (Number(await S.provider.request({ method: 'eth_chainId' })) !== C.chainId) await S.provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x' + C.chainId.toString(16) }] }).catch(() => { throw say('Switch your wallet to X Layer, then try again.'); });
      hash = await S.provider.request({ method: 'eth_sendTransaction', params: [{ from: S.account, to: q.open, value: '0x' + v.toString(16), data: '0x' }] });
      step('Waiting for X Layer to confirm');
      if ((await pub.waitForTransactionReceipt({ hash, timeout: 120_000 })).status !== 'success') throw say('X Layer refused the payment. Your OKB is still in your wallet.');
    }
    const text = `${formatUnits(v, c.decimals)} ${c.symbol} is in the safe.`;
    q.f = { coin: q.f.coin }; await load(); q.ok = { text, hash };
  }),
  takeOut: () => busy('Checking', async () => {
    const c = coinOf(q.f.coin), v = toAmount(q.f.amount, c, q.safe.bal?.[c.id], 'The safe'), to = toAddr(q.f.to);
    if (!to) throw say('Enter the address that gets the money: 0x followed by 40 letters and numbers. Copy it again if it was mistyped.');
    if (same(to, q.open)) throw say('That is the safe itself. Enter the address that should get the money.');
    if (to === ZERO || coins().some((x) => same(x.address, to))) throw say('That is a token’s own address. Money sent there is lost. Enter a wallet address.');
    const what = `${formatUnits(v, c.decimals)} ${c.symbol}`;
    await plan('Take money out', [['Send', what], ...(c.added ? [['Token address', c.address]] : []), ['To', to], ['From your safe', q.open]],
      [c.address ? { to: c.address, value: 0n, data: encodeFunctionData({ abi: ERC20, functionName: 'transfer', args: [to, v] }) } : { to, value: v, data: '0x' }], { done: `${what} went to ${short(to)}.` });
  }),
  sign: () => busy('Checking your key file', signPlan),

  /* -- Latch vaults -- */
  vform: (el) => { const k = el.dataset.k; if (k === 'new') startVault(0); go({ vform: q.vform === k ? '' : k, focus: '' }); },
  vdir: (el) => { startVault(Number(el.dataset.k), q.f.vpair); draw(); },
  newVault: () => busy('Checking', async () => {
    needTrust();
    const f = q.f, p = pairOf(f.vpair), dir = f.vdir, t = tokenIn(dir, p), base = toAmount(f.vbase, t), min = BigInt(dir === 0 ? p.minBuy : p.minSell);
    if (base < min) throw say(`The least per trade is ${formatUnits(min, t.decimals)} ${t.symbol}.`);
    const cap = base * BigInt(Math.max(...curve(Number(f.vmode), 0))), usd = { symbol: 'The price', decimals: 6 }, ref = toAmount(f.vref, usd), limit = toAmount(f.vlimit, usd);
    const size = (x) => `${formatUnits(x, t.decimals)} ${t.symbol}`;
    await plan('Open a trading vault', [['Vault', `${dir === 0 ? 'Buys' : 'Sells'} ${p.base.name} for ${p.quote.symbol}`], ['Strategy', MODES[dir][f.vmode].name], ['Each trade', cap > base ? `${size(base)}, up to ${size(cap)} on bigger ${dir === 0 ? 'dips' : 'rises'}` : size(base)],
      ['Most per day', size(cap)], ['Reference price', f.vref], [dir === 0 ? 'Never pays more than' : 'Never sells under', f.vlimit], ['How often', spacingText(BigInt(f.vspacing))], ['Owner of the vault', 'This safe'], ['What it buys goes to', 'This safe']],
      [{ to: p.factory, value: 0n, data: encodeFunctionData({ abi: FACTORY2, functionName: 'createVault', args: [dir, Number(f.vmode), q.open, base, cap, cap, ref, limit, BigInt(f.vspacing), ZERO] }) }],
      { done: `The vault is open and belongs to your safe. Next, add ${t.symbol} so it can trade.` });
  }),
  vadd: (el) => { q.f = { vadd: el.dataset.v }; go({ vform: 'add', focus: 'sf-vamount' }); },
  addToVault: () => busy('Checking', async () => {
    const v = q.vaults.find((x) => x.v === q.f.vadd), t = v.tin, wraps = same(t.address, C.wokb), loose = q.safe.bal?.[t.address.toLowerCase()] ?? 0n, okb = wraps ? q.safe.bal?.okb ?? 0n : 0n;
    const n = toAmount(q.f.vamount, t, loose + okb, 'The safe'), wrap = n > loose ? n - loose : 0n;
    await plan('Add money to a vault', [['Move', `${formatUnits(n, t.decimals)} ${t.symbol}`], ...(wrap ? [['Of which wrapped first', `${formatUnits(wrap, 18)} OKB into WOKB`]] : []), ['To your vault', v.v], ['From your safe', q.open]],
      [...(wrap ? [{ to: C.wokb, value: wrap, data: encodeFunctionData({ abi: WOKB_ABI, functionName: 'deposit' }) }] : []), { to: t.address, value: 0n, data: encodeFunctionData({ abi: ERC20, functionName: 'transfer', args: [v.v, n] }) }],
      { done: `${formatUnits(n, t.decimals)} ${t.symbol} is in the vault.` });
  }),
  vtake: (el) => busy('Checking', async () => {
    const v = q.vaults.find((x) => x.v === el.dataset.v), parts = [[v.tin, v.inn], [v.tout, v.out]].filter(([, n]) => n > 0n);
    if (!parts.length) throw say('This vault is empty.');
    await plan('Take money back from a vault', [['Move', 'Everything in the vault: ' + parts.map(([t, n]) => `${formatUnits(n, t.decimals)} ${t.symbol}`).join(' and ')], ['From your vault', v.v], ['To your safe', q.open]],
      parts.map(([t]) => ({ to: v.v, value: 0n, data: encodeFunctionData({ abi: VAULT, functionName: 'withdraw', args: [t.address, q.open, MAX] }) })), { done: 'The vault’s money is back in the safe.' });
  }),
  vpause: (el) => busy('Checking', async () => {
    const v = q.vaults.find((x) => x.v === el.dataset.v), on = !v.paused;
    await plan(on ? 'Pause a vault' : 'Start a vault again', [['Vault', v.v], ['From now on', on ? 'It makes no trades until you start it again' : 'It trades again, within its limits']],
      [{ to: v.v, value: 0n, data: encodeFunctionData({ abi: VAULT, functionName: 'setPaused', args: [on] }) }], { done: on ? 'The vault is paused.' : 'The vault is running again.' });
  }),
  vmove: (el) => busy('Offering the vault to the safe: approve it in your wallet', async () => {
    needTrust();
    const r = await send('Moving the vault', { address: el.dataset.v, abi: VAULT, functionName: 'transferOwnership', args: [q.open] });
    if (!r) throw failed();
    await load(); q.ok = { text: 'Half done. The vault is still yours until the safe accepts it: choose “Accept into the safe” next.', hash: r.transactionHash };
  }),
  vaccept: (el) => busy('Checking', async () => { needTrust(); await plan('Accept a vault into the safe', [['Vault', el.dataset.v], ['New owner', 'This safe'], ['What it buys still goes to', q.vaults.find((x) => x.v === el.dataset.v).savings]],
    [{ to: el.dataset.v, value: 0n, data: encodeFunctionData({ abi: VAULT, functionName: 'acceptOwnership' }) }], { done: 'The vault now belongs to the safe.' }); })
};
export async function act(name, el) { if (CLICKS[name] && (!q.work || name === 'copy')) return CLICKS[name](el); }

function startVault(dir, pair) {
  const p = pairOf(pair), now = p.id === PAIRS[0].id ? S.price : S.pairs?.[p.id]?.price, round = (n) => String(Math.round(n * 10) / 10);
  Object.assign(q.f, { vdir: dir, vpair: p.id, vmode: q.f.vmode ?? '2', vspacing: q.f.vspacing ?? '86400', vbase: dir === 0 ? '2' : formatUnits(BigInt(p.minSell) * 2n, p.base.decimals), vref: now ? round(now) : '', vlimit: now ? (dir === 0 ? String(Math.ceil(now * 1.2)) : String(Math.floor(now * 10) / 10)) : '' });
}

/* ================================================================ the page */
const on = (x) => (x ? ' on' : '');
const btn = (name, text, kind = 'primary', more = '') => `<button type="button" class="btn ${kind}" data-a="safe:${name}" ${more} ${busyNow() ? 'disabled' : ''}>${text}</button>`;
/** The button that finishes a form: Enter in a field presses it. */
const goBtn = (name, text) => `<button type="submit" class="btn primary" data-a="safe:${name}" ${busyNow() ? 'disabled' : ''}>${busyNow() ? 'One moment…' : text}</button>`;
const busyNow = () => !!(q.work || S.busy);
const field = (id, label, more = '', hint = '') => `<label for="sf-${id}">${label}<input id="sf-${id}" data-sf="${id}" value="${esc(q.f[id] ?? '')}" autocapitalize="off" spellcheck="false" ${/type=|autocomplete=/.test(more) ? '' : 'autocomplete="off"'} ${more}>${hint ? `<small>${hint}</small>` : ''}</label>`;
const number = (id, label, hint = '', more = '') => field(id, label, `inputmode="decimal" ${more}`, hint);
const secret = (id, label, hint = '', fresh = false) => field(id, label, `type="password" autocomplete="${fresh ? 'new-password' : 'off'}"`, hint);
const select = (id, label, options, more = '') => `<label for="sf-${id}">${label}<select id="sf-${id}" data-sf="${id}" ${more}>${options.map(([v, t]) => `<option value="${esc(v)}" ${String(q.f[id] ?? options[0][0]) === String(v) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
const form = (inner) => `<form class="form" novalidate>${inner}</form>`;
const buttons = (...x) => `<div class="cta-row">${x.join('')}</div>`;
const more = (key, title, inner) => `<details data-k="sf:${key}" ${S.open['sf:' + key] ? 'open' : ''}><summary>${title}</summary>${inner}</details>`;
const copyBtn = (text, label = 'Copy', key = text) => `<button type="button" class="btn quiet sm" data-a="safe:copy" data-text="${esc(text)}" data-key="${esc(key)}">${q.copied === key ? 'Copied' : label}</button>`;
/** What is happening now, what went wrong, or what just worked. */
const trouble = () => (q.work ? `<p class="sf-work" role="status">${esc(q.work)}…</p>` : '')
  + (q.err || (!q.work && S.error) ? `<p class="err" role="alert">${esc(q.err || S.error)}</p>` : '');
const good = () => (q.ok ? `<p class="sf-ok" role="status">${esc(q.ok.text)}${q.ok.hash ? ' ' + link(q.ok.hash, 'tx', 'See it on the explorer') : ''}</p>` : '');
const news = () => trouble() + good();
const title = (text) => `<h1 class="pg" id="sf-h" tabindex="-1">${text}</h1>`;
const filePick = (slot, label, hint = '') => {
  const f = q.up[slot];
  return `<div class="sf-file${on(f)}"><label for="sf-up-${slot}">${label}<input id="sf-up-${slot}" type="file" data-up="${slot}" accept=".json,application/json,text/plain"></label>
    ${f ? `<p class="sf-chosen">${esc(f.name)}</p>` : ''}${hint ? `<small>${hint}</small>` : ''}
    ${more('paste-' + slot, 'I copied it as text instead', `<label for="sf-paste-${slot}">Paste the text of the key file<input id="sf-paste-${slot}" data-sf="paste-${slot}" data-paste="${slot}" autocomplete="off" spellcheck="false" value=""></label>`)}</div>`;
};
const KEYHOLE = '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><circle cx="12" cy="9" r="4"/><path d="M10.4 12h3.2l1.6 8H8.8z"/></svg>';
const slot = (lit, name, line, attrs) => (attrs ? `<button type="button" class="sf-slot${on(lit)}" aria-pressed="${!!lit}" ${attrs}>` : `<div class="sf-slot${on(lit)}">`) + `${KEYHOLE}<span><b>${name}</b><small>${line}</small></span>` + (attrs ? '</button>' : '</div>');

/** The lock, to try before making a safe: which keys open it, and which do not. */
function lockTry() {
  const { wallet: w, everyday: e, backup: b } = q.tried;
  const [word, line, cls] = w && e ? ['Opens', 'Both sign the same thing: this amount, to this address. The safe does exactly that.', 'yes']
    : b && (w || e) ? ['Keys replaced', `You lost ${w ? 'the everyday key file' : 'your wallet'}? These two get you back in: the safe takes a new wallet and new key files.`, 'new']
    : ['Stays shut', w ? 'A stolen wallet is not enough.' : e ? 'A stolen everyday key file is not enough.' : b ? 'A stolen backup key file is not enough.' : 'Put in a key to see what the safe does.', 'no'];
  return `<section class="sf-lock ${cls}" aria-labelledby="sf-lock-t"><h2 id="sf-lock-t">Three keys, and any two open it. Tap to try</h2>
    <div class="sf-slots">${slot(w, 'Your wallet', w ? 'in the lock' : 'not used', 'data-a="safe:try" data-k="wallet" id="sf-t1"')}${slot(e, 'Everyday key file', e ? 'in the lock' : 'not used', 'data-a="safe:try" data-k="everyday" id="sf-t2"')}${slot(b, 'Backup key file', b ? 'in the lock' : 'not used', 'data-a="safe:try" data-k="backup" id="sf-t3"')}</div>
    <div class="sf-say" role="status"><p class="sf-word">${word}</p><p>${line}</p></div></section>`;
}
/** The same lock while an instruction is being signed: each key lights up once it has signed. */
function lockSign(p) {
  const { everyday: e, wallet: w } = p.lit, both = e && w;
  return `<section class="sf-lock ${both ? 'yes' : 'no'}"><div class="sf-slots two">${slot(e, 'Everyday key file', e ? 'signed' : 'not signed yet')}${slot(w, 'Your wallet', w ? 'signed' : 'not signed yet')}</div></section>`;
}
const findForm = () => form(field('find', 'Open a safe by its address', 'placeholder="0x…" class="hex"', 'For a safe whose wallet was replaced, or one you want to look at.') + buttons(goBtn('find', 'Open safe').replace('btn primary', 'btn quiet')));

function homeView() {
  if (!S.account) return `${title('A safe that stays yours, even if your wallet is stolen')}
    <p class="lead-s">Keep OKB, tokens and Latch vaults in a safe on X Layer. It has three keys: your wallet and two key files that only you have. One stolen key cannot take the money.</p>
    ${news()}${buttons(btn('connect', 'Connect wallet to start', 'primary lg'))}${lockTry()}${findForm()}`;
  const list = q.list;
  return `${title('Quantum safe')}
    <p class="lead-s">Three keys, any two open it: your wallet, your everyday key file and your backup key file.</p>${news()}
    ${!list ? '<p class="muted" role="status">Looking for your safes…</p>' : list.length ? `<ul class="sf-list">${list.map((s) => `<li class="vault"><div><h2 class="hex">${short(s.address)}</h2><p class="muted">${s.owner == null ? 'Could not be read' : s.mine ? 'Yours' : 'Belongs to ' + short(s.owner)}</p></div>
      <p class="num sf-sum">${amount(s.okb, OKB)} OKB<br>${amount(s.usdt, { decimals: 6 })} USDT0</p><button type="button" class="btn quiet" data-a="safe:open" data-to="${s.address}" aria-label="Open safe ${short(s.address)}" ${busyNow() ? 'disabled' : ''}>Open</button></li>`).join('')}</ul>`
      : ''}
    ${buttons(btn('make', list?.length ? 'Make another safe' : 'Make a safe', list?.length ? 'quiet' : 'primary lg'))}
    ${list && !list.length ? lockTry() : ''}${findForm()}`;
}

const STEPS = ['Make the keys', 'Save both files', 'Check both files'];
function keysView() {
  const k = q.keys, last = { create: 'Create the safe', replace: 'Sign', wallet: 'Get back in', everyday: 'Get back in' }[k.why];
  const bar = `<ol class="steps">${[...STEPS, last].map((t, i) => `<li class="${i + 1 === k.step ? 'on' : i + 1 < k.step ? 'done' : ''}" ${i + 1 === k.step ? 'aria-current="step"' : ''}>${t}</li>`).join('')}</ol>`;
  const back = btn('back', 'Back', 'quiet'), own = same(S.account, q.safe?.owner);
  if (k.step === 1) {
    const [head, lead, ready] = {
      create: ['Make your two key files', 'This device makes them and never sends them anywhere. One password locks both.', true],
      replace: ['Make new key files', 'Your wallet and your everyday key file sign the change. The files you make now replace both old ones.', true],
      wallet: ['Get back in with a new wallet', S.account && !own ? `The safe will belong to the wallet connected now, <b class="hex">${short(S.account)}</b>. You need the backup key file and the everyday key file the safe has today.` : 'Connect the new wallet that should own the safe. You also need the backup key file and the everyday key file the safe has today.', S.account && !own],
      everyday: ['Get back in without the everyday key file', own ? 'Your wallet stays the owner. You need the backup key file the safe has today, and your wallet signs too.' : `Connect the wallet that owns this safe, <b class="hex">${short(q.safe?.owner)}</b>. You also need the backup key file it has today.`, own]
    }[k.why];
    return `${title(head)}${bar}<p class="lead-s">${lead}</p>${ready ? `<dl class="sf-two"><div><dt>Everyday key file</dt><dd>You use it with your wallet each time you take money out.</dd></div><div><dt>Backup key file</dt><dd>It gets you back in when your wallet or the everyday key file is lost or stolen. You need the other one too.</dd></div></dl>
    ${form(`${k.why === 'replace' ? field('owner', 'Wallet that will own the safe', 'class="hex"', 'Keep this one, or enter a wallet you are moving to.') : ''}${secret('pw1', 'Choose a password', 'At least 10 characters. Nobody can reset it, so write it down.', true)}${secret('pw2', 'Type it again', '', true)}${news()}${buttons(goBtn('makeKeys', 'Make my key files'), back)}`)}
    ${more('have', 'I already saved two new key files here', `<p class="fine">For example, when this page closed before you finished.</p>${buttons(btn('haveFiles', 'Use those files', 'quiet sm'))}`)}` : news() + buttons(btn('connect', S.account ? 'Connect another wallet' : 'Connect wallet'), back)}`;
  }
  if (k.step === 2) {
    const card = (kind, name, where) => {
      const s = k.saved[kind];
      return `<div class="sf-key${on(s)}"><h2>${name}</h2><p>${where}</p><p class="hex sf-name">${fileName(kind)}</p>
        ${buttons(`<button type="button" class="btn ${s ? 'quiet' : 'primary'}" data-a="safe:save" data-k="${kind}" id="sf-save-${kind}">${s === 'saved' ? 'Save it again' : 'Save file'}</button>`, s ? `<span class="ok" role="status">${s === 'saved' ? 'Saved' : 'Copied'}</span>` : '')}
        ${more('save-' + kind, 'No file appeared?', `<p class="fine">Some wallet apps block downloads. The file is locked with your password, so you can also keep it as text, for example in a note.</p>${buttons(copyBtn(k.files[kind].text, 'Copy as text', 'file-' + kind).replace('safe:copy"', `safe:copyFile" data-k="${kind}"`), canShare(kind) ? `<button type="button" class="btn quiet sm" data-a="safe:share" data-k="${kind}">Share file</button>` : '')}`)}</div>`;
    };
    return `${title('Save both files')}${bar}<p class="lead-s">This page forgets them when you leave. Save them now, in two different places.</p>
      <div class="sf-keys">${card('everyday', 'Everyday key file', 'Keep it ready to use, and keep a copy somewhere else, away from your wallet and the backup file.')}${card('backup', 'Backup key file', 'Keep it away from this device, your wallet and the other file, such as on a USB stick at home.')}</div>
      <p class="sf-final"><b>Losing one key is fine. Losing two is final.</b> If you lose the backup and either your wallet or the everyday file, or both of those, the money is gone for good. Nobody can bring it back, and neither can Latch. Whoever gets any two keys controls the safe, so never keep these two files together.</p>
      ${news()}${buttons(btn('saved', 'Both are saved'), back)}`;
  }
  if (k.step === 3) return `${title(k.files ? 'Check that both files work' : 'Use your saved key files')}${bar}
    <p class="lead-s">${k.files ? 'Open both from where you just saved them. If they open here, they will open when you need them.' : 'Choose the two files you saved together, and enter their password.'}</p>
    ${form(`${filePick('new-everyday', 'New everyday key file', k.files ? `Its name is ${fileName('everyday')}` : '')}${filePick('new-backup', 'New backup key file', k.files ? `Its name is ${fileName('backup')}` : '')}${secret('pw-new', 'Password')}${news()}${buttons(goBtn('prove', 'Check both files'), back)}`)}`;
  if (k.why === 'create') return `${title('Both files work. Create your safe')}${bar}
    <dl class="sf-rows"><div><dt>Belongs to</dt><dd class="hex">${esc(k.ready.owner)}</dd></div><div><dt>Address of the safe</dt><dd class="hex">${esc(k.ready.address)}</dd></div></dl>
    <p>Your wallet asks you to approve one transaction.</p>${news()}${buttons(btn('create', 'Create my safe'), back)}`;
  const r = k.ready, lostWallet = k.why === 'wallet', s = q.safe;
  return `${title(lostWallet ? 'Sign with the two keys you still have' : 'Sign with the backup and your wallet')}${bar}
    <dl class="sf-rows"><div><dt>Safe</dt><dd class="hex">${esc(q.open)}</dd></div><div><dt>${lostWallet ? 'New owner wallet' : 'Owner wallet, unchanged'}</dt><dd class="hex">${esc(r.owner)}</dd></div><div><dt>New key files</dt><dd class="hex">${r.keyHash.slice(2, 10)} and ${r.backup.slice(2, 10)}</dd></div></dl>
    ${r.args ? `${news()}<p class="fine">Both keys have signed. Any wallet can send it, if this one has no OKB for the network fee.</p>${buttons(btn('doRecover', 'Send it'), back)}`
      : form(`${r.signed ? '<p class="ok">The backup key has signed. Your wallet is next.</p>' : `${filePick('old-backup', 'Backup key file the safe has today', `Its name has ${s.backupKey.slice(2, 10)} in it.`)}${lostWallet ? filePick('old-everyday', 'Everyday key file the safe has today', `Its name has ${s.keyHash.slice(2, 10)} in it.`) : ''}${secret('pw-old', lostWallet ? 'Password of those files' : 'Password of that file')}`}
      ${lostWallet ? '' : code(r.digest)}${news()}${buttons(goBtn('doRecover', 'Get back in'), back)}`)}`;
}

/** The digest as the wallet will show it. */
const code = (digest) => `<div class="sf-code"><p>Your wallet then shows this code. Check that it is the same before you approve.</p><code>${digest}</code></div>`;
function planView() {
  const p = q.plan, till = new Date(Number(p.deadline) * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return `${title(p.title)}<p class="lead-s">This is exactly what you sign. The safe does this and nothing else.</p>
    <dl class="sf-rows">${p.rows.map(([a, b]) => `<div><dt>${a}</dt><dd class="${/^0x[0-9a-f]{40}$/i.test(b) ? 'hex' : ''}">${esc(b)}</dd></div>`).join('')}<div><dt>Can be used until</dt><dd>${till}, once</dd></div></dl>
    ${p.more.note ? `<p class="note">${p.more.note}</p>` : ''}${lockSign(p)}
    ${p.args ? `${news()}<p class="fine">Both keys have signed. If the owner wallet has no OKB for the network fee, connect any other wallet and send it from there.</p>${buttons(btn('sign', 'Send it'), btn('back', 'Cancel', 'quiet'))}`
      : form(`${filePick('everyday', 'Your everyday key file')}${secret('pw-everyday', 'Password of the key file')}
        ${code(p.digest)}${news()}${buttons(goBtn('sign', 'Sign with both keys'), btn('back', 'Back', 'quiet'))}`)}`;
}

const TABS = [['in', 'Put money in'], ['out', 'Take money out'], ['vaults', 'Vaults'], ['keys', 'Keys']];
function safeView() {
  const s = q.safe; if (!s) return `${title('Safe ' + short(q.open))}${news()}<p class="muted" role="status">Reading the safe…</p>${buttons(btn('home', 'All safes', 'quiet'))}`;
  const own = mine(), [state, tone] = own ? (s.trusted ? ['Yours', 'live'] : ['Not checked', 'paused']) : [S.account ? 'Another wallet’s' : 'View only', 'wait'], shown = coins().filter((c, i) => i < 3 || c.added || s.bal[c.id] > 0n);
  return `<p><button type="button" class="linkbtn" data-a="safe:home">All safes</button></p>
    <div class="row between sf-top">${title('Safe ' + short(s.address))}<span class="status ${tone}">${state}</span></div>${good()}
    <dl class="sf-bal">${shown.map((c) => `<div><dt>${esc(c.symbol)}${c.added ? ' ' + link(c.address) : ''}</dt><dd class="num">${amount(s.bal[c.id], c)}</dd></div>`).join('')}</dl>
    <div class="seg sf-tabs" role="group" aria-label="What to do">${TABS.map(([k, t]) => `<button type="button" class="${q.tab === k ? 'on' : ''}" aria-pressed="${q.tab === k}" data-a="safe:tab" data-k="${k}" id="sf-tab-${k}">${t}</button>`).join('')}</div>
    ${{ in: tabIn, out: tabOut, vaults: tabVaults, keys: tabKeys }[q.tab](s, own)}`;
}
/** Shown instead of a form that needs the owner wallet. */
const needOwner = (s) => (S.account
  ? `<p class="note">This safe belongs to the wallet <b class="hex">${short(s.owner)}</b>, and you are connected with <b class="hex">${short(S.account)}</b>. Connect the owner wallet to do this. If it is lost or stolen, your two key files get you back in.</p>${buttons(btn('connect', 'Connect another wallet'), btn('tab', 'Get back in', 'quiet', 'data-k="keys"'))}`
  : `<p>Connect the wallet that owns this safe, <b class="hex">${short(s.owner)}</b>.</p>${buttons(btn('connect', 'Connect wallet'), btn('tab', 'Get back in', 'quiet', 'data-k="keys"'))}`);
/** Shown where money or vaults would go in, until this safe's keys are known to be this person's. */
const checkForm = () => `<div class="note"><p><b>Do not send money here yet.</b> Anyone can make a safe with your wallet’s address on it and keep its keys. Whoever made this one may hold them. Open both of its key files to show that they are yours.</p></div>
  ${form(`${filePick('everyday', 'Everyday key file')}${filePick('check-backup', 'Backup key file')}${secret('pw-check', 'Password of those files')}${trouble()}${buttons(goBtn('check', 'Check both files'))}`)}`;
const coinPick = (label) => select('coin', label, coins().map((c) => [c.id, c.symbol + (c.added ? ` (${short(c.address)})` : '')]), 'data-live="1"');
const holds = (who, map) => { const c = coinOf(q.f.coin), v = map?.[c.id]; return v == null ? '' : `${who} holds ${amount(v, c)} ${esc(c.symbol)}.`; };
const addToken = () => more('token', 'Use another token', form(field('token', 'Address of the token on X Layer', 'class="hex" placeholder="0x…"') + buttons(goBtn('addToken', 'Add this token').replace('btn primary', 'btn quiet'))));

function tabIn(s) {
  if (!s.trusted) return `<section class="sf-panel"><h2>Is this safe yours?</h2>${checkForm()}</section>`;
  return `<section class="sf-panel"><h2>Put money in</h2>
    ${S.account ? form(`<div class="sf-pair">${coinPick('Coin')}${number('amount', 'Amount', holds('Your wallet', s.held))}</div>${trouble()}${buttons(goBtn('deposit', 'Put it in the safe'))}`) : `<p>Connect a wallet to send money from this page.</p>${buttons(btn('connect', 'Connect wallet'))}`}
    <h3 class="sub">Or send it from any wallet app</h3><p>Send to the safe’s own address, on the X Layer network only.</p>
    <div class="addrbox"><span class="hex">${esc(s.address)}</span>${copyBtn(s.address)}</div>${addToken()}</section>`;
}
function tabOut(s, own) {
  return `<section class="sf-panel"><h2>Take money out</h2>${!own ? needOwner(s) : form(`<div class="sf-pair">${coinPick('Coin')}${number('amount', 'Amount', holds('The safe', s.bal) + ` <button type="button" class="linkbtn" data-a="safe:all" data-from="safe">Use all</button>`)}</div>
    ${field('to', 'Send to', 'class="hex" placeholder="0x…"', `An address on X Layer. <button type="button" class="linkbtn" data-a="safe:toMe">Use my connected wallet</button>`)}
    ${trouble()}${buttons(goBtn('takeOut', 'Check and sign'))}`)}${own ? addToken() : ''}</section>`;
}
function tabKeys(s, own) {
  const card = (head, text, button) => `<div class="sf-key"><h3>${head}</h3><p>${text}</p>${buttons(button)}</div>`;
  return `<section class="sf-panel"><h2>Get back in, or change the keys</h2><p>The safe has three keys and any two control it. Lose one, and the other two replace it. Lose two, and the money is gone for good.</p>${trouble()}
    ${card('My wallet was lost or stolen', 'You need the backup key file and the everyday key file, and a new wallet.', btn('lost', 'Use a new wallet', 'quiet', 'data-k="wallet"'))}
    ${card('I lost my everyday key file', 'You need the backup key file and your wallet.', btn('lost', 'Replace the everyday key', 'quiet', 'data-k="everyday"'))}
    ${card('I lost my backup key file, or want new keys', 'You need your wallet and the everyday key file. You can also move the safe to another wallet this way.', own ? btn('replace', 'Make new key files', 'quiet') : `<span class="fine sf-flat">Connect the owner wallet, ${short(s.owner)}, first.</span>`)}
    <dl class="sf-rows"><div><dt>Owner wallet</dt><dd class="hex">${esc(s.owner)}</dd></div><div><dt>Everyday key</dt><dd class="hex">${s.keyHash.slice(2, 10)}</dd></div><div><dt>Backup key</dt><dd class="hex">${s.backupKey.slice(2, 10)}</dd></div></dl>
    <p class="fine">The last two match the letters and numbers in the names of your key files.</p></section>`;
}
function tabVaults(s, own) {
  const list = q.vaults, inside = list?.filter((v) => v.in) || [], outside = list?.filter((v) => !v.in) || [];
  const name = (v) => `${v.dir === 0 ? 'Buys' : 'Sells'} ${v.pair.base.name} ${v.dir === 0 ? 'with' : 'for'} ${v.pair.quote.symbol}`;
  const does = (n, text, v, kind = 'quiet sm') => btn(n, text, kind, `data-v="${v.v}"`);
  return `<section class="sf-panel"><h2>Latch vaults in this safe</h2><p>A vault trades by itself inside the limits you set. When the safe owns it, a stolen wallet cannot empty it.</p>${q.vform || (own && !s.trusted) ? '' : trouble()}
    ${!list ? '<p class="muted" role="status">Looking for vaults…</p>' : inside.length ? inside.map((v) => `<div class="sf-key"><div class="row between"><h3>${name(v)}</h3><span class="status ${v.paused ? 'paused' : 'live'}">${v.paused ? 'Paused' : 'On'}</span></div>
      <p>${link(v.v)} holds ${amount(v.inn, v.tin)} ${v.tin.symbol}${v.out > 0n ? ` and ${amount(v.out, v.tout)} ${v.tout.symbol}` : ''}. Strategy: ${MODES[v.dir][v.mode].name}. Trades so far: ${v.trades}.</p>
      <p>${same(v.savings, s.address) ? 'What it buys goes into this safe.' : `What it buys goes to ${link(v.savings)}, not into this safe.`}</p>
      ${own ? `<div class="actions">${s.trusted ? does('vadd', 'Add money', v) : ''}${does('vtake', 'Take money back', v)}${does('vpause', v.paused ? 'Start again' : 'Pause', v)}</div>` : ''}
      ${own && q.vform === 'add' && q.f.vadd === v.v ? form(`${number('vamount', `Amount (${v.tin.symbol})`, `The safe holds ${amount(s.bal?.[v.tin.address.toLowerCase()] ?? 0n, v.tin)} ${v.tin.symbol}${same(v.tin.address, C.wokb) ? ` and ${amount(s.bal?.okb ?? 0n, OKB)} OKB, which is wrapped for you` : ''}.`)}${trouble()}${buttons(goBtn('addToVault', 'Check and sign'))}`) : ''}</div>`).join('') : '<p class="muted">None yet.</p>'}
    ${!own ? needOwner(s) : !s.trusted ? checkForm() : `${q.vform === 'new' ? newVaultForm() : buttons(btn('vform', 'Open a new vault', 'primary', 'data-k="new"'))}
    ${outside.length ? `<h3 class="sub">Move one of your vaults in</h3><p>A vault’s savings address can never be changed. What a moved vault buys still goes to its old savings wallet. To keep purchases in the safe, open a new vault here instead.</p>
      ${outside.map((v) => `<div class="sf-key"><h3>${name(v)}</h3><p>${link(v.v)} holds ${amount(v.inn, v.tin)} ${v.tin.symbol}. What it buys goes to ${link(v.savings)}.</p>${buttons(v.coming ? does('vaccept', 'Accept into the safe', v, 'primary sm') : does('vmove', 'Move into the safe', v))}</div>`).join('')}` : ''}`}</section>`;
}
function newVaultForm() {
  const f = q.f, p = pairOf(f.vpair), dir = f.vdir, t = tokenIn(dir, p);
  return `<h3 class="sub" id="sf-newv">Open a new vault</h3>${form(`<div class="seg" role="group" aria-label="Goal">${[[0, 'Buy on dips'], [1, 'Take profit on rises']].map(([d, x]) => `<button type="button" class="${d === dir ? 'on' : ''}" aria-pressed="${d === dir}" data-a="safe:vdir" data-k="${d}">${x}</button>`).join('')}</div>
    <div class="sf-pair">${PAIRS.length > 1 ? select('vpair', 'Pair', PAIRS.map((x) => [x.id, pairName(x)])) : ''}${select('vmode', 'Strategy', MODES[dir].map((m, i) => [i, m.name]), 'data-live="1"')}</div><p class="fine sf-tight">${esc(p.base.name === 'OKB' ? MODES[dir][f.vmode].line : MODES[dir][f.vmode].line.replace(/\bOKB\b/g, p.base.name))}</p>
    <div class="sf-pair">${number('vbase', `Amount per trade (${t.symbol})`)}${select('vspacing', 'How often, at most', [['3600', 'Every hour'], ['86400', 'Every day'], ['604800', 'Every week']])}</div>
    <div class="sf-pair">${number('vref', 'Reference price', dir === 0 ? 'Dips are measured from here.' : 'Rises are measured from here.')}${number('vlimit', dir === 0 ? 'Never pay more than' : 'Never sell under')}</div>
    <p>The vault’s owner and its savings address are both this safe, so what it buys stays locked too.</p>
    ${trouble()}${buttons(goBtn('newVault', 'Check and sign'), btn('vform', 'Cancel', 'quiet', 'data-k="new"'))}`)}`;
}

export function view() {
  if (!C.quantumFactory) return '';
  keepPlace();
  if (S.page === 'safe' && !q.work && (q.acct !== S.account || Date.now() - q.at > 45_000)) { q.at = Date.now(); queueMicrotask(load); }
  return `<div class="wrap block sf" id="sf">${q.plan ? planView() : q.keys ? keysView() : q.open ? safeView() : homeView()}</div>`;
}

const CSS = `
.sf{max-width:820px}.sf h1{scroll-margin-top:92px;outline:0;overflow-wrap:anywhere}.sf p{overflow-wrap:anywhere}
.sf>.cta-row,.sf .form .cta-row{margin:4px 0 0}.sf>.cta-row{margin:22px 0}.sf .cta-row{align-items:center}
.sf .form{margin:20px 0;gap:18px}.sf .form label small,.sf small{font-weight:400;color:var(--muted);font-size:.86rem;line-height:1.45}
.sf label.form,.sf .form label{align-content:start}.sf input.hex{font-size:.92rem}.sf input,.sf select{min-height:46px}
.sf .btn{min-height:44px}.sf .linkbtn{min-height:28px}
.sf-pair{display:grid;grid-template-columns:1fr 1fr;gap:18px}.sf-tight{margin-top:-8px}.sf-flat{margin:0}
.sf b.hex,.sf h2.hex{font-weight:500}.sf .err,.sf-work{scroll-margin:100px 0}.sf-panel>p+p{margin-top:10px}
.sf-lock{margin:30px 0;padding:22px;border:1px solid var(--gold);border-radius:var(--r-m);background:rgba(10,20,17,.62);box-shadow:inset 0 0 0 4px rgba(10,20,17,.6),inset 0 0 0 5px rgba(227,176,75,.3)}
.sf-lock h2{font-size:1rem;font-weight:500;letter-spacing:0;margin-bottom:14px}
.sf-slots{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}.sf-slots.two{grid-template-columns:1fr 1fr}
.sf-slot{display:flex;align-items:center;gap:12px;min-height:64px;padding:10px 14px;text-align:left;border:1px solid var(--line-2);border-radius:var(--r-s);background:#0a1411;transition:border-color .18s,background-color .18s}
.sf-slot svg{flex:none;fill:var(--line-2);transition:fill .18s}.sf-slot span{display:grid;line-height:1.3}.sf-slot b{font-weight:600;font-size:.95rem}
.sf-slot.on{border-color:var(--gold);background:#1b2416}.sf-slot.on svg{fill:var(--gold-hi)}button.sf-slot:hover{border-color:var(--gold)}
.sf-say{margin-top:18px;min-height:6.4em}.sf-word{font-size:1.9rem;font-weight:700;letter-spacing:-.02em;line-height:1.2;margin-bottom:4px;color:var(--deny)}
.sf-lock.yes .sf-word{color:var(--pass)}.sf-lock.new .sf-word{color:var(--gold-hi)}
.sf-list{list-style:none;display:grid;gap:12px;margin:18px 0}.sf-list .vault{display:flex;align-items:center;gap:20px;margin:0;padding:18px 20px}.sf-list .vault>div{flex:1}.sf-list h2{font-size:1.1rem}.sf-sum{text-align:right}
.sf-two{display:grid;grid-template-columns:1fr 1fr;gap:18px 28px;margin:6px 0 4px}.sf-two dt{font-weight:600}.sf-two dd{color:#c9d8d1;font-size:.95rem;margin-top:4px}
.sf-keys{display:grid;grid-template-columns:1fr 1fr;gap:14px}.sf-key{padding:18px;border:1px solid var(--line-2);border-radius:var(--r-m);background:rgba(10,20,17,.5);display:flex;flex-direction:column;gap:8px}
.sf-key h2,.sf-key h3{font-size:1.08rem;font-weight:600;letter-spacing:0}.sf-key p{color:#c9d8d1;font-size:.95rem}.sf-key.on{border-color:rgba(121,224,190,.55)}.sf-key>.cta-row{margin-top:auto;padding-top:6px}.sf-key .actions{margin-top:4px}.sf-key details{margin-top:6px}.sf-key+.sf-key{margin-top:0}
.sf-panel .sf-key{margin:14px 0}.sf-panel .choices .sf-key{margin:0}.sf-name{font-size:.82rem;color:var(--muted)!important}
.sf-final{margin:20px 0;padding:16px 18px;border:1px solid rgba(255,138,112,.6);border-radius:var(--r-m);background:rgba(255,138,112,.09);max-width:none}
.sf-file{display:grid;gap:6px}.sf-file input[type=file]{padding:8px;min-height:52px}.sf-file input[type=file]::file-selector-button{font:600 .9rem var(--sans);color:var(--paper);background:var(--mask-2);border:1px solid var(--line-2);border-radius:var(--r-s);padding:8px 14px;margin-right:12px;cursor:pointer}
.sf-file details{margin-top:2px;padding-top:0;border:0}.sf-file details label{margin-top:10px}.sf-file.on input[type=file]{color:transparent}.sf-chosen{color:var(--pass);font-size:.92rem}
.sf-rows{margin:18px 0;border-top:1px solid var(--line-2)}.sf-rows>div{display:grid;grid-template-columns:190px minmax(0,1fr);gap:4px 18px;padding:11px 0;border-bottom:1px solid var(--line-2)}.sf-rows dt{color:var(--muted)}.sf-rows dd{overflow-wrap:anywhere;font-weight:500}
.sf-code p{font-size:.92rem;margin-bottom:6px}.sf-code code{display:block;padding:12px 14px;border-radius:var(--r-s);background:#0a1411;border:1px solid var(--line-2);font:.86rem/1.6 var(--mono);color:var(--gold-hi);overflow-wrap:anywhere}
.sf-top{margin-top:8px;align-items:center}.sf-top h1{margin:0}.sf-top .status{flex:none}
.sf-bal{display:grid;grid-template-columns:repeat(auto-fit,minmax(92px,1fr));gap:14px 20px;margin:18px 0 22px;padding:16px 0;border-top:1px solid var(--line-2);border-bottom:1px solid var(--line-2)}.sf-bal dt{color:var(--muted);font-size:.9rem}.sf-bal dd{font-size:1.5rem;font-weight:500;overflow-wrap:anywhere}
.sf-tabs button{min-height:44px}.sf-panel{padding-top:24px}.sf-panel>h2{margin-bottom:10px}.sf-panel>p{color:#c9d8d1}
.sf-work{margin:14px 0;color:var(--gold-hi);display:flex;gap:12px;align-items:center}.sf-work::before{content:"";flex:none;width:16px;height:16px;border-radius:50%;border:2px solid var(--line-2);border-top-color:var(--gold-hi);animation:sf-turn .9s linear infinite}@keyframes sf-turn{to{transform:rotate(1turn)}}
.sf-ok{margin:14px 0;padding:12px 16px;border:1px solid rgba(121,224,190,.5);border-radius:var(--r-m);background:rgba(121,224,190,.08);max-width:none}
.sf .note{margin:14px 0;max-width:none}.sf .err{max-width:none}
@media (max-width:680px){.sf-pair,.sf-two,.sf-keys,.sf-slots{grid-template-columns:1fr}.sf-lock{padding:18px 16px}.sf-rows>div{grid-template-columns:1fr}.sf-tabs button{flex:1 1 45%}.sf-list .vault{flex-wrap:wrap;gap:10px 16px}.sf-list .btn{flex-basis:100%}.sf>.cta-row .btn.lg{width:100%}.sf-top{flex-wrap:wrap}.sf-top h1{font-size:1.65rem;white-space:nowrap}.sf-bal dd{font-size:1.25rem}.sf-say{min-height:8em}}
@media (max-width:360px){.sf-slots.two{grid-template-columns:1fr}}
@media (prefers-reduced-motion:reduce){.sf-work::before{animation:none}.sf-slot,.sf-slot svg{transition:none}}`;
if (C.quantumFactory) { const el = document.createElement('style'); el.textContent = CSS; document.head.append(el); }
