/**
 * Latch on Telegram: the @okblatchbot bot and its Mini App.
 *
 *  - POST /tg        Telegram's webhook. Commands: /start, /market, /trades, /vaults, /watch, /unwatch, /help.
 *                    Every reply has a button that opens the Latch app inside Telegram (a Mini App), where the
 *                    person creates, funds and runs a vault with their own wallet. The bot never holds a key and
 *                    never sends a transaction.
 *  - GET  /tg/setup  Registers the webhook, the command list and the "Open Latch" menu button with Telegram.
 *                    Idempotent: it only ever points the bot at this worker.
 *  - trade alerts    After the trade recorder finds a new trade, a message goes to every chat that asked to
 *                    /watch that vault's owner (and to TG_CHANNEL, if set).
 *
 * Secrets: TELEGRAM_BOT_TOKEN (npx wrangler secret put TELEGRAM_BOT_TOKEN). The webhook's secret header is derived
 * from it, so there is nothing else to set. Without the token, everything here is switched off.
 */
import { parseAbi, encodeFunctionData, decodeFunctionResult, isAddress, getAddress } from 'viem';
import { readTrades } from './trades.js';
import { fetchPrices, median } from './keeper.js';

export const SITE = 'https://okblatch.xyz';
const EXPLORER = 'https://www.oklink.com/xlayer';
const WATCH_KEY = 'tg.watch.v1';
const MAX_CHATS_PER_OWNER = 50, MAX_OWNERS_PER_CHAT = 5;

/** The app opened inside Telegram. `p` is one of the site's pages (demo, create, vaults, activity, ...). */
export const appUrl = (page) => SITE + '/?tg=1' + (page ? '&p=' + encodeURIComponent(page) : '');

const VIEW = parseAbi([
  'function vaultsOf(address owner) view returns (address[])',
  'function vaultCount() view returns (uint256)',
  'function vaultsPage(uint256 start, uint256 count) view returns (address[])',
  'function owner() view returns (address)',
  'function direction() view returns (uint8)',
  'function paused() view returns (bool)',
  'function tokenIn() view returns (address)',
  'function twapPrice() view returns (uint256)',
  'function balanceOf(address) view returns (uint256)'
]);

/* ------------------------------------------------------------------ helpers */

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const short = (a) => a.slice(0, 6) + '…' + a.slice(-4);
const fmt = (raw, dec, dp) => {
  const n = Number(BigInt(raw)) / 10 ** dec;
  return n.toLocaleString('en-US', { maximumFractionDigits: dp, minimumFractionDigits: Math.min(dp, 2) });
};
const usdt = (raw) => fmt(raw, 6, 2) + ' USDT0';
const okb = (raw) => fmt(raw, 18, 6) + ' OKB';

async function secretFor(token) { // what Telegram sends back in X-Telegram-Bot-Api-Secret-Token
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('latch-webhook:' + token));
  return [...new Uint8Array(d)].slice(0, 24).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function tgApi(env, method, body, fetchFn = fetch) {
  const r = await fetchFn(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {})
  });
  const j = await r.json().catch(() => ({ ok: false, description: 'http ' + r.status }));
  return { ok: !!j.ok, description: j.description };
}

async function ethCall(rpc, to, fn, args = [], fetchFn = fetch) {
  const data = encodeFunctionData({ abi: VIEW, functionName: fn, args });
  const r = await fetchFn(rpc, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }) });
  const j = await r.json();
  if (j.error) throw new Error(j.error.message || 'rpc error');
  return decodeFunctionResult({ abi: VIEW, functionName: fn, data: j.result });
}

/** Buttons: inside a private chat they open the Mini App; in groups (where Telegram does not allow that) plain links. */
function buttons(chatType, rows) {
  const priv = chatType === 'private';
  return { inline_keyboard: rows.map((row) => row.map(([text, page, url]) => (
    url ? { text, url } : priv ? { text, web_app: { url: appUrl(page) } } : { text, url: SITE + '/#/' + (page || '') }
  ))) };
}

/* ------------------------------------------------------------------ commands */

