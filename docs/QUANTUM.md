# Latch Quantum

A safe on X Layer for OKB and tokens that stays yours even after your wallet is stolen. It can also own Latch trading vaults.

Moving anything out needs two signatures on the exact same instruction: one from the owner's ordinary wallet, and one from a post-quantum key kept in a separate file. X Layer itself checks the post-quantum one. A third key, the backup, can replace the wallet and both keys, together with either of the other two.

**No single stolen key can take the money, and no single lost key loses it.** Any two of the three keys control the safe.

A public challenge shows it working: a real safe whose wallet key is published for anyone to use.

## Status

| Part | Address |
|---|---|
| LatchQuantumFactory | `0x29079C14fB3B357af16209D4FCc8855D49E41991` |
| LatchQuantumSafe template | `0xE854767Fd44f33006D3455Bbd36C5b582c062fdC` |
| The challenge's safe | `0x35123e0D229F02b34b160F09050c9cd24040d354` |
| LatchQuantumChallenge | `0x8A55EC79859dc23376015DCF63712CdB660d04A5` |
| LatchQuantumBadge | `0x333c4D0d29De5702e0D68b5Ea2326a23Ea501DD9` |
| ML-DSA-65 verifier (part of X Layer) | `0x786C617965720000000000000000000000000100` |
| SLH-DSA-SHA2-128s verifier (part of X Layer) | `0x786C617965720000000000000000000000000101` |

Network: X Layer mainnet, chain 196. Contracts: [`contracts/LatchQuantum.sol`](../contracts/LatchQuantum.sol) and [`contracts/LatchQuantumBadge.sol`](../contracts/LatchQuantumBadge.sol). Browser library: [`web/quantum.js`](../web/quantum.js), built on X Layer's official SDK, [`xlayer-pqc`](../vendor/xlayer-pqc/SOURCE.md).

## The three keys

| Key | Kind | Where it lives |
|---|---|---|
| **Wallet** | ECDSA secp256k1, the signature every X Layer wallet uses today | The owner's wallet app |
| **Everyday key** | ML-DSA-65 (FIPS 204) | A file locked with a password |
| **Backup key** | SLH-DSA-SHA2-128s (FIPS 205) | A second file locked with a password, kept somewhere else |

The two post-quantum kinds rest on different mathematics: ML-DSA on lattices, SLH-DSA only on hash functions. A weakness found in one does not carry over to the other.

## How it works

```mermaid
flowchart TD
    W["Wallet signs the instruction"] --> A
    E["Everyday key signs the same instruction"] --> A
    A["safe.act(...)"] --> D{"Not expired, right key,<br/>unused number?"}
    D -- no --> X["Refused, nothing moves"]
    D -- yes --> Q{"X Layer's ML-DSA-65<br/>verifier says 1?"}
    Q -- no --> X
    Q -- yes --> S{"Owner wallet's<br/>signature valid?"}
    S -- no --> X
    S -- yes --> M["The listed calls run,<br/>all or nothing"]
    B["Backup key signs new keys"] --> R["safe.recover(...)"]
    L["The wallet or the everyday key,<br/>whichever is left, signs them too"] --> R
    R --> H{"X Layer's SLH-DSA verifier says 1,<br/>and the second signature is valid?"}
    H -- no --> X
    H -- yes --> K["Wallet, everyday key and<br/>backup key are replaced"]
```

- **Creating.** The browser makes both keys. Both sign the creation, so a safe cannot be made with a key that does not work. The address depends only on the wallet, both public keys and a number, so it is known in advance.
- **Receiving.** Anyone can send OKB or tokens to the safe's address. No signature is needed.
- **Moving money out.** The two signatures cover the list of calls, the deadline, the safe, the chain and the safe's current number. Changing one digit breaks both. The number goes up after every accepted instruction, so none can be used twice.
- **Replacing keys.** Any two keys can do it: the wallet and the everyday key through `act`, or the backup key and either other key through `recover`.
- **Sending the transaction.** Anyone may submit a signed instruction and pay its gas. The authority is in the signatures.
- **Owning Latch vaults.** A vault is offered to the safe with `transferOwnership(safe)`, and the safe accepts it with an instruction that calls `acceptOwnership()`. From then on, withdrawing from that vault needs both signatures.

There is no admin, no upgrade, no pause and no fee in these contracts.

## What each key can do

| Someone has… | Move money out | Replace the wallet and keys |
|---|---|---|
| Any one key: the wallet, the everyday key or the backup key | No | No |
| The wallet **and** the everyday key | **Yes** | **Yes** |
| The backup key **and** either other key | After replacing the keys | **Yes** |

For a key file, "has" means the file and its password.

## When a key is lost or stolen

One lost or stolen key is survivable. Two are final.

| What happened | What to do | Result |
|---|---|---|
| Wallet stolen | Replace the keys, with the everyday key and the backup key | The thief could not move anything from the safe, and cannot afterwards |
| Wallet lost | Replace the keys, with the everyday key and the backup key | The safe is yours again |
| Everyday key file or its password lost or stolen | Replace the keys, with the wallet and the backup key | The safe is yours again; the old everyday key no longer works |
| Backup key file or its password lost or stolen | Replace the keys, with the wallet and the everyday key | A new backup key works; the old one no longer does |
| **Any two keys stolen** | Replace the keys at once if you still can | Whoever is first keeps the money |
| **Any two keys lost** | Nothing can be done | **The money is lost for good** |

