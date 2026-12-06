# Latch: submission kit (X Layer TapeOut Accelerate)

Checked 2026-11-30 against the event rules and the live product. Final version, submitted 2026-11-30.
Every address below is live on X Layer mainnet (chain 196).

## Google Form answers (copy into https://forms.gle/EoDNbxQ65dev1wFd9)

| Field | Answer |
|---|---|
| Full name | Ozoani Philip Nnabuike |
| Nationality | Nigerian |
| Project name | Latch |
| Project logo (256×256) | `brand/latch-logo-256.png` |
| Telegram handle | @wolvcapital |
| Project X account | [@OKBLatch](https://x.com/OKBLatch) |
| Team contact email | ozoaniphilip49@gmail.com |
| Team size | 1 |
| Team background | I'm a web developer and solo builder from Enugu, Nigeria. Before Latch, I built wolv.space for a BNB Chain hackathon. I built everything in Latch myself during this event: the two TapeOut circuits, the vault contracts, the agent that places the trades, the website and its on-chain copy, and the skill that lets AI agents use Latch. I used Claude as a coding partner to help me write and review the code. |
| Elevator pitch | Buy OKB on dips and take profit on rises from a vault only you control. A 101-gate TapeOut circuit on X Layer decides the size of every trade, so the agent that runs it can never trade more, pay more, or send your money anywhere else. Try it with no wallet: https://okblatch.xyz/#/demo |
| GitHub | https://github.com/sollid-web/latch |
| Demo video (≤ 3 min) | [Watch on YouTube](https://youtu.be/9L8wffVMMys) |
| Project website | https://okblatch.xyz |

How each event requirement is met:

| Requirement | Where |
|---|---|
| Builds in the TapeOut ecosystem: circuits, contracts, on-chain data on X Layer, DeWEB | Own processor + circuits #1 and #2 on X Layer; every trade calls `processor.eval`; all stats read from chain; the app is also served from DeWEB (`2.2.435.tape`). See "TapeOut ecosystem integration". |
| Product, target users and how to reach them, revenue model, why users pay and stay | Sections below with those exact names. |
| Circuit projects: processor address and circuit ID | Processor `0x3728a5dfE596F6bF7309cA911e61ecaC9b0b6813`; circuit ID **2** (strategy, runs every vault); **1** (safety) was Latch's first chip and is retired. |
| Apps: access link and which TapeOut features are used | https://okblatch.xyz (and https://2-2-435.tapekit.org/); "TapeOut ecosystem integration". |
| Existing projects: what was added | Not an existing project: the repo started on 2026-11-03, during the event. See "What was built during the event". |

## One line

Buy OKB on dips and take profit on rises from a vault only you control. A 101-gate TapeOut circuit on chain decides the size of every trade, so the agent that runs it can never trade more, pay more, or send your money anywhere else.

## Form fields

- **Project name:** Latch
- **Processor contract address:** `0x3728a5dfE596F6bF7309cA911e61ecaC9b0b6813` (Latch's own TapeOut processor, X Layer)
- **Circuit IDs:**
  - **#2:** strategy chip, 101 NAND (95 for the logic, plus 6 that place the 3 outputs last, as the processor requires), 16 inputs and 3 outputs. It decides every trade: whether, and 1×, 2× or 3×.
  - **#1:** Latch's first chip (safety, 13 NAND). It ran the early classic vaults, which are now retired: every vault now uses #2.
- **Other contracts:**
  - LatchFactory2 `0x6950d27b335c88995F125B9f5Fe6F9e0b11B74d9` (Buy and Take Profit vaults; deployed 28 Nov so the chip is asked about the real safety facts)
  - LatchVault template `0xCf6b3C283D452AE4eFE6e01A378a5f7e0E8E10D1` (every vault is a clone of it)
  - Earlier LatchFactory2 `0x9C647a631fe59813c430D03330C3A4Da21df6428` (retired: Latch's agent no longer trades its vaults and the site no longer creates them; owners can withdraw any time. The contract itself has no off switch.)
  - LatchFactory `0xc700C9865f237612b0bA86408BB4C182D41ABD11` (classic vaults, retired: Latch's agent no longer trades them and the site no longer creates them; owners can still withdraw. The contract itself has no off switch.)
  - LatchDeposit `0xfCa40B1336959B68047330e471424f9b1b90e646` (the deposit helper behind Add funds: moves only the caller's own tokens, only into Latch vaults)
  - Uniswap V3 USDT0/WOKB 0.05% pool `0xe3BE6A0137f1b0602Fc1a4841686f43B340a5082`
- **Access link:** https://okblatch.xyz. Also fully on chain at https://2-2-435.tapekit.org/ (`tape://2.2.435.tape`), served from circuit #2's own container.
- **Try it with no wallet:** https://okblatch.xyz/#/demo. Demo mode runs the whole journey with play money: create a vault, move the market, watch Latch's agent trade (sized by the real circuit #2 netlist at the live OKB price), pause, withdraw.
- **Repo:** https://github.com/sollid-web/latch
- **Demo video:** [Watch on YouTube](https://youtu.be/9L8wffVMMys)

### Product / service

Latch is automatic OKB trading that you don't have to trust. You create a vault in one transaction and choose its job:

- **Buy OKB:** the vault holds USDT0.
- **Take profit:** the vault holds OKB.

Then you pick a strategy:

- **Steady:** the same amount every time (DCA).
- **Dips only / Rises only:** trades only when OKB is past your reference price.
- **Smart:** 2× or 3× more on bigger moves. It drops to 1× when the market is jumpy and pauses when it is very jumpy.
- **Ladder:** starts at a 5% move, with 2× from 15% and 3× from 30%.

You also set:

- a ceiling (Buy) or a floor (Take Profit)
- a per-trade limit and a daily limit
- how often it may trade at most

Latch's hosted agent checks every vault each minute. On each check, the vault turns the market into 16 bits:

- how far OKB's 30-minute average has moved from your reference (8 steps)
- how jumpy the market is (4 steps)
- your strategy
- 7 safety facts

TapeOut circuit #2 answers with a decision: no trade, 1×, 2× or 3× your base amount. The vault then swaps on Uniswap and sends the output straight to your wallet. It never keeps the output, and never sends it anywhere else.

The agent can only trigger trades. It cannot withdraw, raise a limit, change the strategy or redirect funds. A stolen agent key can do no more than what your own rules already allow. Latch can also switch an agent key off for every vault at once, and that switch can only stop trades.

Only the owner can withdraw (any time, even while paused), pause, change the strategy and prices, and lower the limits. Limits can never be raised. You can plug in your own agent (AI or script) as the vault's keeper, and it gets exactly the same limits.

### Target users

1. **OKX Wallet users on X Layer who want to build an OKB position or lock in gains** without watching charts or leaving coins on an exchange for its recurring-buy feature. Setup takes about two minutes, on a phone or a computer.
2. **People who would use a trading bot but won't give one their keys.** Trading bots and bot services get hacked, as with the Telegram bots Unibot (2023) and Banana Gun (2024), and with API keys leaked at 3Commas (2022). With Latch, the worst a compromised agent can do is a trade the owner already allowed, into the owner's wallet.
3. **Builders of bots and AI agents on X Layer** who need spending limits that an agent can't argue its way around. With the Latch skill, an AI agent on the OKX Agentic Wallet becomes a vault's owner or its agent, and the chip and the vault hold the line.

### How we reach them

- **Any X Layer wallet, no install for a first look:** Demo mode lets anyone try the whole journey with play money before connecting. Then Latch connects to wallet extensions (OKX Wallet, MetaMask and others), to phone wallets by QR (WalletConnect), and to the OKX Wallet app on phones. Next steps: an OKX Wallet Discover listing and an X Layer ecosystem listing.
- **On X:** [@OKBLatch](https://x.com/OKBLatch) shares each real trade with its transaction link (a plan, starting with the first circuit #2 trades).
- **Proof as marketing:** every trade links to its transaction and to the chip's decision. The Activity page and the on-chain explorer let anyone check a claim like "the chip said 3× and the swap obeyed" for themselves. We post those on X and in TapeOut and X Layer communities.
- **Communities that DCA:** savings groups and crypto communities on WhatsApp, Telegram and X in Nigeria and beyond, where "buy a little every week" is already the habit. Latch adds "more on the dips, never above my price" without custody.
- **Bot and AI-agent builders:** "use my own agent" is built into the create flow. A keeper SDK and a guide bring their users in as vault owners.

### Revenue model

- **Trading fee:** 1% of each trade. It falls to 0.75%, 0.5% and 0.25% as a vault's volume passes 1,000, 5,000 and 20,000 USDT0, so big users stay. The fee is enforced in the contract and paid to the treasury on every trade, and Latch's agent pays the gas.
- **Next:**
  - premium strategies (new circuits taped out as new strategy chips)
  - a paid keeper service for agent builders (their agent, our limits and monitoring)
  - white-label factories for wallets and exchanges, with a revenue share

### Why users pay and stay

- **It does a job they already want:** buying the dip or taking profit without watching charts. It also does it better than a fixed recurring buy, because it buys more on bigger dips and sells more on bigger rises.
- **Safety they can check:** the chip's answer for every possible input is published (the chip page shows all of them), it was checked on all 65,536 inputs, and every trade carries the chip's input on chain.
- **Self-custody:** funds sit in the user's own vault, and the output lands in their wallet. Nothing is locked, and leaving takes one transaction, so they stay because it works, not because they're stuck.
- **The fee falls as they use it more.**

### After the hackathon

Latch stays live after 7 December, and development continues. Latch has no built-in limit on trade size (owners set their own limits; the traction numbers are the builder's own small test settings). The next work makes it fit larger investors: trades routed through OKX DEX's aggregator and large orders split over time, so size doesn't cost price; more cryptocurrencies than OKB: BTC, ETH and SOL, already started on the `multi-asset` branch, where 80 tests show today's contracts work unchanged for them ([progress](https://github.com/sollid-web/latch/blob/multi-asset/docs/MULTI-ASSET.md)); a professional audit before inviting large deposits; lower fee tiers for high volume; and an OKX Wallet Discover listing with trade notifications.

### TapeOut ecosystem integration

- **Our own TapeOut processor and two taped-out circuits.**
  - Circuit #2 (101 NAND) is the product's brain. Every trade calls `processor.eval(2, inputs)` with the real 16 inputs (market, strategy and the 7 safety facts), When every safety fact holds, the chip's answer decides whether to trade and how big (0, 1×, 2× or 3×). When a safety fact fails, the vault sizes the trade at 0 and still asks the chip about the real inputs, so its "no" is on chain in the revert (`ChipSaysNo`, with the failing fact visible in the inputs). Solidity enforces the safety rules itself, so even a wrong chip can't trade past them: a test with a deliberately wrong "always yes" processor gets `Backstop`, never a trade.
  - Circuit #1 (13 NAND) was Latch's first chip, for the early classic vaults (retired 28 Nov, so the product has one vault type and one chip).
  - Both netlists were checked against the written rules for every input before tape-out. Circuit #2 was checked again on the live processor (a mainnet copy) for all 65,536 inputs, and its stored netlist was confirmed byte-for-byte identical on mainnet.
- **TapeKit-style circuit explorer:** the website runs the same netlist in the browser (101 gates lighting up) and can ask the live processor for any input ("Ask the real chip").
- **ERC-6551 container + DeWEB + TapeKit:**
  - The whole app is one self-contained HTML file stored in circuit #2's own container through SiteRegistry, so the chip itself is the website's home.
  - It is bound as `2.2.435.tape` through DomainBinding and served by TapeKit gateways.
  - It passes TapeKit's "100% on-chain" static rule (`scripts/check-onchain.mjs`) and reads only TapeKit's default X Layer nodes.
- **OKX Agentic Wallet + Plugin Store (Onchain OS):**
  - Latch is packaged as a skill in the OKX Plugin Store format, `latch-plugin`. The Plugin Store adds plugins only by OKX's own curation right now, so it installs from our repo with `npx skills add sollid-web/latch`, alongside OKX's Onchain OS skills.
  - An AI agent creates and manages vaults, or acts as a vault's own agent, with the `latch` tool, which prepares transactions. The tool is published on npm as [`latch-xlayer`](https://www.npmjs.com/package/latch-xlayer) (`npx latch-xlayer market`), so agents install it without cloning anything.
  - The agent's OKX Agentic Wallet signs them with `onchainos wallet contract-call` inside OKX's TEE, after the user confirms.
  - The vault and the chip enforce every limit on chain, so even a tricked agent can't overspend.
  - **Live proof on mainnet:** an OKX Agentic Wallet (`0xFd6A…721C`) created Latch vault [`0x367F…10b7`](https://www.oklink.com/x-layer/address/0x367F3EB73E6C5e7883Aa7D1db76Cb29C11E710b7) through the `latch` tool and `onchainos wallet contract-call` (Buy OKB, Smart; on the earlier factory, now retired).
  - **Independent agent test:** GitHub Copilot, given only the skill, installed the tool, checked the wallet and market, asked the user for each setting, and created vault [`0xB7e0…3F65`](https://www.oklink.com/x-layer/address/0xB7e0B824Da8C744A55a6950cC7863960B1A33F65) on mainnet, also on the earlier factory ([tx](https://www.oklink.com/x-layer/tx/0x455bfa51f940d9b7cd9b8e44426771d7f3399f3a777bf3c9a09a1479e71a9a45)).
- **On-chain data, no database:** the stats, activity and history pages read the factories, vaults and trade events straight from X Layer.

### What was built during the event

All of it. The repository started on 2026-11-03 and has more than 190 commits since:

- **Circuits:** circuit #2 (strategy, 101 NAND, with a NAND builder and exhaustive checks) runs every vault; circuit #1 (safety, 13 NAND) came first and is retired with the classic vaults. Both taped out on our own processor.
- **v1 contracts:**
  - LatchSwap vaults + LatchFactory (the classic vaults, retired on 28 Nov)
  - first real buy: 1 USDT0 into 0.012537 WOKB
- **v2 contracts:**
  - LatchVault (EIP-1167 clones) + LatchFactory2 (live; redeployed on 28 Nov so the chip is asked about the real safety facts), with Buy and Take Profit, chip-sized trades and every safety rule enforced in Solidity
  - Uniswap V3 TWAP pricing with a live-price check and worst-fill limits
- **Deposit helper (LatchDeposit):** OKX Wallet on X Layer refuses a plain token transfer requested by a website, so Add funds goes through a small helper after a one-time approval. 11 security checks (`audit/deposit.test.mjs`).
- **Verified source:** LatchFactory2, the LatchVault template, LatchDeposit and the retired factories are verified on **OKLink** (https://www.oklink.com/xlayer/address/0x6950d27b335c88995F125B9f5Fe6F9e0b11B74d9#code) and on Sourcify with an exact match (https://repo.sourcify.dev/196/0x6950d27b335c88995F125B9f5Fe6F9e0b11B74d9)
- **Verification:**
  - 53 tests on Uniswap's real V3 + SwapRouter02 code
  - Slither
  - three independent reviews by separate AI agents, every finding fixed or answered in writing (`audit/`), plus an independent audit on 28 Nov whose bugs were fixed within two days
  - fork rehearsals on a copy of mainnet before every mainnet step
- **Hosted agent (Cloudflare cron, every minute):**
  - serves every vault fairly
  - refuses to trade when Uniswap disagrees with the exchanges
  - simulates before sending
  - records every Latch trade for the full history (`/trades`), pacing itself under the public RPC's rate limit
  - 46 tests
- **Website (https://okblatch.xyz):**
  - nine pages: Home, Demo, Try it, Create, My vaults, The chip, Activity, Agents, Safety
  - **Demo mode:** the whole journey with play money and no wallet, using the live OKB price and the real circuit #2 netlist
  - a wallet picker: browser extensions, WalletConnect QR for any phone wallet, and the OKX Wallet app via OKX's official connect library
  - step-by-step funding help, copy-address buttons, and drafts that survive the phone reloading the page
  - an animated story on the home page with the chip's real answers through one dip, and the command line and AI agent shown on the site
  - 81 browser checks
  - an on-chain DeWEB copy
- **AI-agent tool:** the `latch` CLI (published on npm as `latch-xlayer`) and skill for the OKX Agentic Wallet, 40 checks; mainnet vaults created by an Agentic Wallet, including one by GitHub Copilot from the skill alone

### Traction (honest)

As of 2026-11-30, read from chain (full list with transaction hashes: [agent.okblatch.xyz/trades](https://agent.okblatch.xyz/trades)):

- **3 vaults on the current contract, 4 trades sized by circuit #2:** about 7.06 USDT0 turned into 0.0844 OKB, every trade sent straight to the owner's wallet.
  - [`0x234e…7048`](https://www.oklink.com/x-layer/address/0x234e10195283a9a494323325E9d4BdE50FAa7048), the builder's own: 2 trades, including the **[first circuit #2 trade on mainnet](https://www.oklink.com/x-layer/evm/tx/0xef746d7f9b75d1747dd983237268c075e80a6d2605043124475120798f8aa9f7)** (2.97 USDT0 → 0.035884 OKB at 82.78, chip 1×).
  - [`0x30FC…c6Db`](https://www.oklink.com/x-layer/address/0x30FC50Ce026635618ef355465B49baa1510Dc6Db), also the builder's, created and funded from MetaMask to test the full wallet flow: 1 trade (2.00 USDT0).
  - [`0xa0FB…E46e`](https://www.oklink.com/x-layer/address/0xa0FBC99d9a96878025b62653D607008b1aFEE46e), a friend of the builder's, the first vault owned by someone else: 1 trade (1.00 USDT0).
- **Before that:** the now-retired classic vault made 3 trades (3.00 USDT0 for 0.0365 OKB), checked by circuit #1; the Activity page lists them separately. An independent audit on 28 Nov found why no circuit #2 trade had happened until then: the hosted agent's RPC batches were larger than X Layer's public RPC accepts (fixed the same day, with a test that copies the limit), and the earlier v2 vaults were unfunded or held exactly the minimum (now refused and explained).
- **The agent path:** vaults created by an OKX Agentic Wallet and by GitHub Copilot (on the earlier factory) prove that AI agents can set up Latch on their own.
- **Next:** we are inviting X Layer and TapeOut builders to try it with a few dollars.

---

## Demo video

[Watch on YouTube](https://youtu.be/9L8wffVMMys) (2:05, voice-over with English and Chinese captions, no wallet needed to follow along):

| Time | What it shows |
|---|---|
| 0:00–0:36 | Demo mode: a −25% move previews a 3× buy with play money; why custody matters |
| 0:36–0:57 | The chip page: pausing the vault turns the answer to Wait; "Ask the real chip" gets the answer from the live processor |
| 0:57–1:10 | Activity, then the first circuit #2 trade on OKLink (accepted on L2, with its block number) |
| 1:10–1:28 | Safety: the two locks, the seven facts, what the agent can't do, and how the owner can always withdraw |
| 1:28–1:50 | The command line (four commands) and the AI agent flow |
| 1:50–2:05 | Home: "your rules, the chip's decision, your wallet" |

---

## Corrections, 5 December 2026

The text above is the version submitted on 30 November and is left unchanged. A later review found
two sentences in it that claim more than the code does. Both are wording, not behaviour; the
contracts are as described. They are corrected here rather than quietly rewritten above.

**1. "its 'no' is on chain in the revert" (Section: how TapeOut is used).** When a safety fact
fails, the vault really does size the trade at 0 and really does still ask the chip about the real
inputs, and the refusal carries those inputs in `ChipSaysNo`. But a reverted transaction keeps no
logs, and the agent normally reads `preview()` first and sends nothing at all when the answer is
Wait. So there is no stored history of refusals. What is permanent is the other half: every
completed trade keeps its 16 inputs and the chip's answer in the `Traded` event, which is what
**Check this trade** on the Activity page reads back, re-runs in the browser and re-asks the live
processor. Refusals are verifiable live, by calling `preview()` or `eval()` yourself, not by
reading stored history.

**2. "On-chain data, no database."** Vault state, balances and totals are read straight from X
Layer, and the on-chain copy at `2-2-435.tapekit.org` reads the chain for everything. But the
normal website gets its full trade list from the agent's read-only recorder at
`agent.okblatch.xyz/trades`, which walks the same `Traded` events and keeps them in Cloudflare KV
so the page doesn't scan the chain on every visit. The chain is the record and every row carries
its transaction hash, but "no database" was the wrong way to say it.

**Also noted:** the daily cap resets at midnight UTC, so spending either side of midnight can
total nearly twice the cap within a short window; and the savings address is rejected for the
known dangerous destinations (the factory, the keepers, the treasury, other vaults) but is not
checked for being a contract in general, so a careless paste can still send output somewhere with
no way back. Both are real limits, written up here rather than patched in the last two days,
because changing live behaviour this close to the deadline is the bigger risk.

The keeper also has an optional check that holds a trade whose fee would not cover its gas. It is
off. At the sizes traded so far the margin is wide — a 2 USDT0 buy pays about $0.02 in fee against
roughly $0.001 of gas at X Layer's current price — so turning it on would not change what trades,
only guard against a future where gas is dear and the trade is tiny.
