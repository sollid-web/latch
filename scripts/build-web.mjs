// Builds the single-file site: web/app.js (+ viem) bundled by esbuild and inlined into web/index.html,
// with the IBM Plex fonts embedded (no outside requests for page assets).
//   node scripts/build-web.mjs              → public/index.html (Cloudflare site; config deployments/web-config.json or WEB_CONFIG)
//                                              and public/docs.html, the user guide served at /docs,
//                                              and public/simulator.html, the "what if" page served at /simulator,
//                                              and public/journey.html, Latch's story with every trade, served at /journey,
//                                              and public/check.html, the quantum check served at /check
//   ONCHAIN=1 node scripts/build-web.mjs    → public-onchain/index.html for DeWEB: TapeKit's default X Layer nodes only,
//                                              no OKX Connect (its relay is off-chain), icon inlined, checked against
//                                              TapeKit's "100% on-chain" static rule.
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkOnchain } from './check-onchain.mjs';
import { renderDocs } from '../web/docs.mjs';
import { renderSimulator } from '../web/simulator.mjs';
import { renderJourney } from '../web/journey.mjs';
import { renderCheck } from '../web/check.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ONCHAIN = process.env.ONCHAIN === '1';
const cfgPath = process.env.WEB_CONFIG || path.join(root, 'deployments/web-config.json');
const config = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
for (const k of ['chainId', 'rpc', 'explorer', 'factory', 'usdt', 'wokb', 'pool', 'processor', 'circuitId', 'repo']) {
  if (config[k] === undefined || config[k] === '') throw new Error(`web config is missing "${k}" (${cfgPath})`);
}
// The pairs besides USDT0/OKB that have a deployed factory (deployments/pairs.json). None: the site is exactly the USDT0/OKB one.
// A test site (WEB_CONFIG) gets them only from its own PAIRS_CONFIG.
const pairsPath = process.env.PAIRS_CONFIG || (process.env.WEB_CONFIG ? null : path.join(root, 'deployments/pairs.json'));
if (pairsPath) {
  const listed = JSON.parse(fs.readFileSync(pairsPath, 'utf8')), live = listed.pairs.filter((p) => p.factory);
  for (const p of live) if (!p.depositor) throw new Error(`${p.id} has a factory but no deposit helper (${pairsPath}): run ./scripts/golive-pair.sh ${p.id}`);
  if (live.length) { config.pairs = live; config.pairsUrl = listed.agentUrl; }
}
if (ONCHAIN) {
  config.rpc = ['https://rpc.xlayer.tech', 'https://xlayer.drpc.org']; // TapeKit's default X Layer nodes (allowed on the gateway)
  config.onchain = true;
  delete config.wcProjectId;
  delete config.keeperUrl;
  delete config.pairsUrl;
  delete config.npm;
  delete config.iconUrl;
}
const stub = {
  name: 'okx-stub',
  setup(b) {
    b.onResolve({ filter: /^@okxconnect\/universal-provider$/ }, () => ({ path: path.join(root, 'web/okx-stub.js') }));
    b.onResolve({ filter: /^@walletconnect\/universal-provider$/ }, () => ({ path: path.join(root, 'web/wc-stub.js') }));
    b.onResolve({ filter: /^\.\/(safe|challenge)\.js$/ }, () => ({ path: path.join(root, 'web/quantum-none.js') }));
  }
};
// Latch Quantum's key work runs in a worker that starts from this text, so the site stays one file.
const quantumWorker = ONCHAIN ? '' : (await build({
  entryPoints: [path.join(root, 'web/quantum-worker.js')], bundle: true, minify: true, format: 'iife', target: ['es2020'], write: false, legalComments: 'none'
})).outputFiles[0].text;
const res = await build({
  entryPoints: [path.join(root, 'web/app.js')], bundle: true, minify: true, format: 'iife',
  target: ['es2020'], write: false, legalComments: 'none', define: { __QUANTUM_WORKER__: JSON.stringify(quantumWorker) }, plugins: ONCHAIN ? [stub] : []
});
const js = res.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');

const font = (pkg, file, family, weight) => {
  const b64 = fs.readFileSync(path.join(root, 'node_modules/@fontsource', pkg, 'files', file)).toString('base64');
  return `@font-face{font-family:"${family}";font-style:normal;font-weight:${weight};font-display:swap;src:url(data:font/woff2;base64,${b64}) format("woff2")}`;
};
const fonts = [400, 500, 600, 700].map((w) => font('ibm-plex-sans', `ibm-plex-sans-latin-${w}-normal.woff2`, 'IBM Plex Sans', w))
  .concat([400, 500].map((w) => font('ibm-plex-mono', `ibm-plex-mono-latin-${w}-normal.woff2`, 'IBM Plex Mono', w))).join('');
