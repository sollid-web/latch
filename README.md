<div align="center">

<p><img src="brand/latch-logo-256.png" alt="Latch logo" width="96" /></p>

<h1>Latch</h1>

<p><strong>Buy OKB on dips. Take profit on rises. A TapeOut chip on X Layer sizes every trade.</strong><br />
Self-custody trading vaults with on-chain strategy decisions and hard limits.</p>

<p><a href="https://okblatch.xyz">Live app</a> · <a href="https://okblatch.xyz/docs">User guide</a> · <a href="https://okblatch.xyz/#/demo">Try the demo</a> · <a href="https://agent.okblatch.xyz/trades">Trade history</a> · <a href="https://2-2-435.tapekit.org/">DeWEB</a> · <a href="https://youtu.be/9L8wffVMMys">Demo video</a> · <a href="SUBMISSION.md">Submission</a> · <a href="#project-docs">Docs</a></p>

<a href="https://youtu.be/9L8wffVMMys"><img src="https://i.ytimg.com/vi/9L8wffVMMys/sddefault.jpg" alt="Watch the Latch demo video" width="480" /></a>

<p>Built for <strong>X Layer TapeOut Accelerate</strong> · Live on <strong>X Layer mainnet (chain 196)</strong></p>

</div>

---

## What Latch does

Latch automates two jobs from a vault controlled by its owner:

- **Buy OKB:** the vault holds USDT0 and buys OKB under the owner's strategy and price ceiling.
- **Take Profit:** the vault holds WOKB and sells OKB under the owner's strategy and price floor.

The owner chooses the strategy, reference price, trade size, per-trade and daily limits, minimum interval, and destination wallet. Every trade is sized by TapeOut Circuit #2. The vault independently enforces its safety rules, and swap output goes directly to the owner's chosen wallet.

- **Self-custody:** the keeper can trigger trades; it cannot withdraw, raise limits, or redirect output.
- **On-chain decisions:** the vault evaluates real market and safety inputs through Circuit #2.
- **Inspectable activity:** the app and trade recorder link to transactions that anyone can verify on X Layer.
- **Wallet-free demo:** judges can try the product journey without connecting a wallet.

## Screenshots

| Live vault | Circuit inputs | Circuit result |
|---|---|---|
| ![Latch vault view](docs/img/vault.jpg) | ![TapeOut circuit inputs](docs/img/chip-controls.jpg) | ![TapeOut circuit result](docs/img/chip-answer.jpg) |

| AI-agent flow | CLI |
|---|---|
| ![Latch AI-agent flow](docs/img/ai-agent.jpg) | ![Latch command-line interface](docs/img/command-line.jpg) |

## Live deployment