After one key is lost or stolen, replace the keys soon: until then a second one would be final.

### Where to keep the keys

It is easy to end up with the wallet and the everyday key file on the same phone or computer. Then one device holds two of the three keys:

- **If that device is lost or breaks** and there is no other copy of either, two keys are gone. That is final.
- **If a thief gets into both** the wallet and the key file, that is enough to take the money.

So:

1. Keep a second copy of the everyday key file somewhere else, such as a USB stick at home.
2. Keep the backup key file apart from both the wallet and the everyday file: another device or another place.
3. Do not keep a password next to the file it opens.
4. Keep the wallet's recovery phrase as its app tells you to, away from the key files.

A key file without its password is locked with AES-256-GCM, under a key made from the password with PBKDF2-SHA256 (600,000 rounds). A short or common password can still be guessed by someone who has the file.

## Contracts and functions

### LatchQuantumFactory

| Function | Purpose |
|---|---|
| `createSafe(owner, key, backupKey, salt, quantumSig, backupSig)` | Creates a safe, a small ERC-1167 copy of the template. Anyone may submit it |
| `addressOf(owner, keyHash, backupKey, salt)` | The address that safe has, before and after it exists |
| `createDigest(owner, keyHash, backupKey, salt)` | What both keys sign |
| `isSafe(address)`, `safesOf(owner)`, `safeCount()`, `safes(i)`, `template()` | Reads. `safesOf` lists only the safes that wallet created itself, because anyone can make a safe that names another wallet |

### LatchQuantumSafe

| Function | Purpose |
|---|---|
| `act(calls, deadline, key, quantumSig, walletSig)` | Runs the calls in order, all or nothing |
| `replaceKeys(owner, keyHash, backupKey)` | Only through `act`, so only with both signatures |
| `recover(owner, keyHash, backupKey, deadline, backupSig, key, secondSig)` | Replaces the wallet and both keys. `owner`, `keyHash` and `backupKey` are the new ones. The backup key signs, and so does the key that is left: with the everyday key, `key` is its public key; with the wallet, `key` is empty (`0x`) |
| `actDigest(calls, deadline)`, `recoverDigest(owner, keyHash, backupKey, deadline)` | What to sign for the safe's current number |
| `owner()`, `keyHash()`, `backupKey()`, `nonce()` | Reads |

Refusals have names: `Expired`, `WrongKey`, `BadQuantumSignature`, `BadBackupSignature`, `BadWalletSignature`, `CallFailed(index, reason)`, `NothingToDo`, `BadKeys`.

### LatchQuantumChallenge

`tryToOpen(...)` takes the same values as `act`, passes them to one safe and records the answer: `tries()`, `people()`, `opened()`, `triesBy(address)`, `firstRefused(address)` (the number of an address's first refused try that was signed with the safe's wallet key) and the event `Tried(number, by, opened, reason)`. It has no power over the safe. A valid instruction works through it exactly as it would directly. If both signatures were right but a payment inside failed, it reverts with `NotARefusal(reason)` and records nothing, because that was not the safe saying no.

### LatchQuantumBadge

| Function | Purpose |
|---|---|
| `claim()` | Gives the caller their badge, numbered by their first refused try that was signed with the safe's wallet key. `NoRefusedTry` without one, `AlreadyClaimed` the second time |
| `tokenURI(number)`, `image(number)` | The badge's words and picture, made by the contract |
| `ownerOf(number)`, `balanceOf(address)`, `locked(number)`, `claimed()`, `challenge()`, `fingerprint()` | Reads |
| `transferFrom`, `safeTransferFrom`, `approve`, `setApprovalForAll` | Always refused with `CannotBeMoved` |

## Signature formats

Every digest is `keccak256(abi.encode(…))` of these values, in this order:

| Digest | Values |
|---|---|
| Create | `keccak256("Latch Quantum: create")`, chain id, factory, owner, keyHash, backupKey, salt |
| Act | `keccak256("Latch Quantum: act")`, chain id, safe, nonce, deadline, `keccak256(abi.encode(calls))` |
| Recover | `keccak256("Latch Quantum: recover")`, chain id, safe, nonce, deadline, new owner, new keyHash, new backupKey |

In a recovery, both signatures are over the same recover digest.

`calls` is an array of `(address to, uint256 value, bytes data)`. `keyHash` is `keccak256` of the ML-DSA public key. `deadline` is in Unix seconds.

| Signature | Signs | Sizes | Sent to the verifier as |
|---|---|---|---|
| ML-DSA-65 | The 32 digest bytes, empty context | Key 1,952 bytes, signature 3,309 | key ‖ signature ‖ digest |
| SLH-DSA-SHA2-128s | The 32 digest bytes, empty context | Key 32 bytes, signature 7,856 | key ‖ digest ‖ signature |
| Wallet | `personal_sign` (EIP-191) of the 32 digest bytes | 65 bytes `r ‖ s ‖ v`, `v` 27 or 28, low `s` only | Checked by the safe with `ecrecover` |

