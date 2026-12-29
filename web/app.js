// Latch web app: Home, Create, My vaults, Chip, Activity, Safety (hash routes, one file, no server).
// Bundled into public/index.html by scripts/build-web.mjs (esbuild).
import { parseUnits, formatUnits, getAddress, isAddress } from 'viem';
import {
  C, U6, E18, MAX, ZERO, pub, FACTORY1, VAULT1, FACTORY2, VAULT2, ERC20, WOKB_ABI, POOL, PROC, S, hooks,
  connect, disconnect, restoreSession, choose, closePicker, cancelWc, browserWallets, hasWalletConnect, isMobile,
  send, addFunds, declined, plain, tradesOf, chipInputs, okxAppLink, okxWalletLink, openWalletLink,
  esc, usd, okb, coin, digits, short, link, when, spacingText, MAIN, PAIRS, pairOf, pairName, tokenIn
} from './core.js';
import { evalChip, pack, MODES, DEPTHS, depthWord, VOLS, SAFETY, curve, depthOf, GATE_COUNT, SAFE } from './strategy.js';
import { storyNode, waysNode } from './story.js';
import { startTelegram, inTelegram } from './tg.js';

const HAS2 = !!C.factory2;
const CID2 = C.circuit2Id ?? 2;
Object.assign(S, {
  net: null, v1: [], v2: [], v2old: [], hist: {}, feed: null, loading: false, refreshing: false, feedBusy: false,
  c: null, dialog: null, mins: { buy: U6, sell: 10n ** 16n },
  x: { depth: 3, vol: 0, mode: 2, dir: 0, safety: SAFE, live: null }, // chip explorer input
  t: { dir: 0, mode: 2, base: '2', ref: '', limit: '', mkt: null, live: null }, // Try it (no wallet)
  inputs: {}, // chip inputs of recorded trades whose working was opened, by transaction
  pairs: {}, pairNet: null, // the pairs besides USDT0/OKB: price, minimums and vaults, by pair id
  proofOf: null, proofLive: null // the trade whose chip working is open, and what the live processor answered for it
});

/* ================================================================ data */

const retry = async (fn, n = 3) => { for (let i = 0; ; i++) { try { return await fn(); } catch (e) { if (i >= n - 1) throw e; await new Promise((r) => setTimeout(r, 700 * (i + 1))); } } };
async function readMarket() {
  try {
    const [s0, t0] = await Promise.all([
      retry(() => pub.readContract({ address: C.pool, abi: POOL, functionName: 'slot0' })),
      retry(() => pub.readContract({ address: C.pool, abi: POOL, functionName: 'token0' }))
    ]);
    const raw = Math.pow(1.0001, Number(s0[1]));
    S.price = t0.toLowerCase() === C.usdt.toLowerCase() ? 1e12 / raw : raw * 1e12;
  } catch {
    // Fall back to the 30-minute average a vault reports (same pool), so the price never stays blank.
    try {
      const first = HAS2 ? (await pub.readContract({ address: C.factory2, abi: FACTORY2, functionName: 'vaultsPage', args: [0n, 1n] }))[0] : null;
      S.price = first ? Number(await pub.readContract({ address: first, abi: VAULT2, functionName: 'twapPrice' })) / 1e6 : (S.price ?? null);
    } catch { /* keep the last value */ }
  }
  if (HAS2 && !S.treasury) {
    try {
      const [t, k, mb, ms] = await Promise.all(['treasury', 'hostedKeeper', 'minBuy', 'minSell'].map((f) => pub.readContract({ address: C.factory2, abi: FACTORY2, functionName: f })));
      S.treasury = t; S.hostedKeeper = k; S.mins = { buy: mb, sell: ms };
    } catch { /* later */ }
  }
  await Promise.all(PAIRS.slice(1).map(readPairMarket));
}
const priceOf = (p) => (p === MAIN ? S.price : S.pairs[p.id]?.price ?? null);
const minsOf = (p) => (p === MAIN ? S.mins : { buy: BigInt(p.minBuy), sell: BigInt(p.minSell) });
const treasuryOf = (p) => (p === MAIN ? S.treasury : S.pairs[p.id]?.treasury);
const hostedOf = (p) => (p === MAIN ? S.hostedKeeper : S.pairs[p.id]?.hostedKeeper);
async function readPairMarket(p) {
  const info = (S.pairs[p.id] ??= {});
  try {
    const [, tick] = await retry(() => pub.readContract({ address: p.pool, abi: POOL, functionName: 'slot0' }));
    const raw = Math.pow(1.0001, Number(tick)), scale = 10 ** (p.base.decimals - p.quote.decimals);
    info.price = BigInt(p.quote.address) < BigInt(p.base.address) ? scale / raw : raw * scale;
  } catch { /* keep the last value */ }
  if (!info.treasury) {
    try {
      [info.treasury, info.hostedKeeper] = await Promise.all(['treasury', 'hostedKeeper'].map((f) => pub.readContract({ address: p.factory, abi: FACTORY2, functionName: f })));
    } catch { /* later */ }
  }
}

/** Live market exactly as a vault sees it: Uniswap's 30-minute average and how far the live price is from it. */
async function readLive() {
  const [s0, t0, obs] = await Promise.all([
    retry(() => pub.readContract({ address: C.pool, abi: POOL, functionName: 'slot0' })),
    retry(() => pub.readContract({ address: C.pool, abi: POOL, functionName: 'token0' })),
    retry(() => pub.readContract({ address: C.pool, abi: POOL, functionName: 'observe', args: [[1800, 0]] }))
  ]);
  const d = obs[0][1] - obs[0][0];
  let avgTick = Number(d / 1800n); if (d < 0n && d % 1800n !== 0n) avgTick--;
  const usdtIs0 = t0.toLowerCase() === C.usdt.toLowerCase();
  const px = (tick) => { const raw = Math.pow(1.0001, tick); return usdtIs0 ? 1e12 / raw : raw * 1e12; };
  const spot = Number(s0[1]);
  return { avg: px(avgTick), spot: px(spot), gap: Math.abs(spot - avgTick), at: Date.now() };
}

/** Network totals across every vault, v1 and v2 (read from chain). */
async function readNetwork() {
  let l3 = [];
  try {
    const [l1, l2] = await Promise.all([
      pub.readContract({ address: C.factory, abi: FACTORY1, functionName: 'vaultsPage', args: [0n, 300n] }).catch(() => []),
      HAS2 ? pub.readContract({ address: C.factory2, abi: FACTORY2, functionName: 'vaultsPage', args: [0n, 300n] }).catch(() => []) : [],
      C.factory2Old ? pub.readContract({ address: C.factory2Old, abi: FACTORY2, functionName: 'vaultsPage', args: [0n, 300n] }).catch(() => []) : []
    ]).then(([a, b, c]) => { l3 = c; return [a, b]; });
    const r1 = await Promise.all(l1.map((v) => Promise.all(['totalBought', 'volumeSwept', 'buys', 'lastBuyAt']
      .map((f) => pub.readContract({ address: v, abi: VAULT1, functionName: f }))).catch(() => [0n, 0n, 0n, 0n])));
    const r2 = await Promise.all(l2.map((v) => Promise.all(['direction', 'totalOut', 'volumeIn', 'trades', 'lastTradeAt']
      .map((f) => pub.readContract({ address: v, abi: VAULT2, functionName: f }))).catch(() => [0, 0n, 0n, 0n, 0n])));
    // Classic vaults (circuit #1) are retired: totals count only today's vaults; the classic history is shown as one line.
    const n = { okb: 0n, usdtIn: 0n, profit: 0n, okbSold: 0n, trades: 0n, vaults: l2.length, buyVaults: 0, sellVaults: 0, classic: { trades: 0n, okb: 0n, usdtIn: 0n } };
    r1.forEach(([o, i, b]) => { n.classic.okb += o; n.classic.usdtIn += i; n.classic.trades += b; });
    // the earlier v2 version is retired too: its trades (if any) join the same "not counted above" line
    const r3 = await Promise.all(l3.map((v) => Promise.all(['direction', 'totalOut', 'volumeIn', 'trades']
      .map((f) => pub.readContract({ address: v, abi: VAULT2, functionName: f }))).catch(() => [0, 0n, 0n, 0n])));
    r3.forEach(([d, out, inn, t]) => { if (Number(d) === 0) { n.classic.okb += out; n.classic.usdtIn += inn; } n.classic.trades += t; n.classic.old2 = (n.classic.old2 || 0n) + t; });
    r2.forEach(([d, out, inn, t]) => {
      if (Number(d) === 0) { n.okb += out; n.usdtIn += inn; n.buyVaults++; } else { n.profit += out; n.okbSold += inn; n.sellVaults++; }
      n.trades += t;
    });
    S.net = n;
    S.netVaults = l2.map((v, i) => ({ vault: v, version: 2, last: r2[i][4] }));
  } catch { /* keep the last values */ }
}
/** Vaults and trades of the other pairs. */
async function readPairNetwork() {
  if (PAIRS.length === 1) return;
  const lists = await Promise.all(PAIRS.slice(1).map(async (pair) => {
    try {
      const vaults = await pub.readContract({ address: pair.factory, abi: FACTORY2, functionName: 'vaultsPage', args: [0n, 300n] });
      return await Promise.all(vaults.map(async (vault) => {
        const [trades, last] = await Promise.all(['trades', 'lastTradeAt'].map((f) => pub.readContract({ address: vault, abi: VAULT2, functionName: f })));
        return { vault, version: 2, pair, trades, last };
      }));
    } catch { return (S.pairNet || []).filter((x) => x.pair === pair); } // keep the last values
  }));
  S.pairNet = lists.flat();
}

async function readV1(v) {
  const r = (fn) => pub.readContract({ address: v, abi: VAULT1, functionName: fn });
  const [st, maxPrice, minInterval, lastBuyAt, spent, bought, buys] = await Promise.all([r('status'), r('maxPrice'), r('minInterval'), r('lastBuyAt'), r('volumeSwept'), r('totalBought'), r('buys')]);
  return { address: v, version: 1, paused: st[2], balance: st[3], perTxCap: st[4], dailyCap: st[5], keeper: st[7], savings: st[8], maxPrice, minInterval, lastBuyAt, spent, bought, buys };
}

async function readV2(v, pair = MAIN) {
  const F = ['keeper', 'savings', 'paused', 'direction', 'mode', 'tokenIn', 'tokenOut', 'baseAmount', 'perTxCap', 'dailyCap', 'refPrice', 'limitPrice',
    'minInterval', 'minAmount', 'lastTradeAt', 'nextTradeAt', 'spentTodayNow', 'volumeIn', 'totalOut', 'trades', 'feeBpsNow', 'twapPrice'];
  const vals = await Promise.all(F.map((f) => pub.readContract({ address: v, abi: VAULT2, functionName: f }).catch(() => null)));
  const d = { address: v, version: 2, pair };
  F.forEach((f, i) => { d[f] = vals[i]; });
  d.dir = Number(d.direction); d.mode = Number(d.mode);
  const [bal, stuck] = await Promise.all([d.tokenIn, d.tokenOut].map((t) => pub.readContract({ address: t, abi: ERC20, functionName: 'balanceOf', args: [v] }).catch(() => 0n)));
  d.balance = bal; d.stuck = stuck;
  try {
    const [inputs, k, amount, fee, minOut, avg] = await pub.readContract({ address: v, abi: VAULT2, functionName: 'preview', args: [d.keeper] });
    Object.assign(d, { inputs: Number(inputs), k: Number(k), amount, fee, minOut, avg });
    if (amount === 0n) {
      const [allow, kk] = await pub.readContract({ address: v, abi: VAULT2, functionName: 'chip', args: [(Number(inputs) & 0xff80) | SAFE] });
      d.strategyNo = !allow || Number(kk) === 0;
      d.kIfSafe = Number(kk);
    }
  } catch (e) { d.previewError = plain(e); }
  return d;
}

async function readMine() {
  if (!S.account) { S.v1 = []; S.v2 = []; S.v2old = []; return; }
  try {
    const owned = async (factory, fabi, vabi) => {
      const list = await pub.readContract({ address: factory, abi: fabi, functionName: 'vaultsOf', args: [S.account] });
      const owners = await Promise.all(list.map((v) => pub.readContract({ address: v, abi: vabi, functionName: 'owner' })));
      return list.filter((_, i) => owners[i].toLowerCase() === S.account.toLowerCase());
    };
    const [o1, o2, o3] = await Promise.all([owned(C.factory, FACTORY1, VAULT1).catch(() => []), HAS2 ? owned(C.factory2, FACTORY2, VAULT2) : [],
      C.factory2Old ? owned(C.factory2Old, FACTORY2, VAULT2).catch(() => []) : []]);
    // vaults of the previous vault version (before the chip decided on the real facts) are retired: Withdraw only
    let mine;
    [S.v1, S.v2, S.v2old, mine] = await Promise.all([Promise.all(o1.map(readV1)), Promise.all(o2.map((v) => readV2(v))),
      Promise.all(o3.map(async (v) => Object.assign(await readV2(v), { retired: true }))), PAIRS.length > 1 ? readMyPairs(owned) : null]);
    if (mine) S.v2 = [...S.v2, ...mine.vaults]; // the other pairs' vaults, after the USDT0/OKB ones
    S.wallet = await Promise.all([C.usdt, C.wokb].map((t) => pub.readContract({ address: t, abi: ERC20, functionName: 'balanceOf', args: [S.account] }).catch(() => null)))
      .then(([u, w]) => ({ usdt: u, wokb: w }));
    if (mine) S.wallet.tokens = mine.tokens;
    S.wallet.okb = await pub.getBalance({ address: S.account }).catch(() => null);
  } catch (e) { S.error = 'Could not read your vaults: ' + plain(e); }
}

/** Your vaults and token balances on the other pairs. A pair that cannot be read keeps this wallet's last known vaults. */
async function readMyPairs(owned) {
  const others = PAIRS.slice(1), account = S.account, before = S.pairsMine?.account === account ? S.pairsMine.vaults : [];
  const tokens = [...new Map(others.flatMap((p) => [p.base, p.quote]).map((t) => [t.address.toLowerCase(), t])).keys()];
  const [lists, held] = await Promise.all([
    Promise.all(others.map(async (p) => {
      try { return await Promise.all((await owned(p.factory, FACTORY2, VAULT2)).map((v) => readV2(v, p))); }
      catch { S.error = `Could not read your ${pairName(p)} vaults. Refresh to try again.`; return before.filter((d) => d.pair === p); }
    })),
    Promise.all(tokens.map((t) => pub.readContract({ address: t, abi: ERC20, functionName: 'balanceOf', args: [S.account] }).catch(() => null)))
  ]);
  S.pairsMine = { account, vaults: lists.flat() };
  return { vaults: S.pairsMine.vaults, tokens: Object.fromEntries(tokens.map((t, i) => [t, held[i]])) };
}
/** What the connected wallet holds of the token a vault takes in (null while unknown). */
const heldFor = (dir, p) => (p === MAIN ? (dir === 0 ? S.wallet?.usdt : S.wallet?.wokb) : S.wallet?.tokens?.[tokenIn(dir, p).address.toLowerCase()]);

/** Recent trades: yours (My vaults) and the whole network (Activity, Home). Loaded after the numbers. */
/** Full trade history, recorded by the Latch agent (the public RPC only lets a page search ~100 blocks
 *  at a time, so a page alone can find just each vault's latest trade). Every row has its tx hash,
 *  so anyone can check it on OKLink. Not used by the on-chain copy (no off-chain calls there). */
async function indexedTrades(url = C.keeperUrl) {
  if (!url) return null;
  try {
    const r = await fetch(url + '/trades', { cache: 'no-store' });
    if (!r.ok) return null;
    const j = await r.json();
    return (j.trades || []).map((t) => ({ vault: t.vault, version: t.version, hash: t.hash, block: BigInt(t.block), dir: t.dir,
      inn: BigInt(t.inn), out: BigInt(t.out), fee: BigInt(t.fee), price: BigInt(t.price), k: t.k, inputs: S.inputs[t.hash] }));
  } catch { return null; }
}
const mergeTrades = (...lists) => {
  const seen = new Set(), out = [];
  for (const t of lists.flat()) { const id = t.hash + ':' + t.vault.toLowerCase(); if (!seen.has(id)) { seen.add(id); out.push(t); } }
  return out.sort((a, b) => (b.block > a.block ? 1 : b.block < a.block ? -1 : 0));
};
async function loadTrades() {
  if (S.feedBusy) return;
  S.feedBusy = true;
  try {
    const [head, main, others] = await Promise.all([pub.getBlock(), indexedTrades(), PAIRS.length > 1 ? indexedTrades(C.pairsUrl) : null]);
    const pairByVault = new Map([...(S.pairNet || []).map((x) => [x.vault.toLowerCase(), x.pair]), ...S.v2.map((d) => [d.address.toLowerCase(), d.pair])]);
    const known = (others || []).map((t) => ({ ...t, pair: pairByVault.get(t.vault.toLowerCase()) })).filter((t) => t.pair);
    const idx = known.length ? [...(main || []), ...known] : main;
    const tagged = async (trades, pair) => (await trades).map((t) => ({ ...t, pair }));
    const of = (v) => (idx || []).filter((t) => t.vault.toLowerCase() === v.toLowerCase());
    for (const d of [...S.v2, ...S.v2old, ...S.v1]) {
      const last = d.version === 2 ? d.lastTradeAt : d.lastBuyAt;
      try { S.hist[d.address] = mergeTrades(of(d.address), await tagged(tradesOf(d.address, d.version, last, head), d.pair)).slice(0, 50); }
      catch { S.hist[d.address] = idx ? mergeTrades(of(d.address)).slice(0, 50) : S.hist[d.address] === undefined ? null : S.hist[d.address]; }
      renderBg();
    }
    const recent = [...(S.netVaults || []), ...(S.pairNet || [])].filter((x) => x.last > 0n).sort((a, b) => (b.last > a.last ? 1 : -1)).slice(0, 8);
    const feed = [];
    for (const x of recent) {
      try { feed.push(...(await tagged(tradesOf(x.vault, x.version, x.last, head, 0n), x.pair)).slice(0, 3)); } catch { /* skip */ }
    }
    S.feed = mergeTrades((idx || []).filter((t) => t.version === 2), feed).slice(0, 20);
    renderBg();
  } catch { /* keep the last values */ }
  finally { S.feedBusy = false; }
}

