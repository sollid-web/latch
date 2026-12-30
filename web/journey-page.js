// The journey page's behaviour: adds the trades made since the page was built. If anything fails, the saved list stays.
import { startTelegram } from './tg.js';
import { tradeRow } from './journey.mjs';

startTelegram();
const RPC = ['https://rpc.xlayer.tech', 'https://xlayerrpc.okx.com'], AGENTS = [['https://agent.okblatch.xyz/trades'], ['https://pairs-agent.okblatch.xyz/trades', true]];
const QUOTES = { '0x779ded0c9e1022225f8e0630b35a9b54be713736': 'USDT0', '0xb6ceceab302e2e4948951ee7843fc24e92933061': 'USDC' }, WOKB = '0xe538905cf8410324e03a5a23c1c177a474d59b2b';
const saved = JSON.parse(document.getElementById('saved').textContent);

async function rpc(method, params) {
  for (const url of RPC) {
    try {
      const j = await (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json();
      if (j.result) return j.result;
    } catch { /* the next address */ }
  }
  throw new Error('no answer from X Layer');
}
/** The coins a vault trades: tokenIn() and tokenOut(). Null unless one is OKB and the other is a dollar coin shown here. */
async function quoteOf(vault) {
  const [a, b] = (await Promise.all(['0x6daf390b', '0xd0202d3b'].map((data) => rpc('eth_call', [{ to: vault, data }, 'latest'])))).map((w) => '0x' + w.slice(-40).toLowerCase());
  return a === WOKB ? QUOTES[b] : b === WOKB ? QUOTES[a] : null;
}
const valid = (t) => /^0x[0-9a-f]{64}$/i.test(t.hash) && /^0x[0-9a-f]{40}$/i.test(t.vault) && Number.isSafeInteger(t.block) && (t.dir === 0 || t.dir === 1) && [t.inn, t.out, t.price].every((n) => /^\d+$/.test(n));

(async () => {
  const key = (t) => `${t.hash}:${t.vault}`.toLowerCase(), have = new Set(saved.map(key)), fresh = [];
  await Promise.all(AGENTS.map(async ([url, other]) => {
    try { for (const t of (await (await fetch(url)).json()).trades) if (valid(t) && !have.has(key(t))) fresh.push({ ...t, other }); } catch { /* the saved list stays */ }
  }));
  if (!fresh.length) return;
  fresh.sort((a, b) => b.block - a.block);
  const add = [];
  for (const t of fresh.slice(0, 100)) {
    try {
      const block = await rpc('eth_getBlockByNumber', ['0x' + t.block.toString(16), false]), quote = t.other ? await quoteOf(t.vault) : 'USDT0';
      if (quote) add.push({ ...t, quote, at: new Date(parseInt(block.timestamp, 16) * 1000).toISOString() });
    } catch { /* left out until it can be read */ }
  }
  document.getElementById('trades').innerHTML = [...add, ...saved].sort((a, b) => b.block - a.block).map(tradeRow).join('');
})();
