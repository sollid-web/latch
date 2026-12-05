// Checks the link-preview tags and image: node web/social.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let ok = 0, bad = 0;
const check = (name, cond) => { if (cond) { ok++; console.log('  ok   ' + name); } else { bad++; console.log('  FAIL ' + name); } };

execFileSync('node', [path.join(root, 'scripts/build-web.mjs')], { stdio: 'ignore' });
execFileSync('node', [path.join(root, 'scripts/build-web.mjs')], { stdio: 'ignore', env: { ...process.env, ONCHAIN: '1' } });
const site = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const chain = fs.readFileSync(path.join(root, 'public-onchain/index.html'), 'utf8');
const meta = (html, key) => (html.match(new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)"`)) || [])[1];

check('twitter:card is summary_large_image', meta(site, 'twitter:card') === 'summary_large_image');
check('og:image is an absolute https URL', /^https:\/\/okblatch\.xyz\/og\.png$/.test(meta(site, 'og:image') || ''));
check('twitter:image matches og:image', meta(site, 'twitter:image') === meta(site, 'og:image'));
check('og:title and og:description are set', !!meta(site, 'og:title') && !!meta(site, 'og:description'));
check('no placeholder left in the site', !site.includes('__SOCIAL__') && !site.includes('__ICON__'));
const png = fs.readFileSync(path.join(root, 'public/og.png'));
check('og.png is a PNG', png.subarray(1, 4).toString() === 'PNG');
check('og.png is 1200x630', png.readUInt32BE(16) === 1200 && png.readUInt32BE(20) === 630);
check('og.png is small enough for X (under 5 MB)', png.length < 5 * 1024 * 1024);
check('on-chain copy has no preview tags (it may not point at outside files)', !chain.includes('og:image') && !chain.includes('twitter:card'));
check('on-chain copy has no leftover placeholder', !chain.includes('__SOCIAL__'));
console.log(`\n${ok} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