/* Create draft survives the phone browser reloading the page while the wallet app is open. */
const DRAFT = 'latch.create.v2';
function saveDraft() {
  try { if (S.c) localStorage.setItem(DRAFT, JSON.stringify({ at: Date.now(), c: S.c })); else localStorage.removeItem(DRAFT); } catch {}
}
function loadDraft() {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT) || 'null');
    if (d && d.c && Date.now() - d.at < 86_400_000 && (!d.c.pair || PAIRS.some((p) => p.id === d.c.pair))) return d.c;
    localStorage.removeItem(DRAFT);
  } catch {}
  return null;
}
/** If the page reloaded after "Create" was approved, find the new vault and move on to Add funds. */
async function recoverCreate() {
  const c = S.c;
  if (!c || c.step !== 3 || c.before == null || !S.account || !c.by || c.by.toLowerCase() !== S.account.toLowerCase()) return;
  try {
    const list = await pub.readContract({ address: pairOf(c.pair).factory, abi: FACTORY2, functionName: 'vaultsOf', args: [S.account] });
    if (list.length > c.before) { c.created = list[list.length - 1]; c.step = 4; c.before = null; render(); }
  } catch {}
}

/** Typing in a Create field? Then background redraws wait: on phones, a redraw closes the keyboard
 *  (code can't reopen it), so the field seemed to "close" mid-edit. They run as soon as the field is left. */
const typing = () => !S.dialog && !!document.activeElement?.matches?.('input[data-c]:not([type=checkbox])');
function renderBg() { if (typing()) { S.renderPending = true; saveDraft(); return; } render(); }
document.addEventListener('focusout', () => setTimeout(() => { if (S.renderPending && !typing()) { S.renderPending = false; render(); } }, 0));
async function refresh() {
  if (S.refreshing) { S.again = true; renderBg(); return; }
  S.refreshing = true; S.loading = true; renderBg();
  try {
    await readMarket(); renderBg();
    await Promise.all([readNetwork().then(renderBg), readPairNetwork().then(renderBg), readMine()]);
  } finally { S.refreshing = false; S.loading = false; renderBg(); }
  if (S.again) { S.again = false; return refresh(); }
  recoverCreate();
  loadTrades();
}
hooks(() => renderBg(), () => refresh());

/* ================================================================ shared bits */

const TG_BOT = 'https://t.me/okblatchbot'; // the bot that opens Latch as a Telegram Mini App
const PAGES = [['home', 'Home'], ['demo', 'Demo'], ['try', 'Try it'], ['create', 'Create'], ['vaults', 'My vaults'], ['chip', 'The chip'], ['activity', 'Activity'], ['agents', 'Agents'], ['safety', 'Safety'], ['roadmap', 'Roadmap']];
const LOGO = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 3v4M12 3v4M16 3v4M8 17v4M12 17v4M16 17v4M3 8h4M3 12h4M3 16h4M17 8h4M17 12h4M17 16h4" stroke="currentColor" stroke-width="1.6"/><rect x="8.5" y="8.5" width="7" height="7" rx="1" fill="currentColor"/></svg>`;
const ICON = {
  buy: `<svg viewBox="0 0 48 24" width="48" height="24" aria-hidden="true"><path d="M2 5 L14 8 L22 20 L30 13 L46 6" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="22" cy="20" r="3" fill="currentColor"/></svg>`,
  sell: `<svg viewBox="0 0 48 24" width="48" height="24" aria-hidden="true"><path d="M2 19 L14 16 L22 5 L30 11 L46 18" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="22" cy="5" r="3" fill="currentColor"/></svg>`
};
const P = (n, d = 2) => (n == null || !Number.isFinite(n) ? '…' : n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d }));
const price6 = (v) => P(Number(v) / 1e6);
const amt = (v, dir, p = MAIN) => (dir === 0 ? `${usd(v)} ${p.quote.symbol}` : `${coin(v, 4, p)} ${p.base.name}`);
const outAmt = (v, dir, p = MAIN) => (dir === 0 ? `${coin(v, 6, p)} ${p.base.name}` : `${usd(v)} ${p.quote.symbol}`);
/** The strategy texts name OKB; say the pair's own asset instead. */
const forAsset = (text, p) => (p.base.name === 'OKB' ? text : text.replace(/\bOKB\b/g, p.base.name));
const kWord = (k) => (k === 0 ? 'no trade' : k + '×');

function header() {
  const conn = S.account
    ? `<span class="row gap"><button class="btn quiet sm acct" data-a="refresh" title="Refresh">${esc(short(S.account))}</button><button class="btn quiet sm" data-a="disconnect" title="Disconnect this wallet from Latch">Disconnect</button></span>`
    : `<button class="btn primary sm" data-a="connect">Connect wallet</button>`;
  return `<header class="hdr"><div class="wrap hdr-in">
    <a class="mark" href="#/" aria-label="Latch home">${LOGO}<span>Latch</span></a>
    <nav class="nav" aria-label="Pages">${topLinks()}</nav>${conn}</div></header>`;
}

/** The user guide is its own page (web/docs.mjs). The on-chain copy has no such page, so it links to the one on okblatch.xyz. */
const DOCS = C.onchain ? 'https://okblatch.xyz/docs' : '/docs';
const docsLink = (text, at = '') => `<a href="${DOCS + at}"${C.onchain ? ' target="_blank" rel="noopener"' : ''}>${text}</a>`;
/** The simulator is its own page too (web/simulator.mjs). */
const simLink = (text) => `<a href="${C.onchain ? 'https://okblatch.xyz/simulator' : '/simulator'}"${C.onchain ? ' target="_blank" rel="noopener"' : ''}>${text}</a>`;
const pageLink = ([id, label]) => `<a href="#/${id === 'home' ? '' : id}" class="${S.page === id ? 'on' : ''}" ${S.page === id ? 'aria-current="page"' : ''}>${label}</a>`;
const navLinks = () => PAGES.map(pageLink).join('') + simLink('Simulator') + docsLink('Docs');
/** The top menu: the everyday pages, and the rest under "More", so it always fits on one line. */
const FRONT = new Set(['home', 'create', 'vaults', 'activity']);
function topLinks() {
  const rest = PAGES.filter(([id]) => !FRONT.has(id)), here = rest.some(([id]) => id === S.page);
  return PAGES.filter(([id]) => FRONT.has(id)).map(pageLink).join('') + docsLink('Docs')
    + `<details class="more" data-k="menu:more" ${S.open['menu:more'] ? 'open' : ''}><summary id="nav-more" class="${here ? 'on' : ''}">More</summary><div class="more-l">${simLink('Simulator')}${rest.map(pageLink).join('')}</div></details>`;
}
const moreOpen = () => !!document.querySelector('.nav .more[open]');
function closeMore() { S.open['menu:more'] = false; document.querySelector('.nav .more')?.removeAttribute('open'); }

/** On a phone or a narrow window the pages sit in a bar fixed to the bottom of the screen, within thumb reach.
 *  It lives outside <header>, whose backdrop-filter would otherwise pin "fixed" to the header box. */
function mobileNav() {
  return `<nav class="nav-m" aria-label="Pages">${navLinks()}</nav>`;
}

function gateGrid(gates, small) {
  return `<div class="gates ${small ? 'sm' : ''}" role="img" aria-label="${GATE_COUNT} NAND gates, ${gates.filter(Boolean).length} switched on">${gates.map((g) => `<span class="${g ? 'hi' : ''}"></span>`).join('')}</div>`;
}

/** The interactive strategy chip (Home hero and The chip page). */
function chipWidget(full) {
  const x = S.x; const dir = x.dir;
  const input = pack({ safety: x.safety, depth: x.depth, vol: x.vol, mode: x.mode });
  const r = evalChip(input);
  const seg = (name, list, cur) => `<div class="seg" role="radiogroup" aria-label="${esc(name)}">${list.map((l, i) => `<button role="radio" aria-checked="${i === cur}" class="${i === cur ? 'on' : ''}" data-a="x" data-k="${name}" data-v="${i}">${esc(l)}</button>`).join('')}</div>`;
  const verdict = r.allow ? `${dir === 0 ? 'Buy' : 'Sell'} ${r.k}×` : 'Wait';
  const why = !r.allow && (x.safety !== SAFE) ? 'A safety check failed, so nothing trades, whatever the strategy says.'
    : !r.allow ? (x.vol === 3 && x.mode >= 2 ? 'The market is very jumpy: smart and ladder strategies pause.' : `${MODES[dir][x.mode].name} waits: OKB is ${depthWord(x.depth, dir)}.`)
    : r.k === 1 && x.vol >= 2 && x.mode >= 2 ? 'Jumpy market: the chip drops to the base amount.' : `${r.k} × your base amount, sent straight to your wallet.`;
  return `<figure class="chipw ${r.allow ? 'allow' : 'deny'} ${full ? 'full' : ''}" aria-label="Strategy chip, interactive">
    <div class="chipw-in">
      <div class="ctl">
        <div class="ctl-row"><span class="ctl-l">Vault</span>${seg('dir', ['Buy OKB', 'Take profit'], dir)}</div>
        <div class="ctl-row"><span class="ctl-l">Strategy</span>${seg('mode', MODES[dir].map((m) => m.name), x.mode)}</div>
        <label class="ctl-row"><span class="ctl-l">OKB ${dir === 0 ? 'below' : 'above'} reference</span>
          <input type="range" min="0" max="7" step="1" value="${x.depth}" data-a="xr" data-k="depth" aria-valuetext="${esc(DEPTHS[x.depth])}">
          <span class="ctl-v num">${esc(x.depth === 0 ? 'no move' : DEPTHS[x.depth])}</span></label>
        <div class="ctl-row"><span class="ctl-l">Market</span>${seg('vol', VOLS, x.vol)}</div>
        ${full ? `<div class="ctl-row"><span class="ctl-l">Safety checks</span><div class="safety">${SAFETY.map(([l, bit, inv]) => {
          const on = (x.safety >> bit) & 1; const good = inv ? !on : !!on;
          return `<button class="pin ${good ? 'ok' : 'bad'}" data-a="xs" data-bit="${bit}" aria-pressed="${!!on}">${esc(inv ? (on ? 'Paused by the owner' : 'Not paused') : l)}</button>`;
        }).join('')}</div></div>` : ''}
      </div>
      <div class="die">
        ${gateGrid(r.gates, !full)}
        <p class="die-name">TapeOut circuit #${CID2} · ${GATE_COUNT} NAND gates</p>
        <p class="die-sub hex">input 0x${input.toString(16).padStart(4, '0')} → output 0b${(r.k << 1 | (r.allow ? 1 : 0)).toString(2).padStart(3, '0')}</p>
      </div>
      <div class="verdict" aria-live="polite">
        <p class="verdict-word">${verdict}</p>
        <p class="verdict-sub">${esc(why)}</p>
        <button class="btn quiet sm" data-a="askChip">${x.live === 'asking' ? 'Asking the chain…' : x.live ? `Chain says: ${esc(x.live)}` : 'Ask the real chip'}</button>
      </div>
    </div>
    <figcaption>This is the real circuit that is live on X Layer, running in your browser. Change the inputs; "Ask the real chip" sends the same input to the TapeOut processor on chain.</figcaption>
  </figure>`;
}

/** Shown when the connected wallet has no OKB: every X Layer transaction needs a tiny network fee in OKB. */
function gasNote() {
  return S.account && S.wallet?.okb === 0n ? `<p class="empty-note" role="status">Your wallet has no OKB on X Layer. Every transaction needs a tiny network fee in OKB (less than $0.01), so your wallet will refuse it. Send a little OKB on X Layer to this wallet first, then reload this page (what you entered is kept).</p>` : '';
}
function errBox() { return S.error && !S.dialog ? `<p class="err" role="alert">${esc(S.error)}</p>` : ''; }

/* ================================================================ pages */

function pageHome() {
  const n = S.net;
  const feed = (S.feed || []).slice(0, 4);
  return `<section class="hero wrap">
    <div class="hero-copy">
      <h1>Buy OKB on dips. Take profit on rises. A chip decides how much.</h1>
      <p class="lead">Put USDT0 or OKB in a vault only you control. Latch trades for you on Uniswap, and the size of every trade is decided on chain by a 101-gate TapeOut circuit: more when the move is bigger, less when the market is jumpy, nothing when your rules say no. Latch's agent can never withdraw, raise your limits or send money anywhere but your wallet.</p>
      <div class="cta-row"><a class="btn primary lg" href="#/create?buy">Buy OKB automatically</a><a class="btn quiet lg" href="#/create?sell">Take profit automatically</a></div>
      <p class="fine">No wallet yet? ${simLink('See what Latch would have done with real past prices')}, <a href="#/demo">try the whole journey in Demo mode</a> with play money, or <a href="#/try">see what a vault would do right now</a>.</p>
      <dl class="facts">
        <div><dt>OKB price</dt><dd class="num">${P(S.price)}</dd></div>
        <div><dt>Trades sized by chip #${CID2}</dt><dd class="num">${n ? n.trades : '…'}</dd></div>
        <div><dt>OKB bought</dt><dd class="num">${n ? okb(n.okb, 4) : '…'}</dd></div>
        <div><dt>Vaults</dt><dd class="num">${n ? n.vaults : '…'}</dd></div>
      </dl>
    </div>
    <div class="story-slot"></div>
  </section>
  <section class="wrap block"><h2>Use Latch your way</h2>
    <p class="lead-s">The same vaults, three ways in: click through the website, type one command, or ask your AI agent.</p>
    <div class="ways-slot"></div></section>
  <section class="wrap block"><h2>Two jobs, one vault each</h2>
    <div class="jobs">
      <a class="job" href="#/create?buy"><span class="job-icon">${ICON.buy}</span><b>Buy OKB</b><span>Holds USDT0. Buys a little every day, or only on dips, or more the deeper it falls. OKB goes straight to your wallet.</span></a>
      <a class="job" href="#/create?sell"><span class="job-icon">${ICON.sell}</span><b>Take profit</b><span>Holds OKB. Sells a little as the price rises above your reference, more on bigger rises, never under your floor. USDT0 goes straight to your wallet.</span></a>
    </div></section>
  <section class="wrap block"><h2>How a trade happens</h2>
    <ol class="flow">
      <li><b>The agent asks</b><span>Every minute, Latch's agent asks each vault for a trade. It follows your rules; it cannot change them.</span></li>
      <li><b>Your vault measures</b><span>How far OKB moved from your reference, how jumpy the market is, and 7 safety facts.</span></li>
      <li><b>The chip decides</b><span>Circuit #${CID2} answers: no trade, 1×, 2× or 3× your base amount.</span></li>
      <li><b>Uniswap swaps</b><span>At the fair price, or the swap is refused.</span></li>
      <li><b>Your wallet receives</b><span>OKB (as WOKB) or USDT0. Never anywhere else.</span></li>
    </ol>
    <p class="fine">Prefer to ask an AI assistant? With the OKX Agentic Wallet, your AI agent can create and manage vaults for you. <a href="#/agents">How agents use Latch</a></p></section>
  <section class="wrap block"><h2>Play with the chip yourself</h2>
    <p class="lead-s">Move the dip, change the market, and watch circuit #${CID2} answer. "Ask the real chip" sends the same inputs to the live processor on X Layer.</p>
    ${chipWidget(false)}</section>
  ${feed.length ? `<section class="wrap block"><div class="row between"><h2>Latest trades</h2><a href="#/activity">All activity</a></div>${feedList(feed)}</section>` : ''}`;
}

/* ---------- Create ---------- */
function newCreate(dir) {
  const p = S.price || 80;
  const c = { pair: MAIN.id, step: dir == null ? 0 : 1, dir: dir ?? 0, mode: 2, spacing: '86400', savings: S.account || '', ownBot: false, botAddr: '', limitsTouched: false };
  setDefaults(c, p);
  return c;
}
function setDefaults(c, p = S.price || 80) {
  const pair = pairOf(c.pair);
  if (pair !== MAIN) return setPairDefaults(c, pair);
  if (c.dir === 0) { c.base = '2'; c.ref = (Math.round(p * 10) / 10).toString(); c.limit = Math.ceil(p * 1.2).toString(); c.deposit = '20'; }
  else { c.base = '0.02'; c.ref = (Math.round(p * 10) / 10).toString(); c.limit = (Math.floor(p * 10) / 10).toString(); c.deposit = '0.1'; }
  suggestLimits(c);
}
/** A plan chosen in the simulator (#/create?buy&strategy=2&every=604800). Only the goal, strategy and timing are taken
 *  from the link; amounts, prices and the wallet that receives the output are never read from it. */
function planned(q) {
  const p = new URLSearchParams(q), c = newCreate(q.startsWith('buy') ? 0 : 1), mode = p.get('strategy'), every = p.get('every');
  if (/^[0-3]$/.test(mode)) c.mode = Number(mode);
  if (['3600', '86400', '604800'].includes(every)) c.spacing = every;
  suggestLimits(c);
  return c;
}
/** The same starting points for another pair. Without a live price the price fields stay empty for the person to fill in. */
function setPairDefaults(c, pair) {
  const now = priceOf(pair), min = BigInt(pair.minSell), units = (n) => formatUnits(min * n, pair.base.decimals);
  c.base = c.dir === 0 ? '2' : units(2n); c.deposit = c.dir === 0 ? '20' : units(10n);
  c.ref = now ? (Math.round(now * 10) / 10).toString() : '';
  c.limit = now ? (c.dir === 0 ? Math.ceil(now * 1.2) : Math.floor(now * 10) / 10).toString() : '';
  suggestLimits(c);
}
const maxK = (mode) => Math.max(...curve(mode, 0));
function suggestLimits(c) {
  const b = Number(c.base) || 0; const m = maxK(c.mode);
  // keep limits the person chose, unless they can't work with this base (e.g. a leftover 0 from an earlier draft)
  if (c.limitsTouched && Number(c.perTx) >= b && Number(c.daily) >= Number(c.perTx)) return;
  c.perTx = c.daily = trim(b * m, c.dir === 0 ? 6 : digits(pairOf(c.pair), 6));
}
const trim = (n, dp = 6) => (dp === 6 ? String(Number(n.toFixed(6))) : n.toFixed(dp).replace(/\.?0+$/, ''));