const icon = ONCHAIN ? 'data:image/png;base64,' + fs.readFileSync(path.join(root, 'web/icon.png')).toString('base64') : 'icon.png';

// Link-preview tags (X, Telegram, WhatsApp). Left out of the on-chain copy, which may not point at outside files.
const SITE = 'https://okblatch.xyz';
const social = ONCHAIN ? '' : [
  ['property', 'og:type', 'website'], ['property', 'og:site_name', 'Latch'], ['property', 'og:url', SITE + '/'],
  ['property', 'og:title', 'Latch: buy OKB on dips, take profit on rises'],
  ['property', 'og:description', 'A self-custodial trading vault on X Layer. A 101-gate TapeOut chip sizes every trade on chain.'],
  ['property', 'og:image', SITE + '/og.png'], ['property', 'og:image:width', '1200'], ['property', 'og:image:height', '630'],
  ['property', 'og:image:alt', 'Latch: buy OKB on dips, take profit on rises. A TapeOut chip answers Buy 2x after a 12% drop (example).'],
  ['name', 'twitter:card', 'summary_large_image'], ['name', 'twitter:title', 'Latch: buy OKB on dips, take profit on rises'],
  ['name', 'twitter:description', 'A self-custodial trading vault on X Layer. A 101-gate TapeOut chip sizes every trade on chain.'],
  ['name', 'twitter:image', SITE + '/og.png']
].map(([k, n, v]) => `<meta ${k}="${n}" content="${v}">`).join('\n');

const html = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8')
  .replace('__FONTS__', () => fonts)
  .replace('__ICON__', icon)
  .replace('__SOCIAL__', () => social)
  .replace('__CONFIG__', JSON.stringify(config))
  .replace('__APP__', () => js);
const outDir = process.env.OUT_DIR || path.join(root, ONCHAIN ? 'public-onchain' : 'public'); // OUT_DIR: used by tests, so they never touch the real build
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'index.html'), html);
if (ONCHAIN) {
  const hits = checkOnchain(html);
  if (hits.length) { for (const h of hits.slice(0, 20)) console.error(`  off-chain ${h.where}: ${h.url}`); throw new Error(`not on-chain pure: ${hits.length} off-chain reference(s)`); }
  console.log(`public-onchain/index.html written (${(html.length / 1024).toFixed(0)} KiB), on-chain pure (TapeKit static rule)`);
} else {
  fs.copyFileSync(path.join(root, 'web/icon.png'), path.join(outDir, 'icon.png'));
  fs.copyFileSync(path.join(root, 'web/og.png'), path.join(outDir, 'og.png'));
  fs.copyFileSync(path.join(root, 'web/og-check.png'), path.join(outDir, 'og-check.png'));
  fs.rmSync(path.join(outDir, 'v1.html'), { force: true });
  const bundle = async (file, format) => (await build({ entryPoints: [path.join(root, file)], bundle: true, minify: true, format, target: ['es2022'], write: false, legalComments: 'none' })).outputFiles[0].text;
  const chip = await import('data:text/javascript;base64,' + Buffer.from(await bundle('web/strategy.js', 'esm')).toString('base64'));
  fs.writeFileSync(path.join(outDir, 'docs.html'), renderDocs({ config, chip, fonts, script: await bundle('web/docs-page.js', 'iife') }));
  console.log('public/docs.html written (the user guide, served at /docs)');
  const prices = fs.readFileSync(path.join(root, 'web/prices.json'), 'utf8').trim();
  fs.writeFileSync(path.join(outDir, 'simulator.html'), renderSimulator({ fonts, prices, chip, script: (await bundle('web/simulator-page.js', 'iife')).replace(/<\/script/gi, '<\\/script') }));
  console.log('public/simulator.html written (served at /simulator)');
  const site = JSON.parse(fs.readFileSync(path.join(root, 'deployments/web-config.json'), 'utf8')), trades = JSON.parse(fs.readFileSync(path.join(root, 'web/trades.json'), 'utf8'));
  fs.writeFileSync(path.join(outDir, 'journey.html'), renderJourney({ fonts, site, trades, script: (await bundle('web/journey-page.js', 'iife')).replace(/<\/script/gi, '<\\/script') }));
  console.log('public/journey.html written (served at /journey)');
  const live = { safe: !!config.quantumFactory, challenge: !!config.quantumChallenge };
  fs.writeFileSync(path.join(outDir, 'check.html'), renderCheck({ fonts, live, script: (await bundle('web/check-page.js', 'iife')).replace(/<\/script/gi, '<\\/script') }));
  console.log('public/check.html written (served at /check)');
  console.log(`public/index.html written (${(html.length / 1024).toFixed(0)} KiB) for vault factory ${config.factory2}`);
}
