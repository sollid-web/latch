# Entry: X Layer × Pump.fun Post-Quantum Ecosystem Hackathon

Ready to copy into the [registration form](https://forms.gle/gqpuhsQB2zLU67A39), linked from the [event page](https://web3.okx.com/xlayer/build-x-hackathon). The event runs from 30 December 2026 to **6 January 2027, 23:59 UTC**. The entry can be changed until then.

Lines marked **FILL IN** are for the owner.

## What the event asks for

| Asked for | Where it is |
|---|---|
| Built on X Layer mainnet, with a working build | [Contracts and transactions](#contracts-and-transactions), to fill in after deployment |
| Steps anyone can repeat to verify it | [How to verify](#how-to-verify) |
| Project overview | [Overview](#overview) |
| Team information | [Team](#team) |
| Target users and business model | [Who it is for](#who-it-is-for), [Business model](#business-model) |
| How it applies post-quantum technology | [Post-quantum technology](#post-quantum-technology) |
| Transaction links or contract addresses | [Contracts and transactions](#contracts-and-transactions) |
| For an existing project: what was added during the event | [What is new](#what-is-new) |
| Demo video, recommended | [Demo video script](#demo-video-script) |

Judged on: level of commercialization, user and on-chain activity, post-quantum integration, completeness and user experience. Only work done during the event counts.

---

## Name and one line

**Latch Quantum:** the vault that stays yours even after your wallet is stolen.

## Overview

Today, whoever has your wallet's key has your money. A leaked seed phrase, a fake website or malware is enough. One day a quantum computer may be able to work out that key from what is already public on chain.

Latch Quantum is a safe on X Layer for OKB and tokens. Anything leaving it needs two signatures on the same instruction: your ordinary wallet's, and one from a post-quantum key that never leaves your device. X Layer checks both inside the transaction. If the wallet is stolen, the thief can sign with it all day and the safe says no. The everyday key and a separate backup key then move the safe to a new wallet.

**No single stolen key can take the money, and no single lost key loses it.** Any two of the three keys control the safe.

The safe can also own Latch's trading vaults, which buy OKB on dips and take profit on rises. The vault keeps trading by its rules, and withdrawing from it needs both signatures.

To let anyone check the claim, there is a public challenge. We made a real safe and published its wallet's private key. Anyone can use that key to try to open it. Every recorded try is on X Layer, and anyone who recorded a try with that key and was refused can claim a badge for it.

## Team

**FILL IN:** name or X handle, role, country if you wish, and one line about you.

Project: Latch · X: @OKBLatch · Site: https://okblatch.xyz · Code: https://github.com/sollid-web/latch

**FILL IN:** contact (email or Telegram). Winners need a self-custodial wallet and pass an identity check.

## Who it is for

- **People holding OKB or tokens on X Layer for months or years.** They want one stolen key not to be the end.
- **People who use Latch's trading vaults.** The vault answers to one wallet today. With a quantum safe as its owner, that wallet alone can no longer withdraw.
- **Teams and projects with a treasury on X Layer.** A second kind of signature guards it, and recovery does not depend on a company.
- **Builders.** The safe is open source, takes any call, and its signature formats are documented.

## Business model

Quantum safes are free to make and use. They have no fee, no admin and no lock-in.

Latch earns from the trading vaults that a safe can own. A fee on each trade is enforced in the vault contract and paid on chain. It falls as a vault trades more:

| Vault volume (USDT0) | Fee per trade |
|---|---:|
| under 1,000 | 1% |
| 1,000 and over | 0.75% |
| 5,000 and over | 0.5% |
| 20,000 and over | 0.25% |

This is live on mainnet and paid by every trade in the [trade history](https://agent.okblatch.xyz/trades). The safe supports it in two ways: it removes a reason not to keep a larger amount in a vault, and it reaches people who want safekeeping first and trading later.

Planned, not built: a paid keeper service for builders who bring their own agent, premium strategies, and versions for wallets and exchanges with shared revenue.

## Post-quantum technology

Latch Quantum uses both of X Layer's post-quantum signature verifiers, inside its contracts:

| Used for | Standard | Verifier on X Layer |
|---|---|---|
| Every instruction that moves money, together with the wallet | ML-DSA-65 (FIPS 204) | `0x786C617965720000000000000000000000000100` |
| Recovery, together with the wallet or the ML-DSA key | SLH-DSA-SHA2-128s (FIPS 205) | `0x786C617965720000000000000000000000000101` |

- **Built with X Layer's own post-quantum SDK.** Every key and signature is made with [`xlayer-pqc`](https://github.com/okx/xlayer-sdk/tree/main/pqc/js), used unchanged from `vendor/xlayer-pqc`.
- **Ready for smart accounts.** A safe's owner can be an ordinary wallet or a smart account that supports ERC-1271, so a wallet that becomes one keeps working.
- **The contract enforces it, not the website.** Every way to move money or replace keys needs at least one post-quantum signature that X Layer has checked.
- **Two different kinds of mathematics.** ML-DSA rests on lattices and SLH-DSA on hash functions, so a weakness in one does not carry over to the other. Even then, a second key is always needed.
- **Added to the wallet, not in place of it.** An old kind of signature and a new kind guard the same instruction.
- **Keys work before money arrives.** Both keys must sign the safe's creation.
- **Any two of three keys.** One lost or stolen key is survivable: the other two replace it.
- **A soulbound badge (SBT) drawn from the quantum key.** Anyone who recorded a try with the published key and was refused can claim one. The contract checks that the key was really used. It is bound to their wallet and cannot be sent or sold. The contract draws the picture itself: its squares are the fingerprint of the safe's ML-DSA key, with a pattern of its own for each wallet.
- **Keys are made and used in the browser** and saved as password-locked files. Latch never receives them.

What it does not claim: the challenge shows that a stolen wallet key is not enough. It does not simulate a quantum computer. X Layer's own transactions still use ordinary signatures. Details: [`docs/QUANTUM.md`](QUANTUM.md).

## Contracts and transactions

| What | Address or transaction |
|---|---|
| LatchQuantumFactory | [`0x29079C14fB3B357af16209D4FCc8855D49E41991`](https://www.oklink.com/xlayer/address/0x29079C14fB3B357af16209D4FCc8855D49E41991) |
| LatchQuantumSafe template | [`0xE854767Fd44f33006D3455Bbd36C5b582c062fdC`](https://www.oklink.com/xlayer/address/0xE854767Fd44f33006D3455Bbd36C5b582c062fdC) |
| Challenge safe | [`0x35123e0D229F02b34b160F09050c9cd24040d354`](https://www.oklink.com/xlayer/address/0x35123e0D229F02b34b160F09050c9cd24040d354) |
| LatchQuantumChallenge | [`0x8A55EC79859dc23376015DCF63712CdB660d04A5`](https://www.oklink.com/xlayer/address/0x8A55EC79859dc23376015DCF63712CdB660d04A5) |
| LatchQuantumBadge | [`0x333c4D0d29De5702e0D68b5Ea2326a23Ea501DD9`](https://www.oklink.com/xlayer/address/0x333c4D0d29De5702e0D68b5Ea2326a23Ea501DD9) |
| A safe being created | [`0x614c385f…53312f`](https://www.oklink.com/xlayer/tx/0x614c385fe0d8c9c18a5b6afd4d7afedbc6c7d0aa2aaaafdc3beeccbe7e53312f) |
| Money leaving with both signatures (our test withdrawal) | [`0x56c58ddc…81b18c`](https://www.oklink.com/xlayer/tx/0x56c58ddc28c531860d4f5bc9956075b2ece71d9ac839cb0819291bf85e81b18c) |
| A try with the public wallet key, refused | **FILL IN** |
| A badge being claimed | **FILL IN** |
| Recovery with the backup key and one other key | **FILL IN**, or remove this row if none was made |
| Tries, addresses that tried (`people`) and badges so far, with the date | **FILL IN** from `node scripts/quantum-challenge.mjs check-challenge` |

## How to verify

1. Open https://okblatch.xyz/check and paste any wallet address. If it has sent a transaction on X Layer, the page works out its public key from that transaction.
2. Open https://okblatch.xyz/#/challenge, read the published key, and try to open the safe. Checking a try costs nothing.
3. Read the verified source of the five contracts on Sourcify.
4. Repeat the proof against X Layer's real verifiers. It needs no key and sends nothing: see [Check it yourself](QUANTUM.md#check-it-yourself).

## What is new

**New, made during the event.** First commit: 30 December 2026, 23:16 UTC.

- `contracts/LatchQuantum.sol`: the safe, the factory and the challenge
- `contracts/LatchQuantumBadge.sol`: the soulbound badge, with its picture made on chain
- `web/quantum.js`: post-quantum keys, signatures and password-locked key files in the browser, on top of X Layer's SDK
- The Quantum safe page and the challenge page
- The quantum check at `/check`: shows whether a wallet's public key is already on a blockchain, and works it out from one of its own transactions
- `scripts/golive-quantum.sh` and `scripts/quantum-challenge.mjs`: rehearsed deployment, the challenge, and independent checks
- Tests and an internal review in `audit/quantum/`, and this documentation

**Existed before, and not part of this entry:** Latch's trading vaults, their contracts and strategy circuits, the agent that triggers trades, the website, the Telegram bot, the command-line tool, the simulator and the journey page. The new pages are added to that website, and safes can own those vaults. The vault contracts did not change.

---

## Demo video script

Two minutes, one person, recording the screen. Speak slowly. Record each part on its own and join them, so a mistake costs one part only.

**Before recording**

1. Put a small amount of OKB in the wallet you will use.
2. On the site, make a safe of your own with new keys used only for this video. Send it a little OKB.
3. Close other tabs, turn off notifications, and make the browser text larger (Ctrl and +).
4. **Never show** a seed phrase, a key file's contents, a password, or `keeper/.env`. The challenge's published wallet key is the only key that may be on screen.

| Time | On screen | Say |
|---|---|---|
| 0:00–0:12 | The check page: paste your address and wait until the squares appear | "Your wallet's public key is already on the blockchain. Here is mine, worked out from my first transaction. It is what a future quantum computer would need." |
| 0:12–0:35 | The challenge page. Press the button that checks a try for free, and wait for the answer | "This safe on X Layer is different. We published its wallet's private key. I have the wallet key, so I can sign as the owner. The safe says no. It also wants a post-quantum signature, and the wallet key cannot make one." |
| 0:35–0:50 | The list of tries, one try opened on OKLink, then a badge | "People's tries are recorded on X Layer. You can open each one and read the refusal. If your recorded try was refused, you can claim this badge. It is bound to your wallet." |
| 0:50–1:15 | Your own safe. Send a small amount out: choose the everyday key file, sign with the wallet, wait until it is done | "This is how the owner uses it. My wallet signs, my key file signs, and X Layer checks both in one transaction. It is done." |
| 1:15–1:32 | The part of the safe page about replacing keys, without finishing it | "There are three keys and any two control the safe. So no single stolen key can take the money. If my wallet is stolen, the other two move the safe to a new one." |
| 1:32–1:48 | A Latch vault in the safe, or the page that adds one | "The safe can own a Latch vault too. It keeps buying the dips and taking profit, and withdrawing needs both signatures." |
| 1:48–2:00 | The challenge page again | "Latch Quantum. The vault that stays yours even after your wallet is stolen. The key is public. Try it." |

Cut out the waiting. If you cut inside a transaction, keep the OKLink page in view for a moment so people see that it is real. Upload it to YouTube, open the link once in a private window, and put it in the form.

---

## X posts

Post these after the site and the challenge are live, each with its picture. The link goes in the comment, not the post.

**1. The check**

> Has your wallet ever sent a transaction?
>
> Then its public key is already on the blockchain. That is what a future quantum computer would need to work out your private key.
>
> Paste your address and see yours in seconds. Free, nothing to connect.

Picture: the check page with a public key drawn as squares.
Comment: Check yours: https://okblatch.xyz/check

**2. The challenge**

> We published the private key to a wallet on X Layer.
>
> Its safe still won't open.
>
> Use the key. Put your try on chain. If the safe says no, you get a badge with your number on it. It starts at #1.

Picture: the challenge page with the published key and a badge.
Comment: The key and the safe are here: https://okblatch.xyz/#/challenge

**3. The benefit**

> Your wallet gets stolen. The money in your safe stays.
>
> Latch Quantum is a safe on X Layer with three keys: your wallet and two post-quantum ones. Any two control it.
>
> So no single stolen key can take the money, and losing one does not lose it.

Picture: the safe page showing the keys.
Comment: Make yours: https://okblatch.xyz/#/safe

**4. How it works**

> 3,309 bytes stand between a stolen wallet and your OKB.
>
> That is the size of one ML-DSA-65 signature. X Layer checks it on chain, inside the transaction, before anything leaves a Latch Quantum safe.
>
> No single stolen key is enough. All of it is open source.

Picture: a refused try and an accepted instruction side by side on OKLink.
Comment: How it works, and how to check it yourself: https://github.com/sollid-web/latch/blob/main/docs/QUANTUM.md

---

## Last checks before sending the form

- [ ] Every **FILL IN** on this page is replaced
- [ ] The challenge page works in a private window and shows the key
- [ ] A badge was claimed once on the site after a refused try
- [ ] The challenge's key files are copied to a second place, and both are secret: either one is enough to open the safe
- [ ] The repository is public, with this version on `main`
- [ ] The video opens without signing in
- [ ] The form is sent before 6 January 2027, 23:59 UTC
