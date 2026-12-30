// The journey page at okblatch.xyz/journey, written by scripts/build-web.mjs into public/journey.html:
// how Latch got here, each step with its proof, and every trade it has made. Dates of contracts are the block times of
// their creation on X Layer. web/journey-page.js adds trades made since web/trades.json was saved.
import { LOOK, TOP } from './page.mjs';

const OKLINK = 'https://www.oklink.com/xlayer', REPO = 'https://github.com/sollid-web/latch';
const day = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const contract = (a, text) => [`${OKLINK}/address/${a}`, text], tx = (h, text) => [`${OKLINK}/tx/${h}`, text];

const steps = (site, first, chipFirst) => [
  ['2026-11-01', 'The first line of code', 'Latch starts with one idea: a chip on the blockchain should decide when money may move, not a person or a company.', [`${REPO}/commit/ad3de4e`, 'See the first commit']],
  ['2026-11-20', 'A chip of our own', 'Latch’s first circuit is taped out on X Layer with TapeOut. From here on, anyone can ask it the same question and get the same answer.', contract(site.processor, 'See the processor')],
  ['2026-11-21', 'The first vaults', 'Anyone can now open a vault that only they own, and set rules for buying OKB.', contract(site.factory, 'See the contract')],
  [first.at, 'The first real trade', 'The agent asks, the chip says yes, and a vault buys OKB on Uniswap. The OKB goes to the owner’s own wallet.', tx(first.hash, 'See the trade')],
  ['2026-11-24', 'An AI agent opens a vault', 'An OKX Agentic Wallet creates a Latch vault from a request in plain words. The AI never holds the keys. The same day, a copy of the whole site is stored on X Layer itself.', contract('0x367F3EB73E6C5e7883Aa7D1db76Cb29C11E710b7', 'See the vault')],
  ['2026-11-28', 'Today’s vault', 'Buy the dip or take profit, with four strategies. A second circuit of 101 gates now picks the size of every trade, and seven safety facts must all be true.', contract(site.factory2, 'See the contract')],
  [chipFirst.at, 'The chip picks its first size', 'The first trade on mainnet sized by the new circuit.', tx(chipFirst.hash, 'See the trade')],
  ['2026-12-05', 'Check any trade yourself', 'Every trade on the site opens to show the chip’s working, and a button asks the live chip the same question again.', ['/#/activity', 'Check a trade']],
  ['2026-12-07', 'Latch in Telegram', 'The full app opens inside Telegram, and the bot sends a message when your vault trades.', ['https://t.me/okblatchbot', 'Open @okblatchbot']],
  ['2026-12-26', 'A second market', 'OKB/USDC joins OKB/USDT0, after rehearsals on a copy of the live network.', contract('0x03d389C472B6d06A4A1E3DDBd4da7D5884828A73', 'See the contract')],
  ['2026-12-29', 'The simulator', 'Run any plan through real past OKB prices and see every trade it would have made. No wallet needed.', ['/simulator', 'Try the simulator']]
];

const num = (raw, dec, max) => (Number(raw) / 10 ** dec).toLocaleString('en-US', { maximumFractionDigits: max });
/** One trade as a table row. Shared with journey-page.js, so saved and new trades look the same. */
export const tradeRow = (t) => {
  const buy = t.dir === 0, coin = t.quote || 'USDT0';
  return `<tr><td>${day(t.at)}<span class="hh">, ${new Date(t.at).toISOString().slice(11, 16)}</span></td><td>${buy ? 'Bought' : 'Sold'} ${num(buy ? t.out : t.inn, 18, 4)} OKB</td><td>${num(buy ? t.inn : t.out, 6, 2)} ${coin}</td><td>$${(Number(t.price) / 1e6).toFixed(2)}</td><td><a href="${OKLINK}/tx/${t.hash}" target="_blank" rel="noopener" aria-label="Transaction ${t.hash.slice(0, 10)} on OKLink">${t.hash.slice(0, 6)}…${t.hash.slice(-4)}</a></td></tr>`;
};

