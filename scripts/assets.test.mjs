// node lib/assets.test.mjs
import { REGISTRY, keys, tradable, asset, describe as describeAsset, venues, pickFrom } from './assets.mjs';

let ok = 0, bad = 0;
const check = (name, cond, extra) => { if (cond) { ok++; console.log('  ok   ' + name); } else { bad++; console.log('  FAIL ' + name + (extra ? '  ' + extra : '')); } };
const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(e.message); } };

check('okb is tradable and every other asset is not yet', tradable('okb') && ['btc', 'eth', 'sol'].every((k) => !tradable(k)));
check('tradable assets are listed first', keys()[0] === 'okb', keys().join(','));
check('an unknown asset names what is available', throws(() => asset('doge'), /Unknown asset .*Available: okb/));
check('an asset with no factory explains why, in words', throws(() => asset('btc'), /not tradable yet.+pool/i));
check('asset() returns the quote token with it', asset('okb').quote.symbol === 'USDT0');
check('every asset has a name, symbol, address and decimals', keys().every((k) => {
  const a = REGISTRY.assets[k];
  return a.name && a.symbol && /^0x[0-9a-fA-F]{40}$/.test(a.address) && Number.isInteger(a.decimals);
}));
check('no address anywhere is malformed', JSON.stringify(REGISTRY).match(/0x[0-9a-fA-F]+/g).every((a) => a.length === 42));
check('decimals match what the circuit tests covered: BTC 8, ETH 18, SOL 9, OKB 18',
  REGISTRY.assets.btc.decimals === 8 && REGISTRY.assets.eth.decimals === 18 && REGISTRY.assets.sol.decimals === 9 && REGISTRY.assets.okb.decimals === 18);
check('an asset that is not tradable records no pool it cannot prove', ['btc', 'eth', 'sol'].every((k) => REGISTRY.assets[k].pool === null));
check('every waiting asset says why, in a full sentence', ['btc', 'eth', 'sol'].every((k) => (REGISTRY.assets[k].why || '').length > 40));

const v = venues('btc');
check('venues are built per asset', v.length === REGISTRY.venues.length && v.every((x) => !x.url.includes('{')), v[0] && v[0].url);
check('each asset asks the exchanges about itself, not about OKB',
  venues('btc').some((x) => /BTC/i.test(x.url)) && venues('sol').some((x) => /SOL/i.test(x.url)) && !venues('btc').some((x) => /okb/i.test(x.url)));
check('the CoinGecko path follows the asset too', venues('eth').find((x) => x.venue === 'CoinGecko').pick === 'ethereum.usd');
check('a dotted path reads a nested value', pickFrom({ data: [{ last: '85.1' }] }, 'data.0.last') === '85.1');
check('a missing path gives undefined rather than throwing', pickFrom({ a: 1 }, 'b.c.d') === undefined);
check('describe() works for assets that are not tradable yet', describeAsset('btc').name === 'Bitcoin' && describeAsset('nope') === null);

// The command line ships as a single file, so it carries a copy of the registry. If the two ever
// drift, a command could prepare a transaction against an address the registry no longer lists.
{
  const { execFileSync } = await import('node:child_process');
  let synced = true, detail = '';
  try { execFileSync('node', ['scripts/sync-cli-assets.mjs', '--check'], { encoding: 'utf8' }); }
  catch (e) { synced = false; detail = (e.stderr || e.stdout || '').trim(); }
  check('the command line\'s copy of the registry matches deployments/assets.json', synced, detail);
}

console.log(`\n${ok} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
