# Latch: X Layer / TapeOut submission

## Project

| Field | Answer |
|---|---|
| Project name | Latch |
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

- A wallet-free demo for the first product experience.
- Browser-wallet, WalletConnect QR, and OKX Wallet connections.
- The hosted trade and vault activity at `agent.okblatch.xyz`.
- Public trade links that show the transaction and Circuit #2 inputs.
- The `latch-xlayer` CLI and `latch-plugin` skill for AI-agent builders.
- The OKX Wallet and X Layer ecosystem surfaces identified in the project README.

## Revenue

The active vault applies a 1% trade fee that decreases to 0.75%, 0.5%, and 0.25% as vault volume reaches 1,000, 5,000, and 20,000 USDT0. The fee is enforced in the contract.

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

## Development

```bash
npm run build
node scripts/check-mainnet.mjs
cd keeper-worker && npm test
node audit/v2/vault.test.mjs
node audit/deposit.test.mjs
```
