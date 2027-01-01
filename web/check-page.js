// The quantum check's page (/check, web/check.mjs): reads the chains in the browser and shows the answer.
import { CHAINS, addressIn, check, prove } from './check.js';

const $ = (id) => document.getElementById(id), esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const list = (names) => (names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names.at(-1));
const SITE = 'https://okblatch.xyz/check', LIVE = JSON.parse($('live').textContent);
let run = 0;

/** A public key as 512 squares, one for each bit. */
function picture(key) {
  const bits = BigInt('0x' + key.slice(4)).toString(2).padStart(512, '0'), cells = { on: '', off: '' };
  for (let i = 0; i < 512; i++) cells[bits[i] === '1' ? 'on' : 'off'] += `M${(i % 32) + 0.08} ${(i >> 5) + 0.08}h.84v.84h-.84z`;
  return `<svg viewBox="0 0 32 16" role="img" aria-label="The public key, drawn as 512 squares"><path class="on" d="${cells.on}"/><path class="off" d="${cells.off}"/></svg>`;
}
const share = (text) => `<a class="btn" id="share" target="_blank" rel="noopener" href="${esc('https://x.com/intent/post?text=' + encodeURIComponent(text))}">Share on X</a>`;
const next = (sharing) => `<div class="go">${LIVE.challenge ? '<a class="btn main" href="/#/challenge">Try to open a quantum safe</a>' : ''}${LIVE.safe ? `<a class="btn ${LIVE.challenge ? '' : 'main'}" href="/#/safe">Make your own</a>` : ''}${sharing}</div>`;
const silent = (r) => (r.failed.length ? `<p class="fine">${esc(list(r.failed.map((f) => f.chain.name)))} did not answer, so ${r.failed.length > 1 ? 'they are' : 'it is'} not counted.</p>` : '');

function shown(r) {
  return `<h2 class="bad">Your public key is showing</h2>
    <p class="lead">This wallet has sent transactions on ${esc(list(r.on.map((o) => o.chain.name)))}. Each one carries a signature, and the public key can be worked out from any of them. It cannot be hidden again.</p>
    <ul class="chains">${r.on.map((o) => `<li><b>${esc(o.chain.name)}</b> ${o.sent.toLocaleString('en-US')} sent</li>`).join('')}</ul>
    <div id="proof" class="proof" role="status"><p>Working out your public key from one of your own transactions…</p></div>
    <h3>What this means</h3>
    <p>Your money is not at risk from this today. If a large enough quantum computer is ever built, a public key is what it would need to work out the private key. Most wallets in use are in the same position.</p>
    <p>A quantum safe needs a second signature, from a key made to resist quantum computers. Your wallet key alone cannot open it.</p>
    ${next(share(`I just checked: my wallet's public key is already on the blockchain. That is what a future quantum computer would need.\n\nCheck yours in seconds, no wallet connection:\n${SITE}`))}${silent(r)}`;
}
const PAGES = {
  shown,
  hidden: (r) => `<h2 class="good">Your public key is still hidden</h2>
    <p class="lead">This address has not sent a transaction on any of the ${r.asked} networks checked. Only a fingerprint of the public key can be seen: the address itself.</p>
    <h3>What would change that</h3>
    <p>The first transaction it sends. A message signed for an app can give the key away too, and this check cannot see those.</p>
    <p>A quantum safe stays shut even after the wallet’s key is known, because it needs a second signature from a key made to resist quantum computers.</p>
    ${next(share(`I just checked: my wallet's public key has not appeared on the blockchain yet.\n\nIs yours showing? No wallet connection needed:\n${SITE}`))}`,
  contract: (r) => `<h2>This is a contract, not a normal wallet</h2>
    <p class="lead">A contract has no key of its own. Who can move its money depends on its code. To check the people behind it, enter the address of the wallet that controls it.</p>${silent(r)}`,
  unknown: (r) => `<h2>No clear answer yet</h2>
    <p class="lead">No sent transactions were found, but ${esc(list(r.failed.map((f) => f.chain.name)))} did not answer. Without ${r.failed.length > 1 ? 'them' : 'it'} the key cannot be called hidden.</p><div class="go"><button class="btn main" id="again" type="button">Check again</button></div>`
};

async function go(address) {
  const me = ++run, out = $('out'), button = $('go');
  out.innerHTML = `<p class="wait">Reading ${CHAINS.length} networks…</p>`; button.setAttribute('aria-disabled', 'true');
  const r = await check(address);
  if (me !== run) return;
  button.removeAttribute('aria-disabled');
  out.innerHTML = PAGES[r.verdict](r);
  $('again')?.addEventListener('click', () => go(address));
  if (r.verdict !== 'shown') return;
  const p = await prove(r);
  if (me !== run) return;
  $('proof').innerHTML = p
    ? `<div class="key">${picture(p.key)}<code>${esc(p.key)}</code></div><p>This is your full public key. Your browser worked it out just now from the signature on <a href="${esc(p.chain.tx + p.hash)}" target="_blank" rel="noopener">your ${p.first ? 'first' : 'latest'} ${esc(p.chain.name)} transaction</a>, then checked that it gives your address.</p>`
    : '<p>The public nodes could not look up an old transaction right now, so the key is not drawn here. Anyone with one of your transactions can still work it out.</p>';
}
$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  if ($('go').getAttribute('aria-disabled') === 'true') return;
  const address = addressIn($('a').value), err = $('err');
  err.hidden = !!address; $('a').toggleAttribute('aria-invalid', !address);
  if (!address) { err.textContent = $('a').value.trim() ? 'That is not a wallet address. It starts with 0x and has 42 characters.' : 'Paste a wallet address first.'; $('a').focus(); return; }
  go(address);
});
$('a').addEventListener('input', () => { $('err').hidden = true; $('a').removeAttribute('aria-invalid'); });
