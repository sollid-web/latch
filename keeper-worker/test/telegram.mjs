// Tests for the Telegram bot (src/telegram.js). Telegram itself is faked: every Bot API call is captured, never sent.
// X Layer reads go to the real public RPC (read-only) unless OFFLINE=1, which skips those checks.
// Run: node test/telegram.mjs
import worker from '../src/index.js';
import { handleUpdate, alertTrades, appUrl } from '../src/telegram.js';

let fails = 0;
const ok = (name, cond, extra = '') => { console.log(`${cond ? 'ok  ' : 'FAIL'}  ${name}${extra ? '  · ' + extra : ''}`); if (!cond) fails++; };

const sent = [];
const realFetch = globalThis.fetch;
const fakeFetch = async (url, init) => {
  if (String(url).startsWith('https://api.telegram.org/')) {
    sent.push({ method: String(url).split('/').pop(), body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ ok: true, result: true }));
  }
  if (process.env.OFFLINE === '1') throw new Error('offline');
  return realFetch(url, init);
};
globalThis.fetch = fakeFetch; // the worker's own fetches (index.js routes) go through the fake too

const kvStore = new Map();
const kv = { get: async (k, t) => { const v = kvStore.get(k); return v == null ? null : t === 'json' ? JSON.parse(v) : v; }, put: async (k, v) => { kvStore.set(k, v); } };
const TOKEN = '123456:TEST-token-not-real';
const env = { TELEGRAM_BOT_TOKEN: TOKEN, TRADES: kv, RPC_URL: 'https://rpc.xlayer.tech', FACTORY2_ADDRESS: '0x6950d27b335c88995F125B9f5Fe6F9e0b11B74d9' };
const msg = (text, chat = { id: 42, type: 'private' }) => ({ update_id: 1, message: { message_id: 1, chat, text } });
const last = () => sent[sent.length - 1]?.body;