const HELP = [
  '<b>Latch</b> buys OKB on dips or takes profit on rises, from a vault on X Layer that only you control. A TapeOut chip on chain sizes every trade.',
  '',
  'Tap <b>Open Latch</b> to create and fund a vault with your own wallet (OKX Wallet works inside Telegram). Latch never holds your keys: only you can withdraw.',
  '',
  '/market – OKB price now',
  '/trades – latest Latch trades on X Layer',
  '/vaults 0x… – the vaults a wallet owns',
  '/watch 0x… – a message here whenever that wallet\'s vaults trade',
  '/unwatch – stop those messages'
].join('\n');

const MAIN = [[['Open Latch', '']], [['Try the demo (no wallet)', 'demo'], ['How it keeps you safe', 'safety']]];

async function cmdMarket(env, fetchFn) {
  const rpc = env.RPC_URL || 'https://rpc.xlayer.tech';
  const [prices, pool] = await Promise.all([
    fetchPrices().catch(() => []),
    (async () => {
      const [v] = await ethCall(rpc, env.FACTORY2_ADDRESS, 'vaultsPage', [0n, 1n], fetchFn);
      return v ? Number(await ethCall(rpc, v, 'twapPrice', [], fetchFn)) / 1e6 : null;
    })().catch(() => null)
  ]);
  const ok = prices.filter((p) => p.ok).map((p) => p.price);
  const cex = ok.length ? median(ok) : null;
  const lines = ['<b>OKB now</b>'];
  if (cex) lines.push(`Exchanges: <b>$${cex.toFixed(2)}</b> (median of ${ok.length})`);
  if (pool) lines.push(`X Layer pool, 30-minute average: <b>$${pool.toFixed(2)}</b>`);
  if (!cex && !pool) lines.push('Prices are not answering right now. Try again in a minute.');
  lines.push('', 'Open Latch to see what the chip would do at this price with your own settings.');
  return { text: lines.join('\n'), rows: [[['What would the chip do now?', 'try']], [['Open Latch', '']]] };
}

async function cmdTrades(env) {
  const { trades = [] } = await readTrades(env.TRADES).catch(() => ({ trades: [] }));
  const list = trades.filter((t) => t.version === 2).slice(0, 5);
  if (!list.length) return { text: 'No trades recorded yet.', rows: MAIN };
  const lines = ['<b>Latest Latch trades on X Layer</b>', ''];
  for (const t of list) {
    const what = t.dir === 0 ? `Bought ${okb(t.out)} for ${usdt(t.inn)}` : `Sold ${okb(t.inn)} for ${usdt(t.out)}`;
    lines.push(`${esc(what)} · chip ${t.k}× · <a href="${EXPLORER}/tx/${t.hash}">tx</a>`);
  }
  lines.push('', 'Every trade can be re-checked against the live chip on the Activity page.');
  return { text: lines.join('\n'), rows: [[['Check these trades', 'activity']], [['Open Latch', '']]] };
}

async function cmdVaults(env, arg, fetchFn) {
  if (!isAddress(arg || '')) return { text: 'Send a wallet address after the command, like:\n<code>/vaults 0x1234…</code>', rows: [[['Open my vaults', 'vaults']]] };
  const rpc = env.RPC_URL || 'https://rpc.xlayer.tech';
  const owner = getAddress(arg);
  const vaults = await ethCall(rpc, env.FACTORY2_ADDRESS, 'vaultsOf', [owner], fetchFn);
  if (!vaults.length) return { text: `${short(owner)} has no Latch vault yet.`, rows: [[['Create a vault', 'create']], [['Try the demo first', 'demo']]] };
  const lines = [`<b>Vaults of ${short(owner)}</b>`, ''];
  for (const v of vaults.slice(0, 10)) {
    try {
      const [dir, paused, tokenIn] = await Promise.all([ethCall(rpc, v, 'direction', [], fetchFn), ethCall(rpc, v, 'paused', [], fetchFn), ethCall(rpc, v, 'tokenIn', [], fetchFn)]);
      const bal = await ethCall(rpc, tokenIn, 'balanceOf', [v], fetchFn);
      lines.push(`${dir === 0 ? 'Buy OKB' : 'Take Profit'} · ${paused ? 'paused' : 'on'} · holds ${dir === 0 ? usdt(bal) : okb(bal)} · <a href="${EXPLORER}/address/${v}">${short(v)}</a>`);
    } catch { lines.push(`<a href="${EXPLORER}/address/${v}">${short(v)}</a>`); }
  }
  lines.push('', `Trade alerts here: /watch ${owner}`);
  return { text: lines.join('\n'), rows: [[['Manage in Latch', 'vaults']]] };
}

