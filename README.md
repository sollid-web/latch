# Latch

Latch is a self-custody OKB trading vault on X Layer (chain 196). Owners choose a Buy or Take Profit strategy, set spending and price limits, and let the Latch keeper trigger trades. TapeOut Circuit #2 decides the trade multiplier, while Solidity enforces the vault's hard limits.

- Live app: https://okblatch.xyz
- Demo: https://okblatch.xyz/#/demo
- Hosted agent: https://agent.okblatch.xyz
- Trade history: https://agent.okblatch.xyz/trades
- DeWEB copy: https://2-2-435.tapekit.org/
- Demo video: https://youtu.be/9L8wffVMMys
- Repository: https://github.com/sollid-web/latch

## Project screenshots

| Live vault | Circuit inputs | Circuit result | AI agent | CLI |
|---|---|---|---|---|
| ![Latch vault](docs/img/vault.jpg) | ![Circuit inputs](docs/img/chip-controls.jpg) | ![Circuit result](docs/img/chip-answer.jpg) | ![Latch AI agent](docs/img/ai-agent.jpg) | ![Latch CLI](docs/img/command-line.jpg) |

## Project documentation

- [Hackathon submission](SUBMISSION.md)
- [Current system status](STATUS.md)
- [X Layer mainnet checklist](docs/MAINNET-CHECKLIST.md)
- [AI-agent CLI guide](agent/README.md)
- [Hosted keeper guide](keeper-worker/README.md)
- [OKX Agentic Wallet skill](plugin/latch-plugin/SKILL.md)
- [Vault tests](audit/v2/vault.test.mjs) and [deposit tests](audit/deposit.test.mjs)

## How it works

1. `LatchFactory2` creates an EIP-1167 clone of `LatchVault`.
2. A vault holds USDT0 for Buy strategies or WOKB for Take Profit strategies.
3. The vault reads the pinned Uniswap V3 pool and 30-minute TWAP.
4. The vault encodes 16 inputs for Circuit #2: safety facts, move depth, market volatility, strategy, and reserved bits.
5. TapeOut processor `eval(2, inputs)` returns allow plus a 0-3 multiplier.
6. Solidity rechecks keeper authorization, limits, spacing, price, fill, and recipient rules.
7. Uniswap executes the swap and sends output directly to the owner's savings wallet.

The agent can trigger trades only. The owner can withdraw, pause, change strategy or prices, and lower limits. Limits cannot be raised.

## Live contracts

| Component | Address |
|---|---|
| X Layer chain | 196 |
| TapeOut processor | `0x3728a5dfE596F6bF7309cA911e61ecaC9b0b6813` |
| Circuit #2 | 101 NAND gates, 16 inputs, 3 outputs |
| LatchFactory2 | `0x6950d27b335c88995F125B9f5Fe6F9e0b11B74d9` |
| LatchVault template | `0xCf6b3C283D452AE4eFE6e01A378a5f7e0E8E10D1` |
| LatchDeposit | `0xfCa40B1336959B68047330e471424f9b1b90e646` |
| USDT0 | `0x779Ded0c9e1022225f8E0630b35a9b54bE713736` |
| WOKB | `0xe538905cf8410324e03A5A23C1c177a474D59b2b` |
| Uniswap V3 USDT0/WOKB pool | `0xe3BE6A0137f1b0602Fc1a4841686f43B340a5082` |
| Uniswap V3 factory | `0x4B2ab38DBF28D31D467aA8993f6c2585981D6804` |
| SwapRouter02 | `0x4f0c28f5926afda16bf2506d5d9e57ea190f9bca` |

RPC endpoints:

- `https://rpc.xlayer.tech`
- `https://xlayerrpc.okx.com`

## Repository map

| Path | Purpose |
|---|---|
| `contracts/LatchFactory2.sol` | Vault factory and deny-only keeper guardian |
| `contracts/LatchVault.sol` | Buy and Take Profit vault implementation |
| `contracts/LatchDeposit.sol` | USDT0/WOKB deposit helper |
| `contracts/UniMath.sol` | Uniswap tick and TWAP math |
| `circuits/circuit2.py` | Circuit #2 NAND builder and exhaustive verifier |
| `circuits/circuit2.json` | Circuit #2 TAP-02 export |
| `keeper-worker/` | Cloudflare hosted keeper and trade recorder |
| `keeper/` | Local keeper implementation |
| `agent/latch.mjs` | AI-agent CLI that prepares wallet transactions |
| `plugin/latch-plugin/` | OKX Agentic Wallet skill |
| `web/` | Frontend source |
| `scripts/build-web.mjs` | Builds the hosted and on-chain copies |
| `audit/` | Contract and integration test suites |
| `deployments/` | Address and web configuration |

## TapeOut integration

Circuit #2 has 16 inputs and 3 outputs. It evaluates:

- 7 safety facts
- 3-bit favourable move depth
- 2-bit market volatility
- 2-bit strategy mode
- 2 reserved bits

The outputs decide allow and the `k` multiplier (`0`, `1`, `2`, or `3`). The circuit netlist is checked exhaustively for all 65,536 input values. `LatchVault` uses the returned multiplier for the trade size and also runs independent on-chain safety checks.

The DeWEB copy is stored in the circuit's ERC-6551 container and passed through TapeKit as `2.2.435.tape`.

## Modules

### Website

`web/app.js` and `web/index.html` provide demo, circuit, create, vault, activity, agent, and safety pages. `scripts/build-web.mjs` builds a single-file hosted copy into `public/` and a self-contained X Layer copy into `public-onchain/`.

### Hosted keeper

`keeper-worker/src/index.js` runs the minute-level keeper and two-minute trade recorder. It reads vault state, validates market sources against the Uniswap pool, previews each vault, simulates trades, and calls `tick()` only when the vault permits it.

### CLI and plugin

`agent/latch.mjs` is published as `latch-xlayer`. It reads live vault state and prepares `onchainos wallet contract-call` commands. It does not hold private keys. `plugin/latch-plugin/` packages the skill for OKX Agentic Wallet workflows.

## Development

```bash
npm run build
npm run deploy
cd keeper-worker && npm test
node audit/v2/vault.test.mjs
node audit/deposit.test.mjs
node scripts/verify-circuit2.mjs https://rpc.xlayer.tech 0x3728a5dfE596F6bF7309cA911e61ecaC9b0b6813 2
```