/* ---- webhook security ---- */
const post = (headers, body) => new Request('https://agent.okblatch.xyz/tg', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
let r = await worker.fetch(post({}, msg('/start')), env, {});
ok('webhook refuses a request without Telegram\'s secret header', r.status === 403 && sent.length === 0);
r = await worker.fetch(post({ 'x-telegram-bot-api-secret-token': 'wrong' }, msg('/start')), env, {});
ok('webhook refuses a wrong secret', r.status === 403 && sent.length === 0);
r = await worker.fetch(new Request('https://agent.okblatch.xyz/tg', { method: 'POST', body: '{}' }), { ...env, TELEGRAM_BOT_TOKEN: '' }, {});
ok('without the token the bot is switched off', r.status === 404);

/* ---- setup registers the webhook with the derived secret, then the webhook accepts it ---- */
r = await worker.fetch(new Request('https://agent.okblatch.xyz/tg/setup'), env, {});
const setupJson = await r.json();
const hook = sent.find((s) => s.method === 'setWebhook')?.body;
ok('setup registers the webhook at /tg on this worker', setupJson.ok && hook?.url === 'https://agent.okblatch.xyz/tg' && /^[0-9a-f]{48}$/.test(hook.secret_token));
ok('setup does not echo the token', !JSON.stringify(setupJson).includes(TOKEN));
const menu = sent.find((s) => s.method === 'setChatMenuButton')?.body;
ok('menu button opens the app as a Mini App', menu?.menu_button?.type === 'web_app' && menu.menu_button.web_app.url === 'https://okblatch.xyz/?tg=1');
ok('setup sets the command list', sent.find((s) => s.method === 'setMyCommands')?.body.commands.some((c) => c.command === 'watch'));
sent.length = 0;
r = await worker.fetch(post({ 'x-telegram-bot-api-secret-token': hook.secret_token }, msg('/start')), env, {});
ok('webhook accepts Telegram\'s secret and answers /start', r.status === 200 && last()?.chat_id === 42 && /only you control/.test(last().text));
const kb = last().reply_markup.inline_keyboard.flat();
ok('/start: Open Latch opens the Mini App', kb[0].web_app?.url === appUrl(''));
ok('/start: the demo button opens the demo page', kb.some((b) => b.web_app?.url === 'https://okblatch.xyz/?tg=1&p=demo'));

/* ---- groups get plain links (Telegram allows web_app buttons only in private chats) ---- */
await handleUpdate(env, msg('/start@okblatchbot', { id: -100, type: 'group' }), fakeFetch);
const gkb = last().reply_markup.inline_keyboard.flat();
ok('in a group, /start@bot answers with plain links', gkb.every((b) => !b.web_app && /^https:\/\/okblatch\.xyz\//.test(b.url)));
const before = sent.length;
await handleUpdate(env, msg('hello everyone', { id: -100, type: 'group' }), fakeFetch);
ok('ordinary group messages get no reply', sent.length === before);

/* ---- watch / unwatch ---- */
const OWNER = '0x1111111111111111111111111111111111111111';
await handleUpdate(env, msg('/watch nonsense'), fakeFetch);
ok('/watch with no address explains the format', /\/watch 0x/.test(last().text) && !kvStore.has('tg.watch.v1'));
await handleUpdate(env, msg('/watch ' + OWNER), fakeFetch);
ok('/watch stores the chat for that owner', JSON.parse(kvStore.get('tg.watch.v1'))[OWNER.toLowerCase()]?.includes(42));
await handleUpdate(env, msg('/watch ' + OWNER), fakeFetch);
ok('/watch twice stores the chat once', JSON.parse(kvStore.get('tg.watch.v1'))[OWNER.toLowerCase()].length === 1);

/* ---- trade alerts (vault owner read from a fake RPC) ---- */
const VAULT = '0x2222222222222222222222222222222222222222';
const rpcFake = async (url, init) => {
  if (String(url).startsWith('https://api.telegram.org/')) return fakeFetch(url, init);
  const j = JSON.parse(init.body);
  return new Response(JSON.stringify({ jsonrpc: '2.0', id: j.id, result: '0x' + OWNER.slice(2).padStart(64, '0') }));
};
const trade = (block, id = 'a') => ({ id, vault: VAULT, version: 2, hash: '0x' + id.repeat(64).slice(0, 64), block, dir: 0, inn: '2000000', out: '23752444151454442', fee: '20000', price: '84030605', k: 1 });
sent.length = 0;
let n = await alertTrades(env, [trade(1000)], 1010, rpcFake);
ok('a new trade is sent to the watching chat', n === 1 && last()?.chat_id === 42 && /bought 0\.023752 OKB for 2\.00 USDT0/.test(last().text) && /chip size: 1×/i.test(last().text), last()?.text.split('\n')[0]);
ok('the alert links the transaction and "Check this trade"', /oklink\.com\/xlayer\/tx\/0x/.test(last().text) && last().reply_markup.inline_keyboard[0][0].web_app?.url.endsWith('p=activity'));
sent.length = 0;
n = await alertTrades(env, [trade(1000, 'b')], 1000 + 7201 + 1, rpcFake);
ok('old trades (a rebuilt history) are not re-announced', n === 0 && sent.length === 0);
n = await alertTrades({ ...env, TG_CHANNEL: '@latchtrades' }, [trade(1000, 'c')], 1010, rpcFake);
ok('TG_CHANNEL also gets each trade', n === 2 && sent.some((s) => s.body.chat_id === '@latchtrades'));
n = await alertTrades({ ...env, TELEGRAM_BOT_TOKEN: '' }, [trade(1000, 'd')], 1010, rpcFake);
ok('no token: no alerts', n === 0);

await handleUpdate(env, msg('/unwatch'), fakeFetch);
ok('/unwatch removes the chat', !JSON.parse(kvStore.get('tg.watch.v1'))[OWNER.toLowerCase()]);

/* ---- /trades from the recorder's KV ---- */
kvStore.set('trades.v1', JSON.stringify({ cursor: 10, head: 10, trades: [trade(1000, 'e')] }));
await handleUpdate(env, msg('/trades'), fakeFetch);
ok('/trades lists recorded trades with links', /Bought 0\.023752 OKB for 2\.00 USDT0/.test(last().text) && /oklink/.test(last().text));

/* ---- live X Layer reads (read-only) ---- */
if (process.env.OFFLINE !== '1') {
  await handleUpdate(env, msg('/market'), fakeFetch);
  ok('/market (live): reads the OKB price', /\$\d+\.\d\d/.test(last().text), last().text.split('\n').slice(1, 3).join(' | '));
  const liveOwner = (await (await realFetch('https://agent.okblatch.xyz/trades')).json().catch(() => ({ trades: [] }))).trades?.[0];
  if (liveOwner) {
    const o = await realFetch(env.RPC_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: liveOwner.vault, data: '0x8da5cb5b' }, 'latest'] }) }).then((x) => x.json());
    const owner = '0x' + o.result.slice(-40);
    await handleUpdate(env, msg('/vaults ' + owner), fakeFetch);
    ok('/vaults (live): lists a real owner\'s vaults', /(Buy OKB|Take Profit) · (on|paused) · holds/.test(last().text), last().text.split('\n')[2]);
  }
}

console.log(fails ? `\n${fails} FAILED` : '\nall Telegram checks passed');
process.exit(fails ? 1 : 0);