export function renderJourney({ fonts, site, trades, script }) {
  const oldest = [...trades].sort((a, b) => a.block - b.block), first = oldest[0], chipFirst = oldest.find((t) => t.version === 2), list = steps(site, first, chipFirst);
  const title = 'From an idea to live trades in three weeks', url = 'https://okblatch.xyz/journey', desc = 'How Latch was built on X Layer, step by step, with every real trade it has made. Each one links to the blockchain, so you can check it yourself.';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Latch journey: ${title}</title>
<meta name="description" content="${desc}">
<link rel="canonical" href="${url}">
<link rel="icon" href="/icon.png">
<meta name="theme-color" content="#0c1714">
<meta property="og:type" content="website"><meta property="og:site_name" content="Latch"><meta property="og:url" content="${url}">
<meta property="og:title" content="${title}"><meta property="og:description" content="${desc}">
<meta property="og:image" content="https://okblatch.xyz/og.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${title}"><meta name="twitter:description" content="${desc}"><meta name="twitter:image" content="https://okblatch.xyz/og.png">
<style>${fonts}</style>
<style>
${LOOK}
.path{list-style:none;margin:12px 0 0}
.path li{display:grid;grid-template-columns:130px 26px minmax(0,1fr);column-gap:20px;position:relative;padding-bottom:36px}
.path time{color:var(--muted);font-variant-numeric:tabular-nums;padding-top:3px;text-align:right}
.path i{position:relative;width:14px;height:14px;margin:9px 6px 0;border-radius:3px;border:2px solid var(--gold);background:var(--substrate);z-index:1}
.path li.trade i{background:var(--gold)}
.path li:not(:last-child)::before{content:"";position:absolute;left:162px;top:16px;bottom:-10px;width:2px;background:var(--line-2)}
.path h2{font-size:1.3rem;line-height:1.35;letter-spacing:-.01em}.path p{margin-top:4px;max-width:60ch}
.path a{display:inline-flex;align-items:center;min-height:44px}
.all{border-top:1px solid var(--line);padding:44px 0 0}.all h2{font-size:1.6rem;letter-spacing:-.015em}.all>p{margin:6px 0 18px;max-width:64ch}
.scroll{overflow-x:auto}table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
th,td{text-align:right;padding:12px 0 12px 20px;border-bottom:1px solid var(--line);white-space:nowrap}th:first-child,td:first-child{text-align:left;padding-left:0}th{color:var(--muted);font-weight:500;font-size:.9rem}td{color:var(--paper)}td a{display:inline-block;padding:4px 0}
.next{display:flex;flex-wrap:wrap;gap:12px;padding:40px 0 72px}
@media (max-width:640px){.top>div,main{padding:0 18px}.path li{grid-template-columns:26px minmax(0,1fr);column-gap:12px;padding-bottom:28px}.path time{grid-column:2;grid-row:1;text-align:left;font-size:.93rem}.path i{grid-row:1}.path div{grid-column:2}.path li:not(:last-child)::before{left:12px}.next .btn{flex:1 1 100%}.hh,:is(th,td):nth-child(4){display:none}th,td{padding-left:10px;font-size:.88rem;white-space:normal}td a{white-space:nowrap;padding:12px 0}}
</style>
</head>
<body>
${TOP}
<main>
<div class="intro"><h1>${title}</h1><p>Latch was built in the open on X Layer. Here is every step so far, and every trade it has made. Each has a link, so you never have to take our word for it.</p></div>
<ol class="path">
${list.map(([at, name, text, [href, label]]) => `<li${/trade$|first size$/.test(name) ? ' class="trade"' : ''}><time datetime="${new Date(at).toISOString().slice(0, 10)}">${day(at)}</time><i aria-hidden="true"></i><div><h2>${name}</h2><p>${text}</p><a href="${href}"${href.startsWith('http') ? ' target="_blank" rel="noopener"' : ''}>${label}</a></div></li>`).join('\n')}
</ol>
<section class="all" aria-labelledby="all"><h2 id="all">Every trade so far</h2><p>Real money on X Layer mainnet, each one approved by a TapeOut chip first. New trades appear here by themselves. Times are UTC.</p>
<div class="scroll" tabindex="0" role="region" aria-labelledby="all"><table><thead><tr><th scope="col">When</th><th scope="col">Trade</th><th scope="col">For</th><th scope="col">OKB price</th><th scope="col">Proof</th></tr></thead><tbody id="trades">${trades.map(tradeRow).join('')}</tbody></table></div></section>
<div class="next"><a class="btn main" href="/#/create">Create a vault</a><a class="btn" href="/#/roadmap">See what comes next</a></div>
</main>
<script type="application/json" id="saved">${JSON.stringify(trades)}</script>
<script>${script}</script>
</body></html>`;
}
