// The simulator page at okblatch.xyz/simulator, written by scripts/build-web.mjs into public/simulator.html.
// The numbers come from web/simulator-page.js in the visitor's browser; this file is the page around them.
const opts = (name, list, on) => `<div class="seg">${list.map(([v, l]) => `<label><input type="radio" name="${name}" value="${v}"${v === on ? ' checked' : ''}><span>${l}</span></label>`).join('')}</div>`;
const field = (id, label, hint = '', attrs = 'type="number" step="any" min="0" inputmode="decimal"') => `<div class="f"><label for="${id}">${label}</label><input id="${id}" name="${id}" ${attrs}>${hint ? `<small id="${id}-h">${hint}</small>` : ''}</div>`;

export function renderSimulator({ fonts, prices, script, chip }) {
  const desc = 'Run a Latch plan through real past OKB prices. See every trade the chip would have made, fees included. No wallet needed.', url = 'https://okblatch.xyz/simulator', title = 'What if Latch had been trading for you?';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Latch simulator: ${title}</title>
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
:root{--substrate:#0c1714;--mask:#11211d;--mask-2:#172c26;--line:#23403a;--line-2:#2f5249;--paper:#e9f1ec;--soft:#c9d8d1;--muted:#93a89f;--gold:#e3b04b;--gold-hi:#f2c86d;--gold-ink:#1b1405;--deny:#ff8a70;
  --latch:#c98500;--other:#3987e5;--sans:"IBM Plex Sans",system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;color-scheme:dark}
*{box-sizing:border-box;margin:0;padding:0}
html{background:var(--substrate);-webkit-text-size-adjust:100%}
body{color:var(--soft);font:400 1rem/1.6 var(--sans);-webkit-font-smoothing:antialiased}
a{color:var(--gold-hi);text-underline-offset:3px}a:hover{color:#fff}
button,input,select{font:inherit;color:inherit}
:focus-visible{outline:2px solid var(--gold-hi);outline-offset:3px;border-radius:4px}
h1,h2,h3,b,th{color:var(--paper)}h1,h2,h3,b,th{font-weight:600}
.top{border-bottom:1px solid var(--line)}
.top>div,main{max-width:1180px;margin:0 auto;padding:0 24px}
.top>div{height:64px;display:flex;align-items:center;justify-content:space-between;gap:16px}
.mark{display:flex;align-items:center;gap:10px;min-height:44px;color:var(--gold);text-decoration:none;font-weight:700;font-size:1.15rem}.mark span{color:var(--paper)}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:46px;padding:0 20px;border-radius:6px;border:1px solid var(--line-2);background:none;color:var(--paper);font-weight:600;text-decoration:none;cursor:pointer}.btn:hover{border-color:var(--gold);color:var(--paper)}
.btn.main{background:var(--gold);border-color:var(--gold);color:var(--gold-ink)}.btn.main:hover{background:var(--gold-hi);color:var(--gold-ink)}
.top .btn{min-height:44px;font-size:.95rem}
.intro{padding:44px 0 32px}h1{font-size:clamp(2rem,4.6vw,3.1rem);line-height:1.06;letter-spacing:-.025em;max-width:20ch;text-wrap:balance}
.intro p{margin-top:14px;font-size:1.13rem;max-width:62ch}
.grid{display:grid;grid-template:"form say" auto "form out" 1fr/340px minmax(0,1fr);gap:0 48px;align-items:start;padding-bottom:64px}
form{grid-area:form;display:grid;gap:22px}#say{grid-area:say}#out{grid-area:out}
fieldset{border:0;min-width:0}legend,.f label{display:block;color:var(--paper);font-weight:500;font-size:.95rem;margin-bottom:8px}
.seg{display:flex;flex-wrap:wrap;gap:6px}.seg label{position:relative;flex:1 1 auto;cursor:pointer}.span label{flex-basis:30%}
.seg input{position:absolute;opacity:0;inset:0}
.seg span{display:grid;place-items:center;min-height:44px;padding:0 12px;border:1px solid var(--line-2);border-radius:6px;font-size:.93rem;white-space:nowrap}
.seg label:hover span{border-color:var(--muted)}.seg input:checked+span{background:var(--mask-2);border-color:var(--gold);color:var(--paper);box-shadow:inset 0 0 0 1px var(--gold);font-weight:600}
.seg input:focus-visible+span{outline:2px solid var(--gold-hi);outline-offset:2px}
.f{min-width:0}.f input{width:100%;min-width:0;min-height:46px;padding:0 12px;border:1px solid var(--line-2);border-radius:6px;background:#0a1411;color:var(--paper);font-variant-numeric:tabular-nums}
.f input[aria-invalid=true]{border-color:var(--deny)}
small,.hint{display:block;margin-top:6px;font-size:.88rem;line-height:1.45;color:var(--muted)}
details>summary{cursor:pointer;color:var(--paper);font-weight:500;padding:11px 0}details>summary::marker{color:var(--gold)}
.more{border-top:1px solid var(--line);border-bottom:1px solid var(--line)}.more[open]{padding-bottom:18px}.more>div{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:end;gap:16px 14px;padding-top:6px}
.err{color:var(--deny);font-weight:500}
#out{min-width:0;min-height:900px}
.answer{font-size:clamp(1.55rem,3.2vw,2.15rem);line-height:1.2;letter-spacing:-.015em;color:var(--paper);font-weight:600;text-wrap:balance}
.verdict{margin-top:12px;font-size:1.08rem;max-width:62ch}
.keys{display:grid;grid-template-columns:repeat(4,auto);justify-content:space-between;gap:16px 24px;margin:28px 0 8px;padding:18px 0;border-top:1px solid var(--line);border-bottom:1px solid var(--line)}
.keys dt{font-size:.88rem;color:var(--muted)}.keys dd{color:var(--paper);font-size:1.16rem;font-weight:500;font-variant-numeric:tabular-nums}
.held{padding-left:20px;display:grid;gap:4px;margin-top:16px}.held li::marker{color:var(--gold)}
h2{font-size:1.25rem;letter-spacing:-.01em;margin:40px 0 4px}h2+p{color:var(--muted);font-size:.93rem;margin-bottom:12px}
.legend{display:flex;flex-wrap:wrap;gap:6px 20px;font-size:.9rem;margin-bottom:6px}.legend i{display:inline-block;width:18px;height:3px;border-radius:2px;margin-right:8px;vertical-align:middle}
.legend .d{width:auto;height:auto;border-radius:50%;background:var(--latch)}
.chart{position:relative;touch-action:pan-y}.chart svg{display:block;width:100%;height:auto;overflow:visible;font-size:12.5px}
.chart .g{stroke:var(--line);stroke-width:1}.chart text{fill:var(--muted);font-variant-numeric:tabular-nums}
.chart .p{fill:none;stroke-width:2;stroke-linejoin:round}.chart .t{fill:var(--latch);stroke:var(--substrate);stroke-width:1.5}
.chart .x{stroke:var(--paper);stroke-width:1;opacity:.6}.tip{position:absolute;top:0;z-index:2;pointer-events:none;padding:9px 12px;border:1px solid var(--line-2);border-radius:6px;background:var(--mask);color:var(--soft);font-size:.88rem;line-height:1.45;white-space:nowrap}.tip b{display:block}
.scroll{overflow-x:auto}table{width:100%;border-collapse:collapse;font-size:.95rem;font-variant-numeric:tabular-nums}
th,td{text-align:right;padding:11px 0 11px 16px;border-bottom:1px solid var(--line);white-space:nowrap}th:first-child,td:first-child{text-align:left;padding-left:0}thead th{color:var(--muted);font-weight:500;font-size:.88rem}
tbody button{min-height:32px;border:0;background:none;color:var(--gold-hi);text-decoration:underline;text-underline-offset:3px;cursor:pointer;font-weight:500}tr.on td,tr.on th{background:var(--mask-2)}.cmp :is(th,td):first-child{padding-left:10px;white-space:normal}.cmp :is(th,td):last-child{padding-right:10px}
.log{max-height:380px;overflow:auto}.log thead th{position:sticky;top:0;background:var(--substrate)}
.act{display:flex;flex-wrap:wrap;gap:12px;margin-top:36px}
.how{border-top:1px solid var(--line);padding:36px 0 56px}.how h2{margin:0 0 10px}.how ul{padding-left:20px;display:grid;gap:8px;max-width:74ch}.how li::marker{color:var(--gold)}.how p{margin-top:16px;max-width:74ch;color:var(--muted);font-size:.93rem}
.vh{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
@media (max-width:940px){.grid{grid-template:"say" "form" "out"/minmax(0,1fr);gap:28px}form{max-width:560px}.intro{padding:32px 0 24px}}
@media (max-width:560px){.top>div,main{padding:0 18px}.keys{grid-template-columns:1fr 1fr;justify-content:stretch}.act .btn{flex:1 1 100%}.seg span{padding:0 9px}th,td{padding-left:10px;font-size:.88rem}}
</style>
</head>
<body>
<header class="top"><div><a class="mark" href="/" aria-label="Latch home"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 3v4M12 3v4M16 3v4M8 17v4M12 17v4M16 17v4M3 8h4M3 12h4M3 16h4M17 8h4M17 12h4M17 16h4" stroke="currentColor" stroke-width="1.6"/><rect x="8.5" y="8.5" width="7" height="7" rx="1" fill="currentColor"/></svg><span>Latch</span></a><a class="btn" href="/">Open the app</a></div></header>
<main>
<div class="intro"><h1>${title}</h1><p>Pick a plan and run it through real OKB prices. The same chip that runs live Latch vaults makes every decision. No wallet needed.</p></div>
<div class="grid">
<div id="say" role="status"><noscript><p>The simulator needs JavaScript to work out the results.</p></noscript></div>
<form id="form" novalidate>
  <fieldset><legend>Goal</legend>${opts('goal', [['buy', 'Buy OKB'], ['sell', 'Take profit']], 'buy')}</fieldset>
  ${field('amount', '<span id="amount-l">Money to put in (USDT)</span>')}
  <fieldset><legend>Strategy</legend>${opts('plan', [['steady', 'Steady'], ['dips', '<b id="dips-l" style="font-weight:inherit;color:inherit">Dips only</b>'], ['smart', 'Smart'], ['ladder', 'Ladder']], 'smart')}<p class="hint" id="plan-h"></p></fieldset>
  <fieldset><legend>How often, at most</legend>${opts('every', [['hour', 'Every hour'], ['day', 'Every day'], ['week', 'Every week']], 'week')}</fieldset>
  <fieldset class="span"><legend>Period</legend>${opts('span', [['3m', '3 months'], ['6m', '6 months'], ['1y', '1 year'], ['2y', '2 years'], ['all', 'Since 2024']], '1y')}</fieldset>
  <details class="more" id="more"><summary>More settings</summary><div>
    ${field('from', 'From', '', 'type="date"')}${field('to', 'To', '', 'type="date"')}
    ${field('base', '<span id="base-l">Size of a 1× trade (USDT)</span>')}${field('daily', '<span id="daily-l">Most per day (USDT)</span>')}
    ${field('ref', 'Reference price ($)', 'Moves are measured from here.')}${field('limit', '<span id="limit-l">Never pay more than ($)</span>', 'Outside it, nothing trades.')}
  </div><button type="button" class="btn" id="reset" style="margin-top:18px">Back to suggested settings</button></details>
  <p class="err" id="err" role="alert" hidden></p>
</form>
<div id="out"></div>
</div>
<section class="how" aria-labelledby="how"><h2 id="how">How this is worked out</h2>
<ul>
<li><b>Real prices.</b> OKX’s public OKB-USDT market, <span id="range"></span>. The newest hours are read from OKX when you open this page. Latch trades on Uniswap, where prices are close to these but not identical.</li>
<li><b>The real chip.</b> TapeOut circuit #2, all ${chip.GATE_COUNT} gates of it, decides the size of every trade. The limits, daily cap and price checks follow the vault contract.</li>
<li><b>Fees are included.</b> Latch’s fee starts at 1% of each trade and falls with volume. Uniswap’s 0.05% is counted too, also for buying everything on day one.</li>
<li><b>Checked once an hour.</b> The live agent checks about once a minute, so real trades would land at slightly different moments.</li>
<li><b>Left out:</b> large orders moving the price, and your own network fees, which are under $0.01 each.</li>
</ul>
<p>This shows what would have happened, not what will. Past prices do not predict future ones, OKB can keep falling, and Latch has not had a professional audit yet. It is not financial advice.</p></section>
</main>
<script type="application/json" id="prices">${prices}</script>
<script>${script}</script>
</body></html>`;
}
