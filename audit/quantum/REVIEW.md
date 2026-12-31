# Latch Quantum: internal review, 30 Dec 2026

This describes the current contract, after the fixes from the first round and the change to `recover`. The challenge badge was added and reviewed on 31 Dec 2026.

**This is an internal review by the project itself. It is not an outside audit, and nobody independent has checked these contracts.**

## Scope

`contracts/LatchQuantum.sol`: `QuantumCheck`, `LatchQuantumSafe`, `LatchQuantumFactory`, `LatchQuantumChallenge`. `contracts/LatchQuantumBadge.sol`. Also how a safe works with the existing `LatchVault` and `LatchFactory2`, which were reviewed separately (`audit/v2/INDEPENDENT_REVIEW_V2.md`).

## Method

- Every line read by hand, looking for a way to break each claim.
- `node audit/quantum/contracts.test.mjs`: 239 checks on a throwaway local chain, about 30 seconds. Hostile contracts are in `Hostile.sol`. The local chain has no post-quantum verifiers, so a stand-in answers yes only to signatures the real library accepted, plus some backup signatures the test vouches for to save time.
- `node audit/quantum/badge.test.mjs`: 42 checks on the badge and the record behind it, about 10 seconds.
- `node audit/quantum/live.test.mjs`: 130 checks against real X Layer through both public nodes, read-only. The real verifiers, USDT0, WOKB and live vault factory answer. Nothing is deployed or sent.
- `QUANTUM_SOL=<file>` runs the suites on a changed copy of the contract, and `BADGE_SOL=<file>` does the same for the badge.
- All checks pass. The checks marked F-1, F-2 and B-1 failed on the first version and pass since the fixes.

## Result

No way was found to move money out of a safe, or to replace its keys, with fewer than two of its three keys. The first round found two bugs around the safe and one weak point in the design. The badge review found one more, B-1, about what a badge claims and not about money. All are fixed.

| ID | Severity | Title | Status |
|---|---|---|---|
| F-1 | High | A stranger can put a safe they control into your list of safes | Fixed |
| F-2 | Low | The challenge can record "the safe refused" for a try that had both valid signatures | Fixed |
| D-1 | High (design) | The backup key alone was enough to take a safe over | Fixed |
| B-1 | Low | A badge can be had without ever using the published key | Fixed |
| N-1 | Note | Two keys on one device are lost or stolen together | People must be told |
| N-2 to N-9 | Notes | Limits that the pages and the people using them should know | Accepted |

### F-1 (High, fixed): a stranger could put a safe they control into your list of safes

`createSafe` accepts any `owner` from any sender and used to add every safe to `safesOf(owner)`. A stranger could create a safe naming your wallet, with a quantum key and backup key only the stranger had. The site would have shown it as yours, and the stranger could have taken whatever you put in. The test did exactly that.

Fixed: only the wallet itself adds to its own list.

```solidity
if (msg.sender == owner) _safesOf[owner].push(safe); // or a stranger could list a safe whose keys they hold
```

The tests now show that a stranger's safe is never listed, and that a creation copied and sent first by a stranger still makes your safe with your keys, only unlisted. With two of three keys now needed to recover, a stranger holding the other two keys of such a safe still controls it, and it still names your wallet as its owner. So pages must not call a safe "yours" only because of its `owner()`: check the list, or both key files.

### F-2 (Low, fixed): the challenge could record a refusal that was not one

`tryToOpen` treated any error of four bytes or more as the safe's "no". `CallFailed` is raised only after both signatures were accepted, for example when a payment inside ran out of gas. A winning try could be written down as refused, even with the gas a wallet suggests. No money was at risk.

Fixed: such a try is undone with `NotARefusal(reason)` and can be sent again. Too little gas inside the verifier was tested as well (a stand-in costing 9,000 gas, in steps of 211 gas): what is left then is never enough to write a record.

### D-1 (High, design, fixed): the backup key alone could take a safe over

`recover` needed only the backup key, so whoever got that one file and its password could set their own wallet and keys and take everything.

Fixed: `recover` now also needs the quantum key's or the wallet's signature over the same digest. Any two of the three keys are enough, and no single one is. The price is that losing the wallet and the everyday key together is now final too.

What was tried against the new `recover`, in both forms:

- The second signature missing, all zeros, junk, from a stranger, from the new wallet or the new quantum key, or belonging to the other form.
- The backup signature used again as the second one, whole or cut to the length of a quantum signature.
- Signatures of an `act` used in a recovery and the other way round, and signatures for another turn, chain or safe.
- The same recovery twice, in the same or the other form, and the old keys trying to recover the safe back.
- A thief with exactly one key, for each of the three keys, trying `act`, `replaceKeys` and `recover` with their own keys for the rest. All refused. Each of the three pairs works.
- A wallet thief racing the owner's recovery. The thief cannot use up the turn or change the new keys. The most they can do with the owner's backup signature is complete the owner's own recovery.
- Smart accounts as the wallet, wallets turned into code that says yes to everything, odd answers from each verifier, and every step of gas from 30,000 to 400,000: recovered whole or not at all.

### B-1 (Low, fixed): a badge could be had without ever using the published key

The badge says "This wallet had the published key of a safe on X Layer and tried to open it". The challenge gave a refused number to any refused try, also one with no calls, no signatures or junk signatures. The safe checks the quantum signature before the wallet's, so its refusal says nothing about the wallet key. No money is at risk, but the badge would have said something untrue.

Fixed in `LatchQuantumChallenge`: only a try that asks for something and is signed with the safe's wallet key gets the number. A refused `act` changes nothing, so its digest is still the one that was signed. Tries and people are counted as before.

