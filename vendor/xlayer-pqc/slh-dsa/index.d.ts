/** Length of the FIPS 205 key generation seed `sk_seed || sk_prf || pk_seed`. */
export declare const SEED_LEN: 48;
/** Length of a serialized public key `pk_seed || pk_root`. */
export declare const PK_LEN: 32;
/** Length of a serialized signing key `sk_seed || sk_prf || pk_seed || pk_root`. */
export declare const SK_LEN: 64;
/** Length of the message accepted by the precompile (a 32-byte digest). */
export declare const MSG_LEN: 32;
/** Length of an SLH-DSA-SHA2-128s signature. */
export declare const SIG_LEN: 7856;
/** Length of the precompile input `pk || msg || sig`. */
export declare const INPUT_LEN: 7920;
/** Length of the precompile output word. */
export declare const OUTPUT_LEN: 32;
/** Address of the XLayer SLH-DSA verifier precompile. */
export declare const SLH_DSA_PRECOMPILE_ADDRESS_HEX: '0x786c617965720000000000000000000000000101';
/** Flat gas cost charged by the precompile on every call. */
export declare const SLH_DSA_PRECOMPILE_GAS: 30000;

export declare const ErrorCode: Readonly<{
  INVALID_LENGTH: 'INVALID_LENGTH';
  INVALID_TYPE: 'INVALID_TYPE';
  INVALID_HEX: 'INVALID_HEX';
  INCONSISTENT_SIGNING_KEY: 'INCONSISTENT_SIGNING_KEY';
  INVALID_OUTPUT: 'INVALID_OUTPUT';
}>;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

/** Errors thrown by this SDK; mirrors the Rust crate's `Error` enum. */
export declare class SlhDsaError extends Error {
  readonly name: 'SlhDsaError';
  readonly code: ErrorCode;
  /** For `INVALID_LENGTH`: what was being parsed (e.g. `"seed"`). */
  readonly what?: string;
  /** For `INVALID_LENGTH`: required length in bytes. */
  readonly expected?: number;
  /** For `INVALID_LENGTH`: supplied length in bytes. */
  readonly actual?: number;
}

export interface KeyPair {
  /** 64-byte signing key `sk_seed || sk_prf || pk_seed || pk_root`. Secret. */
  secretKey: Uint8Array;
  /** 32-byte public key `pk_seed || pk_root`. */
  publicKey: Uint8Array;
}

export interface VerifyInput {
  publicKey: Uint8Array;
  message: Uint8Array;
  signature: Uint8Array;
}

/** Address of the precompile as 20 bytes (fresh copy). */
export declare function precompileAddress(): Uint8Array;
/** Deterministic FIPS 205 keygen from `sk_seed(16) || sk_prf(16) || pk_seed(16)`. */
export declare function keygenFromSeed(seed: Uint8Array): KeyPair;
/** Random keypair from the platform CSPRNG. */
export declare function generate(): KeyPair;
/** Public key of a signing key; throws if the embedded public key does not match its seeds. */
export declare function getPublicKey(secretKey: Uint8Array): Uint8Array;
/** Pure `slh-sign`, empty context, hedged (randomized) variant, the FIPS 205 default. */
export declare function sign(secretKey: Uint8Array, msg: Uint8Array): Uint8Array;
/** Pure `slh-sign`, empty context, deterministic variant. Same output as the Rust SDK's `sign_deterministic`. */
export declare function signDeterministic(secretKey: Uint8Array, msg: Uint8Array): Uint8Array;
/** Pure `slh-verify`, empty context; same check as the precompile. */
export declare function verify(publicKey: Uint8Array, msg: Uint8Array, sig: Uint8Array): boolean;
/** 7920-byte precompile calldata `pk || msg || sig`. */
export declare function encodeVerifyInput(publicKey: Uint8Array, msg: Uint8Array, sig: Uint8Array): Uint8Array;
/** Splits precompile calldata back into its parts. */
export declare function decodeVerifyInput(input: Uint8Array): VerifyInput;
/** Verifies precompile calldata locally. */
export declare function verifyInput(input: Uint8Array): boolean;
/** 32-byte precompile output word for a verification result. */
export declare function encodeOutput(valid: boolean): Uint8Array;
/** Decodes the precompile output word (bytes or the `eth_call` hex result). */
export declare function decodeOutput(output: Uint8Array | string): boolean;
/** `eth_call` transaction object `{ to, data }` for the precompile. */
export declare function ethCallRequest(input: Uint8Array): { to: string; data: string };
/** `0x`-prefixed lowercase hex. */
export declare function toHex(bytes: Uint8Array): string;
/** Decodes hex (optional `0x` prefix); checks the length if `expectedLen` is given. */
export declare function fromHex(hex: string, expectedLen?: number, what?: string): Uint8Array;