**Network:** X Layer mainnet · **Chain ID:** `196` · **RPC:** [`rpc.xlayer.tech`](https://rpc.xlayer.tech)

| Contract | Address | Role |
|---|---|---|
| TapeOut processor | [`0x3728a5dfE596F6bF7309cA911e61ecaC9b0b6813`](https://www.oklink.com/xlayer/address/0x3728a5dfE596F6bF7309cA911e61ecaC9b0b6813) | Evaluates Circuit #2 |
| LatchFactory2 | [`0x6950d27b335c88995F125B9f5Fe6F9e0b11B74d9`](https://www.oklink.com/xlayer/address/0x6950d27b335c88995F125B9f5Fe6F9e0b11B74d9) | Creates user vaults |
| LatchVault template | [`0xCf6b3C283D452AE4eFE6e01A378a5f7e0E8E10D1`](https://www.oklink.com/xlayer/address/0xCf6b3C283D452AE4eFE6e01A378a5f7e0E8E10D1) | EIP-1167 vault implementation |
| LatchDeposit | [`0xfCa40B1336959B68047330e471424f9b1b90e646`](https://www.oklink.com/xlayer/address/0xfCa40B1336959B68047330e471424f9b1b90e646) | Deposits caller-owned tokens into a Latch vault |
| USDT0 | [`0x779Ded0c9e1022225f8E0630b35a9b54bE713736`](https://www.oklink.com/xlayer/address/0x779Ded0c9e1022225f8E0630b35a9b54bE713736) | Buy-vault input / Take Profit output |
| WOKB | [`0xe538905cf8410324e03A5A23C1c177a474D59b2b`](https://www.oklink.com/xlayer/address/0xe538905cf8410324e03A5A23C1c177a474D59b2b) | Take Profit input / Buy-vault output |
| USDT0/WOKB Uniswap V3 pool | [`0xe3BE6A0137f1b0602Fc1a4841686f43B340a5082`](https://www.oklink.com/xlayer/address/0xe3BE6A0137f1b0602Fc1a4841686f43B340a5082) | Pinned market and swap pool |
| Uniswap V3 factory | [`0x4B2ab38DBF28D31D467aA8993f6c2585981D6804`](https://www.oklink.com/xlayer/address/0x4B2ab38DBF28D31D467aA8993f6c2585981D6804) | Pool verification |
| SwapRouter02 | [`0x4f0c28f5926afda16bf2506d5d9e57ea190f9bca`](https://www.oklink.com/xlayer/address/0x4f0c28f5926afda16bf2506d5d9e57ea190f9bca) | Executes swaps |

## The strategy chip

Circuit #2 has **16 inputs, 3 outputs, and 101 NAND gates**. Each vault supplies the real inputs:

- **7 safety facts:** pause state, keeper, recipient, price, trade cap, daily cap/spacing, and funds for trade plus fee
- **3 bits:** favourable price-move depth
- **2 bits:** spot-price deviation from the 30-minute TWAP (market jumpiness)
- **2 bits:** strategy mode
- **2 reserved bits**

The chip returns allow/deny and a multiplier from **0× to 3×**. In smart mode, calm markets can increase size at larger moves; jumpy markets use 1× and very jumpy markets pause that strategy. Ladder mode starts at a favourable 5% move, with larger multipliers at 15% and 30%. Solidity still checks limits, price bounds, spacing, keeper authorization, and swap safety. The netlist is exhaustively checked across all **65,536** possible inputs.

The self-contained DeWEB app is stored in Circuit #2's ERC-6551 container and served through TapeKit. `scripts/check-onchain.mjs` checks the generated page against the on-chain-only asset rules.

## Strategies

| Mode | Buy vault | Take Profit vault |
|---|---|---|
| **Steady** | 1× on each eligible check | 1× on each eligible check |
| **Dips / Rises** | Buy when price is below the reference | Sell when price is above the reference |
| **Smart** | Increase size on deeper dips; temper size when jumpy | Increase size on stronger rises; temper size when jumpy |
| **Ladder** | 1× from 5%, 2× from 15%, 3× from 30% below reference | 1× from 5%, 2× from 15%, 3× from 30% above reference |

All strategies remain subject to the vault's safety conditions and owner-set limits.

## Latch Quantum

A safe on X Layer for OKB and tokens that stays yours even after your wallet is stolen. It has three keys: your wallet and two post-quantum ones (ML-DSA-65 and SLH-DSA). Any two control it, so no single stolen key can take the money and no single lost key loses it. X Layer checks the post-quantum signatures itself. A safe can also own Latch vaults.

Built and tested, not deployed yet. Reviewed internally only, no outside audit. [How it works and how to check it](docs/QUANTUM.md) · [Contracts](contracts/LatchQuantum.sol) · [Internal review](audit/quantum/REVIEW.md)

## Mainnet transaction proof

The [live trade recorder](https://agent.okblatch.xyz/trades) reads trade events from X Layer and includes transaction hashes. These Circuit #2 Buy trades are directly checkable on OKLink:

| Transaction | Block | Input | Output | Chip size |
|---|---:|---:|---:|---:|
| [0x9fc6…d1051](https://www.oklink.com/xlayer/tx/0x9fc6b47be195c5798c9a4246020fc705fe1d6525fd1d0a785129b33e783d1051) | 77236241 | 2 USDT0 | 0.02375244 WOKB | 1× |
| [0x213f…83a1a](https://www.oklink.com/xlayer/tx/0x213fa0a07d4a128b7cfa82f7cae51d393e582176fc5f969e68d84adf4f583a1a) | 77227658 | 1.089109 USDT0 | 0.01292250 WOKB | 1× |
| [0x5409…741412](https://www.oklink.com/xlayer/tx/0x540940d0d87cb7d94d7eb8ce10092e1589b783f95db9d167fbbe407912741412) | 77198561 | 1 USDT0 | 0.01187610 WOKB | 1× |
| [0xef74…a9f7](https://www.oklink.com/xlayer/tx/0xef746d7f9b75d1747dd983237268c075e80a6d2605043124475120798f8aa9f7) | 77141202 | 2.970297 USDT0 | 0.03588388 WOKB | 1× |

The recorder is a convenience cache; the transaction and event on X Layer are the source of truth.

Every one of these can be checked without trusting the table. On the [Activity page](https://okblatch.xyz/#/activity), **Check this trade** opens the chip's working for a trade: the 16 bits the vault passed to `eval()`, each of the seven safety facts, the move, the market and the strategy, what the chain recorded, the same netlist re-run in your own browser, and a button that asks the live processor for that input. All three answers are shown side by side.

## Try Latch

### In a browser

Open [the live app](https://okblatch.xyz) or [Demo mode](https://okblatch.xyz/#/demo). Demo mode lets you create a sample vault, move the market, preview trades, pause, and withdraw using play funds. The [Activity page](https://okblatch.xyz/#/activity) links real trades to their on-chain chip inputs.

### From a terminal

Requires Node.js 18 or newer. These read-only commands need no wallet:

```bash
npx -y latch-xlayer market
npx -y latch-xlayer market --pair okb-usdc
npx -y latch-xlayer try --dir buy --mode smart --ref 95 --limit 100 --base 2
npx -y latch-xlayer vaults --owner <wallet-address>
```

The CLI can also prepare create, fund, pause, strategy, and withdraw transactions. It never holds private keys or broadcasts transactions. To create and fund a vault, connect the OKX Agentic Wallet, review and confirm the generated calls, and sign them with `onchainos`. Funding normally has an approval transaction followed by a deposit transaction. For a Take Profit vault, wrap OKB to WOKB before funding if needed.

### In Telegram

Open [@okblatchbot](https://t.me/okblatchbot) and tap **Open Latch**. The whole app runs inside Telegram as a Mini App: try the demo, create a vault, fund it, pause it, withdraw. Your wallet signs each step. On a phone, **Connect wallet → OKX Wallet app** opens OKX Wallet to approve and then returns you to Telegram. The bot also answers `/market`, `/trades` and `/vaults 0x…`, and `/watch 0x…` sends a message to that chat each time that wallet's vaults trade. The bot never holds a key and never sends a transaction: it reads public data from X Layer, and the vault's own rules still decide every trade.

### Through an AI agent

Install the skill with `npx skills add sollid-web/latch --skill latch-plugin`, or in Claude Code with `/plugin marketplace add sollid-web/latch` then `/plugin install latch-plugin@latch`. The agent can inspect the market, preview strategy settings, prepare transactions, and guide the user through vault setup. The OKX Agentic Wallet signs each write only after user confirmation.

## Architecture

```text
Browser / CLI / AI agent
          │ user-confirmed setup and owner actions
          ▼
LatchFactory2 ──creates──► LatchVault clone
                                │
                 keeper calls tick() when eligible
                                │
                  Uniswap V3 TWAP + live price
                                │
                    TapeOut processor.eval(2)
                                │
                   Solidity safety checks
                                │
                 Uniswap swap → owner's wallet

Hosted keeper: https://agent.okblatch.xyz
On-chain app:  https://2-2-435.tapekit.org/
```

The hosted Cloudflare Worker checks vaults every minute, previews and simulates eligible calls, and submits `tick()` only when the vault permits it. A separate scheduled recorder exposes trade history at `/trades`.

## Project modules

| Path | Purpose |
|---|---|
| `contracts/LatchFactory2.sol` | Factory and keeper guardian |
| `contracts/LatchVault.sol` | Vault strategy, chip evaluation, limits, and swaps |
| `contracts/LatchDeposit.sol` | Caller-authorized vault deposits |
| `contracts/UniMath.sol` | Uniswap TWAP and quote math |
| `circuits/circuit2.py` | Circuit #2 rules, NAND builder, and exhaustive checks |
| `docs/STRATEGY-CHIP-SPEC.md` | The rulebook a strategy chip must meet to decide trades for a Latch vault |
| `docs/PAIRS.md` | OKB/USDC, OKB/USDG, BTC/USDG, ETH/USDG and SOL/USDG: exact settings, agent and deployment steps |
| `scripts/check-strategy-chip.mjs` | Checks any chip against that rulebook, offline, on all 65,536 inputs |
| `circuits/circuit2.json` | TAP-02 netlist export |
| `web/` | Website and browser-side circuit explorer |
| `keeper-worker/` | Hosted keeper and read-only trade recorder |
| `keeper/` | Local keeper tools |
| `agent/` | `latch-xlayer` CLI |
| `plugin/latch-plugin/` | OKX Agentic Wallet skill |
| `scripts/` | Build, preflight, deployment, and verification utilities |
| `audit/` | Contract and integration tests and reviews |
| `deployments/` | Network, contract, and frontend configuration |

## Run checks locally

```bash
npm run build
node scripts/check-mainnet.mjs
npm --prefix keeper-worker test
npm --prefix keeper-worker run test:pairs
npm run test:web:pairs
node audit/v2/vault.test.mjs
node audit/deposit.test.mjs
node scripts/verify-circuit2.mjs https://rpc.xlayer.tech 0x3728a5dfE596F6bF7309cA911e61ecaC9b0b6813 2
```

Contract and keeper tests require Foundry's `anvil`. See the individual module READMEs for setup details.

## Who Latch is for

**OKB holders who want to accumulate or take profit without watching charts.** Setup takes about two minutes on a phone or a computer, and the coins never leave a vault the user owns.

**People who would use a trading bot but won't hand one their keys.** Bot services get compromised: Unibot (2023), Banana Gun (2024), the 3Commas API-key leak (2022). With Latch the worst a compromised agent can do is a trade the owner already allowed, paid into the owner's own wallet.

**Builders of bots and AI agents on X Layer who need spending limits an agent cannot talk its way around.** With the skill, an agent becomes a vault's owner or its agent, and the chip and the contract hold the line.

Reaching them: Latch opens in one tap inside Telegram ([@okblatchbot](https://t.me/okblatchbot)), where OKX Wallet users already are, so there is no URL to find and no extension to install. Demo mode needs no wallet, so anyone can try the whole journey before connecting. Every trade links to its transaction and to the chip's decision, and `/watch` turns each trade into a message in the owner's chat, so the marketing is the proof. Beyond that: X Layer and TapeOut communities, the npm package and skill for agent builders, and savings groups that already buy a little every week.

## How Latch earns

A fee on each trade, enforced in the vault contract and paid to the treasury on every trade — not a plan, and not an off-chain invoice. It falls as a vault trades more, so larger users stay:

| Vault volume (USDT0) | Fee |
|---|---:|
| under 1,000 | 1% |
| 1,000 and over | 0.75% |
| 5,000 and over | 0.5% |
| 20,000 and over | 0.25% |

`feeBpsNow()` on any vault returns the tier in force. Each of the four mainnet trades above paid it. Latch's own agent pays the gas, so the fee is the only cost between the user and the pool price.

### Is 1% fair?

It is at the top of the range, and worth explaining rather than hiding. Here is what else charges what, as of December 2026:

| Service | Fee per trade | Holds your coins? | Trades while you sleep? |
|---|---:|---|---|
| Instadapp automation | 0.05% per trigger | No | Yes |
| Kraken recurring buy | 0.16–0.26% | Yes | Yes, fixed amount |
| DeFi Saver automated strategies | 0.25% | No | Yes |
| **Latch, at 20,000 USDT0 volume** | **0.25%** | **No** | **Yes** |
| Uniswap's own interface | 0% | No | No, you press swap |
| Phantom, Rainbow wallet swaps | 0.85% | No | No, you press swap |
| MetaMask swaps | 0.875% | No | No, you press swap |
| **Latch, first 1,000 USDT0** | **1%** | **No** | **Yes** |
| Swan Bitcoin | 0.99% | Yes | Yes, fixed amount |
| Coinbase recurring buy | about 1.49% | Yes | Yes, fixed amount |

Three things that comparison should make plain.

**A wallet swap is not the same job.** MetaMask and Phantom take about 0.875% to do one swap that you asked for, while you are awake and watching. Latch watches the price for you, decides the size, and trades at three in the morning if that is when the dip comes. You also pay MetaMask's gas yourself. Latch's agent pays the gas on every trade.

**The cheap recurring buys hold your coins.** Kraken and Coinbase are cheaper or comparable, but the coins sit in their account until you move them, and they buy the same amount whether the price fell 2% or 20%. With Latch the coins never leave a vault whose owner is you, the output address is fixed when the vault is made and can never be changed, and the amount scales with the size of the dip.

**DeFi Saver really is cheaper at entry, and we match them at volume.** They are non-custodial automation too, at 0.25%. Latch starts at 1% and reaches 0.25% at 20,000 USDT0. What Latch adds for that is the chip: the size of every trade is decided by a circuit on chain whose answer for all 65,536 possible inputs is published and checkable, and the vault refuses the trade if the chip and its own Solidity checks disagree.

**What the fee actually buys.** Nothing can withdraw from the vault except its owner — not Latch, not the agent, not a stolen agent key. Limits can be lowered but never raised. The destination address is set once and frozen. The agent can only trigger a trade the owner's own rules already allow. This is the difference from the trading bots people are used to: Unibot (2023), Banana Gun (2024) and the 3Commas API-key leak (2022) all cost users their funds, because those services held the keys. Latch never has them.

**Said plainly, so there is no spin in it.** If you only want one swap, your wallet is cheaper. If you want a fixed amount bought every week and you trust an exchange to hold it, Kraken is cheaper. Latch is for people who want the buying decided by rules that cannot be changed behind their back, on coins nobody else can touch, and who will trade enough to walk down the fee ladder. Latch is also newer than every service in that table and has not had a professional audit yet, which is why one is next on the list below.

Next: premium strategies as new circuits taped out as new chips; a paid keeper service for agent builders, who bring their own agent and use Latch's limits and monitoring; and white-label factories for wallets and exchanges on a revenue share.

## What goes wrong in crypto, and what Latch does about it

Three ways people lose money that have nothing to do with the market. None of these happened to careless amateurs. They happened to competent teams with good reputations, which is the point: the fix cannot be "trust a better company".

**1. Somebody else is holding your coins.** On 21 February 2025 attackers took about $1.5 billion of ETH from Bybit, the largest crypto theft on record. Bybit had two-factor authentication and cold storage, which at the time counted as industry standard. None of that mattered, because the coins were in Bybit's custody and not the users'.

*What Latch does:* the coins never leave a vault whose owner is you. Latch cannot withdraw from it. The agent cannot withdraw from it. There is no company account they sit in, so there is nothing for a thief to drain by breaking into a company.

**2. The screen lies to you.** The same Bybit theft is worth looking at twice, because of *how* it worked. Attackers reached the storage bucket of Safe, the multisig service Bybit used, and injected JavaScript into its files. Bybit's signers then saw what looked like a routine transfer on screen, approved it, and different data went to the hardware wallet underneath. Trail of Bits pointed out afterwards that attacks of this kind are not breaking the smart contracts at all. They are beating the people and the screens around them.

*What Latch does:* the rules live in the contract, not in the page. The address your coins go to is fixed when the vault is created and can never be changed, by anyone, ever. Caps can be lowered but never raised. So if okblatch.xyz were replaced tomorrow by a perfect copy run by an attacker, it could not move your money anywhere, because the contract would refuse. The on-chain copy at `2-2-435.tapekit.org` exists for exactly this reason: a version of the app that lives on X Layer itself, that nobody can quietly swap out.

**3. The bot is holding your keys.** This is the one most people meet. Unibot (2023), Banana Gun (2024) and the 3Commas API-key leak (2022) all cost users funds, and in each case the service had the access needed to move money on the user's behalf. Once that access leaks, the user's rules are irrelevant.

*What Latch does:* Latch never has your keys, and does not need them. The agent's only power is to say "conditions are met, trade now" to a contract that then checks for itself. The worst a stolen agent key can do is trigger a trade your own rules already allow, paid into your own fixed address. It cannot withdraw, cannot raise a limit, cannot change where money goes. Latch can also switch an agent key off for every vault at once, and that switch can only stop trades, never move funds.

### What Latch does not protect you from

Worth saying plainly, because a list of strengths with no limits is a sales page.

- **A bug in Latch's own contracts.** The circuit is checked against its specification on all 65,536 possible inputs, and the contract suites run against Uniswap's real V3 code, but no software is free of bugs. Do not deposit more than you would be upset to lose.
- **Losing your own wallet.** Your vault answers to your wallet. If you lose that, Latch cannot help you, and neither can anyone else.
- **The market.** Latch buys dips and takes profit by rules you set. It does not know where the price is going, and a dip can keep dipping.
- **A bad price inside your own limits.** The vault refuses fills outside your ceiling or floor, refuses a trade when the live price is more than about 1% from the 30-minute average, and refuses any fill worse than that average minus the pool's 0.05% fee and your slippage allowance (1% on new vaults; you can set it anywhere up to 5%). So a hostile agent trading at a deliberately bad moment could cost you about that allowance on a trade, and somewhat more when the average lags a fast-moving market: the independent review puts the worst case near 3% of a trade. That is the ceiling on the damage, not zero.

### Why people would keep using it

The first reason to use it is that the job gets done while you sleep. The reason to keep using it is that nothing above depends on Latch staying honest, or solvent, or unhacked. The guarantees are in a contract on X Layer with the source published and verified, and they hold whether or not this project is still here in a year. Walking away takes one transaction and nothing is locked. People stay because leaving is easy, which is the only kind of staying worth having.

## What's next

Latch stays live after the hackathon. In order:

1. **Routing through the OKX DEX aggregator, and splitting large orders** so size does not cost price. Today every trade goes through one Uniswap V3 pool.
2. **More than OKB: BTC, ETH and SOL.** Started — today's contracts already pass [80 tests](https://github.com/sollid-web/latch/blob/multi-asset/audit/multi/assets.test.mjs) for these assets unchanged, and the [progress page](https://github.com/sollid-web/latch/blob/multi-asset/docs/MULTI-ASSET.md) tracks each step to mainnet.
3. **A professional audit** before inviting large deposits. Latch has no built-in cap on trade size; the limits on today's vaults are the owners' own settings.
4. **Lower fee tiers** for high volume.
5. **An OKX Wallet Discover listing** and trade notifications.

## Project docs

- [Hackathon submission](SUBMISSION.md)
- [Strategy chip rulebook](docs/STRATEGY-CHIP-SPEC.md)
- [Current system status](STATUS.md)
- [X Layer mainnet checklist](docs/MAINNET-CHECKLIST.md)
- [AI-agent CLI guide](agent/README.md)
- [Trading pairs: settings and deployment](docs/PAIRS.md)
- [Hosted keeper guide](keeper-worker/README.md)
- [OKX Agentic Wallet skill](plugin/latch-plugin/SKILL.md)
- [Journey](https://okblatch.xyz/journey): how Latch was built, each step with its proof, and every trade so far
- [Simulator](https://okblatch.xyz/simulator): runs a plan through real past OKB prices. [Its test](audit/simulator/simulator.test.mjs) replays the same prices through the real vault contract and compares every trade; `node scripts/fetch-prices.mjs` brings the price record up to date
- [Vault tests](audit/v2/vault.test.mjs) · [Deposit tests](audit/deposit.test.mjs)

License: [GPL-2.0-or-later](LICENSE).