async function cmdWatch(env, chatId, arg, fetchFn) {
  if (!isAddress(arg || '')) return { text: 'Send the wallet that owns the vaults, like:\n<code>/watch 0x1234…</code>\n\nYou get a message here each time one of its vaults trades.' };
  const owner = getAddress(arg).toLowerCase();
  const w = (await env.TRADES.get(WATCH_KEY, 'json')) || {};
  const mine = Object.keys(w).filter((o) => w[o].includes(chatId));
  if (!mine.includes(owner) && mine.length >= MAX_OWNERS_PER_CHAT) return { text: `This chat already watches ${MAX_OWNERS_PER_CHAT} wallets. Send /unwatch first.` };
  const list = w[owner] || [];
  if (!list.includes(chatId)) {
    if (list.length >= MAX_CHATS_PER_OWNER) return { text: 'Too many chats watch this wallet already.' };
    w[owner] = [...list, chatId];
    await env.TRADES.put(WATCH_KEY, JSON.stringify(w));
  }
  let n = 0; try { n = (await ethCall(env.RPC_URL || 'https://rpc.xlayer.tech', env.FACTORY2_ADDRESS, 'vaultsOf', [getAddress(owner)], fetchFn)).length; } catch { /* still watching */ }
  return { text: `Watching ${short(getAddress(owner))} (${n} vault${n === 1 ? '' : 's'} now; new ones count too). You get a message here when any of them trades. /unwatch stops it.\n\nWatching reads public data only: it cannot touch your vault.` };
}

async function cmdUnwatch(env, chatId) {
  const w = (await env.TRADES.get(WATCH_KEY, 'json')) || {};
  let n = 0;
  for (const o of Object.keys(w)) { const before = w[o].length; w[o] = w[o].filter((c) => c !== chatId); n += before - w[o].length; if (!w[o].length) delete w[o]; }
  if (n) await env.TRADES.put(WATCH_KEY, JSON.stringify(w));
  return { text: n ? 'Stopped. No more trade messages in this chat.' : 'This chat was not watching any wallet.' };
}

/** One Telegram update. Returns what was sent (for tests). */
export async function handleUpdate(env, update, fetchFn = fetch) {
  const m = update?.message;
  if (!m?.chat || typeof m.text !== 'string') return null;
  const [rawCmd, arg] = m.text.trim().split(/\s+/);
  const cmd = rawCmd.toLowerCase().replace(/@\w+$/, '');
  const chat = m.chat.id, type = m.chat.type;
  let r;
  try {
    if (cmd === '/market' || cmd === '/price') r = await cmdMarket(env, fetchFn);
    else if (cmd === '/trades') r = await cmdTrades(env);
    else if (cmd === '/vaults' || cmd === '/vault') r = await cmdVaults(env, arg, fetchFn);
    else if (cmd === '/watch') r = await cmdWatch(env, chat, arg, fetchFn);
    else if (cmd === '/unwatch' || cmd === '/stop') r = await cmdUnwatch(env, chat);
    else if (cmd === '/start' || cmd === '/help' || type === 'private') r = { text: HELP, rows: MAIN };
    else return null; // ordinary group chatter: stay quiet
  } catch (err) {
    r = { text: 'Could not read X Layer just now. Try again in a minute.', rows: MAIN };
    console.error('telegram command failed:', cmd, String(err?.message || err));
  }
  const body = { chat_id: chat, text: r.text, parse_mode: 'HTML', link_preview_options: { is_disabled: true } };
  if (r.rows) body.reply_markup = buttons(type, r.rows);
  await tgApi(env, 'sendMessage', body, fetchFn);
  return body;
}

