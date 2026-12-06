<p align="center">
  <img src="brand/latch-logo-256.png" width="104" alt="Latch logo">
</p>

<h1 align="center">Latch</h1>

<p align="center">
  <b>Buy OKB on dips. Take profit on rises. A chip on X Layer decides how much.</b><br>
  <sub>Built for the <a href="#for-judges-x-layer-tapeout-accelerate">X Layer TapeOut Accelerate</a> hackathon (Nov–Dec 2026) · live on X Layer mainnet</sub>
</p>

<p align="center">
  <a href="https://okblatch.xyz">Live app</a> ·
  <a href="https://okblatch.xyz/#/demo">Try it with no wallet</a> ·
  <a href="https://youtu.be/9L8wffVMMys">Demo video</a> ·
  <a href="https://okblatch.xyz/#/roadmap">Roadmap</a> ·
  <a href="https://2-2-435.tapekit.org/">On-chain copy</a> ·
  <a href="https://www.npmjs.com/package/latch-xlayer">npm</a> ·
  <a href="#中文简介">中文简介</a>
</p>

Latch does two jobs from a vault only you control. A **Buy** vault holds USDT0 and buys OKB when the price
dips below the reference you set. A **Take Profit** vault holds OKB and sells it when the price rises above
yours. Either way the trade runs on Uniswap and the proceeds go straight to your own wallet.

The size of every trade is decided on chain by a 101-gate TapeOut circuit: more when the move is bigger,
less when the market is jumpy, nothing when your rules say no. The agent that runs it can never withdraw,
raise a limit, or send money anywhere but your wallet.

<table>
  <tr>
    <td align="center" width="20%"><img src="docs/img/vault.jpg" alt="A real vault on mainnet"></td>
    <td align="center" width="20%"><img src="docs/img/chip-controls.jpg" alt="The strategy chip's inputs"></td>
    <td align="center" width="20%"><img src="docs/img/chip-answer.jpg" alt="The chip's answer"></td>
    <td align="center" width="20%"><img src="docs/img/ai-agent.jpg" alt="Using Latch from an AI agent"></td>
    <td align="center" width="20%"><img src="docs/img/command-line.jpg" alt="Using Latch from the command line"></td>
  </tr>
  <tr>
    <td align="center"><sub>A real vault on mainnet, after its first trade sized by circuit #2</sub></td>
    <td align="center"><sub>The chip's inputs: job, strategy, market and the 7 safety facts</sub></td>
    <td align="center"><sub>Its answer, from the same 101 gates that run on X Layer</sub></td>
    <td align="center"><sub>Or ask your AI agent (illustrative chat)</sub></td>
    <td align="center"><sub>Or one command: <code>latch</code></sub></td>
  </tr>
</table>

