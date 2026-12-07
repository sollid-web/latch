# Latch: X Layer / TapeOut submission

## Project

| Field | Answer |
|---|---|
| Project name | Latch |
| Submitted | 30 November 2026 via the event form; this file kept current to 7 December |
| Elevator pitch | Buy OKB on dips or take profit on rises from a vault the owner controls. TapeOut Circuit #2 decides the trade multiplier on X Layer, and the vault enforces every spending and safety rule. |
| Project website | https://okblatch.xyz |
| Demo | https://okblatch.xyz/#/demo |
| DeWEB copy | https://2-2-435.tapekit.org/ |
| Hosted agent | https://agent.okblatch.xyz |
| Repository | https://github.com/sollid-web/latch |
| Demo video | https://youtu.be/9L8wffVMMys |
| Chain | X Layer, chain ID 196 |

## Product

Latch creates a user-controlled vault for each strategy:

- Buy: hold USDT0 and buy OKB when the market moves in the owner's favour.
- Take Profit: hold WOKB and sell OKB for USDT0 when the market rises.

The owner chooses:

- steady, dip/rise-only, smart, or ladder strategy
- base trade amount
- per-trade and daily limits
- reference price
- ceiling for Buy or floor for Take Profit
- minimum trade interval
- savings wallet
- hosted or custom keeper

The vault computes 16 on-chain input bits, sends them to Circuit #2, and receives allow plus a size multiplier. Solidity independently checks authorization, pause state, limits, TWAP and live-price deviation, worst-fill, spacing, balance, and recipient.

## Target users

- OKX Wallet users on X Layer who want position-building or profit-taking automation.
- Users who want to use a trading bot without giving it custody of funds.
- AI-agent and bot builders that need on-chain spending limits and guarded withdrawals.

## Reach