### Notes

- **N-1. Two keys on one device are lost or stolen together.** With the wallet and the everyday key file on one laptop, a thief who can open both can take the money, and losing the laptop without copies is final, as the backup key alone no longer helps. The page should say to keep a copy of the everyday key file away from that device, and apart from the backup.
- **N-2. New keys are not proved when keys are replaced.** `createSafe` makes both keys sign first; `replaceKeys` and `recover` accept any value. Two wrong ones lock the safe for good. The page must reopen the saved key files and compare them before it asks for signatures.
- **N-3. A moved vault keeps its old savings address.** Moving an existing vault gives the safe control of the vault and the money in it, but what it buys still goes to the wallet chosen when it was made, which may be the stolen one. This cannot be changed in `LatchVault`. Pause it and withdraw, in one instruction, or make a new vault from the safe.
- **N-4. A failed instruction stays usable until its deadline**, because a failure does not use the turn. For example, a payment refused for lack of money can be sent by anyone once the money is there. Any later accepted instruction cancels it. Keep deadlines short.
- **N-5. Tokens that answer `false`.** `act` does not check what calls return, on purpose: it carries any kind of call, and `false` or empty data is a normal answer for many. If a token says `false`, nothing leaves the safe but the turn is used and the rest of the batch goes on. USDT0 and WOKB revert instead. A call to an address without code also counts as done. Pages should use known addresses, simulate, and show balances afterwards.
- **N-6. The sender chooses the gas.** `act` is all or nothing for every amount of gas tested. A called contract that hides its own failures can be starved by whoever sends the instruction, so do not offer calls to such contracts. USDT0, WOKB and Latch vaults are not of that kind.
- **N-7. Receiving.** A contract that pays with `transfer()` (2,300 gas) cannot pay a safe that has not been used earlier in the same transaction. Unwrapping WOKB from the safe works, also on the real WOKB. Senders with a fixed 21,000 gas, as some exchanges use, fail too. "Safe" NFT transfers in are refused; NFTs sent the plain way can be moved out.
- **N-8. X Layer's verifiers are trusted.** They are part of the chain, with no code at their addresses. If the ML-DSA one stopped working, every safe would be frozen, since `recover` cannot pay anyone; if one began to accept false signatures, that protection would be gone.
- **N-9. The challenge counts only what goes through it.** Opening the safe directly is not in `opened()`, and `people()` counts addresses, not people. The page should read the safe's own balance and turn number.

## What was checked and held

- **Reuse.** Signatures are refused on another chain, safe or factory, for another turn, twice, and between create, act and recover. Any change to receiver, amount, data, order, deadline or number of calls is refused. In 1,164 one-bit changes to a signed instruction, only empty padding could change.
- **One key, or both keys for something else.** All seven combinations of held keys were tried. Wallet and quantum key can pay and replace keys; the backup key with either other key can recover; one key can do nothing. A quantum signature for one action with a wallet signature for another is refused. So losing any one key can be repaired and losing any two is final, as the contract says.
- **Wallet signatures.** High-s twins, other `v` values, zeros, wrong lengths and bare-digest signatures are refused. Smart accounts must answer with exactly the ERC-1271 word. A wallet turned into code that says yes to everything (EIP-7702) still needs the quantum key. `v` of 0 or 1 is refused, so pages must send 27 or 28. A smart account is only as strong as its own rules: one that says yes to anyone adds nothing to the other key.
- **Odd verifiers.** Missing, reverting, out of gas, empty, short, long or any answer but 1: refused, without using the turn. The real ones answer 0, without reverting, to changed, empty, short and long input.
- **Calls back in.** The same instruction, `replaceKeys` and `start` are refused from inside `act`. The owner's next instruction or a recovery, if already signed, can run inside the one before it; each runs once. After `replaceKeys` in a batch, the rest of that batch still finishes, as signed.
- **Creation.** Addresses match CREATE2 and the proxy code matches ERC-1167. A safe cannot be made twice or started twice, and neither the template nor a look-alike proxy can be taken over. OKB sent before creation is kept.
- **Vaults.** On Uniswap's official V3 code: the safe creates a vault, adds money, receives what the bot buys, changes rules, pauses, withdraws, accepts an existing vault in two steps and hands one on after a recovery. The old wallet can do nothing to a vault the safe owns. Creation was also run on the live factory.
- **Badge.** Only the wallet with a refused number can claim it, once, and only that number. An opened try, an undone try and a try with too little gas give none. With tries made from inside a try, numbers follow the order in which the tries end, nobody is counted twice, and an undone outer try undoes the inner one. Nobody can move or approve a badge, and claiming changes nothing in the challenge, the safe or the prize. Interface ids and unowned numbers follow ERC-165, ERC-721 and ERC-5192. Text and picture are valid for numbers of 1 to 78 digits, for every base64 ending and for fingerprints of all zeros and all ones. Reading a badge takes about 7.3 million gas, and both public nodes return it in an ordinary read. A badge cannot be made for an address with no contract, for the safe itself, or for a challenge whose safe does not exist. Anyone can make a look-alike badge contract, so pages should use the one published address.
- **Size.** 100,000 bytes of data, a megabyte returned and 60 payments in one instruction work.

## Not covered

- The strength of ML-DSA-65, SLH-DSA and X Layer's implementation of them. The real verifiers got a handful of bad inputs, not a test campaign.
- Formal proofs and automated analysers.
- The website, the key files and their passwords, the go-live scripts, and malware on a device holding both the wallet and an opened key file.
- Moving a classic vault (the first factory) into a safe.
- A real transaction on X Layer. Live checks run the contracts inside read-only calls.
