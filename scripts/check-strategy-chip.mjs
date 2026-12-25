// Checks a strategy chip against the Latch rulebook (docs/STRATEGY-CHIP-SPEC.md), offline.
// Runs the chip's NAND netlist on every one of the 65,536 possible inputs and checks the hard rules,
// then prints what the chip does when every safety fact is fine.
//   node scripts/check-strategy-chip.mjs [path/to/circuit.json]     (default: circuits/circuit2.json)
// Exits 1 if any rule is broken. No wallet, no network.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = process.argv[2] || path.join(root, 'circuits/circuit2.json');
const chip = JSON.parse(fs.readFileSync(file, 'utf8'));
const tap = chip.tap02;

let broken = 0;
const fail = (msg) => { broken++; console.log('FAIL  ' + msg); };
const pass = (msg) => console.log('ok    ' + msg);

// ---- shape (TAP-02: wire 0 = constant 0, wire 1 = constant 1, wires 2..17 = input bits 0..15, then one wire per gate)
if (chip.inputs !== 16) fail(`the chip must take 16 inputs (it says ${chip.inputs})`); else pass('takes 16 inputs');
if (chip.outputs !== 3) fail(`the chip must give 3 outputs (it says ${chip.outputs})`); else pass('gives 3 outputs');
if (JSON.stringify(chip.outputOrder) !== JSON.stringify(['allow', 'k0', 'k1'])) fail(`outputs must be in the order allow, k0, k1 (it says ${JSON.stringify(chip.outputOrder)})`);
else pass('outputs in the order allow, k0, k1');
if (!Array.isArray(tap) || tap.length < 3) { fail('no TAP-02 gate list ("tap02")'); process.exit(1); }
const badWire = tap.findIndex(([a, b], i) => !(Number.isInteger(a) && Number.isInteger(b) && a >= 0 && b >= 0 && a < 18 + i && b < 18 + i));
if (badWire >= 0) { fail(`gate ${badWire} uses a wire that does not exist yet`); process.exit(1); }
pass(`${tap.length} NAND gates, every gate wired only to inputs or earlier gates`);
if (chip.netlist) {
  const hex = '0x' + tap.map(([a, b]) => '00' + a.toString(16).padStart(6, '0') + b.toString(16).padStart(6, '0')).join('');
  if (hex.toLowerCase() !== String(chip.netlist).toLowerCase()) fail('"netlist" (what gets taped out) does not match the "tap02" gate list');
  else pass('"netlist" matches the gate list');
}

// ---- run it
function run(x) {
  const sig = [0, 1];
  for (let i = 0; i < 16; i++) sig.push((x >> i) & 1);
  for (const [a, b] of tap) sig.push(1 - (sig[a] & sig[b]));
  const [allow, k0, k1] = sig.slice(-3);
  return { allow, k: allow ? k0 | (k1 << 1) : 0, rawK: k0 | (k1 << 1) };
}

// ---- the hard rules, on all 65,536 inputs
const counts = { safety: 0, reserved: 0, kWhenNo: 0 };
const firsts = { safety: null, reserved: null, kWhenNo: null };
for (let x = 0; x < 1 << 16; x++) {
  const r = run(x);
  const safetyOk = (x & 0x7f) === 0x7e, reservedOk = (x >> 14) === 0;
  if (!safetyOk && r.allow) { counts.safety++; firsts.safety ??= x; }
  if (!reservedOk && r.allow) { counts.reserved++; firsts.reserved ??= x; }
  if (!r.allow && r.rawK) { counts.kWhenNo++; firsts.kWhenNo ??= x; }
}
const hex = (x) => '0x' + x.toString(16).padStart(4, '0');
if (counts.safety) fail(`Rule 1: says yes although a safety fact failed, on ${counts.safety} inputs (first: ${hex(firsts.safety)})`);
else pass('Rule 1: says no whenever any safety fact fails (checked all 65,536 inputs)');
if (counts.reserved) fail(`Rule 2: says yes although a reserved slot is not 0, on ${counts.reserved} inputs (first: ${hex(firsts.reserved)})`);
else pass('Rule 2: says no whenever a reserved slot is not 0');
if (counts.kWhenNo) fail(`Rule 3: gives a size although it says no, on ${counts.kWhenNo} inputs (first: ${hex(firsts.kWhenNo)})`);
else pass('Rule 3: gives size 0 whenever it says no');

// ---- what it does when every safety fact is fine (the part that is the designer's choice)
const MODES = ['steady', 'dips only', 'smart', 'ladder'];
const DEPTH = ['none', '<5%', '5-10%', '10-15%', '15-20%', '20-30%', '30-40%', '40%+'];
const VOL = ['calm', 'mild', 'jumpy', 'very jumpy'];
console.log('\nWhat the chip answers when every safety fact is fine (- = no trade, 1x..3x = size):');
for (let v = 0; v < 4; v++) {
  console.log(`\n  market ${VOL[v]}`);
  console.log('  ' + 'strategy'.padEnd(11) + DEPTH.map((d) => d.padStart(7)).join(''));
  for (let m = 0; m < 4; m++) {
    const row = DEPTH.map((_, d) => { const r = run(0x7e | (d << 7) | (v << 10) | (m << 12)); return (r.allow && r.k ? r.k + 'x' : '-').padStart(7); });
    console.log('  ' + MODES[m].padEnd(11) + row.join(''));
  }
}
console.log(broken ? `\n${broken} rule(s) broken: a Latch vault must not use this chip.` : '\nAll hard rules hold.');
process.exit(broken ? 1 : 0);
