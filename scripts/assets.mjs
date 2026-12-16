// The one place that answers "what can Latch trade, and what is missing?".
// The command line, the agent, the website build and the tests all read this, so none of them
// hardcodes OKB. Everything comes from deployments/assets.json; nothing here invents an address.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const REGISTRY = JSON.parse(fs.readFileSync(process.env.ASSETS || path.join(root, 'deployments/assets.json'), 'utf8'));

/** Every asset key, in a stable order, with the tradable ones first. */
export const keys = () => Object.keys(REGISTRY.assets).sort((a, b) => (tradable(b) - tradable(a)) || a.localeCompare(b));

/** Can a vault be created for this asset today? Only if a factory is deployed for it. */
export const tradable = (key) => Boolean(REGISTRY.assets[key] && REGISTRY.assets[key].factory);

/** The asset, or a clear error naming what is available and why the rest are not. */
export function asset(key) {
  const k = String(key || 'okb').toLowerCase();
  const a = REGISTRY.assets[k];
  if (!a) throw new Error(`Unknown asset "${key}". Available: ${keys().join(', ')}.`);
  if (!a.factory) throw new Error(`${a.name} is not tradable yet. ${a.why || 'No factory is deployed for it.'}`);
  return { key: k, ...a, quote: REGISTRY.quote };
}

/** The asset without the tradable check, for pages and docs that list what is coming. */
export const describe = (key) => {
  const k = String(key || '').toLowerCase();
  return REGISTRY.assets[k] ? { key: k, ...REGISTRY.assets[k], quote: REGISTRY.quote } : null;
};

/** Where to ask the exchanges what this asset is worth, so a thin or rigged pool can be refused. */
export function venues(key) {
  const a = describe(key);
  if (!a) return [];
  const fill = (s) => s.replace(/\{(\w+)\}/g, (_, n) => a.pair[n] ?? `{${n}}`);
  return REGISTRY.venues.map((v) => ({ venue: v.venue, url: fill(v.url), pick: fill(v.pick) }));
}

/** Read a value out of a JSON response by the registry's dotted path, e.g. "data.0.last". */
export const pickFrom = (json, pathStr) =>
  String(pathStr).split('.').reduce((o, part) => (o == null ? o : o[part]), json);
