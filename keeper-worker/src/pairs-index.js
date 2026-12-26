// @ts-check
// Cloudflare Worker entry for the new pairs' agent (deployments/pairs.json). Deploy: npx wrangler deploy -c wrangler.pairs.jsonc
//  - runs every minute on one schedule: four minutes in five it checks prices and sends tick() for vaults whose own rules
//    and chip say yes; the fifth records these pairs' trades (read-only) for the website's history
//  - GET /       a read-only dry run: what the agent would do right now
//  - GET /trades every trade found on chain for these pairs
import config from '../../deployments/pairs.json';
import { runPairs, listPairVaults, livePairs, jobAt } from './pairs.js';
import { recordTrades, readTrades } from './trades.js';

const JSON_HEADERS = { 'content-type': 'application/json', 'access-control-allow-origin': '*' };
const RPC = 'https://rpc.xlayer.tech';

/** This recorder's own keys inside the shared TRADES storage, so it never reads or writes the USDT0/OKB history.
 *  @param {any} kv */
export const pairsStore = (kv) => ({
  get: (/** @type {string} */ key, /** @type {any} */ type) => kv.get('pairs:' + key, type),
  put: (/** @type {string} */ key, /** @type {string} */ value) => kv.put('pairs:' + key, value)
});
/** @param {any} err */
const text = (err) => String((err && (err.shortMessage || err.message)) || err);

export default {
  /** @param {{ scheduledTime: number }} event @param {Record<string, any>} env */
  async scheduled(event, env) {
    if (!livePairs(config.pairs).length) return;
    const { record, turn } = jobAt(event.scheduledTime);
    try {
      if (record) {
        const { fresh, ...summary } = /** @type {any} */ (await recordTrades({
          kv: pairsStore(env.TRADES), rpc: env.RPC_URL || RPC, requests: Number(env.TRADE_SCAN_REQUESTS || 30),
          vaults1: [], vaults2: await listPairVaults(env.RPC_URL || RPC, config.pairs), since: '2026-12-26T00:00:00Z',
          rpcs: String(env.TRADE_RPC_URLS || `https://xlayerrpc.okx.com,https://xlayer.drpc.org,${RPC}`).split(',').map((x) => x.trim()).filter(Boolean)
        }));
        console.log(JSON.stringify({ trades: { ...summary, new: fresh?.length ?? 0 } }));
        return;
      }
      const r = await runPairs(env, { pairs: config.pairs, send: true, offset: turn * Number(env.MAX_CHECKS_PER_RUN || 10) });
      console.log(JSON.stringify({ action: r.action, why: r.why, errors: r.errors, pairs: r.pairs.map((p) => ({ p: p.pair, a: p.action, why: p.why })), vaults: r.vaults.map((v) => ({ v: v.vault, p: v.pair, a: v.action, why: v.why, tx: v.tx })) }));
    } catch (err) {
      console.error('pairs agent run failed:', text(err));
    }
  },

  /** @param {Request} request @param {Record<string, any>} env */
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/trades') {
      let body;
      try { body = await readTrades(pairsStore(env.TRADES)); } catch (err) { body = { complete: false, trades: [], error: text(err) }; }
      return new Response(JSON.stringify(body), { headers: { ...JSON_HEADERS, 'cache-control': 'public, max-age=30' } });
    }
    if (pathname !== '/') return new Response('not found', { status: 404 });
    let body;
    try { body = await runPairs(env, { pairs: config.pairs, send: false }); } catch (err) { body = { action: 'error', error: text(err) }; }
    return new Response(JSON.stringify(body, null, 2), { headers: { ...JSON_HEADERS, 'cache-control': 'no-store' } });
  }
};