- A Telegram Mini App, [@okblatchbot](https://t.me/okblatchbot). This is the main route to new users, not an extra: a DeFi product usually has to persuade someone to find a URL, trust it and install a wallet extension before they see anything. Here a link shared in a group opens the whole app in one tap, inside an app the user already has, with the wallet they already use. The whole app opens in Telegram and connects OKX Wallet with a return to Telegram after each approval. The bot posts a message when a watched wallet's vault trades (`/watch 0x…`), and answers `/market`, `/trades` and `/vaults`. It holds no keys and sends no transactions.

- A wallet-free demo for the first product experience.
- Browser-wallet, WalletConnect QR, and OKX Wallet connections.
- The hosted trade and vault activity at `agent.okblatch.xyz`.
- Public trade links that show the transaction and Circuit #2 inputs.
- The `latch-xlayer` CLI and `latch-plugin` skill for AI-agent builders.
- The OKX Wallet and X Layer ecosystem surfaces identified in the project README.

## Revenue

A fee on each trade, enforced in the vault contract and paid to the treasury on every trade. `feeBpsNow()` returns the tier in force for a vault, and it falls as that vault trades more, so larger users stay.

| Vault volume (USDT0) | Fee |
|---|---:|
| under 1,000 | 1% |
| 1,000 and over | 0.75% |
| 5,000 and over | 0.5% |
| 20,000 and over | 0.25% |

Every mainnet trade listed under Active contracts paid this fee. Latch's agent pays the gas, so the fee is the only cost between the user and the pool price.

Next: premium strategies sold as new circuits taped out as new chips; a paid keeper service for agent builders who bring their own agent and use Latch's limits and monitoring; and white-label factories for wallets and exchanges on a revenue share.

Users stay because the vault does a job they already want, because nothing is locked and leaving takes one transaction, and because the fee falls the more they use it.

## TapeOut integration

- Processor: `0x3728a5dfE596F6bF7309cA911e61ecaC9b0b6813`
- Circuit #2: 101 NAND gates, 16 inputs, 3 outputs
- Every current vault calls `processor.eval(2, inputs)` for trade decisions.
- Circuit #2 is checked exhaustively across all 65,536 input values.
- The current circuit netlist is exported in `circuits/circuit2.json`.
- The frontend reproduces the netlist and can query the live processor.
- The whole app is delivered as a self-contained DeWEB copy at `https://2-2-435.tapekit.org/`.

## Active contracts

| Contract | Address |
|---|---|
| LatchFactory2 | `0x6950d27b335c88995F125B9f5Fe6F9e0b11B74d9` |
| LatchVault template | `0xCf6b3C283D452AE4eFE6e01A378a5f7e0E8E10D1` |
| LatchDeposit | `0xfCa40B1336959B68047330e471424f9b1b90e646` |
| USDT0 | `0x779Ded0c9e1022225f8E0630b35a9b54bE713736` |
| WOKB | `0xe538905cf8410324e03A5A23C1c177a474D59b2b` |
| Uniswap V3 USDT0/WOKB pool | `0xe3BE6A0137f1b0602Fc1a4841686f43B340a5082` |
| DeWEB container | `0x4Cc91cCC7491Eb3eD12bDE9851C9396aD9efC97a` |

## AI-agent integration

- `agent/latch.mjs` reads market and vault state and prepares transactions.
- `latch-xlayer` is the npm CLI.
- `plugin/latch-plugin/SKILL.md` packages the agent skill.
- The Agentic Wallet signs `onchainos wallet contract-call` transactions after confirmation.
- The CLI never receives or stores private keys.
- The vault and Circuit #2 enforce the user's limits regardless of keeper intent.

## Built modules

- `LatchFactory2.sol` and `LatchVault.sol`
- `LatchDeposit.sol`
- `UniMath.sol`
- Circuit #2 builder and TAP-02 export
- Hosted Cloudflare keeper and trade recorder
- Local keeper
- `latch-xlayer` CLI
- OKX Agentic Wallet plugin
- Hosted and DeWEB frontend
- Contract, circuit, deposit, keeper, CLI, and browser test suites

## Assurance

- Circuit #2 is checked across all 65,536 input values.
- The contracts use the pinned Uniswap pool, router, processor, and circuit.
- The hosted keeper previews and simulates vault operations.
- The live application exposes activity and transaction links.

## Built during the event

Latch was started and finished inside the event window (16 October – 7 December 2026). First commit 1 November 2026; nothing in it predates the event.

- **Early November:** circuit #1 taped out; first savings relay, which lost 15 USDT0 to an untested fee — since then every mainnet step is rehearsed on a mainnet fork first.
- **Mid November:** rebuilt as vaults that buy OKB on Uniswap, with a hosted agent and a self-serve site; first real buy; two independent reviews.
- **23 November:** circuit #2 taped out (101 NAND, all 65,536 inputs checked against the live processor); LatchFactory2 live with Buy and Take Profit; multi-page site; phone connection via OKX Connect; third independent review, findings fixed.
- **24 November:** the app published on chain on DeWEB (`2.2.435.tape`); the Try it page shows what a vault would do right now with no wallet; the agent skill in OKX Plugin Store format.
- **25–27 November:** Demo mode, the whole journey with play money and no wallet; `latch-xlayer` published on npm; the site moved to okblatch.xyz with the agent at agent.okblatch.xyz.
- **28 November:** after an independent audit, the vault now asks the chip about the real safety facts with Solidity as a second lock; new factory and deposit helper deployed and earlier vaults retired; the agent's RPC batching fixed for X Layer's public limit; circuit #1 and the classic vaults retired, leaving one vault type and one chip.
- **29–30 November:** first trade sized by circuit #2 on mainnet; animated story on the home page; rewritten Safety page; on-chain copy re-uploaded; demo video published.
- **1–7 December:** roadmap page; link-preview card; the pages moved into a bottom bar on phones; **Check this trade**, which opens the chip's working for any real trade and re-runs it against the live processor; the agent skill made installable from this repo.
- **7 December:** Latch in Telegram: the [@okblatchbot](https://t.me/okblatchbot) bot runs on the hosted agent (webhook, commands, trade messages), and the site works as a Telegram Mini App: launch handshake, page links from the bot, outside links opened through Telegram, and the OKX Wallet hand-off set to return to Telegram (`redirect: tg://resolve`). Tests: `keeper-worker/test/telegram.mjs`, `web/tma.test.mjs`.

## Development

```bash
npm run build
node scripts/check-mainnet.mjs
cd keeper-worker && npm test
node audit/v2/vault.test.mjs
node audit/deposit.test.mjs
```
