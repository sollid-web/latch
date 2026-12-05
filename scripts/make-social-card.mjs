// Draws the 1200x630 link-preview image (web/og.png) that X, Telegram and others show when okblatch.xyz is shared.
//   node scripts/make-social-card.mjs        (needs Chrome: CHROME=/path/to/chrome to override)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const font = (pkg, file, family, weight) => {
  const b64 = fs.readFileSync(path.join(root, 'node_modules/@fontsource', pkg, 'files', file)).toString('base64');
  return `@font-face{font-family:"${family}";font-weight:${weight};src:url(data:font/woff2;base64,${b64}) format("woff2")}`;
};
const fonts = [font('ibm-plex-sans', 'ibm-plex-sans-latin-700-normal.woff2', 'Plex', 700),
  font('ibm-plex-sans', 'ibm-plex-sans-latin-400-normal.woff2', 'Plex', 400),
  font('ibm-plex-mono', 'ibm-plex-mono-latin-500-normal.woff2', 'PlexMono', 500)].join('');
const logo = 'data:image/png;base64,' + fs.readFileSync(path.join(root, 'brand/latch-logo-256.png')).toString('base64');

const html = `<!doctype html><meta charset="utf-8"><style>${fonts}
*{box-sizing:border-box;margin:0}
body{width:1200px;height:630px;background:#0c1714;color:#e9f1ec;font-family:Plex,sans-serif;position:relative;overflow:hidden}
.glow{position:absolute;right:-120px;top:-140px;width:620px;height:620px;border-radius:50%;background:radial-gradient(circle,rgba(227,176,75,.20),rgba(227,176,75,0) 68%)}
.brand{position:absolute;left:72px;top:60px;display:flex;align-items:center;gap:18px;font-size:34px;font-weight:700}
.brand img{width:64px;height:64px;border-radius:14px}
h1{position:absolute;left:72px;top:190px;width:640px;font-size:70px;line-height:1.06;font-weight:700;letter-spacing:-1px}
p{position:absolute;left:72px;top:372px;width:600px;font-size:28px;line-height:1.35;color:#93a89f}
.foot{position:absolute;left:72px;bottom:52px;font-family:PlexMono,monospace;font-size:24px;color:#e3b04b}
.chip{position:absolute;right:72px;top:170px;width:360px;border:2px solid #2f5249;background:#11211d;border-radius:20px;padding:30px}
.chip small{display:block;font-family:PlexMono,monospace;font-size:18px;color:#93a89f;margin-bottom:18px}
.chip b{display:block;font-size:30px;line-height:1.25}
.chip .buy{display:block;margin-top:26px;font-size:84px;font-weight:700;color:#79e0be;letter-spacing:-2px}
.chip .why{display:block;font-family:PlexMono,monospace;font-size:18px;color:#93a89f;margin-top:8px}
.trace{position:absolute;right:72px;top:560px;font-family:PlexMono,monospace;font-size:18px;color:#93a89f}
</style><div class="glow"></div>
<div class="brand"><img src="${logo}">Latch</div>
<h1>Buy OKB on dips. Take profit on rises.</h1>
<p>A 101-gate TapeOut chip sizes every trade on chain. Your funds stay in your own vault.</p>
<div class="foot">okblatch.xyz &nbsp;·&nbsp; live on X Layer</div>
<div class="chip"><small>THE CHIP ANSWERS (EXAMPLE)</small><b>OKB drops 12%</b><span class="buy">Buy 2×</span><span class="why">101 NAND gates · circuit #2</span></div>
<div class="trace">self-custodial · open source</div>`;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'og-'));
const src = path.join(tmp, 'og.html');
fs.writeFileSync(src, html);
const chrome = process.env.CHROME || 'google-chrome';
execFileSync(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
  '--window-size=1200,630', `--screenshot=${path.join(root, 'web/og.png')}`, `file://${src}`], { stdio: 'ignore' });
console.log('web/og.png written');