/** Plain-English sentence for a strategy (create review + vault cards). */
function describe(dir, mode, baseStr, refP, limitP, spacing, capStr, pair = MAIN) {
  const unit = dir === 0 ? `${pair.quote.symbol} of ${pair.base.name}` : pair.base.name;
  const u = dir === 0 ? pair.quote.symbol : pair.base.name;
  const b = Number(baseStr), size = (n) => trim(n, dir === 0 ? 6 : digits(pair, 6));
  // the vault never trades more than "most per trade": say the size it will really trade
  const cap = Number(capStr) > 0 ? Number(capStr) : Infinity;
  const amt = (k) => Math.min(b * k, cap);
  const capped = curve(mode, 0).some((k) => b * k > cap);
  const capNote = capped ? ` (${size(cap)} ${u} is the most per trade you set)` : '';
  const cv = curve(mode, 0);
  const verb = dir === 0 ? 'buys' : 'sells';
  const rel = dir === 0 ? 'below' : 'above';
  const at = (d) => (d === 1 ? `${rel} ${P(refP)}` : `${[0, 0, 5, 10, 15, 20, 30, 40][d]}% or more ${rel} ${P(refP)}`);
  const often = spacingText(BigInt(spacing));
  const guard = dir === 0 ? `never paying more than ${P(limitP)}` : `never selling under ${P(limitP)}`;
  const steps = []; let prev = 0;
  cv.forEach((k, d) => { if (amt(k) !== prev) { steps.push([k, d]); prev = amt(k); } });
  if (mode === 0) return `Latch ${verb} ${size(b)} ${unit} ${often}, whatever the move, ${guard}.`;
  const jumpy = mode >= 2 ? ' In a jumpy market it trades only the base amount; in a very jumpy one it waits.' : '';
  if (cv[0] > 0) {
    const more = steps.filter(([, d]) => d > 0).map(([k, d]) => `${size(amt(k))} ${u} when ${pair.base.name} is ${at(d)}`).join(', ');
    return `Latch ${verb} ${size(amt(cv[0]))} ${unit} ${often}${more ? `, rising to ${more}${capNote}` : ''}, ${guard}.${jumpy}`;
  }
  const parts = steps.map(([k, d]) => `${size(amt(k))} ${u} when ${pair.base.name} is ${at(d)}`).join(', ');
  return `Latch ${verb} ${often}, only on a move: ${parts}${capNote}, ${guard}.${jumpy}`;
}

function curveRow(dir, mode, vol = 0) {
  const cv = curve(mode, vol);
  return `<div class="curve" role="img" aria-label="Trade size by move">${cv.map((k, d) => `<span class="k${k}" title="${esc(DEPTHS[d])}: ${kWord(k)}"><i style="height:${k * 24}%"></i><em>${k ? k + '×' : '–'}</em></span>`).join('')}</div>
    <div class="curve-x"><span>${dir === 0 ? 'no dip' : 'no rise'}</span><span>−/+5%</span><span>15%</span><span>30%+</span></div>`;
}

/** Legal, but worth saying before the vault exists: a Buy ceiling under today's price (or a Take Profit floor above it)
 *  means nothing trades until OKB moves past it. */
function limitWarning(dir, lim, p = MAIN) {
  const now = priceOf(p), asset = p.base.name;
  if (!(now > 0) || !(lim > 0)) return '';
  if (dir === 0 && lim < now) return `<p class="empty-note" role="status">${asset} is ${P(now)} now, above your ceiling of ${P(lim)}. This vault buys nothing until ${asset} falls below ${P(lim)} (${((lim / now - 1) * 100).toFixed(0)}%). If that's not what you meant, go back and raise "Never pay more than".</p>`;
  if (dir === 1 && lim > now) return `<p class="empty-note" role="status">${asset} is ${P(now)} now, under your floor of ${P(lim)}. This vault sells nothing until ${asset} rises above ${P(lim)} (+${((lim / now - 1) * 100).toFixed(0)}%). If that's not what you meant, go back and lower "Never sell under".</p>`;
  return '';
}

/** Which pair the vault trades. Shown only when there is more than one to choose from. */
function pairPicker(p) {
  if (PAIRS.length === 1) return '';
  return `<div class="ctl-row pairs" style="margin-bottom:16px"><span class="ctl-l" id="pair-l">What to trade</span><div class="seg" role="radiogroup" aria-labelledby="pair-l">${PAIRS.map((x) => `<button role="radio" aria-checked="${x === p}" class="${x === p ? 'on' : ''}" data-a="cpair" data-v="${x.id}">${esc(pairName(x))}</button>`).join('')}</div></div>`;
}
/** A balance rounded down to a short amount the wallet can really pay, as text for an amount field. */
function floorTo(have, dir, p) {
  const { decimals } = tokenIn(dir, p), dp = dir === 0 ? 2 : digits(p, 4), cut = 10n ** BigInt(decimals - dp);
  return formatUnits((have / cut) * cut, decimals);
}

function pageCreate() {
  if (!HAS2) return `<section class="wrap block"><h1 class="pg">Create a vault</h1><p>Version 2 is not configured on this site yet.</p></section>`;
  if (!S.c) S.c = newCreate(null);
  const c = S.c; const dir = c.dir; const p = pairOf(c.pair), asset = p.base.name, usdSym = p.quote.symbol;
  const steps = ['Goal', 'Strategy', 'Amounts', 'Review', 'Add funds'];
  const bar = `<ol class="steps">${steps.map((s, i) => `<li class="${i === c.step ? 'on' : i < c.step ? 'done' : ''}">${s}</li>`).join('')}</ol>`;
  const nav = (back, next, label = 'Continue', dis = '') => `<div class="row between">${back ? `<button class="btn quiet" data-a="cback">Back</button>` : '<span></span>'}${next ? `<button class="btn primary" data-a="${next}" ${dis}>${label}</button>` : ''}</div>`;
  let body = '';
  if (c.step === 0) {
    body = `${pairPicker(p)}<div class="jobs">
      <button class="job ${dir === 0 ? 'sel' : ''}" data-a="cdir" data-v="0"><span class="job-icon">${ICON.buy}</span><b>Buy ${asset}</b><span>Your vault holds ${usdSym} and buys ${asset} for you.</span></button>
      <button class="job ${dir === 1 ? 'sel' : ''}" data-a="cdir" data-v="1"><span class="job-icon">${ICON.sell}</span><b>Take profit</b><span>Your vault holds ${asset} and sells some for ${usdSym} as the price rises.</span></button>
    </div>${nav(false, 'cnext')}`;
  } else if (c.step === 1) {
    body = `<div class="modes">${MODES[dir].map((m, i) => `<button class="mode ${c.mode === i ? 'sel' : ''}" data-a="cmode" data-v="${i}">
        <b>${esc(m.name)}</b><span>${esc(forAsset(m.line, p))}</span>${curveRow(dir, i)}</button>`).join('')}</div>
      <p class="fine">Bars: trade size the chip picks as ${asset} moves ${dir === 0 ? 'below' : 'above'} your reference price (calm market).</p>
      ${nav(true, 'cnext')}`;
  } else if (c.step === 2) {
    const u = dir === 0 ? usdSym : asset;
    const min = dir === 0 ? usd(minsOf(p).buy) : coin(minsOf(p).sell, 4, p);
    body = `<div class="form two">
      <label>Base amount per trade (${u})<input id="c-base" data-c="base" type="number" min="0" step="any" inputmode="decimal" value="${esc(c.base)}"><small>1× trade. At least ${min} ${u}.</small></label>
      <label>How often, at most<select id="c-spacing" data-c="spacing">${[['3600', 'Every hour'], ['86400', 'Every day'], ['604800', 'Every week'], ['0', 'Whenever the chip allows']].map(([v, l]) => `<option value="${v}" ${c.spacing === v ? 'selected' : ''}>${l}</option>`).join('')}</select><small>The agent checks every minute.</small></label>
      <label>Reference price (${usdSym} per ${asset})<input id="c-ref" data-c="ref" type="number" step="any" inputmode="decimal" value="${esc(c.ref)}"><small>Moves are measured from here. ${asset} is ${P(priceOf(p))} now.</small></label>
      <label>${dir === 0 ? 'Never pay more than' : 'Never sell under'} (${usdSym} per ${asset})<input id="c-limit" data-c="limit" type="number" step="any" inputmode="decimal" value="${esc(c.limit)}"><small>${dir === 0 ? 'A ceiling on the swap price: no buys during a spike. The fee is charged on top, so your all-in cost sits up to that fee above it.' : 'A floor on the swap price: no sales in a crash. The fee comes out of the proceeds, so you net that much less.'}</small></label>
      <label>Most per trade (${u})<input id="c-perTx" data-c="perTx" type="number" step="any" inputmode="decimal" value="${esc(c.perTx)}"><small>Can be lowered later, never raised.</small></label>
      <label>Most per day (${u})<input id="c-daily" data-c="daily" type="number" step="any" inputmode="decimal" value="${esc(c.daily)}"><small>Can be lowered later, never raised.</small></label>
      <label class="span2">Send the ${dir === 0 ? asset : usdSym} to<input id="c-savings" data-c="savings" type="text" spellcheck="false" value="${esc(c.savings)}"><small>Fixed forever once the vault is created.</small></label>
      <details class="span2" ${c.ownBot ? 'open' : ''}><summary>Use my own agent (AI or script)</summary>
        <label class="chk"><input id="c-ownBot" data-c="ownBot" type="checkbox" ${c.ownBot ? 'checked' : ''}> Use my own agent instead of Latch's</label>
        <label>Agent address<input id="c-botAddr" data-c="botAddr" type="text" spellcheck="false" placeholder="0x…" value="${esc(c.botAddr)}"><small>Same limits; it can never withdraw or change settings.</small></label>
      </details>
    </div>${nav(true, 'cnext', 'Review')}`;
  } else if (c.step === 3) {
    body = `<p class="summary">${esc(describe(dir, c.mode, c.base, Number(c.ref), Number(c.limit), c.spacing, c.perTx, p))}</p>
      ${limitWarning(dir, Number(c.limit), p)}
      ${curveRow(dir, c.mode)}
      <ul class="terms">
        <li>At most ${esc(c.perTx)} ${dir === 0 ? usdSym : asset} per trade and ${esc(c.daily)} per day.</li>
        <li>${dir === 0 ? (p.base.wrapsOkb ? 'OKB (as WOKB, worth 1 OKB each)' : `${asset} (as ${p.base.symbol})`) : usdSym} goes to <span class="num">${esc(short(c.savings))}</span>.</li>
        <li>Prices use Uniswap's 30-minute average. A trade is refused if the price is more than about 1% away from it, or if the fill would break your ${dir === 0 ? 'ceiling' : 'floor'}.</li>
        <li>${c.ownBot ? 'Your agent' : 'Latch’s agent'} can only trigger trades. It can't withdraw, raise limits or redirect funds.</li>
        <li>TapeOut circuit #${CID2} decides the size of every trade on chain.</li>
        <li>Fee: 1% of each trade, falling with volume. Pause or withdraw any time.</li>
      </ul>${nav(true, 'ccreate', S.busy ? esc(S.busy) + '…' : 'Create my vault', S.busy ? 'disabled' : '')}`;
  } else {
    const w = S.wallet || {};
    const fundTok = tokenIn(dir, p).symbol, dec = tokenIn(dir, p).decimals, wraps = dir === 1 && p.base.wrapsOkb;
    const have = heldFor(dir, p);
    // suggest no more than the wallet holds (until the person types their own amount)
    if (have != null && have > 0n && !c.depositTouched) {
      let want; try { want = parseUnits(c.deposit || '0', dec); } catch { want = 0n; }
      if (want > have) c.deposit = floorTo(have, dir, p);
    }
    body = `<p class="summary">Your vault is live: ${link(c.created)}. Add ${fundTok} for it to ${dir === 0 ? 'spend' : 'sell'}.</p>
      <div class="form"><label>Amount to add (${fundTok})<input id="c-deposit" data-c="deposit" type="number" min="0" step="any" inputmode="decimal" value="${esc(c.deposit)}">
        <small>Your wallet holds ${have != null ? (dir === 0 ? usd(have) : coin(have, 4, p)) : '…'} ${fundTok}${wraps && w.okb != null ? ` and ${okb(w.okb, 4)} OKB` : ''}.</small></label></div>
      ${wraps ? `<p class="fine">Uniswap trades WOKB (wrapped OKB, always worth 1 OKB). If you hold plain OKB, wrap some first: it is one transaction and you can unwrap any time.</p>` : ''}
      ${fundSteps({ version: 2, dir, address: c.created, pair: p })}
      <div class="row between"><a class="btn quiet" href="#/vaults">Later</a><span class="row gap">${wraps ? `<button class="btn quiet" data-a="cwrap" ${S.busy ? 'disabled' : ''}>Wrap OKB → WOKB</button>` : ''}<button class="btn primary" data-a="cdeposit" ${S.busy ? 'disabled' : ''}>${S.busy ? esc(S.busy) + '…' : 'Add ' + fundTok}</button></span></div>`;
  }
  return `<section class="wrap block narrow"><h1 class="pg">${c.step === 0 ? 'Create a vault' : dir === 0 ? `Buy ${asset} automatically` : asset === 'OKB' ? 'Take profit automatically' : `Take profit on ${asset} automatically`}</h1>
    ${bar}${c.step < 3 ? `<p class="fine" style="margin-bottom:18px">Not sure what to choose? ${docsLink('Every setting explained', '#settings')} in the user guide.</p>` : ''}${errBox()}${c.step >= 3 ? gasNote() : ''}${body}</section>`;
}

/* ---------- My vaults ---------- */
/** The vault pays the fee on top of each trade, so its smallest possible trade needs minimum × (1 + fee). */
const needToTrade = (d) => (d.minAmount != null && d.feeBpsNow != null ? (d.minAmount * (10_000n + d.feeBpsNow) + 9_999n) / 10_000n : d.minAmount);
const tokAmt = (x, dir, p = MAIN) => (dir === 0 ? `${usd(x)} ${p.quote.symbol}` : `${coin(x, 4, p)} ${p.base.symbol}`);
/** '' if fine; otherwise why adding `amount` would leave a v2 vault that can never trade (it reads the vault itself). */
async function strandCheck(vault, token, dir, amount, p = MAIN) {
  try {
    const [min, bps, bal] = await Promise.all([
      pub.readContract({ address: vault, abi: VAULT2, functionName: 'minAmount' }),
      pub.readContract({ address: vault, abi: VAULT2, functionName: 'feeBpsNow' }),
      pub.readContract({ address: token, abi: ERC20, functionName: 'balanceOf', args: [vault] })]);
    const need = needToTrade({ minAmount: min, feeBpsNow: bps });
    if (bal + amount >= need) return '';
    return `After adding ${tokAmt(amount, dir, p)} the vault would hold ${tokAmt(bal + amount, dir, p)}, but the smallest trade needs ${tokAmt(need, dir, p)} `
      + `(the ${tokAmt(min, dir, p)} minimum plus the ${Number(bps) / 100}% fee), so it could never trade. Add at least ${tokAmt(need - bal, dir, p)}.`;
  } catch { return ''; } // classic vaults have no such rule; a failed read never blocks the deposit (the wallet still shows the amount)
}
function reasonV2(d) {
  const asset = d.pair.base.name;
  if (d.paused) return 'Paused. Nothing trades until you resume.';
  if (d.previewError) return 'Checks unavailable right now: ' + d.previewError;
  if (d.amount > 0n) return `The chip says ${d.dir === 0 ? 'buy' : 'sell'} ${d.k}× (${amt(d.amount, d.dir, d.pair)}). Latch's agent trades within about a minute.`;
  if (d.balance === 0n) return `Add ${tokenIn(d.dir, d.pair).symbol} so Latch has something to ${d.dir === 0 ? 'buy with' : 'sell'}.`;
  if (d.balance < needToTrade(d)) return `The vault holds ${tokAmt(d.balance, d.dir, d.pair)}, but the smallest trade needs ${tokAmt(needToTrade(d), d.dir, d.pair)} (the ${tokAmt(d.minAmount, d.dir, d.pair)} minimum plus the ${Number(d.feeBpsNow) / 100}% fee). Add at least ${tokAmt(needToTrade(d) - d.balance, d.dir, d.pair)}.`;
  if (d.dailyCap - d.spentTodayNow < d.minAmount) return 'Today’s limit is used. Next trade after midnight UTC.';
  if (d.nextTradeAt > 0n) return `Next trade possible in ${when(d.nextTradeAt)}.`;
  if (d.strategyNo) {
    const dep = (d.inputs >> 7) & 7, vol = (d.inputs >> 10) & 3;
    return vol === 3 && d.mode >= 2 ? 'The market is very jumpy; the strategy waits for it to calm down.'
      : `Waiting: ${asset} is ${depthWord(dep, d.dir)} (${price6(d.refPrice)}).`;
  }
  if (!((d.inputs >> 3) & 1)) return d.dir === 0 ? `Waiting: ${asset} is above your ceiling of ${price6(d.limitPrice)}, or moving too fast.` : `Waiting: ${asset} is under your floor of ${price6(d.limitPrice)}, or moving too fast.`;
  return 'Waiting for the next check.';
}
/** One plain word for the safety side. When the strategy sizes a trade at 0, size-dependent checks fail too,
 *  so name the real cause rather than counting failed bits. */