> **After the hackathon: Latch for BTC, ETH and SOL is already under way.**
> On the [`multi-asset`](https://github.com/sollid-web/latch/blob/multi-asset/docs/MULTI-ASSET.md) branch, [80 tests](https://github.com/sollid-web/latch/blob/multi-asset/audit/multi/assets.test.mjs) show that today's contracts work unchanged for BTC (8 decimals), ETH and SOL, buying on dips and taking profit, with every safety check still holding.
> A check of the real X Layer pools found the tokens ready but their USDT0 pools still thin, so routing through deeper liquidity comes next.
> **[See the progress, step by step →](https://github.com/sollid-web/latch/blob/multi-asset/docs/MULTI-ASSET.md)**

## For judges (X Layer TapeOut Accelerate)

| | |
|---|---|
| **Live app** | https://okblatch.xyz · **no wallet needed:** [Demo mode](https://okblatch.xyz/#/demo) runs the whole journey (create, market moves, the agent trades, pause, withdraw) with play money, the live OKB price and the real circuit #2 netlist · [Try it](https://okblatch.xyz/#/try) previews one decision |
| **Check any trade yourself** | [Activity](https://okblatch.xyz/#/activity) → **Check this trade** on any trade opens the chip's working: the 16 bits the vault passed to the processor, each of the 7 safety facts, the move, the market and the strategy, what the chain recorded, the same netlist re-run in your browser, and a button that asks the live processor for the same input. Nothing there is taken on trust. |
| **On DeWEB** | https://2-2-435.tapekit.org/ (`2.2.435.tape`, stored in circuit #2's own container, served by TapeKit) |
| **Demo video (≤ 3 min)** | [Watch on YouTube](https://youtu.be/9L8wffVMMys) |
| **TapeOut processor** | `0x3728a5dfE596F6bF7309cA911e61ecaC9b0b6813` (Latch's own processor, X Layer mainnet, chain 196) |
| **Circuit IDs** | **#2**: strategy chip, 101 NAND (95 logic + 6 output placement), 16 inputs and 3 outputs, sizes every v2 trade · **#1**: Latch's first chip (safety, 13 NAND), used only by the classic vaults, now retired |
| **Contracts** | LatchFactory2 [`0x6950…74d9`](https://www.oklink.com/xlayer/address/0x6950d27b335c88995F125B9f5Fe6F9e0b11B74d9) (Buy and Take Profit vaults; the chip is asked about the real safety facts) · retired earlier version [`0x9C64…6428`](https://www.oklink.com/xlayer/address/0x9C647a631fe59813c430D03330C3A4Da21df6428) · retired classic LatchFactory [`0xc700…BD11`](https://www.oklink.com/xlayer/address/0xc700C9865f237612b0bA86408BB4C182D41ABD11) · Uniswap V3 USDT0/WOKB 0.05% pool [`0xe3BE…5082`](https://www.oklink.com/xlayer/address/0xe3BE6A0137f1b0602Fc1a4841686f43B340a5082) |
| **TapeOut features used** | **Circuits:** every trade calls `processor.eval(2, inputs)` in the same transaction with the real 16 inputs; when every safety fact holds, the chip's answer decides whether it trades and how big; when one fails, the vault sizes the trade at 0 and still asks the chip about the real inputs, so the refusal carries those same inputs (`ChipSaysNo`), and a "yes" there could not cause a trade (`Backstop`). A completed trade keeps its inputs and the chip's answer permanently in the `Traded` event, which is what [**Check this trade**](https://okblatch.xyz/#/activity) reads; a refusal reverts, and a revert keeps no logs, so you see it by sending or simulating the call rather than by reading stored history. **DeWEB + TapeKit:** the full app is stored in circuit #2's ERC-6551 container and passes TapeKit's "100% on-chain" rule. **Circuit explorer:** the site runs the same netlist in the browser and can ask the live processor about any input. |
| **Business** | [Revenue and users](#revenue-model) below and in [SUBMISSION.md](SUBMISSION.md) |
| **Usage, live** | [Activity](https://okblatch.xyz/#/activity): vaults, trades checked by a chip, OKB bought and profit taken. Vault state and totals are read straight from X Layer. The full trade list is served by the agent's read-only recorder at [agent.okblatch.xyz/trades](https://agent.okblatch.xyz/trades), which walks the same `Traded` events and keeps them in Cloudflare KV so the page doesn't have to scan the chain on every visit. The chain is the record; the recorder is a cache, and every row carries the tx hash so you can check it. The on-chain copy has no recorder and reads the chain directly. |
| **Deposit helper** | [`LatchDeposit` `0xfCa4…e646`](https://www.oklink.com/xlayer/address/0xfCa40B1336959B68047330e471424f9b1b90e646): behind the site's Add funds button (OKX Wallet refuses plain token transfers from websites on X Layer). Only moves the caller's own tokens, only into Latch vaults, only the vault's own token; holds nothing, no owner. Tests: `audit/deposit.test.mjs` (11 checks). |
| **Verified source** | Every live contract verified on [Sourcify](https://repo.sourcify.dev/196/0x6950d27b335c88995F125B9f5Fe6F9e0b11B74d9) with an **exact match** (byte-for-byte, including metadata) and on OKLink: LatchFactory2, the LatchVault template every vault clones ([`0xCf6b…10D1`](https://www.oklink.com/xlayer/address/0xCf6b3C283D452AE4eFE6e01A378a5f7e0E8E10D1)), LatchDeposit, and the retired factories. (v2 was rebuilt without via-IR on 24 November so OKLink could verify it; the earlier via-IR factory `0x4Af2…81b8` is retired.) |
| **Assurance** | Circuit #2 checked on all 65,536 inputs, against the live processor too · 53 contract tests on Uniswap's real V3 code · Slither · three independent reviews with every finding answered ([audit/](audit/)) · mainnet-fork rehearsal before every mainnet step |
| **AI agents** | [`latch-plugin`](plugin/latch-plugin), a skill in OKX Plugin Store format (the store is curated and closed to outside submissions, so it installs from this repo: `/plugin marketplace add sollid-web/latch`, or `npx skills add sollid-web/latch --skill latch-plugin`). An agent creates and manages vaults, or acts as a vault's own agent, signing with `onchainos wallet contract-call` |
| **Built during the event** | All of it. First commit 2026-11-03. |

## What it does

1. **Pick a job.**
   - **Buy OKB:** the vault holds USDT0.
   - **Take profit:** the vault holds OKB, as WOKB (wrapped OKB, always 1:1).
2. **Pick a strategy.**
   - **Steady:** the same amount every time (DCA).
   - **Dips only / Rises only:** trades only when OKB is past your reference price.
   - **Smart:** 2× or 3× more on bigger moves; 1× when the market is jumpy; pauses when it is very jumpy.
   - **Ladder:** 1× from a 5% move, 2× from 15%, 3× from 30%.
3. **Set your limits.**
   - a base amount per trade
   - a ceiling (Buy) or a floor (Take Profit)
   - the most per trade and per day; these can only ever be lowered
   - how often it may trade at most
   - the wallet that receives the output
4. **Fund it.** That's it. Latch's hosted agent checks every vault each minute. You can pause, change the strategy or withdraw everything at any time.

### How one trade is decided

```
agent calls vault.tick()
  └─ vault measures, from Uniswap's 30-minute average (TWAP) and the live price:
       how far OKB moved from your reference (8 steps) · how jumpy the market is (4 steps) · your strategy · 7 safety facts
  └─ 16 bits → TapeOut processor.eval(circuit #2) → allow + size k (0, 1, 2 or 3)
  └─ amount = base × k, capped by your per-trade limit, what is left today, and the vault's balance
  └─ Solidity re-checks every money rule (limits, spacing, price within ~1% of the average, worst fill inside your ceiling/floor)
  └─ Uniswap V3 swap → output straight to your wallet → event Traded(…, inputs, k)
```

## Why you don't have to trust the agent

- **The agent can only trigger trades.** Only the owner can withdraw (any time, even while paused), pause, change the strategy or prices, or lower the limits. Limits can never be raised.
- **A stolen agent key can only make trades your own rules already allow,** into your own wallet, each within about 1% of the 30-minute average and inside your ceiling or floor (so a hostile agent could cost at most that 1% per trade). Latch can also switch an agent key off for every vault at once. That switch can stop trades but can never move funds.
- **Price safety.**
  - Every trade is priced from Uniswap's 30-minute average, not the price this second.
  - It is refused if the live price is more than about 1% away from that average.
  - It is refused if the worst accepted fill would break the owner's ceiling or floor.
  - The agent also refuses when Uniswap disagrees with the major exchanges (Gate, MEXC, LBank, XT and others).
- **Rules can't be changed by anyone.** Every vault is pinned at creation to the processor, the circuit, the router and the pool, and the factory has no power over funds.

## For AI agents: OKX Agentic Wallet + Plugin Store

Latch ships as a skill in the **OKX Plugin Store** format ([`plugin/latch-plugin`](plugin/latch-plugin)), built on **OKX Agentic Wallet** (Onchain OS).

The OKX Plugin Store currently adds plugins only by its own curation, not by outside submission ([their README](https://github.com/okx/plugin-store): "External submissions from independent developers are not accepted at this time"), so the skill installs straight from this repo instead:

**Claude Code**

```
/plugin marketplace add sollid-web/latch
/plugin install latch-plugin@latch
```

**Any agent that reads a SKILL.md**

```
npx skills add sollid-web/latch --skill latch-plugin
```

Kept in OKX's format, so nothing needs rewriting if the store reopens. See [`plugin/SUBMIT.md`](plugin/SUBMIT.md).

The skill then installs the `latch` tool once from npm ([`latch-xlayer`](https://www.npmjs.com/package/latch-xlayer): `npm install -g latch-xlayer`, or `npx latch-xlayer <command>`) and signs with the OKX Agentic Wallet (`onchainos`).

**How it works:**
- The [`latch`](agent/latch.mjs) command-line tool ([`latch-xlayer` on npm](https://www.npmjs.com/package/latch-xlayer)) reads Latch on X Layer and **prepares** transactions.
- The agent's Agentic Wallet signs each one with `onchainos wallet contract-call` inside OKX's TEE, after the user confirms it.
- The tool never sees a key.

**What it can do:**

| | Command |
|---|---|
| OKB price as vaults see it | `latch market` |
| What a vault would do right now (real chip) | `latch try --dir buy --mode smart --ref 95 --limit 100 --base 2` |
| Create, fund, pause, change strategy, withdraw | `latch create …`, `latch fund …`, `latch pause …`, `latch strategy …`, `latch withdraw …` |
| See a vault and why it waits | `latch status --vault 0x…` |
| Be the vault's own agent | `latch tick --vault 0x… --as <agent wallet>` |

**Two uses:**
1. **"Buy OKB on dips for me":** a user's assistant sets up and manages a vault from their Agentic Wallet.
2. **The Agentic Wallet as a vault's own agent:** gas-free on X Layer. Because the vault and the chip enforce every limit, a tricked or confused agent still can't trade more, more often or at a worse price than the owner allowed, and can't send funds anywhere else.

**Tested on mainnet** (on the earlier vault version, now retired): an OKX Agentic Wallet created a Latch vault this way: [`0x367F…10b7`](https://www.oklink.com/x-layer/address/0x367F3EB73E6C5e7883Aa7D1db76Cb29C11E710b7). Also tested end to end on a local chain with Uniswap's real contract code (`agent/test.mjs`, 40 checks). Any other agent or script can do the same with `vault.preview(agent)` and `vault.tick()`.

## Revenue model

- **Trading fee:** 1% of each trade, falling to 0.75%, 0.5% and 0.25% as a vault's volume passes 1,000, 5,000 and 20,000 USDT0. It is enforced in the contract, and Latch's agent pays the gas.
- **Next:**
  - premium strategy chips (new circuits as new strategies)
  - a keeper service for agent builders
  - white-label factories for wallets and exchanges

Target users and the go-to-market plan are in [SUBMISSION.md](SUBMISSION.md).

## Development continues after submission

Latch is not a hackathon demo that stops on 7 December. The contracts, the agent and the site stay live, and work continues on making Latch useful for larger investors.

**True today:** Latch has no built-in limit on trade size. Each owner sets their own per-trade and daily limits (the small amounts in the traction section are the builder's own test settings), and the fee already falls from 1% to 0.25% as a vault's volume grows. What holds back very large trades today is the depth of the single Uniswap pool every trade goes through, and that orders are not yet split over time.

**Building next, in order:**

1. **Bigger trades at better prices:** route each trade through OKX DEX's aggregator across many pools instead of one, and split large orders into slices over minutes or hours, with the chip deciding every slice.
2. **More cryptocurrencies, not only OKB:** buy dips and take profit on BTC, ETH and SOL on X Layer. **Started:** today's contracts already pass [80 tests](https://github.com/sollid-web/latch/blob/multi-asset/audit/multi/assets.test.mjs) for these assets, and the [progress page](https://github.com/sollid-web/latch/blob/multi-asset/docs/MULTI-ASSET.md) tracks each step to mainnet.
3. **A professional security audit** before inviting large deposits, on top of the AI reviews and the independent audit already done.
4. **Larger-volume fee tiers** below 0.25%, so active traders and funds stay.
5. **Reach:** an OKX Wallet Discover listing, an X Layer ecosystem listing, and a notification each time a vault trades.

Progress is in this repo's history and on [@OKBLatch](https://x.com/OKBLatch).

## Architecture

```
Browser (web/, viem; wallet extensions, wallet in-app browsers, WalletConnect QR, or OKX Connect from a phone browser)
   │ createVault / fund / pause / setStrategy / withdraw
   ▼
LatchFactory2 ──clones──► LatchVault (EIP-1167, one per user; Buy or Take Profit)
                              │ tick()  ◄── hosted agent (Cloudflare cron every minute, keeper-worker/)
                              ├─ Uniswap V3 TWAP + live price (UniMath)
                              ├─ TapeOut processor.eval(#2) → allow + size
                              ├─ Solidity money rules
                              └─ SwapRouter02 → output to the owner's wallet
DeWEB: the same app, as one HTML file, in circuit #2's container (SiteRegistry) → 2.2.435.tape → TapeKit gateway
```

| Folder | What |
|---|---|
| `circuits/` | `circuit2.py`: rules, NAND builder, exhaustive check on 65,536 inputs, TAP-02 export (`circuit2.json`) |
| `contracts/` | `LatchVault.sol`, `LatchFactory2.sol`, `LatchDeposit.sol`, `UniMath.sol`; retired classic `LatchSwap.sol` + `LatchFactory.sol` |
| `keeper-worker/` | Hosted agent (Cloudflare Worker) |
| `web/` | Website source (Home, Demo, Try it, Create, My vaults, The chip, Activity, Agents, Safety, Roadmap); built by `scripts/build-web.mjs` |
| `audit/` | Test suites and independent reviews |
| `agent/` | The `latch` command-line tool (npm `latch-xlayer`) |
| `plugin/` | The skill for AI agents on the OKX Agentic Wallet |
| `scripts/` | Fork rehearsals, go-live scripts, the on-chain circuit verifier, DeWEB publishing |

## Run it yourself

```bash
node audit/v2/vault.test.mjs                       # v2 contracts on Uniswap's real V3 code (needs anvil; npm i in audit/swap)
cd keeper-worker && npm install && npm test        # hosted agent
node web/e2e-setup.mjs                             # then: WEB_CONFIG=<tmp>/latch-ui/web-local.json node scripts/build-web.mjs && node web/e2e.mjs
node scripts/verify-circuit2.mjs https://rpc.xlayer.tech 0x3728a5dfE596F6bF7309cA911e61ecaC9b0b6813 2   # ask the live chip all 65,536 inputs
./scripts/preflight-v2.sh                          # free mainnet-fork rehearsal (reads keeper/.env)
ONCHAIN=1 node scripts/build-web.mjs && node scripts/check-onchain.mjs   # DeWEB build + TapeKit static rule
```

## History (what changed during the event)

- **Early November:**
  - circuit #1 taped out
  - first savings relay; it lost 15 USDT0 to a fee we hadn't tested for, and since then every mainnet step is rehearsed on a mainnet fork first
- **Mid November:**
  - rebuilt as classic Latch vaults that buy OKB on Uniswap, with a hosted agent and a self-serve site (retired 28 Nov: every vault now uses circuit #2)
  - first real buy
  - two independent reviews
- **23 November, v2:**
  - circuit #2 taped out (101 NAND, all 65,536 inputs checked on the live processor)
  - LatchFactory2 live with Buy and Take Profit
  - multi-page site and phone connection via OKX Connect
  - third independent review, all findings fixed
- **24 November:**
  - the app went on chain on DeWEB (`2.2.435.tape`)
  - the "Try it" page shows what a vault would do right now, with no wallet
  - the OKX Plugin Store skill lets AI agents use Latch through the OKX Agentic Wallet
- **25–27 November:**
  - Demo mode: the whole journey with play money and no wallet
  - the `latch` tool published on npm as `latch-xlayer`; GitHub Copilot created a vault on mainnet from the skill alone
  - the site moved to its own domain, okblatch.xyz, with the agent at agent.okblatch.xyz
- **28 November, after an independent audit:**
  - the vault now asks the chip about the real safety facts, with Solidity as a second lock; new factory and deposit helper deployed, earlier vaults retired
  - the agent's RPC batches fixed to fit X Layer's public RPC limit, which had stopped every check
  - the classic vaults and circuit #1 retired, so the product has one vault type and one chip
- **29–30 November:**
  - the first trade sized by circuit #2 on mainnet ([transaction](https://www.oklink.com/x-layer/evm/tx/0xef746d7f9b75d1747dd983237268c075e80a6d2605043124475120798f8aa9f7))
  - an animated story on the home page, the command line and AI agent shown on the site, a rewritten Safety page
  - the on-chain copy re-uploaded with all of it; demo video published
- **1–7 December:** a roadmap page; link-preview card for the site; the pages moved into a bottom bar on phones; **Check this trade**, which shows the chip's working for any real trade and lets anyone re-run it against the live processor

**Built during the event.** Latch was started and finished inside the X Layer TapeOut Accelerate window (16 October – 7 December 2026). Every item in the history above was built during it: the processor and both circuits were taped out, the vaults, agent, site, command line, npm package and DeWEB copy were written, and the first real trades were made on X Layer mainnet. Nothing here predates the event.

---

## 中文简介

**Latch：逢跌买入 OKB，逢涨止盈。每笔交易的金额由 X Layer 上的一颗芯片决定。**

- **怎么用：** 用户把 USDT0（买入）或 OKB（止盈）存入只有自己能控制的金库（vault），选择策略：定投、只在下跌/上涨时、智能（波动越大买/卖越多），或阶梯。然后设定参考价、价格上限/下限、每笔和每日限额。Latch 的托管代理（agent）每分钟检查一次，在 Uniswap 上完成兑换，所得直接进入用户自己的钱包。
- **TapeOut 电路：** 每一笔交易的大小由 TapeOut 电路 #2（101 个 NAND 门，16 位输入、3 位输出）在链上决定：不交易、1 倍、2 倍或 3 倍。该电路已对全部 65,536 种输入在主网处理器上逐一核验。
- **安全：** 代理只能触发交易，不能提款、不能提高限额、不能把资金转到别处。限额只能下调。所有者可随时暂停或全部提取。
- **生态集成：** 自有 TapeOut 处理器 `0x3728…6813`，电路 #2（电路 #1 是最早的芯片，已随经典金库一起停用）；整个网站以单个 HTML 文件存放在电路 #2 的 ERC-6551 容器中（DeWEB），域名 `2.2.435.tape`，通过 TapeKit 网关访问：https://2-2-435.tapekit.org/ ，并通过 TapeKit 的"100% 链上"静态规则检查。
- **商业模式：** 每笔交易收取 1% 手续费，随交易量降至 0.25%。代理支付 Gas。
- **免钱包体验：** 演示模式 https://okblatch.xyz/#/demo 用模拟资金走完整个流程；https://okblatch.xyz/#/try ：输入策略，立即看到金库此刻会怎么做（使用实时 Uniswap 价格和链上真实芯片）。
- **演示视频：** https://youtu.be/9L8wffVMMys
- **首笔由电路 #2 决定的主网交易：** https://www.oklink.com/x-layer/evm/tx/0xef746d7f9b75d1747dd983237268c075e80a6d2605043124475120798f8aa9f7