If the owner is a smart account, its wallet signature is checked with ERC-1271 `isValidSignature`, over the EIP-191 hash.

The safe accepts a verifier's answer only when it is exactly 32 bytes holding the number 1. A missing verifier, an error or anything else is a no.

In a dry run on X Layer mainnet, `act` with one OKB transfer used about 243,000 gas.

## The challenge

The safe in the challenge is an ordinary Latch Quantum safe. Its wallet's private key is public, so anyone can make a valid wallet signature. Its everyday and backup keys are not public.

With the wallet key public, either of the other two is enough to take this prize. Both of the challenge's key files must stay secret.

A refused try shows one thing: the wallet key alone is not enough to take the money. It does not test a quantum computer, and it does not prove that ML-DSA or SLH-DSA can never be broken.

Latch holds the challenge's other two keys and can take the prize back with `scripts/golive-quantum.sh withdraw`. That is an ordinary `act` with both signatures and shows on chain as `Acted`.

### The badge

Anyone who recorded a try with the published wallet key and was refused can claim one badge. A try without that key's signature earns none. It is free apart from the network's gas. It is a soulbound token (SBT): an ERC-721 token with ERC-5192, bound to the wallet that tried. It cannot be sent, sold or approved.

- **The picture is made on chain.** Its 256 squares are the fingerprint of the safe's quantum key, which is the `keccak256` of its public key when the badge contract was made. The red squares depend on the badge's own wallet. No outside server or file is involved.
- **It has no power.** The badge contract reads the challenge and nothing else. It has no owner, and cannot touch the safe or the prize.
- **What it shows.** That address recorded a try signed with the published key, and the safe refused it. One person can use many addresses, so badges count addresses, not people.

## Limits

- **X Layer's verifiers must keep working.** If they stopped, the safe would refuse every instruction, including recovery, until they worked again. If one began to accept false signatures, its protection would be gone. The contracts cannot be changed to use another verifier.
- **A moved vault keeps its savings address.** A Latch vault pays what it buys or sells to the address chosen when it was made, which never changes. If that is a wallet you no longer trust, pause the vault, withdraw, and make a new one from the safe.
- **X Layer itself still uses ordinary signatures** for its transactions. Token issuers and bridges have their own keys too. The safe protects who may move what it holds; it cannot protect the network or a token.
- **Check what you sign.** Two signatures do not help if both approve the wrong thing. The website shows each instruction before signing and computes its digest in the browser.
- **Your computer matters.** Malware that can use your wallet and also read your everyday key file and its password has two keys, and that is enough to take the money.

## Check it yourself

Needs Node 20 or newer and [Foundry](https://getfoundry.sh). None of these sends a transaction or needs a key.

```bash
git clone https://github.com/sollid-web/latch && cd latch && npm install
forge build contracts/LatchQuantum.sol contracts/LatchQuantumBadge.sol --optimize --optimizer-runs 200 --evm-version cancun --out /tmp/latch-out
export ARTIFACTS=/tmp/latch-out

# Create, use and recover a throwaway safe against X Layer's real verifiers, and watch forgeries being refused
node scripts/quantum-challenge.mjs proof

# After deployment: is the code on chain exactly this source? Does the badge belong to the challenge?
# Does the published key belong to the safe, and is it refused?
node scripts/quantum-challenge.mjs check-challenge
```

`proof` uses `eth_call` with temporary state on X Layer mainnet: the real verifiers answer, and nothing is stored.

| Test | What it covers |
|---|---|
| `node audit/quantum/contracts.test.mjs` | The safe, the factory and the challenge on a local chain |
| `node audit/quantum/badge.test.mjs` | The badge |
| `node audit/quantum/sdk.test.mjs` | The SDK copy is X Layer's, unchanged, and X Layer's real verifiers accept its signatures |
| `node audit/quantum/live.test.mjs` | The same contracts against X Layer's real verifiers, USDT0, WOKB and vault factory, read-only |
| `node audit/quantum/deploy.test.mjs` | The deployment script from start to finish: every stop, resuming, refusing to publish a key that matters, claiming the badge, and taking the prize back |

A local chain has no post-quantum verifiers. The tests put a stand-in at the same two addresses, which says yes only to signatures that X Layer's SDK has accepted ([`audit/quantum/verifier.mjs`](../audit/quantum/verifier.mjs)). `proof` and the live test cover the real ones.

## Deploying

Run by the owner, with `OWNER_PRIVATE_KEY` in `keeper/.env`:

```bash
./scripts/golive-quantum.sh             # the factory
./scripts/golive-quantum.sh challenge   # the challenge: keys, safe, contract, badge, settings
npm run build && npm run deploy         # the website
./scripts/golive-quantum.sh withdraw    # take the prize back, at any time
```

Each command checks and rehearses first, then waits for `YES` before every transaction. After a stop, run the same command again. The key files go to `challenge-keys/`, which git ignores. Copy that folder to a second place, and keep both files secret: with the challenge's wallet key public, either one is enough to take the prize.