function safetyWord(d) {
  if (d.inputs == null) return '…';
  if ((d.inputs & 0x7f) === SAFE) return 'all 7 pass';
  if (d.paused) return 'paused by you';
  if (d.balance < needToTrade(d)) return 'needs funds';
  if (d.dailyCap - d.spentTodayNow < d.minAmount) return 'daily limit used';
  if (d.nextTradeAt > 0n) return 'spacing: wait';
  if (d.strategyNo) return 'pass (strategy waits)';
  if (!((d.inputs >> 3) & 1)) return d.dir === 0 ? 'above your ceiling' : 'under your floor';
  return 'not met';
}
function vaultCard2(d) {
  const dir = d.dir; const p = d.pair, asset = p.base.name, one = 10 ** p.base.decimals; const m = MODES[dir][d.mode];
  const status = d.paused ? ['Paused', 'paused'] : d.amount > 0n ? [dir === 0 ? 'Buying' : 'Selling', 'live'] : ['Waiting', 'wait'];
  const avg = d.dir === 0 ? (d.totalOut > 0n ? (Number(d.volumeIn) / 1e6) / (Number(d.totalOut) / one) : null) : (d.volumeIn > 0n ? (Number(d.totalOut) / 1e6) / (Number(d.volumeIn) / one) : null);
  const usedPct = d.dailyCap > 0n ? Math.min(100, Number((d.spentTodayNow * 100n) / d.dailyCap)) : 0;
  const dep = d.inputs != null ? (d.inputs >> 7) & 7 : 0, vol = d.inputs != null ? (d.inputs >> 10) & 3 : 0;
  const h = S.hist[d.address];
  const hist = h === undefined ? '<p class="muted">Loading recent trades…</p>' : h === null ? '<p class="muted">Recent trades could not be loaded.</p>'
    : h.length ? histTable(h) : '<p class="muted">No trades yet.</p>';
  const unitIn = tokenIn(dir, p).symbol;
  const busy = S.busy ? 'disabled' : '';
  return `<article class="vault" data-v="${d.address}" data-ver="2">
    <header class="vault-head"><span class="vault-icon">${dir === 0 ? ICON.buy : ICON.sell}</span>
      <div><h3>${dir === 0 ? p === MAIN ? 'Buy OKB' : `Buy ${asset} with ${p.quote.symbol}` : p === MAIN ? 'Take profit' : `Take profit on ${asset} in ${p.quote.symbol}`} · ${esc(m.name)}</h3><p class="muted">${esc(describe(dir, d.mode, formatUnits(d.baseAmount, tokenIn(dir, p).decimals), Number(d.refPrice) / 1e6, Number(d.limitPrice) / 1e6, String(d.minInterval), formatUnits(d.perTxCap, tokenIn(dir, p).decimals), p))}</p></div>
      <span class="status ${status[1]}">${status[0]}</span></header>
    <dl class="vault-stats">
      <div><dt>${dir === 0 ? `${asset} bought` : `${p.quote.symbol} taken`}</dt><dd class="num">${dir === 0 ? coin(d.totalOut, 6, p) : usd(d.totalOut)}</dd></div>
      <div><dt>Average price</dt><dd class="num">${avg ? P(avg) : '—'}</dd></div>
      <div><dt>${unitIn} left</dt><dd class="num">${dir === 0 ? usd(d.balance) : coin(d.balance, 4, p)}</dd></div>
      <div><dt>Trades</dt><dd class="num">${d.trades}</dd></div>
    </dl>
    <div class="sees">
      <p class="sees-t">What the chip sees now</p>
      <ul class="sees-l">
        <li><span>Move</span><b>${esc(d.inputs != null ? depthWord(dep, dir) : '…')}</b></li>
        <li><span>Market</span><b>${esc(d.inputs != null ? VOLS[vol] : '…')}</b></li>
        <li><span>Safety</span><b class="${d.inputs != null && (d.inputs & 0x7f) === SAFE ? 'ok' : ''}">${esc(safetyWord(d))}</b></li>
        <li><span>Decision</span><b class="${d.amount > 0n ? 'ok' : ''}">${d.amount > 0n ? `${dir === 0 ? 'buy' : 'sell'} ${d.k}×` : 'wait'}</b></li>
      </ul>
    </div>
    <div class="meter" role="img" aria-label="${usedPct}% of today's limit used"><span style="width:${usedPct}%"></span></div>
    <p class="meter-label"><span>${amt(d.spentTodayNow, dir, p)} of ${amt(d.dailyCap, dir, p)} used today</span><span>${esc(reasonV2(d))}</span></p>
    <details data-k="${d.address}:rules" ${S.open[d.address + ':rules'] ? 'open' : ''}><summary>Settings and safety checks</summary>
      <ul class="kv">
        <li><span>Base amount (1×)</span><b class="num">${amt(d.baseAmount, dir, p)}</b></li>
        <li><span>Most per trade / per day</span><b class="num">${amt(d.perTxCap, dir, p)} / ${amt(d.dailyCap, dir, p)}</b></li>
        <li><span>Reference price</span><b class="num">${price6(d.refPrice)}</b></li>
        <li><span>${dir === 0 ? 'Ceiling' : 'Floor'}</span><b class="num">${price6(d.limitPrice)}</b></li>
        <li><span>30-min average now</span><b class="num">${d.twapPrice ? price6(d.twapPrice) : '…'}</b></li>
        <li><span>Spacing</span><b>${esc(spacingText(d.minInterval))}</b></li>
      </ul>
      ${d.inputs != null ? `<ul class="checks">${SAFETY.map(([l, b, inv]) => { const on = (d.inputs >> b) & 1; const pass = inv ? !on : !!on; return `<li class="${pass ? 'ok' : 'bad'}">${esc(inv ? 'Not paused by you' : l)}</li>`; }).join('')}</ul>
      <p class="chip-line">Chip input <span class="num">0x${d.inputs.toString(16).padStart(4, '0')}</span> · ${link(C.processor, 'address', 'circuit #' + CID2 + ' on chain')}</p>` : ''}
    </details>
    <details data-k="${d.address}:hist" ${S.open[d.address + ':hist'] ? 'open' : ''}><summary>Recent trades</summary>${hist}</details>
    ${d.balance === 0n ? `<p class="empty-note">This vault is empty. Add ${unitIn} to start ${dir === 0 ? 'buying' : 'taking profit'}.</p>` : ''}
    <div class="actions">
      <button class="btn primary sm" data-a="vadd" ${busy}>Add ${unitIn}</button>
      <button class="btn quiet sm" data-a="${d.paused ? 'vresume' : 'vpause'}" ${busy}>${d.paused ? 'Resume' : 'Pause'}</button>
      <button class="btn quiet sm" data-a="vstrategy" ${busy}>Change strategy</button>
      <button class="btn quiet sm" data-a="vwithdraw" ${busy}>Withdraw all</button>
    </div>
    <p class="fine">Vault <span class="hex">${esc(short(d.address))}</span> <button type="button" class="linkbtn" data-a="copyAddr" data-addr="${d.address}">${S.copiedAddr === d.address ? 'Copied' : 'Copy address'}</button> (${link(d.address, 'address', 'OKLink')}) · output to ${link(d.savings)} · agent ${d.keeper && hostedOf(p) && d.keeper.toLowerCase() === hostedOf(p).toLowerCase() ? 'Latch hosted' : link(d.keeper)} · fee ${(Number(d.feeBpsNow) / 100).toFixed(2)}%</p>
  </article>`;
}
function vaultCard1(d) {
  const busy = S.busy ? 'disabled' : '';
  return `<article class="vault classic" data-v="${d.address}" data-ver="1">
    <header class="vault-head"><span class="vault-icon">${ICON.buy}</span>
      <div><h3>Retired classic vault</h3><p class="muted">Latch now runs only the new vaults, sized by chip #${CID2}. This older vault no longer trades. Withdraw your USDT0, then create a new vault if you like.</p></div>
      <span class="status paused">Retired</span></header>
    <dl class="vault-stats">
      <div><dt>USDT0 left</dt><dd class="num">${usd(d.balance)}</dd></div>
      <div><dt>OKB bought</dt><dd class="num">${okb(d.bought)}</dd></div>
    </dl>
    <div class="actions"><button class="btn primary sm" data-a="vwithdraw" ${busy}>Withdraw all</button></div>
    <p class="fine">Vault <span class="hex">${esc(short(d.address))}</span> (${link(d.address, 'address', 'OKLink')}) · goes to your connected wallet</p>
  </article>`;
}
/** Vaults of retired versions that still hold something: shown with Withdraw all only. */
const retiredList = () => [...S.v2old.filter((d) => d.balance > 0n || d.stuck > 0n), ...S.v1.filter((d) => d.balance > 0n)];
function vaultCardOld2(d) {
  const busy = S.busy ? 'disabled' : '';
  return `<article class="vault classic" data-v="${d.address}" data-ver="2" data-retired="1">
    <header class="vault-head"><span class="vault-icon">${d.dir === 0 ? ICON.buy : ICON.sell}</span>
      <div><h3>Retired vault (earlier version)</h3><p class="muted">Latch's vaults now let chip #${CID2} decide on the real safety facts. This vault is from the earlier version and no longer trades. Withdraw, then create a new vault if you like.</p></div>
      <span class="status paused">Retired</span></header>
    <dl class="vault-stats">
      <div><dt>${d.dir === 0 ? 'USDT0' : 'WOKB'} left</dt><dd class="num">${d.dir === 0 ? usd(d.balance) : okb(d.balance, 4)}</dd></div>
      ${d.stuck > 0n ? `<div><dt>${d.dir === 0 ? 'WOKB' : 'USDT0'} left</dt><dd class="num">${d.dir === 0 ? okb(d.stuck, 4) : usd(d.stuck)}</dd></div>` : ''}
    </dl>
    <div class="actions"><button class="btn primary sm" data-a="vwithdraw" ${busy}>Withdraw all</button></div>
    <p class="fine">Vault <span class="hex">${esc(short(d.address))}</span> (${link(d.address, 'address', 'OKLink')}) · goes to your connected wallet</p>
  </article>`;
}
function pageVaults() {
  if (!S.account) return `<section class="wrap block narrow"><h1 class="pg">My vaults</h1><div class="empty"><p>Connect the wallet that owns your vaults.</p><button class="btn primary" data-a="connect">Connect wallet</button></div></section>`;
  const none = !retiredList().length && !S.v2.length;
  return `<section class="wrap block"><div class="row between"><h1 class="pg">My vaults</h1><span class="row gap"><a class="btn primary sm" href="#/create">New vault</a><button class="btn quiet sm" data-a="refresh">${S.loading ? 'Loading…' : 'Refresh'}</button></span></div>
    ${errBox()}
    ${none ? (S.loading ? '<p class="muted">Loading…</p>' : `<div class="empty"><p>No vault yet. It takes one transaction to create one.</p><a class="btn primary" href="#/create">Create a vault</a></div>`) : ''}
    ${S.v2.map(vaultCard2).join('')}
    ${retiredList().length ? `<h2 class="sub">Retired vaults</h2>${retiredList().map((d) => (d.version === 1 ? vaultCard1(d) : vaultCardOld2(d))).join('')}` : ''}
    ${S.txs.length ? `<p class="fine">Last action: ${esc(S.txs[0].label)}, ${esc(S.txs[0].state)}. ${link(S.txs[0].hash, 'tx')}</p>` : ''}</section>`;
}

