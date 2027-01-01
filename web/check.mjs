// The quantum check at okblatch.xyz/check, written by scripts/build-web.mjs into public/check.html: paste an address and see
// whether its public key has already appeared on a blockchain. web/check.js reads the chains, web/check-page.js shows it.
import { LOOK, TOP } from './page.mjs';

export function renderCheck({ fonts, script, live }) {
  const title = 'Is your wallet exposed to quantum computers?', url = 'https://okblatch.xyz/check', desc = 'Paste a wallet address and see in seconds whether its public key is already on the blockchain. Free, with no wallet connection.';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} | Latch</title>
<meta name="description" content="${desc}">
<link rel="canonical" href="${url}">
<link rel="icon" href="/icon.png">
<meta name="theme-color" content="#0c1714">
<meta property="og:type" content="website"><meta property="og:site_name" content="Latch"><meta property="og:url" content="${url}">
<meta property="og:title" content="${title}"><meta property="og:description" content="${desc}">
<meta property="og:image" content="https://okblatch.xyz/og-check.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${title}"><meta name="twitter:description" content="${desc}"><meta name="twitter:image" content="https://okblatch.xyz/og-check.png">
<style>${fonts}</style>
<style>
${LOOK}
main{max-width:860px}
form{margin-top:4px}label{display:block;color:var(--paper);font-weight:600;margin-bottom:8px}
.ask{display:flex;gap:10px}.ask input{flex:1;min-width:0;min-height:54px;padding:0 16px;border-radius:6px;border:1px solid var(--line-2);background:var(--mask);color:var(--paper);font:500 1rem/1.2 "IBM Plex Mono",ui-monospace,monospace}
.ask input[aria-invalid]{border-color:var(--deny)}.ask .btn{min-height:54px;padding:0 28px}.btn[aria-disabled=true]{opacity:.6;cursor:default}
.hint{margin-top:10px;color:var(--muted);font-size:.95rem}.err{margin-top:10px;color:var(--deny)}
#out{margin-top:36px;min-height:60px}#out h2{font-size:clamp(1.6rem,3.6vw,2.2rem);line-height:1.15;letter-spacing:-.02em}#out h2.bad{color:var(--gold-hi)}#out h2.good{color:#7fd1a6}
#out h3,.how h2{font-size:1.25rem;margin-top:30px}#out p{margin-top:10px;max-width:66ch}#out .lead{font-size:1.1rem}#out .fine,.wait{color:var(--muted)}
.chains{list-style:none;display:flex;flex-wrap:wrap;gap:8px;margin-top:18px}.chains li{border:1px solid var(--line-2);border-radius:6px;padding:7px 12px;font-variant-numeric:tabular-nums}
.proof{margin-top:22px}.key{border:1px solid var(--line-2);border-radius:10px;background:var(--mask);padding:20px}.key svg{display:block;width:100%}.key .on{fill:var(--gold)}.key .off{fill:#1d332d}
.key code{display:block;margin-top:16px;font:400 .84rem/1.6 "IBM Plex Mono",ui-monospace,monospace;color:var(--soft);overflow-wrap:anywhere}
.go{display:flex;flex-wrap:wrap;gap:10px;margin-top:26px}
.how{border-top:1px solid var(--line);margin-top:56px;padding-bottom:72px}.how p{margin-top:10px;max-width:66ch}
@media (max-width:560px){.top>div,main{padding:0 18px}.ask{flex-direction:column}.ask input{flex:none;font-size:clamp(.6rem,2.95vw,1rem);padding:0 10px}.ask .btn,.go .btn{width:100%}.key{padding:12px}.intro{padding:32px 0 24px}}
</style>
</head>
<body>
${TOP}
<main>
<div class="intro"><h1>${title}</h1><p>Every wallet has a public key. It stays hidden until the wallet sends its first transaction. After that, anyone can work it out, for good. Paste an address to see which side you are on.</p></div>
<form id="form" novalidate>
  <label for="a">Wallet address</label>
  <div class="ask"><input id="a" name="a" inputmode="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="0x…" aria-describedby="hint err"><button class="btn main" id="go">Check</button></div>
  <p class="err" id="err" role="alert" hidden></p>
  <p class="hint" id="hint">Nothing to connect or sign. Any wallet that starts with 0x works.</p>
</form>
<div id="out" aria-live="polite"><noscript><p>The check needs JavaScript to read the chains.</p></noscript></div>
<section class="how" aria-labelledby="how"><h2 id="how">How this works</h2>
<p>Your browser asks public nodes of X Layer, Ethereum, BNB Chain, Base, Arbitrum, Optimism and Polygon how many transactions the address has sent. Latch does not receive or store the address. The nodes see it, as they do when you use a wallet.</p>
<p>No quantum computer today can turn a public key into a private key. Networks are preparing early because what is on a blockchain stays there. X Layer already checks two kinds of post-quantum signature, and <a href="https://ethereum.org/roadmap/future-proofing/quantum-resistance/" target="_blank" rel="noopener">Ethereum has a plan of its own</a>.</p></section>
</main>
<script type="application/json" id="live">${JSON.stringify(live)}</script>
<script>${script}</script>
</body></html>`;
}
