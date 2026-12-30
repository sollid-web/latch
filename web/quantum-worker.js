// The slow part of Latch Quantum (making keys, opening key files, signing), kept off the page's own thread: signing
// with the backup key takes seconds. scripts/build-web.mjs bundles this file into the page as text and quantumJob()
// starts it from there; where a browser has no workers, the same code runs on the page. Nothing here uses the network.
import { quantumKey, backupKey, sealKey, openKey } from './quantum.js';

const JOBS = {
  /** Two new keys, as locked key files. The unlocked halves never leave this function. */
  async make({ password }) {
    const e = quantumKey(), b = backupKey();
    const [everyday, backup] = await Promise.all([sealKey('everyday', e, password), sealKey('backup', b, password)]);
    return { everyday: { text: everyday, pub: e.hash }, backup: { text: backup, pub: b.pub } };
  },
  /** Opens a key file and signs a digest with it. Without a digest it only proves that the file opens. */
  async use({ text, password, digest }) {
    const k = await openKey(text, password);
    return { kind: k.kind, pub: k.pub, sig: digest ? k.sign(digest) : null };
  }
};

let bundled = '';
try { bundled = __QUANTUM_WORKER__; } catch { /* built without the worker: the page does the work */ }

/** Runs one job in its own worker, which is thrown away afterwards with everything it held. */
export function quantumJob(name, args) {
  const here = () => new Promise((r) => setTimeout(r, 60)).then(() => JOBS[name](args)); // lets the page draw first
  if (!bundled) return here();
  return new Promise((ok, no) => {
    const url = URL.createObjectURL(new Blob([bundled], { type: 'text/javascript' }));
    let w; const end = () => { w?.terminate(); URL.revokeObjectURL(url); };
    try { w = new Worker(url); } catch { end(); return here().then(ok, no); }
    w.onerror = (e) => { e.preventDefault(); end(); here().then(ok, no); };
    w.onmessage = ({ data }) => { end(); if (data.error) no(new Error(data.error)); else ok(data.result); };
    w.postMessage({ name, args });
  });
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = async ({ data }) => {
    try { self.postMessage({ result: await JOBS[data.name](data.args) }); } catch (e) { self.postMessage({ error: e.message || String(e) }); }
  };
}