/* ---------- The chip ---------- */
function pageChip() {
  const x = S.x;
  const table = (dir) => `<table class="grid"><thead><tr><th>Strategy</th>${DEPTHS.map((d, i) => `<th>${i === 0 ? (dir === 0 ? 'no dip' : 'no rise') : esc(d)}</th>`).join('')}</tr></thead>
    <tbody>${MODES[dir].map((m, i) => `<tr><th>${esc(m.name)}</th>${curve(i, x.vol).map((k) => `<td class="k${k}">${k ? k + '×' : '–'}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  return `<section class="wrap block"><h1 class="pg">The strategy chip</h1>
    <p class="lead-s">Every trade's size is decided by TapeOut circuit #${CID2}: ${GATE_COUNT} NAND gates taped out on X Layer at processor ${link(C.processor)}. The vault turns the market into 16 input bits; the chip answers with 3 bits: allow, and a size of 1×, 2× or 3×. Nothing in the agent or the website can change that answer.</p>
    ${chipWidget(true)}</section>
  <section class="wrap block"><h2>Everything the chip can answer (market: ${esc(VOLS[x.vol])})</h2>
    <p class="fine">Change "Market" above to see how each strategy reacts to a jumpy market. All safety checks passing.</p>
    <h3 class="sub">Buy OKB: how far below the reference</h3><div class="scroll">${table(0)}</div>
    <h3 class="sub">Take profit: how far above the reference</h3><div class="scroll">${table(1)}</div></section>
  <section class="wrap block split">
    <div><h2>What goes in</h2><ul class="plain">
      <li>7 safety facts, all must hold: not paused, the vault's own agent, output to the owner's wallet, price inside the owner's limit and stable, size within limits, daily limit and spacing, enough funds.</li>
      <li>How far OKB's 30-minute average moved from the owner's reference price, in 8 steps.</li>
      <li>How jumpy the market is: the gap between the live price and the 30-minute average, in 4 steps.</li>
      <li>The owner's strategy: steady, dips/rises only, smart or ladder.</li></ul></div>
    <div><h2>Checked, not trusted</h2><p>The netlist was checked against the written rules for all 65,536 possible inputs before tape-out, then again against the live processor. The vault still enforces every money rule in Solidity too, so even a wrong answer from a chip could not exceed your limits or send funds anywhere else.</p>
      <p>Latch's first chip, safety circuit #${C.circuitId} (13 NAND gates), ran the earlier classic vaults. Those are retired; every vault now uses circuit #${CID2}.</p>
      <p><a href="${C.repo}/tree/main/circuits" target="_blank" rel="noopener">Read the circuit source and its checks</a></p></div>
  </section>`;
}

/* ---------- Try it (no wallet) ---------- */
/** What a vault with these settings would do at this moment, from the live pool and the real chip. */
function tryDecision(t) {
  const m = t.mkt; if (!m) return null;
  const ref = Number(t.ref), limit = Number(t.limit), base = Number(t.base);
  const depth = depthOf(m.avg, ref, t.dir);
  const vol = m.gap < 15 ? 0 : m.gap < 35 ? 1 : m.gap < 60 ? 2 : 3;
  const priceOk = (t.dir === 0 ? m.avg <= limit : m.avg >= limit) && m.gap <= 100;
  const input = pack({ safety: priceOk ? SAFE : SAFE & ~8, depth, vol, mode: t.mode });
  return { depth, vol, priceOk, input, ...evalChip(input), base };
}
function pageTry() {
  const t = S.t; const dir = t.dir; const u = dir === 0 ? 'USDT0' : 'OKB';
  if (!t.ref && S.price) { t.ref = (Math.round(S.price * (dir === 0 ? 1.12 : 0.9) * 10) / 10).toString(); t.limit = (dir === 0 ? Math.ceil(S.price * 1.2) : Math.floor(S.price * 0.85)).toString(); }
  const r = tryDecision(t); const m = t.mkt;
  const seg = (k, list, cur) => `<div class="seg" role="radiogroup">${list.map((l, i) => `<button role="radio" aria-checked="${i === cur}" class="${i === cur ? 'on' : ''}" data-a="t" data-k="${k}" data-v="${i}">${esc(l)}</button>`).join('')}</div>`;
  let verdict = 'Reading the market…', sub = '';
  if (m && r) {
    const amtStr = r.allow ? `${trim(r.base * r.k)} ${u}` : '';
    verdict = r.allow ? `${dir === 0 ? 'Buy' : 'Sell'} ${r.k}× · ${amtStr}` : 'Wait';
    sub = !r.priceOk ? (dir === 0 ? `OKB's 30-minute average (${P(m.avg)}) is above your ceiling of ${P(Number(t.limit))}.` : `OKB's 30-minute average (${P(m.avg)}) is under your floor of ${P(Number(t.limit))}.`)
      : !r.allow ? (r.vol === 3 && t.mode >= 2 ? 'The market is very jumpy right now, so this strategy waits.' : `OKB is ${depthWord(r.depth, dir)} (${P(Number(t.ref))}), so this strategy waits.`)
      : `OKB is ${depthWord(r.depth, dir)} (${P(Number(t.ref))}) and the market is ${VOLS[r.vol]}, so circuit #${CID2} picks ${r.k}× your base amount.`;
  }
  return `<section class="wrap block"><h1 class="pg">Try it: what would my vault do right now?</h1>
    <p class="lead-s">No wallet needed. Pick a job and a strategy, and see what a Latch vault would do at this moment, using the live Uniswap price and the real chip on X Layer.</p>
    <div class="split try">
      <div class="form">
        <div class="ctl-row"><span class="ctl-l">Job</span>${seg('dir', ['Buy OKB', 'Take profit'], dir)}</div>
        <div class="ctl-row"><span class="ctl-l">Strategy</span>${seg('mode', MODES[dir].map((x) => x.name), t.mode)}</div>
        <p class="fine">${esc(MODES[dir][t.mode].line)}</p>
        <label>Base amount per trade (${u})<input id="t-base" data-t="base" type="number" step="any" inputmode="decimal" value="${esc(t.base)}"></label>
        <label>Reference price<input id="t-ref" data-t="ref" type="number" step="any" inputmode="decimal" value="${esc(t.ref)}"><small>Moves are measured from here.</small></label>
        <label>${dir === 0 ? 'Never pay more than' : 'Never sell under'}<input id="t-limit" data-t="limit" type="number" step="any" inputmode="decimal" value="${esc(t.limit)}"></label>
      </div>
      <div class="chipw ${r?.allow ? 'allow' : 'deny'}">
        <dl class="facts">
          <div><dt>30-minute average</dt><dd class="num">${m ? P(m.avg) : '…'}</dd></div>
          <div><dt>Live price</dt><dd class="num">${m ? P(m.spot) : '…'}</dd></div>
          <div><dt>Move vs reference</dt><dd>${r ? esc(r.depth === 0 ? 'none' : DEPTHS[r.depth]) : '…'}</dd></div>
          <div><dt>Market</dt><dd>${r ? esc(VOLS[r.vol]) : '…'}</dd></div>
        </dl>
        ${r ? gateGrid(r.gates, true) : ''}
        <div class="verdict" aria-live="polite"><p class="verdict-word">${esc(verdict)}</p><p class="verdict-sub">${esc(sub)}</p>
          ${r ? `<p class="die-sub hex">chip input 0x${r.input.toString(16).padStart(4, '0')}</p>` : ''}
          <div class="row gap" style="flex-wrap:wrap"><button class="btn quiet sm" data-a="tAsk">${t.live === 'asking' ? 'Asking the chain…' : t.live ? `Chain says: ${esc(t.live)}` : 'Ask the real chip'}</button><button class="btn quiet sm" data-a="tRefresh">Refresh price</button><button class="btn primary sm" data-a="tCreate">Create this vault</button></div></div>
        <p class="fine">Assumes your vault is funded, inside its limits and not paused. A real vault re-checks all of this, plus the worst fill price, at the moment of the trade.</p>
      </div>
    </div></section>`;
}

/* ---------- Demo mode: the whole journey with play money, nothing on chain ----------
 * Same rules as a real vault, run in the browser: the live OKB price from Uniswap on X Layer, and the very
 * netlist of circuit #2 (101 NAND gates) to size each trade. Saved in this browser only. */
const DEMO_KEY = 'latch.demo.v1';
const demoFresh = () => ({ usdt: 100, okb: 1, vaults: [], log: [], shift: 0, mood: -1, nextId: 1, day: 1,
  form: { dir: 0, mode: 2, base: '2', ref: '', limit: '', perTx: '', daily: '' } });
function demoState() {
  if (!S.demo) { try { S.demo = JSON.parse(localStorage.getItem(DEMO_KEY) || 'null'); } catch { S.demo = null; } }
  if (!S.demo || !S.demo.form) S.demo = demoFresh();
  return S.demo;
}
const demoSave = () => { try { localStorage.setItem(DEMO_KEY, JSON.stringify(S.demo)); } catch { /* private mode: keep in memory */ } };
const volOfGap = (gap) => (gap < 15 ? 0 : gap < 35 ? 1 : gap < 60 ? 2 : 3);
function demoMarket() {
  const D = demoState(), m = S.t.mkt; if (!m) return null;
  const price = m.avg * (1 + D.shift / 100);
  return { live: m.avg, price, vol: D.mood >= 0 ? D.mood : volOfGap(m.gap) };
}
const dAmt = (n, dir) => (dir === 0 ? P(n) + ' USDT0' : trim(Math.round(n * 1e4) / 1e4) + ' OKB');
/** One vault, one check: exactly the order a real vault follows (rules → chip → limits → fill). */
function demoCheck(v, mk) {
  const ref = v.ref, dir = v.dir;
  if (v.paused) return { allow: false, why: 'Paused by you.', gates: null };
  const priceOk = dir === 0 ? mk.price <= v.limit : mk.price >= v.limit;
  const depth = depthOf(mk.price, ref, dir);
  const input = pack({ safety: priceOk ? SAFE : SAFE & ~8, depth, vol: mk.vol, mode: v.mode });
  const r = evalChip(input);
  const base = { input, gates: r.gates, depth, vol: mk.vol, k: r.k };
  if (!priceOk) return { ...base, allow: false, why: dir === 0 ? `OKB (${P(mk.price)}) is above your ceiling of ${P(v.limit)}.` : `OKB (${P(mk.price)}) is under your floor of ${P(v.limit)}.` };
  if (!r.allow || !r.k) return { ...base, allow: false, why: mk.vol === 3 && v.mode >= 2 ? 'The market is very jumpy, so this strategy waits.' : `OKB is ${depthWord(depth, dir)} (${P(ref)}), so this strategy waits.` };
  const want = Math.min(v.base * r.k, v.perTx, v.daily - v.spent, v.balance);
  if (v.daily - v.spent < v.base) return { ...base, allow: false, why: 'Today’s limit is used up. Tap “Next day”.' };
  if (v.balance < v.base) return { ...base, allow: false, why: 'Not enough money in the vault. Add some.' };
  return { ...base, allow: true, amount: want, why: `OKB is ${depthWord(depth, dir)} and the market is ${VOLS[mk.vol]}: the chip says ${r.k}×.` };
}
function demoRun() {
  const D = demoState(), mk = demoMarket(); if (!mk) return;
  let traded = 0;
  for (const v of D.vaults) {
    const c = demoCheck(v, mk); v.last = { ...c, gates: undefined, at: Date.now() };
    if (!c.allow) continue;
    const fee = c.amount * 0.01, net = c.amount - fee;
    if (v.dir === 0) { const got = net / mk.price; v.balance -= c.amount; v.out += got; D.okb += got; D.log.unshift({ id: v.id, dir: 0, k: c.k, inn: c.amount, out: got, price: mk.price, day: D.day }); }
    else { const got = net * mk.price; v.balance -= c.amount; v.out += got; D.usdt += got; D.log.unshift({ id: v.id, dir: 1, k: c.k, inn: c.amount, out: got, price: mk.price, day: D.day }); }
    v.spent += c.amount; v.trades++; traded++;
  }
  D.log = D.log.slice(0, 30);
  D.note = traded ? `Latch's agent made ${traded} trade${traded > 1 ? 's' : ''}.` : 'Latch’s agent checked: no trade right now. Each vault says why.';
  demoSave();
}
function pageDemo() {
  const D = demoState(), f = D.form, m = S.t.mkt, mk = demoMarket(), dir = f.dir;
  const u = dir === 0 ? 'USDT0' : 'OKB';
  if (m && !f.ref) { f.ref = (Math.round(m.avg * 10) / 10).toString(); f.limit = (dir === 0 ? Math.ceil(m.avg * 1.2) : Math.floor(m.avg * 0.85)).toString(); }
  const seg = (k, list, cur) => `<div class="seg" role="radiogroup">${list.map((l, i) => `<button role="radio" aria-checked="${i === cur}" class="${i === cur ? 'on' : ''}" data-a="dm" data-k="${k}" data-v="${i}">${esc(l)}</button>`).join('')}</div>`;
  const card = (v) => {
    const c = mk ? demoCheck(v, mk) : null;
    return `<article class="vault demo-v"><header class="vault-head"><span class="vault-icon">${v.dir === 0 ? ICON.buy : ICON.sell}</span>
      <div><h3>Demo vault ${v.id} · ${v.dir === 0 ? 'Buy OKB' : 'Take profit'} · ${esc(MODES[v.dir][v.mode].name)}</h3>
      <p class="muted">${esc(describe(v.dir, v.mode, String(v.base), v.ref, v.limit, '0'))}</p></div>
      <span class="status ${v.paused ? 'paused' : v.balance >= v.base ? 'live' : 'wait'}">${v.paused ? 'Paused' : v.balance >= v.base ? 'On' : 'Empty'}</span></header>
      <dl class="vault-stats">
        <div><dt>${v.dir === 0 ? 'USDT0' : 'OKB'} left</dt><dd class="num">${v.dir === 0 ? P(v.balance) : trim(Math.round(v.balance * 1e4) / 1e4)}</dd></div>
        <div><dt>${v.dir === 0 ? 'OKB bought' : 'USDT0 taken'}</dt><dd class="num">${v.dir === 0 ? trim(Math.round(v.out * 1e6) / 1e6) : P(v.out)}</dd></div>
        <div><dt>Trades</dt><dd class="num">${v.trades}</dd></div>
        <div><dt>Used today (${v.dir === 0 ? 'USDT0' : 'OKB'})</dt><dd class="num">${v.dir === 0 ? P(v.spent) : trim(v.spent)} of ${v.dir === 0 ? P(v.daily) : trim(v.daily)}</dd></div>
      </dl>
      ${c ? `<div class="demo-dec ${c.allow ? 'allow' : 'deny'}"><div><p class="verdict-word">${c.allow ? `${v.dir === 0 ? 'Buy' : 'Sell'} ${c.k}× · ${dAmt(c.amount, v.dir)}` : 'Wait'}</p><p class="verdict-sub">${esc(c.why)}</p></div>${c.gates ? gateGrid(c.gates, true) : ''}</div>` : ''}
      ${v.balance < v.base ? `<p class="empty-note">This vault is empty. Add ${v.dir === 0 ? 'USDT0' : 'OKB'} to start.</p>` : ''}
      <div class="actions">
        <button class="btn primary sm" data-a="dmAdd" data-id="${v.id}">Add ${v.dir === 0 ? '10 USDT0' : '0.1 OKB'}</button>
        <button class="btn quiet sm" data-a="dmPause" data-id="${v.id}">${v.paused ? 'Resume' : 'Pause'}</button>
        <button class="btn quiet sm" data-a="dmWithdraw" data-id="${v.id}">Withdraw all</button>
      </div></article>`;
  };
  return `<section class="wrap block">
    <div class="demo-banner" role="note"><b>Demo mode.</b> Play money, no wallet, nothing is sent on chain. The OKB price is live from Uniswap on X Layer, and every trade is sized by the same circuit #${CID2} netlist that is on chain.</div>
    <div class="row between wrapr"><h1 class="pg">Try the whole journey</h1><button class="btn quiet sm" data-a="dmReset">Start over</button></div>
    <dl class="facts wide demo-wallet"><div><dt>Your play wallet</dt><dd class="num">${P(D.usdt)} USDT0</dd></div><div><dt>&nbsp;</dt><dd class="num">${trim(Math.round(D.okb * 1e4) / 1e4)} OKB</dd></div><div><dt>Day</dt><dd class="num">${D.day}</dd></div></dl>
    <div class="split">
      <div class="form"><h2>1. Make a vault</h2>
        <div class="ctl-row"><span class="ctl-l">Job</span>${seg('dir', ['Buy OKB', 'Take profit'], dir)}</div>
        <div class="ctl-row"><span class="ctl-l">Strategy</span>${seg('mode', MODES[dir].map((x) => x.name), f.mode)}</div>
        <p class="fine">${esc(MODES[dir][f.mode].line)}</p>
        <label>Base amount per trade (${u})<input data-dm="base" type="number" step="any" inputmode="decimal" value="${esc(f.base)}"></label>
        <label>Reference price<input data-dm="ref" type="number" step="any" inputmode="decimal" value="${esc(f.ref)}"><small>Moves are measured from here. It starts at today's price.</small></label>
        <label>${dir === 0 ? 'Never pay more than' : 'Never sell under'}<input data-dm="limit" type="number" step="any" inputmode="decimal" value="${esc(f.limit)}"></label>
        <button class="btn primary" data-a="dmCreate">Create demo vault</button>
        <p class="fine">It starts with ${dir === 0 ? '20 USDT0' : '0.5 OKB'} from your play wallet. Most per trade: 3× the base; most per day: 6× the base.</p>
      </div>
      <div><h2>2. Move the market</h2>
        <dl class="facts"><div><dt>Live OKB price (30-min average)</dt><dd class="num">${m ? P(m.avg) : '…'}</dd></div><div><dt>Price your vaults see</dt><dd class="num">${mk ? P(mk.price) : '…'}</dd></div></dl>
        <label class="form">Pretend OKB moves: <b class="num">${D.shift > 0 ? '+' : ''}${D.shift}%</b><input type="range" min="-45" max="45" step="1" value="${D.shift}" data-a="dmShift" aria-label="Pretend OKB moves by this percent"></label>
        <div class="ctl-row"><span class="ctl-l">Market</span>${seg('mood', ['Live', ...VOLS], D.mood + 1)}</div>
        <h2 class="sub">3. Let Latch's agent check</h2>
        <p class="fine">A real vault is checked every minute. Here you press the button.</p>
        <div class="row gap wrapr"><button class="btn primary" data-a="dmRun" ${D.vaults.length ? '' : 'disabled'}>Let the agent check now</button><button class="btn quiet" data-a="dmDay">Next day</button></div>
        ${D.note ? `<p class="note-in" role="status">${esc(D.note)}</p>` : ''}
      </div>
    </div></section>
  ${D.vaults.length ? `<section class="wrap block"><h2>Your demo vaults</h2>${D.vaults.map(card).join('')}</section>` : ''}
  ${D.log.length ? `<section class="wrap block"><h2>Demo trades</h2><ul class="feed">${D.log.map((t) => `<li><span class="tag ${t.dir === 0 ? 'buy' : 'sell'}">${t.dir === 0 ? 'Bought' : 'Sold'}</span>
    <span class="what"><b class="num">${t.dir === 0 ? trim(Math.round(t.out * 1e6) / 1e6) : trim(Math.round(t.inn * 1e4) / 1e4)} OKB</b> <span class="muted">for <span class="num">${t.dir === 0 ? P(t.inn) : P(t.out)}</span> USDT0 at ${P(t.price)}</span></span>
    <span class="meta"><span class="kx">chip ${t.k}×</span><span>vault ${t.id} · day ${t.day}</span></span></li>`).join('')}</ul>
    <p class="fine">1% Latch fee included. Real trades also pay Uniswap's 0.05% pool fee and get the pool's real fill.</p></section>` : ''}
  <section class="wrap block"><p>Ready to do it for real? <a href="#/create">Create a vault</a> with your wallet, or see <a href="#/activity">real trades on X Layer</a>.</p></section>`;
}
function demoAct(a, el) {
  const D = demoState(), f = D.form, mk = demoMarket();
  const v = D.vaults.find((x) => x.id === Number(el.dataset.id));
  switch (a) {
    case 'dm': {
      const k = el.dataset.k, val = Number(el.dataset.v);
      if (k === 'mood') D.mood = val - 1;
      else { f[k] = val; if (k === 'dir') { f.mode = Math.min(f.mode, MODES[val].length - 1); f.ref = ''; f.limit = ''; f.base = val === 0 ? '2' : '0.05'; } }
      break;
    }
    case 'dmCreate': {
      const base = Number(f.base), ref = Number(f.ref), limit = Number(f.limit), dir = f.dir;
      if (!(base > 0) || !(ref > 0) || !(limit > 0)) { D.note = 'Enter a base amount, a reference price and a limit above 0.'; break; }
      const start = dir === 0 ? 20 : 0.5;
      if ((dir === 0 ? D.usdt : D.okb) < start) { D.note = 'Your play wallet is too low. Withdraw from a vault or start over.'; break; }
      if (dir === 0) D.usdt -= start; else D.okb -= start;
      D.vaults.unshift({ id: D.nextId++, dir, mode: f.mode, base, ref, limit, perTx: base * 3, daily: base * 6, balance: start, out: 0, spent: 0, trades: 0, paused: false });
      D.note = `Demo vault ${D.nextId - 1} is live with ${dir === 0 ? '20 USDT0' : '0.5 OKB'}. Now move the market and let the agent check.`;
      break;
    }
    case 'dmRun': demoRun(); break;
    case 'dmDay': D.day++; D.vaults.forEach((x) => { x.spent = 0; }); D.note = `Day ${D.day}: daily limits reset.`; break;
    case 'dmAdd': if (!v) break; {
      const n = v.dir === 0 ? 10 : 0.1, have = v.dir === 0 ? D.usdt : D.okb;
      if (have < n) { D.note = 'Not enough in your play wallet.'; break; }
      if (v.dir === 0) D.usdt -= n; else D.okb -= n; v.balance += n; D.note = `Added ${dAmt(n, v.dir)} to vault ${v.id}.`;
      break;
    }
    case 'dmPause': if (v) { v.paused = !v.paused; D.note = v.paused ? `Vault ${v.id} paused: nothing trades until you resume.` : `Vault ${v.id} resumed.`; } break;
    case 'dmWithdraw': if (v) { if (v.dir === 0) D.usdt += v.balance; else D.okb += v.balance; D.note = `Withdrew ${dAmt(v.balance, v.dir)} from vault ${v.id} back to your play wallet. Only the owner can do this, any time.`; v.balance = 0; } break;
    case 'dmReset': S.demo = demoFresh(); break;
    default: return false;
  }
  demoSave(); render(); return true;
}

/* ---------- Activity ---------- */
function histTable(rows) {
  return `<div class="scroll"><table class="hist"><thead><tr><th>Trade</th><th>Paid</th><th>Received</th><th>Size</th><th>Avg price</th><th>Transaction</th></tr></thead><tbody>${rows.map((x) => `<tr>
    <td>${x.dir === 0 ? 'Buy' : 'Take profit'}</td><td class="num">${amt(x.inn, x.dir, x.pair)}</td><td class="num">${outAmt(x.out, x.dir, x.pair)}</td>
    <td class="num">${x.version === 2 ? x.k + '×' : 'fixed'}</td><td class="num">${price6(x.price)}</td><td>${link(x.hash, 'tx')}</td></tr>`).join('')}</tbody></table></div>`;
}
/** The chip's working for one real trade: the 16 bits the chain recorded, what the browser makes of them,
 *  and what the live processor answers for the same input today. Nothing here is taken on trust. */
function proofPanel(f) {
  const r = evalChip(f.inputs);
  const word = (allow, k) => (allow ? `${f.dir === 0 ? 'buy' : 'sell'} ${k}×` : 'wait');
  const mine = word(r.allow, r.k); const chain = word(true, f.k);
  const dep = (f.inputs >> 7) & 7, vol = (f.inputs >> 10) & 3, mode = (f.inputs >> 12) & 3;
  const hex = '0x' + f.inputs.toString(16).padStart(4, '0');
  return `<div class="proof" id="proof-${esc(f.hash)}">
    <p class="chip-line">Chip input <span class="num">${hex}</span> · circuit #${CID2}, ${GATE_COUNT} NAND gates · ${link(C.processor, 'address', 'processor on chain')}</p>
    <ul class="checks">${SAFETY.map(([l, b, inv]) => { const on = (f.inputs >> b) & 1; const pass = inv ? !on : !!on; return `<li class="${pass ? 'ok' : 'bad'}">${esc(inv ? 'Not paused by the owner' : l)}</li>`; }).join('')}</ul>
    <dl class="facts">
      <div><dt>Move</dt><dd>${esc(depthWord(dep, f.dir))}</dd></div>
      <div><dt>Market</dt><dd>${esc(VOLS[vol])}</dd></div>
      <div><dt>Strategy</dt><dd>${esc(MODES[f.dir][mode].name)}</dd></div>
    </dl>
    <ul class="plain proof-r">
      <li><b>The chain recorded:</b> ${esc(chain)}</li>
      <li class="${mine === chain ? 'ok' : 'bad'}"><b>The same netlist, re-run in your browser:</b> ${esc(mine)}${mine === chain ? ' — matches' : ' — does not match'}</li>
      <li><b>The live processor, asked now:</b> ${S.proofLive === 'asking' ? 'asking the chain…' : S.proofLive ? esc(S.proofLive) + (S.proofLive === chain ? ' — matches' : '') : '<button class="btn quiet sm" data-a="proofAsk">Ask it</button>'}</li>
    </ul>
    <p class="fine">The vault passed these 16 bits to <span class="num">eval(${CID2}, ${hex})</span> in the same transaction as the trade. Anyone can send that call and get the same answer.</p>
  </div>`;
}

function feedList(rows) {
  return `<ul class="feed">${rows.map((f) => {
    const open = f.version === 2 && S.proofOf === f.hash, p = f.pair || MAIN;
    return `<li class="${open ? 'open' : ''}"><span class="tag ${f.dir === 0 ? 'buy' : 'sell'}">${f.dir === 0 ? 'Bought' : 'Sold'}</span>
    <span class="what"><b class="num">${coin(f.dir === 0 ? f.out : f.inn, 4, p)} ${p.base.name}</b> <span class="muted">for <span class="num">${f.dir === 0 ? usd(f.inn) : usd(f.out)}</span> ${p.quote.symbol}</span></span>
    <span class="meta"><span class="kx">${f.version === 2 ? 'chip ' + f.k + '×' : 'chip checked'}</span>${f.version === 2 ? `<button class="lnk proof-t" data-a="proof" data-h="${esc(f.hash)}" aria-expanded="${open}" aria-controls="proof-${esc(f.hash)}">${open ? 'Hide the chip’s working' : 'Check this trade'}</button>` : ''}${link(f.hash, 'tx', 'transaction')}</span>
    ${open ? proofPanel(f) : S.proofFail === f.hash ? '<p class="err" role="alert">Could not read that trade from the chain. Try again in a moment.</p>' : ''}</li>`;
  }).join('')}</ul>`;
}
function pageActivity() {
  const n = S.net;
  return `<section class="wrap block"><h1 class="pg">Activity</h1>
    <dl class="facts wide">
      <div><dt>Trades checked by chip</dt><dd class="num">${n ? n.trades : '…'}</dd></div>
      <div><dt>OKB bought</dt><dd class="num">${n ? okb(n.okb, 4) : '…'}</dd></div>
      <div><dt>USDT0 spent on OKB</dt><dd class="num">${n ? usd(n.usdtIn) : '…'}</dd></div>
      <div><dt>Profit taken (USDT0)</dt><dd class="num">${n ? usd(n.profit) : '…'}</dd></div>
      <div><dt>Vaults</dt><dd class="num">${n ? `${n.vaults}` : '…'}</dd></div>
    </dl>
    <h2 class="sub">Latest trades on X Layer</h2>
    ${S.feed == null ? '<p class="muted">Loading trades from the chain…</p>' : S.feed.length ? feedList(S.feed) : '<p class="muted">No trades yet.</p>'}
    ${n && n.classic.trades > 0n ? `<p class="fine">Not counted above: ${n.classic.trades} earlier ${n.classic.trades === 1n ? 'trade' : 'trades'} (${usd(n.classic.usdtIn)} USDT0 for ${okb(n.classic.okb, 4)} OKB) from Latch's retired earlier vaults (${n.classic.trades > (n.classic.old2 || 0n) ? `classic vaults, safety circuit #${C.circuitId}: ${link(C.factory, 'address', 'classic factory')}` : ''}${n.classic.trades > (n.classic.old2 || 0n) && n.classic.old2 ? '; ' : ''}${n.classic.old2 ? `an earlier version of today's vault: ${link(C.factory2Old, 'address', 'earlier factory')}` : ''}).</p>` : ''}
    ${PAIRS.length > 1 ? `<p class="fine">The totals above are for OKB/USDT0. Other pairs: ${S.pairNet ? `${S.pairNet.reduce((n, x) => n + x.trades, 0n)} trades in ${S.pairNet.length} vaults` : '…'}, from the ${PAIRS.slice(1).map((p) => link(p.factory, 'address', pairName(p))).join(', ')} vault factories.</p>
    ` : ''}<p class="fine">Read live from the chain. Contracts: ${link(C.factory2, 'address', 'vault factory')} · ${link(C.processor, 'address', 'TapeOut processor')}</p></section>`;
}

/* ---------- Safety ---------- */
const AGENT_VAULT = '0x367F3EB73E6C5e7883Aa7D1db76Cb29C11E710b7';
const AGENT_WALLET = '0xFd6Afa2b7b7F50Be33050d5adB118fcD85b3721C'; // the OKX Agentic Wallet used in the tests
function pageAgents() {
  const cmd = (t) => `<pre class="cmd"><code>${esc(t)}</code></pre>`;
  return `<section class="wrap block"><h1 class="pg">Agents</h1>
    <p class="lead-s">Two kinds of agent work with Latch. Neither can take your money: the vault and the chip enforce every rule, whoever asks.</p>
    <div class="split">
      <div><h2>Latch's agent runs your vault</h2>
        <p>Every minute, Latch's agent asks each vault whether to trade. If the chip says yes, it sends the trade and pays the gas. It follows your rules; it cannot change them.</p>
        <ul class="plain"><li>It can only trigger trades your rules allow, inside your price limit and about 1% of the market, into your wallet</li><li>It can't withdraw, raise a limit or change where money goes</li><li>Prefer your own? Pick “Use my own agent” when you create a vault</li></ul>
      </div>
      <div><h2>Your AI agent can manage vaults for you</h2>
        <p>With the <b>OKX Agentic Wallet</b>, an AI assistant (Claude Code, Cursor, Codex and others) creates and manages Latch vaults when you ask in plain words. The wallet keeps the keys; the AI never sees them, and you confirm every step that moves money.</p>
        <p class="fine">Tested on mainnet: an OKX Agentic Wallet created vault ${link(AGENT_VAULT)} this way, and GitHub Copilot, given only the skill, created vault ${link('0xB7e0B824Da8C744A55a6950cC7863960B1A33F65')} (both on the earlier vault version, now retired).</p>
      </div>
    </div>
    <h2 class="sub">Set it up</h2>
    <ol class="steps-l">
      <li>Set up the OKX Agentic Wallet (OKX's Onchain OS) with your AI assistant.</li>
      <li>Add the Latch skill:${cmd('npx skills add sollid-web/latch')}It installs the <code>latch</code> tool from npm (${C.npm ? `<a href="${esc(C.npm)}" target="_blank" rel="noopener">latch-xlayer</a>` : '<code>latch-xlayer</code>'}) the first time.</li>
      <li>Ask in plain words. For example:</li>
    </ol>
    <div class="chat">
      <p class="you">Make me a Latch vault that buys OKB on dips. 1 USDT0 a time, never above $100.</p>
      <p class="ai">OKB is 82.10 now. A Smart vault would buy 1 USDT0 today and more on bigger dips, at most 3 USDT0 a day. Create it? You'll confirm in your Agentic Wallet.</p>
      <p class="you">Yes. Then add 5 USDT0.</p>
      <p class="ai">Done: vault 0x…, funded with 5 USDT0. Latch's agent checks it every minute.</p>
    </div>
    <p class="fine">Illustrative conversation. The assistant uses the <code>latch</code> tool: check the market, preview the chip, create, fund, pause, change strategy, withdraw. The tool only prepares transactions; the Agentic Wallet signs them after you confirm.</p>
    <h2 class="sub">Latch on the command line</h2>
    <p>No AI needed. Install once with <code>npm i -g latch-xlayer</code> and the command is just <code>latch</code> (<code>latch market</code>, <code>latch try …</code>), or run any command without installing, as below. Asking about the market, the chip and any vault needs no wallet and no sign-up:</p>
    ${cmd('npx -y latch-xlayer market')}
    <p class="fine">Live OKB price as the vaults see it: Uniswap now, its 30-minute average, and whether the market is calm or jumpy.</p>
    ${cmd('npx -y latch-xlayer try --dir buy --mode smart --ref 85 --limit 95 --base 1')}
    <p class="fine">What a vault with these settings would do right now. The answer comes from the real chip on X Layer.</p>
    ${cmd('npx -y latch-xlayer vaults --owner ' + AGENT_WALLET)}
    <p class="fine">Every vault a wallet owns: settings, balance, what the chip sees and its next move. (<code>latch status --vault …</code> shows one.)</p>
    <p class="mt">The same tool also creates, funds, pauses and withdraws (<code>latch --help</code> lists everything). For those it only prepares the transaction: your OKX Agentic Wallet signs it, so the tool never touches a key.</p>
    <h2 class="sub">What an AI agent can't do</h2>
    <ul class="plain"><li>Spend more than your per-trade and daily limits, or pay above your ceiling</li><li>Send the output anywhere but the wallet fixed when the vault was made</li><li>Take money out of a vault it doesn't own</li></ul>
    <p class="mt"><a href="${esc(C.repo)}/tree/main/plugin/latch-plugin" target="_blank" rel="noopener">The Latch skill and tool, with its source</a></p>
  </section>`;
}

// Roadmap: every status here must be true today. Live = on mainnet now; In progress = work pushed and tested on a branch;
// Next = the job after that; Planned = not started. Change a status only when the work behind it changes.
const MULTI = 'https://github.com/sollid-web/latch/blob/multi-asset/docs/MULTI-ASSET.md';
function pageRoadmap() {
  const ST = { live: 'Live', prog: 'In progress', next: 'Next', plan: 'Planned' };
  const stages = [
    ['live', 'Taped out', 'Strategy circuit #' + CID2 + ' runs on X Layer, and every vault trade is sized by it.'],
    ['live', 'Proven on mainnet', 'Real vaults, real trades, an audit whose bugs were fixed, two locks on every trade.'],
    ['prog', 'More markets', 'BTC, ETH and SOL. Today’s contracts already pass 80 tests for them.'],
    ['next', 'Deeper liquidity', 'Route trades across X Layer’s pools and split big orders over time.'],
    ['plan', 'Trusted with more', 'A professional security audit, and lower fees for high volume.'],
    ['prog', 'Everywhere you are', 'Latch in Telegram (@okblatchbot) with a message when your vault trades. Next: an OKX Wallet Discover listing.'],
  ];
  const cols = [
    ['For savers', 'Rules you set once, carried out while you’re away.', [
      ['live', 'Buy OKB on dips: Smart, Steady, Dips only, Ladder'],
      ['live', 'Take profit on rises, never below your floor'],
      ['live', 'Demo mode with play money, no wallet'],
      ['live', 'Withdraw any time, even from the on-chain copy'],
      ['prog', 'Vaults for BTC, ETH and SOL', MULTI],
      ['next', 'Bigger trades at better prices'],
      ['live', 'Latch in Telegram, with a message each time your vault trades', TG_BOT],
    ], ['#/create', 'Create a vault']],
    ['For builders and AI agents', 'Everything the site does, from a terminal or a prompt.', [
      ['live', 'The latch command-line tool on npm', 'https://www.npmjs.com/package/latch-xlayer'],
      ['live', 'A skill for the OKX Agentic Wallet'],
      ['live', 'Run your own agent for your own vault'],
      ['prog', 'Tests for every new asset, open on GitHub', MULTI],
      ['plan', 'Pick the asset on every command'],
    ], ['#/agents', 'Use Latch from code']],
    ['For X Layer', 'Activity on X Layer that anyone can check.', [
      ['live', 'Every trade decided on chain by a TapeOut circuit'],
      ['live', 'The whole site also served from X Layer (DeWEB)'],
      ['live', 'Every contract open and verified'],
      ['plan', 'A professional security audit'],
      ['plan', 'Lower fee tiers for high volume'],
      ['plan', 'Listed in OKX Wallet Discover'],
    ], ['#/activity', 'See the trades']],
  ];
  const pill = (k) => `<span class="rm-pill ${k}">${ST[k]}</span>`;
  return `<section class="wrap block rm-hero">
      <p class="rm-kick">Where Latch is going</p>
      <h1 class="pg">One chip today. Every market next.</h1>
      <p class="lead-s">Latch started with OKB on X Layer and keeps going after the hackathon. Each step below shows where it really stands, with the proof one click away.</p>
      <ol class="rm-track">${stages.map(([k, t, d], i) => `<li class="rm-stage ${k}"><span class="rm-pad" aria-hidden="true"></span>
        <div class="rm-card"><div class="rm-top"><span class="rm-n">${String(i + 1).padStart(2, '0')}</span>${pill(k)}</div><h2>${esc(t)}</h2><p>${esc(d)}</p></div></li>`).join('')}</ol>
    </section>
    <section class="wrap block"><h2 class="sub">What you can use, and what’s coming</h2>
      <div class="rm-cols">${cols.map(([t, d, items, [href, label]]) => `<div class="rm-col"><h3>${esc(t)}</h3><p class="muted">${esc(d)}</p>
        <ul>${items.map(([k, x, url]) => `<li><span>${url ? `<a href="${url}" target="_blank" rel="noopener">${esc(x)}</a>` : esc(x)}</span>${pill(k)}</li>`).join('')}</ul>
        <a class="rm-go" href="${href}">${esc(label)}</a></div>`).join('')}</div>
      <p class="fine">Live means on X Layer mainnet now. In progress means the work is pushed and tested in the open, on the <a href="${MULTI}" target="_blank" rel="noopener">multi-asset branch</a>. Next and Planned are not built yet. Statuses change only when the work does.</p>
    </section>`;
}

function pageSafety() {
  const facts = [
    ['Not paused', 'You haven’t paused the vault.'],
    ['Your vault’s own agent', 'The trade was sent by the agent this vault names, and no one else.'],
    ['Output to your wallet only', 'What the trade buys or sells can only go to the wallet you set, fixed forever.'],
    ['Price inside your limit, market stable', 'The swap price under your ceiling (or above your floor), and the live price within about 1% of the 30-minute average.'],
    ['Size inside your per-trade limit', 'At least the minimum, never more than your most per trade.'],
    ['Inside today’s limit and your spacing', 'Under your daily total, and not sooner than you allowed.'],
    ['Enough money for the trade and the fee', 'The vault holds the amount plus the 1% fee.'],
  ];
  return `<section class="wrap block"><h1 class="pg">Safety</h1>
    <p class="lead-s">Latch is built so that nobody, Latch included, can move your money anywhere but your own wallet.</p>
    <div class="locks">
      <div class="lock"><span class="lock-n">1</span><div><h2>The chip says yes or no</h2>
        <p>Before every trade, your vault sends TapeOut circuit #${CID2} the seven facts below, as they really are. If any one fails, the chip says no, on chain, and the refusal records exactly which fact failed.</p></div></div>
      <div class="lock"><span class="lock-n">2</span><div><h2>The vault checks again</h2>
        <p>The vault’s own code checks the same seven rules a second time. Even a broken chip couldn’t push a trade through: a test with a fake chip that always says yes is stopped every time.</p></div></div>
    </div>
    <h2 class="sub">What every trade must pass</h2>
    <ul class="facts7">${facts.map(([t, d]) => `<li><span class="ok-mark" aria-hidden="true"></span><div><b>${esc(t)}</b><span>${esc(d)}</span></div></li>`).join('')}</ul>
    <p class="fine">Turn any of them off on <a href="#/chip">The chip</a> page and watch the answer change to Wait.</p></section>
  <section class="wrap block"><div class="split">
    <div><h2>What a stolen agent key could do</h2>
      <p>Most trading bots and agents hold your keys. If they are hacked, your account is emptied. With Latch, the worst a stolen agent key can do is trigger the trades your own rules already allow, into your own wallet. The vault refuses to trade at all when the live price is more than about 1% from the 30-minute average, and the fill must clear your ceiling or floor and your vault’s slippage setting, which starts at 1% and you can raise to 5%. So a hostile agent trading at a bad moment on purpose could cost you roughly 1% plus the slippage you set — about 2% on the default settings — never the money itself. Latch can also switch an agent key off for every vault at once; that switch can only stop trades, never move funds.</p>
      <p>Latch’s agent also refuses to trade when Uniswap’s price disagrees with the major exchanges.</p></div>
    <div><h2>What only you can do</h2>
      <ul class="plain"><li>Withdraw everything, any time, even while paused</li><li>Pause and resume</li><li>Change the strategy, reference price, ceiling or floor, and spacing</li><li>Lower your limits (they can never be raised) or switch to your own agent</li></ul></div>
  </div></section>
  <section class="wrap block split">
    <div><h2>If Latch disappears</h2>
      <p>Your money stays in your vault, and only your wallet can take it out. Trading stops without Latch’s agent, but you can still withdraw: from this site, from its copy stored on X Layer itself (<span class="hex">2.2.435.tape</span>), or with Latch’s command-line tool (<code>latch withdraw</code>), which needs no website at all. You can also name your own agent for a vault.</p></div>
    <div><h2>Checked and open</h2>
      <p>Open-source contracts, published with an exact match on Sourcify and verified on OKLink. Tested against Uniswap’s real contract code: 53 checks for the vault, 46 for the agent, 115 for this site and 40 for the command-line tool, plus Slither static analysis. This is not a professional audit: start small.</p>
      <p><a href="${C.repo}" target="_blank" rel="noopener">Read the code, tests and reviews</a></p></div></section>
  <section class="wrap block split">
    <div><h2>Fees</h2><p>1% of each trade, falling to 0.75%, 0.5% and 0.25% as your vault’s volume passes 1,000, 5,000 and 20,000 USDT0. Uniswap’s pool keeps its own 0.05%. No sign-up, deposit or withdrawal fees. Latch’s agent pays the gas for trades; you pay a tiny network fee in OKB when you create, fund or withdraw.</p>
      <p>Your ceiling and floor apply to the <b>swap price</b>, and the fee sits outside them. On a buy it is charged on top of the amount swapped; on a sell it comes out of the proceeds. So the all-in price you end up with can sit above your ceiling, or below your floor, by up to your vault’s current fee rate.</p>
      <h3>Is 1% fair?</h3>
      <p>It is at the top of the range, so here is the comparison rather than a claim. A swap in MetaMask costs about 0.875%, and in Phantom or Rainbow about 0.85% — but that is for one swap you press yourself, while you are awake, with the network fee on top of it. Latch watches the price for you, decides the size, trades at three in the morning if that is when the dip comes, and pays the network fee itself.</p>
      <p>Recurring buys at an exchange are cheaper — Kraken is around 0.2% — but the coins sit in the exchange’s account until you move them, and the same amount is bought whether the price fell 2% or 20%. Here the coins stay in a vault you own, the destination is fixed when you create it and can never be changed, and the amount grows with the size of the dip.</p>
      <p>The closest thing to Latch is DeFi Saver, at 0.25% for automated strategies. They are cheaper to start with, and Latch reaches the same 0.25% once a vault has traded 20,000 USDT0. What you get for the difference is the chip: every trade size is decided by a circuit on chain whose answer for all 65,536 possible inputs is published, and the vault refuses the trade if the chip and its own checks disagree.</p>
      <p>Plainly: if you only want one swap, your wallet is cheaper. If you want a fixed amount every week and you are happy for an exchange to hold it, an exchange is cheaper. Latch is for people who want the buying decided by rules nobody can change behind their back, on coins nobody else can touch. Latch is also newer than any of them and has not had a professional audit yet.</p></div>
    <div><h2>Three ways people lose money that have nothing to do with the market</h2>
      <p>None of these happened to careless amateurs. They happened to competent teams with good reputations, which is rather the point: the answer cannot be “trust a better company”.</p>
      <h3>Somebody else is holding your coins</h3>
      <p>In February 2025 attackers took about $1.5 billion of ETH from Bybit, the largest crypto theft on record. Bybit had two-factor authentication and cold storage. It made no difference, because the coins were in Bybit’s custody and not its users’.</p>
      <p><b>Here:</b> the coins never leave a vault you own. Latch cannot withdraw from it, and neither can the agent. There is no company account holding them, so there is nothing to drain by breaking into a company.</p>
      <h3>The screen lies to you</h3>
      <p>That same theft is worth a second look for <i>how</i> it worked. Attackers reached the file storage of Safe, the multisig service Bybit used, and injected their own JavaScript. Bybit’s signers saw a routine transfer on screen, approved it, and different data went to the hardware wallet underneath. The contracts were never broken. The screen was.</p>
      <p><b>Here:</b> the rules live in the contract, not in this page. The address your coins go to is fixed when you create the vault and can never be changed, by anyone. Caps can be lowered, never raised. If this website were replaced tomorrow by a perfect copy run by a thief, it still could not move your money, because the contract would refuse. The copy of this app published on X Layer itself exists for this reason: a version nobody can quietly swap out, listed on the Roadmap page.</p>
      <h3>The bot is holding your keys</h3>
      <p>Unibot in 2023, Banana Gun in 2024, the 3Commas key leak in 2022. Each had the access needed to move money for its users, and once that access leaked, the users’ own rules stopped mattering.</p>
      <p><b>Here:</b> Latch never has your keys and does not need them. The agent’s only power is to tell the contract that conditions are met; the contract then checks for itself. The worst a stolen agent key can do is trigger a trade your own rules already allow, into your own fixed address.</p>
      <h3>What this does not protect you from</h3>
      <p>A bug in Latch’s own contracts: the chip is checked on all 65,536 inputs and the suites run against Uniswap’s real V3 code, but no software is free of bugs. Losing your own wallet: your vault answers to it, and nobody can recover that for you. The market: a dip can keep dipping. And a deliberately bad moment inside your own limits, which costs about 1% plus your slippage setting rather than nothing.</p></div>
    <div><h2>Risks</h2><p>OKB’s price can keep falling after you buy, or keep rising after you sell. USDT0’s issuer can freeze addresses. Smart contracts can have bugs. Prices come from one Uniswap pool, protected by the 30-minute average and the live-price check.</p></div></section>
  <section class="wrap block faq"><h2>Questions</h2>
    <details><summary>Can Latch take my money?</summary><p>No. Only the wallet that created the vault can withdraw. Latch’s agent can only trigger trades within your rules, into your wallet.</p></details>
    <details><summary>What happened to older vaults?</summary><p>Latch now has one kind of vault, whose chip is asked about the real safety facts on every trade. Vaults made with earlier versions are retired: Latch’s agent no longer trades them, and their owners see only a Withdraw all button. Nothing can lock money inside them.</p></details>
    <details><summary>Why WOKB and not OKB?</summary><p>Uniswap trades the wrapped form of OKB. Each WOKB is always worth 1 OKB and can be unwrapped any time. Add the WOKB token in your wallet to see it.</p></details>
    <details><summary>What is the reference price?</summary><p>The price your strategy measures moves from. A Buy vault with reference 85 sees OKB at 76 as "10% below"; a Take Profit vault with reference 85 sees 98 as "15% above". You can change it any time.</p></details>
    <details><summary>Which wallet do I need?</summary><p>Any wallet that supports X Layer, with a little OKB for network fees. On a computer: a wallet extension such as OKX Wallet or MetaMask, or scan the code with a wallet app on your phone. On a phone: the OKX Wallet app, another WalletConnect wallet, or this page in your wallet app’s browser. Addresses copied from OKX Wallet as XKO… work too.</p></details>
    <details><summary>What happens when the market is jumpy?</summary><p>Smart and ladder strategies trade only the base amount when the live price is 0.35–0.6% away from the 30-minute average, and pause beyond that. Every strategy stops at about 1%.</p></details>
  </section>`;
}

/* ================================================================ render */

function dialogView() {
  const g = S.dialog; if (!g) return '';
  const fields = (g.fields || []).map((f) => f.options
    ? `<label class="form">${esc(f.label)}<select id="dg-${f.id}">${f.options.map(([v, l]) => `<option value="${esc(v)}" ${String(f.value) === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>${f.hint ? `<small>${esc(f.hint)}</small>` : ''}</label>`
    : `<label class="form">${esc(f.label)}<input id="dg-${f.id}" type="number" step="any" inputmode="decimal" value="${esc(f.value)}">${f.hint ? `<small>${esc(f.hint)}</small>` : ''}</label>`).join('');
  return `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="dg-t"><form class="sheet small" data-form="dialog">
    <div class="row between"><h2 id="dg-t">${esc(g.title)}</h2><button type="button" class="x" data-a="closeDialog" aria-label="Close">×</button></div>
    ${g.text ? `<p class="dlg-text">${g.text}</p>` : ''}<div class="form">${fields}</div>
    ${S.error ? `<p class="err" role="alert">${esc(S.error)}</p>` : ''}
    ${g.kind === 'add' ? gasNote() + fundSteps(g.d) : ''}
    <div class="row end gap"><button type="button" class="btn quiet" data-a="closeDialog">Cancel</button><button type="submit" class="btn ${g.danger ? 'danger' : 'primary'}" ${S.busy ? 'disabled' : ''}>${S.busy ? esc(S.busy) + '…' : esc(g.ok)}</button></div>
  </form></div>`;
}

const WALLET_ICON = `<svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"><rect x="3" y="6" width="18" height="13" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M3 9h15a3 3 0 0 1 3 3" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="16.5" cy="13.5" r="1.3" fill="currentColor"/></svg>`;
const SCAN_ICON = `<svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"><path d="M4 9V5h4M16 5h4v4M20 15v4h-4M8 19H4v-4" fill="none" stroke="currentColor" stroke-width="1.6"/><rect x="8" y="8" width="3" height="3" fill="currentColor"/><rect x="13" y="8" width="3" height="3" fill="currentColor"/><rect x="8" y="13" width="3" height="3" fill="currentColor"/><rect x="13" y="13" width="3" height="3" fill="currentColor"/></svg>`;
const PHONE_ICON = `<svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"><rect x="6.5" y="2.5" width="11" height="19" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10.5 18.5h3" stroke="currentColor" stroke-width="1.6"/></svg>`;
function pickerView() {
  const pk = S.picker; if (!pk) return '';
  const mobile = isMobile();
  const option = (id, icon, name, hint) => `<li><button class="wopt" data-a="pick" data-id="${esc(id)}" ${pk.busy ? 'disabled' : ''}>
      <span class="wico">${icon}</span><span class="wtxt"><b>${esc(name)}</b>${hint ? `<small>${hint}</small>` : ''}</span></button></li>`;
  let body;
  if (pk.step === 'wc') {
    body = `<p class="dlg-text">Open your wallet app on your phone and scan this code with its scanner. It works with OKX Wallet, Bitget Wallet, MetaMask, Trust Wallet and other WalletConnect wallets that support X Layer.</p>
      <div class="qr" aria-label="WalletConnect code">${pk.qr || `<span class="muted">${esc(pk.busy || 'Making a code')}…</span>`}</div>
      ${pk.uri ? `<div class="row gap wrapr">${mobile && !inTelegram ? `<a class="btn primary sm" href="${esc(pk.uri)}">Open wallet app</a>` : ''}<button class="btn quiet sm" data-a="copyWc">${pk.copied ? 'Copied' : 'Copy code as a link'}</button></div>
        <p class="fine">After you approve in the wallet, this page connects by itself. ${mobile ? 'On this phone, “Open wallet app” asks which wallet to use.' : ''}</p>` : ''}
      <div class="row between"><button class="btn quiet sm" data-a="wcBack">Back</button></div>`;
  } else {
    const inj = browserWallets();
    const list = inj.map((w) => option(w.id, w.icon ? `<img src="${esc(w.icon)}" alt="" width="28" height="28">` : WALLET_ICON, w.name, '')).join('');
    const scan = hasWalletConnect() ? option('wc', SCAN_ICON, mobile ? 'Other wallet apps' : 'Scan with a phone wallet', mobile ? 'Bitget, MetaMask, Trust and other WalletConnect wallets' : 'QR code for OKX Wallet, Bitget, MetaMask, Trust and other WalletConnect wallets') : '';
    const okxApp = mobile && !C.onchain ? option('okx', PHONE_ICON, 'OKX Wallet app', 'Opens the app to approve, then brings you back') : '';
    body = `${inj.length ? `<h3 class="wgrp">In this browser</h3><ul class="wlist">${list}</ul>` : (mobile ? '' : '<p class="fine">No wallet extension found in this browser. Install OKX Wallet, MetaMask or another wallet extension and reload, or scan with your phone.</p>')}
      ${scan || okxApp ? `<h3 class="wgrp">${mobile ? 'Wallet apps' : 'On your phone'}</h3><ul class="wlist">${okxApp}${scan}</ul>` : ''}
      ${mobile ? `<details class="wmore"><summary>Open Latch inside your wallet app instead</summary>
        <p class="fine">Open the wallet app, go to its browser (Discover), and open this page there. Then tap Connect wallet.</p>
        <div class="row gap wrapr">${inTelegram ? '' : `<a class="btn quiet sm" href="${esc(okxWalletLink())}" rel="noopener">OKX Wallet app</a>`}<a class="btn quiet sm" href="${esc(okxAppLink())}" rel="noopener">OKX app</a><button class="btn quiet sm" data-a="copyLink">${S.copied ? 'Link copied' : 'Copy page link'}</button></div></details>` : ''}
      <p class="fine">Latch runs on X Layer (chain 196). Your wallet needs to support it. Connecting only shares your address; every action asks you to approve it in your wallet.</p>`;
  }
  return `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="pk-t"><div class="sheet small picker">
    <div class="row between"><h2 id="pk-t">${pk.step === 'wc' ? 'Scan with your wallet' : 'Connect a wallet'}</h2><button type="button" class="x" data-a="closePicker" aria-label="Close">×</button></div>
    ${pk.busy && pk.step !== 'wc' ? `<p class="note-in" role="status">${esc(pk.busy)}…</p>${pk.slow ? `${S.walletLink && (!inTelegram || /^https:/.test(S.walletLink)) ? `<div class="row gap wrapr"><button class="btn primary sm" data-a="openWallet">Open OKX Wallet</button></div>` : ''}<p class="fine">OKX Wallet did not come up? Tap <b>Open OKX Wallet</b>${S.walletLink ? '' : ' (it appears in a moment)'}, approve, then come back here. Or use “Open Latch inside your wallet app” below.</p>` : ''}` : ''}
    ${pk.error ? `<p class="err" role="alert">${esc(pk.error)}</p>` : ''}
    ${body}</div></div>`;
}

function mobileHelp() {
  if (!S.mobileHelp) return '';
  return `<section class="wrap note" role="status"><p><b>Open Latch inside your wallet app.</b> Phone browsers can't connect to a wallet directly.</p>
    <ol class="terms" style="margin-top:8px"><li>Tap <b>Open in OKX Wallet app</b> (the Web3 wallet). If your wallet is inside the OKX exchange app, tap <b>Open in OKX app</b>. If nothing opens, tap <b>Copy link</b>.</li><li>Open the <b>OKX Wallet</b> app (or the OKX app, then switch to <b>Wallet</b>).</li><li>Go to <b>Discover</b> (the browser), paste the link and open it.</li><li>Tap <b>Connect wallet</b> there.</li></ol>
    <div class="row gap" style="flex-wrap:wrap">${inTelegram ? '' : `<a class="btn primary sm" href="${esc(okxWalletLink())}" rel="noopener">Open in OKX Wallet app</a>`}<a class="btn quiet sm" href="${esc(okxAppLink())}" rel="noopener">Open in OKX app</a><button class="btn quiet sm" data-a="copyLink">${S.copied ? 'Link copied' : 'Copy link'}</button><button class="btn quiet sm" data-a="hideHelp">Close</button></div></section>`;
}

function render() {
  S.renderPending = false;
  saveDraft();
  const app = document.getElementById('app');
  const focus = document.activeElement?.id;
  const page = { home: pageHome, demo: pageDemo, try: pageTry, create: pageCreate, vaults: pageVaults, chip: pageChip, activity: pageActivity, agents: pageAgents, safety: pageSafety, roadmap: pageRoadmap }[S.page] || pageHome;
  app.innerHTML = header() + `<main id="main">${mobileHelp()}${S.note ? `<p class="wrap note" role="status">${esc(S.note)}</p>` : ''}${page()}</main>
    <footer class="wrap foot"><span>${C.onchain ? 'You are on the on-chain copy of Latch, served from X Layer (DeWEB). ' : ''}Latch runs on X Layer. Every vault trade is sized by TapeOut circuit #${CID2}. Built for the X Layer TapeOut Accelerate hackathon, 2026.${!C.onchain && C.deweb ? ` Also on chain: <a href="${esc(C.deweb.url)}" target="_blank" rel="noopener">${esc(C.deweb.name)}</a>.` : ''}</span><span>${HAS2 ? link(C.factory2, 'address', 'Vault factory') + ' · ' : ''}${docsLink('User guide')} · <a href="${C.repo}" target="_blank" rel="noopener">GitHub</a>${C.onchain ? '' : ` · <a href="${TG_BOT}" target="_blank" rel="noopener">Telegram</a>`}</span><span class="indep">Independent project on X Layer. Not affiliated with OKX.</span></footer>` + mobileNav() + dialogView() + pickerView();
  // the bottom bar scrolls sideways; keep the page you are on visible in it
  const bar = app.querySelector('.nav-m'); const here = bar?.querySelector('a.on');
  if (bar && here) bar.scrollLeft = here.offsetLeft - (bar.clientWidth - here.offsetWidth) / 2;
  // the home story and the ways section live across re-renders (they keep animating instead of restarting)
  app.querySelector('.story-slot')?.replaceWith(storyNode());
  app.querySelector('.ways-slot')?.replaceWith(waysNode());
  if (focus) document.getElementById(focus)?.focus();
  if (S.dialog && !focus) document.querySelector('.sheet input, .sheet select')?.focus();
}

/* ================================================================ routing */

function route() {
  const h = location.hash.replace(/^#\/?/, '');
  const [p, q] = h.split('?');
  const page = PAGES.some(([id]) => id === p) ? p : 'home';
  const changed = page !== S.page;
  const first = !S.routed; S.routed = true;
  S.page = page; S.error = ''; S.open['menu:more'] = false;
  if (page === 'create' && (q === 'buy' || q === 'sell')) { S.c = newCreate(q === 'buy' ? 0 : 1); history.replaceState(null, '', '#/create'); }
  else if (page === 'create' && /^(buy|sell)&/.test(q || '')) { S.c = planned(q); history.replaceState(null, '', '#/create'); }
  else if (page === 'create' && (!S.c || (S.c.step === 4 && !first)) && changed) S.c = newCreate(null);
  render();
  if (changed) window.scrollTo(0, 0);
  if ((page === 'try' || page === 'demo') && (!S.t.mkt || Date.now() - S.t.mkt.at > 60_000)) readLive().then((m) => { S.t.mkt = m; render(); }).catch(() => {});
}
window.addEventListener('hashchange', route);

/* ================================================================ actions */

function readCreateForm() {
  const c = S.c; if (!c) return;
  document.querySelectorAll('[data-c]').forEach((el) => { c[el.dataset.c] = el.type === 'checkbox' ? el.checked : el.value.trim(); });
}
function validateCreate(c) {
  const p = pairOf(c.pair), dec = tokenIn(c.dir, p).decimals;
  let base, perTx, daily;
  try { base = parseUnits(c.base || '0', dec); perTx = parseUnits(c.perTx || '0', dec); daily = parseUnits(c.daily || '0', dec); } catch { return 'Check the amounts: use numbers only.'; }
  const min = c.dir === 0 ? minsOf(p).buy : minsOf(p).sell;
  if (base < min) return `The base amount must be at least ${amt(min, c.dir, p)}.`;
  if (perTx < base) return 'Most per trade must be at least the base amount.';
  if (daily < perTx) return 'Most per day must be at least the most per trade.';
  if (!(Number(c.ref) > 0)) return 'Enter a reference price above 0.';
  if (!(Number(c.limit) > 0)) return `Enter a ${c.dir === 0 ? 'ceiling' : 'floor'} price above 0.`;
  if (!toAddr(c.savings)) return 'The "Send to" address is not valid (a mistyped character, or not 0x followed by 40 letters and numbers). Copy it again from your wallet; OKX Wallet’s XKO… form works too.';
  c.savings = toAddr(c.savings);
  if (treasuryOf(p) && c.savings.toLowerCase() === treasuryOf(p).toLowerCase()) return 'That wallet is Latch’s fee wallet. Choose another wallet to receive the output.';
  if (c.ownBot && !toAddr(c.botAddr)) return 'Your agent address is not valid. Paste an X Layer address: 0x… (or OKX Wallet’s XKO… form).';
  if (c.ownBot) c.botAddr = toAddr(c.botAddr);
  return '';
}
/** An X Layer address as typed or pasted: 0x… or OKX Wallet's XKO… form, any capitalisation, stray spaces.
 *  Returns the checksummed 0x address, or '' if it isn't one. */
function toAddr(x) {
  const raw = String(x || '').replace(/\s+/g, '');
  const t = raw.replace(/^xko/i, '0x');
  if (!/^0x[0-9a-fA-F]{40}$/.test(t)) return '';
  const sum = getAddress(t.toLowerCase());
  // Mixed case in a 0x address is an EIP-55 checksum: if it doesn't match, the address has a typo. Refuse it, because
  // the output wallet can never be changed. All-lower/all-upper and OKX's XKO… form carry no checksum.
  const hex = t.slice(2);
  if (/^0x/i.test(raw) && hex !== hex.toLowerCase() && hex !== hex.toUpperCase() && t !== sum) return '';
  return sum;
}
/** The two ways to put money in a vault, spelled out. */
function fundSteps(d) {
  const p = d.pair || MAIN, tok = tokenIn(d.version === 2 ? d.dir : 0, p).symbol, helper = p.depositor;
  const alias = { USDT0: ' (some wallets call it USDT)', WOKB: ' (wrapped OKB)' }[tok] || '';
  return `<div class="howto">
    <p class="howto-t">Two ways to add money</p>
    <p class="howto-s"><b>1. From this page:</b> enter an amount above and tap <i>Add ${tok}</i>. Your wallet asks you to approve; nothing moves until you do.${helper ? ` The first time, it also asks you to approve Latch's deposit helper, which only moves your own ${tok}, only into Latch vaults, and only when you ask.` : ''} If your wallet answers with an error, use way 2.</p>
    ${helper ? `<p class="fine">Your wallet may call this “Approve Unknown”: it just doesn't have a name for the helper yet. Check the address it shows is ${link(helper)} (source published and verified). It may ask how much to approve: <i>Unlimited</i> approves once; the amount you're adding approves just this time.</p>` : ''}
    <p class="howto-s"><b>2. From your wallet app:</b></p>
    <ol class="howto-l">
      <li>Copy this vault's own address. Every vault has its own, and this is not your wallet's address:<span class="addrbox"><span class="hex">${esc(d.address)}</span><button type="button" class="btn quiet sm" data-a="copyAddr" data-addr="${d.address}">${S.copiedAddr === d.address ? 'Copied' : 'Copy'}</button></span></li>
      <li>In your wallet app, tap <b>Send</b> and pick <b>${tok}</b>${alias} on the <b>X Layer</b> network.</li>
      <li>Paste the address, enter the amount, and confirm.</li>
      <li>Come back here and tap <b>Refresh</b>. The balance shows within a minute.</li>
    </ol>
    <p class="fine">Send only ${tok} on X Layer. Money sent on another network does not reach the vault. Only you can take it out again, with <i>Withdraw all</i>.</p>
  </div>`;
}
function openDialog(d) { S.error = ''; S.dialog = d; render(); }
const dlg = (id) => document.getElementById('dg-' + id)?.value?.trim();

async function runDialog() {
  const g = S.dialog; if (!g) return;
  const d = g.d; let r = null;
  const p = d.pair || MAIN, dir = d.version === 2 ? d.dir : 0, token = tokenIn(dir, p); // classic vaults hold USDT0
  try {
    if (g.kind === 'add') {
      g.fields[0].value = dlg('amt') || '0'; // keep what was typed through re-renders
      const want = parseUnits(g.fields[0].value, token.decimals);
      const held = heldFor(dir, p);
      if (want <= 0n) { S.error = 'Enter an amount above 0.'; return render(); }
      if (held != null && want > held) { S.error = `Your wallet holds ${tokAmt(held, dir, p)}, less than the ${g.fields[0].value} you entered. Lower the amount${dir === 1 && p.base.wrapsOkb ? ' or wrap more OKB first' : ''}.`; return render(); }
      if (d.version === 2) { const strand = await strandCheck(d.address, d.tokenIn, d.dir, want, p); if (strand) { S.error = strand; return render(); } }
      r = await addFunds(d.address, d.version === 2 ? d.tokenIn : C.usdt, want, { normalFee: !!g.retry, pair: p });
      if (!r && S.sendErr && !declined(S.sendErr)) { // e.g. the wallet's free-gas service answered "network error"
        if (!g.retry) { g.retry = true; g.ok = 'Try again with a normal fee'; S.error = 'Your wallet could not send it. Try again with a normal network fee (a fraction of a cent in OKB), or send from your wallet app with the vault address below.'; }
        else S.error = 'Your wallet still could not send it. Copy the vault address below and send ' + token.symbol + ' on X Layer from your wallet app; it lands in the vault the same way.';
        return render();
      }
    }
    if (g.kind === 'strategy') {
      const base = parseUnits(dlg('base') || '0', token.decimals);
      if (base > d.perTxCap) { S.error = `The base amount can be at most your per-trade limit (${amt(d.perTxCap, d.dir, p)}).`; return render(); }
      r = await send('Saving strategy', { address: d.address, abi: VAULT2, functionName: 'setStrategy',
        args: [base, d.perTxCap, d.dailyCap, parseUnits(dlg('ref') || '0', 6), parseUnits(dlg('limit') || '0', 6), BigInt(dlg('spacing') || '0'), Number(dlg('mode'))] });
    }
    if (g.kind === 'withdraw') {
      if (d.version === 1) r = await send('Withdrawing', { address: d.address, abi: VAULT1, functionName: 'withdraw', args: [C.usdt, S.account, MAX] });
      else {
        for (const [t, bal] of [[d.tokenIn, d.balance], [d.tokenOut, d.stuck]]) {
          if (bal > 0n) { r = await send('Withdrawing', { address: d.address, abi: VAULT2, functionName: 'withdraw', args: [t, S.account, MAX] }); if (!r) break; }
        }
      }
    }
  } catch (e) { S.error = plain(e); render(); return; }
  if (r) { S.dialog = null; await refresh(); }
}

async function act(a, el) {
  const card = el.closest('[data-v]'); const v = card?.dataset.v;
  const d = [...S.v2, ...S.v2old, ...S.v1].find((x) => x.address === v);
  S.error = '';
  const c = S.c;
  if (a.startsWith('dm') && a !== 'dmShift' && demoAct(a, el)) return;
  switch (a) {
    case 'connect': return connect();
    case 'refresh': return refresh();
    case 'disconnect': await disconnect(); S.v1 = []; S.v2 = []; S.v2old = []; S.dialog = null; render(); return refresh();
    case 'hideHelp': S.mobileHelp = false; return render();
    case 'copyAddr': {
      const addr = el.dataset.addr;
      try { await navigator.clipboard.writeText(addr); S.copiedAddr = addr; } catch { window.prompt('Copy the vault address:', addr); }
      setTimeout(() => { S.copiedAddr = null; render(); }, 2500);
      return render();
    }
    case 'copyVault': {
      const addr = S.dialog?.d?.address; if (!addr) return;
      try { await navigator.clipboard.writeText(addr); S.copiedVault = true; } catch { window.prompt('Copy the vault address:', addr); }
      setTimeout(() => { S.copiedVault = false; render(); }, 2500);
      return render();
    }
    case 'copyLink': {
      try { await navigator.clipboard.writeText(location.href); S.copied = true; } catch { window.prompt('Copy this link:', location.href); }
      return render();
    }
    /* chip explorer */
    case 'x': {
      const k = el.dataset.k; S.x[k] = Number(el.dataset.v); S.x.live = null;
      if (k === 'dir' && S.x.mode > 3) S.x.mode = 0;
      return render();
    }
    case 'xs': S.x.safety ^= 1 << Number(el.dataset.bit); S.x.live = null; return render();
    case 'proof': {
      const h = el.dataset.h, f = S.feed?.find((x) => x.hash === h);
      if (S.proofOf !== h && f && f.inputs == null) { // the recorder does not store them
        try { f.inputs = S.inputs[h] = await chipInputs(h, f.vault); }
        catch { S.proofFail = h; return render(); }
      }
      S.proofFail = null;
      S.proofOf = S.proofOf === h ? null : h; S.proofLive = null;
      return render();
    }
    case 'proofAsk': {
      const f = (S.feed || []).find((x) => x.hash === S.proofOf);
      if (!f) return;
      S.proofLive = 'asking'; render();
      try {
        const out = await pub.readContract({ address: C.processor, abi: PROC, functionName: 'eval', args: [BigInt(CID2), '0x' + (f.inputs & 0xff).toString(16).padStart(2, '0') + ((f.inputs >> 8) & 0xff).toString(16).padStart(2, '0')] });
        const o = parseInt(out.slice(2, 4), 16);
        S.proofLive = o & 1 ? `${f.dir === 0 ? 'buy' : 'sell'} ${(o >> 1) & 3}×` : 'wait';
      } catch { S.proofLive = 'no answer (connection)'; }
      return render();
    }
    case 'askChip': {
      S.x.live = 'asking'; render();
      const input = pack(S.x);
      try {
        const out = await pub.readContract({ address: C.processor, abi: PROC, functionName: 'eval', args: [BigInt(CID2), '0x' + (input & 0xff).toString(16).padStart(2, '0') + (input >> 8).toString(16).padStart(2, '0')] });
        const o = parseInt(out.slice(2, 4), 16);
        S.x.live = o & 1 ? `${S.x.dir === 0 ? 'buy' : 'sell'} ${(o >> 1) & 3}×` : 'wait';
      } catch { S.x.live = 'no answer (connection)'; }
      return render();
    }
    /* try it */
    case 't': {
      const k = el.dataset.k; const v = Number(el.dataset.v);
      if (k === 'dir' && v !== S.t.dir) { S.t.dir = v; S.t.ref = ''; S.t.limit = ''; S.t.base = v === 0 ? '2' : '0.02'; }
      else S.t[k] = v;
      S.t.live = null; return render();
    }
    case 'tRefresh': S.t.mkt = null; render(); try { S.t.mkt = await readLive(); } catch { S.error = 'Could not read the pool right now.'; } return render();
    case 'tAsk': {
      const r = tryDecision(S.t); if (!r) return;
      S.t.live = 'asking'; render();
      try {
        const out = await pub.readContract({ address: C.processor, abi: PROC, functionName: 'eval', args: [BigInt(CID2), '0x' + (r.input & 0xff).toString(16).padStart(2, '0') + (r.input >> 8).toString(16).padStart(2, '0')] });
        const o = parseInt(out.slice(2, 4), 16);
        S.t.live = o & 1 ? `${S.t.dir === 0 ? 'buy' : 'sell'} ${(o >> 1) & 3}×` : 'wait';
      } catch { S.t.live = 'no answer (connection)'; }
      return render();
    }
    case 'tCreate': {
      const t = S.t; S.c = newCreate(t.dir); S.c.mode = t.mode; S.c.base = t.base; S.c.ref = t.ref; S.c.limit = t.limit; S.c.limitsTouched = false; suggestLimits(S.c);
      location.hash = '#/create'; return;
    }
    /* create */
    case 'cpair': c.pair = el.dataset.v; c.limitsTouched = false; c.depositTouched = false; setDefaults(c); return render();
    case 'cdir': c.dir = Number(el.dataset.v); c.limitsTouched = false; setDefaults(c); return render();
    case 'cmode': c.mode = Number(el.dataset.v); suggestLimits(c); return render();
    case 'cback': readCreateForm(); c.step--; return render();
    case 'cnext': {
      if (c.step === 0 && !S.account) { await connect(); if (!S.account) return; c.savings = c.savings || S.account; }
      if (c.step === 2) { readCreateForm(); const e = validateCreate(c); if (e) { S.error = e; return render(); } }
      if (c.step === 1 && !c.savings && S.account) c.savings = S.account;
      if (c.step === 1 && !c.ref) setDefaults(c); // another pair's price had not loaded yet when it was picked
      c.step++; return render();
    }
    case 'ccreate': {
      const p = pairOf(c.pair), dec = tokenIn(c.dir, p).decimals;
      try { c.before = (await pub.readContract({ address: p.factory, abi: FACTORY2, functionName: 'vaultsOf', args: [S.account] })).length; c.by = S.account; saveDraft(); } catch {}
      const r = await send('Creating your vault', {
        address: p.factory, abi: FACTORY2, functionName: 'createVault',
        args: [c.dir, c.mode, toAddr(c.savings), parseUnits(c.base, dec), parseUnits(c.perTx, dec), parseUnits(c.daily, dec),
          parseUnits(c.ref, 6), parseUnits(c.limit, 6), BigInt(c.spacing), c.ownBot ? toAddr(c.botAddr) : ZERO]
      });
      if (!r) return;
      const list = await pub.readContract({ address: p.factory, abi: FACTORY2, functionName: 'vaultsOf', args: [S.account] });
      c.created = list[list.length - 1]; c.step = 4; c.before = null;
      await readMine(); return render();
    }
    case 'cwrap': {
      readCreateForm();
      const want = parseUnits(c.deposit || '0', 18);
      const have = heldFor(1, pairOf(c.pair)) ?? 0n;
      const need = want > have ? want - have : 0n;
      if (need === 0n) { S.note = 'You already hold enough WOKB for this deposit.'; return render(); }
      const r = await send('Wrapping OKB', { address: C.wokb, abi: WOKB_ABI, functionName: 'deposit', value: need });
      if (r) { await readMine(); render(); }
      return;
    }
    case 'cdeposit': {
      readCreateForm();
      const p = pairOf(c.pair), token = tokenIn(c.dir, p);
      let amount; try { amount = parseUnits(c.deposit || '0', token.decimals); } catch { amount = 0n; }
      if (amount <= 0n) { S.error = 'Enter an amount above 0.'; return render(); }
      const held = heldFor(c.dir, p);
      if (held != null && amount > held) { S.error = `Your wallet holds ${tokAmt(held, c.dir, p)}, less than the ${c.deposit} you entered. Lower the amount${c.dir === 1 && p.base.wrapsOkb ? ' or wrap more OKB first' : ''}.`; return render(); }
      const strand = await strandCheck(c.created, token.address, c.dir, amount, p);
      if (strand) { S.error = strand; return render(); }
      const r = await addFunds(c.created, token.address, amount, { pair: p });
      if (r) { S.c = null; location.hash = '#/vaults'; await refresh(); }
      return;
    }
    /* vault actions */
    case 'vadd': {
      const p = d.pair || MAIN, dir = d.version === 2 ? d.dir : 0, tok = tokenIn(dir, p).symbol, bal = heldFor(dir, p);
      const usual = dir === 0 ? '5' : formatUnits(BigInt(p.minSell) * 5n, p.base.decimals);
      const most = bal == null || bal <= 0n ? usual : floorTo(bal, dir, p);
      return openDialog({ kind: 'add', d, title: 'Add ' + tok, ok: 'Add ' + tok,
        fields: [{ id: 'amt', label: `Amount (${tok})`, value: Number(most) < Number(usual) ? most : usual, hint: bal != null ? `Your wallet holds ${tokAmt(bal, dir, p)}.` : '' }] });
    }
    case 'vpause': case 'vresume': {
      const r = await send(a === 'vpause' ? 'Pausing' : 'Resuming', { address: v, abi: d.version === 2 ? VAULT2 : VAULT1, functionName: 'setPaused', args: [a === 'vpause'] });
      if (r) await refresh(); return;
    }
    case 'vstrategy': {
      const p = d.pair, dec = tokenIn(d.dir, p).decimals;
      return openDialog({ kind: 'strategy', d, title: 'Change strategy', ok: 'Save strategy', fields: [
        { id: 'mode', label: 'Strategy', value: d.mode, options: MODES[d.dir].map((m, i) => [i, `${m.name}: ${m.short}`]) },
        { id: 'base', label: `Base amount per trade (${d.dir === 0 ? p.quote.symbol : p.base.name})`, value: formatUnits(d.baseAmount, dec), hint: `At most your per-trade limit, ${amt(d.perTxCap, d.dir, p)}.` },
        { id: 'ref', label: 'Reference price', value: formatUnits(d.refPrice, 6), hint: `${p.base.name} is ${P(priceOf(p))} now.` },
        { id: 'limit', label: d.dir === 0 ? 'Never pay more than' : 'Never sell under', value: formatUnits(d.limitPrice, 6) },
        { id: 'spacing', label: 'How often, at most', value: String(d.minInterval), options: [['3600', 'Every hour'], ['86400', 'Every day'], ['604800', 'Every week'], ['0', 'Whenever the chip allows'], ...(['0', '3600', '86400', '604800'].includes(String(d.minInterval)) ? [] : [[String(d.minInterval), spacingText(d.minInterval)]])] }
      ] });
    }
    case 'vwithdraw': {
      const what = d.version === 2 ? amt(d.balance, d.dir, d.pair) : usd(d.balance) + ' USDT0';
      return openDialog({ kind: 'withdraw', d, title: 'Withdraw everything', ok: 'Withdraw all', danger: true,
        text: `${esc(what)} goes back to your wallet ${esc(short(S.account))}.${d.version === 2 && !d.retired ? ' Pause first if you also want trading to stop.' : ''}` });
    }
    case 'closeDialog': S.dialog = null; return render();
    case 'pick': return choose(el.dataset.id);
    case 'closePicker': return closePicker();
    case 'openWallet': return openWalletLink();
    case 'wcBack': cancelWc(); return render();
    case 'copyWc': {
      try { await navigator.clipboard.writeText(S.picker.uri); S.picker.copied = true; } catch { window.prompt('Copy this link:', S.picker.uri); }
      return render();
    }
  }
}

document.addEventListener('click', (e) => {
  if (moreOpen() && !e.target.closest('#nav-more')) closeMore();
  const el = e.target.closest('[data-a]'); if (!el || el.disabled) return;
  if (el.tagName === 'INPUT') return;
  e.preventDefault(); act(el.dataset.a, el);
});
document.addEventListener('input', (e) => {
  const el = e.target;
  if (el.dataset?.a === 'xr') { S.x[el.dataset.k] = Number(el.value); S.x.live = null; render(); document.querySelector('[data-a=xr]')?.focus(); return; }
  if (el.dataset?.t) { S.t[el.dataset.t] = el.value.trim(); S.t.live = null; return; }
  if (el.dataset?.dm) { demoState().form[el.dataset.dm] = el.value.trim(); demoSave(); return; }
  if (el.dataset?.a === 'dmShift') { demoState().shift = Number(el.value); demoSave(); render(); document.querySelector('[data-a=dmShift]')?.focus(); return; }
  if (el.dataset?.c && S.c) {
    S.c[el.dataset.c] = el.type === 'checkbox' ? el.checked : el.value.trim();
    if (el.dataset.c === 'perTx' || el.dataset.c === 'daily') S.c.limitsTouched = true;
    if (el.dataset.c === 'deposit') S.c.depositTouched = true;
    saveDraft();
  }
});
document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.dataset?.c === 'base' && S.c) { suggestLimits(S.c); render(); }
  if (el.dataset?.t) render(); // Try it: recompute when a field is done
});
document.addEventListener('submit', (e) => { if (e.target.matches('[data-form=dialog]')) { e.preventDefault(); runDialog(); } });
document.addEventListener('toggle', (e) => { const k = e.target?.dataset?.k; if (k) S.open[k] = e.target.open; }, true);
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (moreOpen()) { closeMore(); document.getElementById('nav-more')?.focus(); return; }
  if (S.picker) return closePicker();
  if (S.dialog && !S.busy) { S.dialog = null; render(); }
});

startTelegram(); // inside Telegram: ready/expand, and the launch link becomes a page route (before route() reads it)
S.c = loadDraft();
route();
refresh();
restoreSession().then((ok) => { if (ok) refresh(); }); // already approved in the OKX Wallet app → show connected
setInterval(() => { if (!S.busy && !S.dialog && S.page !== 'create') refresh(); }, 60_000);
window.__latch = S; window.__latchRender = render; // for tests and debugging