/** POST /tg from Telegram. */
export async function webhook(request, env, ctx) {
  if (!env.TELEGRAM_BOT_TOKEN) return new Response('telegram is not set up', { status: 404 });
  if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });
  if (request.headers.get('x-telegram-bot-api-secret-token') !== await secretFor(env.TELEGRAM_BOT_TOKEN)) return new Response('forbidden', { status: 403 });
  const update = await request.json().catch(() => null);
  const work = handleUpdate(env, update).catch((err) => console.error('telegram update failed:', String(err?.message || err)));
  if (ctx?.waitUntil) ctx.waitUntil(work); else await work;
  return new Response('ok');
}

/** GET /tg/setup: point the bot at this worker, set its commands, menu button and descriptions. */
export async function setup(request, env) {
  if (!env.TELEGRAM_BOT_TOKEN) return Response.json({ ok: false, error: 'TELEGRAM_BOT_TOKEN secret is not set: npx wrangler secret put TELEGRAM_BOT_TOKEN' }, { status: 400 });
  const hook = new URL('/tg', request.url).toString();
  const steps = {
    webhook: await tgApi(env, 'setWebhook', { url: hook, secret_token: await secretFor(env.TELEGRAM_BOT_TOKEN), allowed_updates: ['message'], drop_pending_updates: true }),
    commands: await tgApi(env, 'setMyCommands', { commands: [
      { command: 'start', description: 'Open Latch' },
      { command: 'market', description: 'OKB price now' },
      { command: 'trades', description: 'Latest Latch trades on X Layer' },
      { command: 'vaults', description: 'Vaults a wallet owns: /vaults 0x…' },
      { command: 'watch', description: 'Trade alerts for a wallet: /watch 0x…' },
      { command: 'unwatch', description: 'Stop trade alerts' }
    ] }),
    menuButton: await tgApi(env, 'setChatMenuButton', { menu_button: { type: 'web_app', text: 'Open Latch', web_app: { url: appUrl('') } } }),
    shortDescription: await tgApi(env, 'setMyShortDescription', { short_description: 'Buy OKB on dips, take profit on rises, from a vault only you control. Sized by a TapeOut chip on X Layer.' }),
    description: await tgApi(env, 'setMyDescription', { description: 'Latch runs an OKB buying or profit-taking vault on X Layer. You set the rules; a TapeOut chip on chain sizes every trade; only you can withdraw. Tap Start, then Open Latch.' })
  };
  return Response.json({ ok: Object.values(steps).every((s) => s.ok), webhook: hook, steps });
}

/** After the recorder: tell watching chats about trades that are new this run. */
export async function alertTrades(env, fresh, head, fetchFn = fetch) {
  if (!env.TELEGRAM_BOT_TOKEN || !fresh?.length) return 0;
  // Only recent trades: if the history is ever rebuilt from scratch, old trades must not be re-announced.
  const recent = fresh.filter((t) => t.version === 2 && (!head || t.block >= head - 7200)).slice(0, 10);
  if (!recent.length) return 0;
  const w = env.TRADES ? (await env.TRADES.get(WATCH_KEY, 'json')) || {} : {};
  const rpc = env.RPC_URL || 'https://rpc.xlayer.tech';
  let sent = 0;
  for (const t of recent) {
    let owner = '';
    try { owner = String(await ethCall(rpc, t.vault, 'owner', [], fetchFn)).toLowerCase(); } catch { /* channel only */ }
    const chats = [...(w[owner] || [])];
    if (env.TG_CHANNEL) chats.push(env.TG_CHANNEL);
    if (!chats.length) continue;
    const what = t.dir === 0 ? `bought ${okb(t.out)} for ${usdt(t.inn)}` : `sold ${okb(t.inn)} for ${usdt(t.out)}`;
    const text = `<b>Latch vault ${short(t.vault)} ${esc(what)}</b>\nChip size: ${t.k}× · fee ${t.dir === 0 ? usdt(t.fee) : okb(t.fee)}\n<a href="${EXPLORER}/tx/${t.hash}">See the transaction on OKLink</a>`;
    for (const chat of chats) {
      const priv = typeof chat === 'number' && chat > 0;
      const r = await tgApi(env, 'sendMessage', { chat_id: chat, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true },
        reply_markup: buttons(priv ? 'private' : 'channel', [[['Check this trade', 'activity']]]) }, fetchFn);
      if (r.ok) sent++; else console.error('trade alert not sent:', r.description);
    }
  }
  return sent;
}
