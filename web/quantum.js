// Latch Quantum's keys and signatures, made and used only in this browser. Nothing here sends anything anywhere.
// The everyday key is ML-DSA-65; the backup key is SLH-DSA-SHA2-128s. X Layer checks both itself.
// Contracts: contracts/LatchQuantum.sol. Digests are computed here, never taken from a server.
import { encodeAbiParameters, keccak256, parseAbi, stringToHex, toBytes, toHex } from 'viem';
import * as mlDsa from 'xlayer-pqc/ml-dsa'; // X Layer's own SDK (vendor/xlayer-pqc)
import * as slhDsa from 'xlayer-pqc/slh-dsa';

const ERRORS = ['error Expired()', 'error WrongKey()', 'error BadQuantumSignature()', 'error BadBackupSignature()', 'error BadWalletSignature()', 'error CallFailed(uint256 index, bytes reason)', 'error NothingToDo()', 'error OnlySafe()', 'error OnlyFactory()', 'error AlreadyStarted()', 'error BadKeys()'];
const ACT_ARGS = '(address to, uint256 value, bytes data)[] calls, uint256 deadline, bytes key, bytes quantumSig, bytes walletSig';
export const SAFE = parseAbi([
  'function owner() view returns (address)', 'function keyHash() view returns (bytes32)', 'function backupKey() view returns (bytes32)', 'function nonce() view returns (uint256)',
  `function act(${ACT_ARGS})`,
  'function replaceKeys(address owner_, bytes32 keyHash_, bytes32 backupKey_)',
  'function recover(address owner_, bytes32 keyHash_, bytes32 backupKey_, uint256 deadline, bytes backupSig, bytes key, bytes secondSig)',
  'event Acted(uint256 indexed nonce, bytes32 digest, uint256 calls)', 'event KeysReplaced(address indexed owner, bytes32 keyHash, bytes32 backupKey, bool byBackup)',
  ...ERRORS
]);
export const SAFE_FACTORY = parseAbi([
  'function createSafe(address owner, bytes key, bytes32 backupKey, uint256 salt, bytes quantumSig, bytes backupSig) returns (address safe)',
  'function addressOf(address owner, bytes32 keyHash, bytes32 backupKey, uint256 salt) view returns (address)',
  'function safesOf(address owner) view returns (address[])', 'function isSafe(address) view returns (bool)', 'function safeCount() view returns (uint256)', 'function safes(uint256) view returns (address)',
  'event SafeCreated(address indexed safe, address indexed owner, bytes32 keyHash, bytes32 backupKey)',
  'error BadQuantumSignature()', 'error BadBackupSignature()', 'error CloneFailed()', 'error BadKeys()'
]);
export const CHALLENGE = parseAbi([
  'function safe() view returns (address)', 'function tries() view returns (uint256)', 'function opened() view returns (uint256)', 'function people() view returns (uint256)', 'function triesBy(address) view returns (uint256)', 'function firstRefused(address) view returns (uint256)',
  `function tryToOpen(${ACT_ARGS}) returns (bool ok)`,
  'event Tried(uint256 indexed number, address indexed by, bool opened, bytes4 reason)', 'error TooLittleGas()', 'error NotARefusal(bytes reason)'
]);

export const BADGE = parseAbi([
  'function challenge() view returns (address)', 'function claim() returns (uint256 number)', 'function claimed() view returns (uint256)',
  'function ownerOf(uint256 number) view returns (address)', 'function balanceOf(address who) view returns (uint256)', 'function tokenURI(uint256 number) view returns (string)', 'function image(uint256 number) view returns (string)',
  'event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)', 'error NoRefusedTry()', 'error AlreadyClaimed()', 'error NoSuchBadge()', 'error CannotBeMoved()'
]);

const random = (n) => crypto.getRandomValues(new Uint8Array(n));
/** Everyday key from a 32-byte seed. pub is 1952 bytes; hash is what the safe stores. */
export function quantumKey(seed = random(32)) {
  if (seed.length !== 32) throw new Error('the quantum key seed must be 32 bytes');
  const k = mlDsa.keygenFromSeed(seed), pub = toHex(k.publicKey);
  return { seed, pub, hash: keccak256(pub), sign: (digest) => toHex(mlDsa.sign(k.secretKey, toBytes(digest))) };
}
/** Backup key from a 48-byte seed. Making it takes about half a second and signing several. */
export function backupKey(seed = random(48)) {
  if (seed.length !== 48) throw new Error('the backup key seed must be 48 bytes');
  const k = slhDsa.keygenFromSeed(seed);
  return { seed, pub: toHex(k.publicKey), sign: (digest) => toHex(slhDsa.sign(k.secretKey, toBytes(digest))) };
}

const word = (text) => keccak256(stringToHex(text));
const CALLS = { type: 'tuple[]', components: [{ name: 'to', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'data', type: 'bytes' }] };
const enc = (types, values) => keccak256(encodeAbiParameters(types.map((t) => (typeof t === 'string' ? { type: t } : t)), values));
export const createDigest = ({ chainId, factory, owner, keyHash, backup, salt }) =>
  enc(['bytes32', 'uint256', 'address', 'address', 'bytes32', 'bytes32', 'uint256'], [word('Latch Quantum: create'), BigInt(chainId), factory, owner, keyHash, backup, salt]);
export const actDigest = ({ chainId, safe, nonce, deadline, calls }) =>
  enc(['bytes32', 'uint256', 'address', 'uint256', 'uint256', 'bytes32'], [word('Latch Quantum: act'), BigInt(chainId), safe, nonce, deadline, enc([CALLS], [calls])]);
export const recoverDigest = ({ chainId, safe, nonce, deadline, owner, keyHash, backup }) =>
  enc(['bytes32', 'uint256', 'address', 'uint256', 'uint256', 'address', 'bytes32', 'bytes32'], [word('Latch Quantum: recover'), BigInt(chainId), safe, nonce, deadline, owner, keyHash, backup]);

// ---- key files: the seed, locked with a password (PBKDF2-SHA256, AES-256-GCM)
const ROUNDS = 600_000, KIND = { everyday: 32, backup: 48 };
const b64 = (u) => btoa(String.fromCharCode(...u)), un64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function lockWith(password, salt) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ROUNDS }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
const label = (f) => new TextEncoder().encode(['latch-quantum-key', 1, f.kind, f.pub].join('|'));
/** kind: 'everyday' or 'backup'. The public half stays readable, and is bound to the locked half. */
export async function sealKey(kind, key, password) {
  if (key.seed.length !== KIND[kind]) throw new Error('unknown key kind');
  if (!password || password.length < 10) throw new Error('Use a password of at least 10 characters.');
  const salt = random(16), iv = random(12), f = { latch: 'quantum-key', version: 1, kind, pub: kind === 'everyday' ? key.hash : key.pub };
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: label(f) }, await lockWith(password, salt), key.seed);
  return JSON.stringify({ ...f, salt: b64(salt), iv: b64(iv), data: b64(new Uint8Array(data)) }, null, 2);
}
/** Opens a key file. Throws words a person can act on. */
export async function openKey(text, password) {
  let f; try { f = JSON.parse(text); } catch { throw new Error('This is not a Latch key file.'); }
  if (f?.latch !== 'quantum-key' || f.version !== 1 || !KIND[f.kind]) throw new Error('This is not a Latch key file.');
  let seed;
  try { seed = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: un64(f.iv), additionalData: label(f) }, await lockWith(password, un64(f.salt)), un64(f.data))); }
  catch { throw new Error('That password does not open this key file.'); }
  const key = f.kind === 'everyday' ? quantumKey(seed) : backupKey(seed);
  if ((f.kind === 'everyday' ? key.hash : key.pub) !== f.pub) throw new Error('This key file is damaged.');
  return { kind: f.kind, ...key };
}
