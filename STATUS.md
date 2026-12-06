# Latch system status

Latch is a live X Layer (chain 196) vault system for OKB Buy and Take Profit strategies.

## Live interfaces

| Interface | URL |
|---|---|
| Application | https://okblatch.xyz |
| Demo | https://okblatch.xyz/#/demo |
| Hosted agent | https://agent.okblatch.xyz |
| Trade history | https://agent.okblatch.xyz/trades |
| DeWEB copy | https://2-2-435.tapekit.org/ |

## Active network configuration

| Component | Address |
|---|---|
| Chain | X Layer 196 |
| TapeOut processor | `0x3728a5dfE596F6bF7309cA911e61ecaC9b0b6813` |
| Circuit #2 | 101 NAND gates, 16 inputs, 3 outputs |
| LatchFactory2 | `0x6950d27b335c88995F125B9f5Fe6F9e0b11B74d9` |
| LatchVault template | `0xCf6b3C283D452AE4eFE6e01A378a5f7e0E8E10D1` |
| LatchDeposit | `0xfCa40B1336959B68047330e471424f9b1b90e646` |
| USDT0 | `0x779Ded0c9e1022225f8E0630b35a9b54bE713736` |
| WOKB | `0xe538905cf8410324e03A5A23C1c177a474D59b2b` |
| Uniswap V3 USDT0/WOKB pool | `0xe3BE6A0137f1b0602Fc1a4841686f43B340a5082` |
| DeWEB container | `0x4Cc91cCC7491Eb3eD12bDE9851C9396aD9efC97a` |

RPC endpoints:

- `https://rpc.xlayer.tech`
- `https://xlayerrpc.okx.com`

## Current modules

- `contracts/LatchFactory2.sol`: creates user vault clones and exposes keeper deny controls.
- `contracts/LatchVault.sol`: strategy, limits, chip evaluation, swaps, and withdrawals.
- `contracts/LatchDeposit.sol`: moves the caller's tokens into a matching vault.
- `contracts/UniMath.sol`: Uniswap tick, TWAP, and quote math.
- `circuits/circuit2.py` and `circuits/circuit2.json`: Circuit #2 implementation and export.
- `keeper-worker/`: scheduled keeper and trade recorder.
- `keeper/`: local keeper daemon and probes.
- `agent/latch.mjs`: `latch-xlayer` CLI.
- `plugin/latch-plugin/`: OKX Agentic Wallet skill.
- `web/`: hosted and DeWEB frontend.
- `deployments/`: runtime address and configuration manifests.

## Runtime behavior

The hosted keeper:

- checks current vault state
- reads exchange prices and the Uniswap 30-minute average
- calls vault previews
- simulates eligible trades
- sends `tick()` only when the vault allows the operation

The trade recorder:

- scans current trade events
- stores a read-only cache
- exposes records with transaction hashes at `https://agent.okblatch.xyz/trades`

## Verification entry points

```bash
npm run build
node scripts/check-mainnet.mjs
cd keeper-worker && npm test
node audit/v2/vault.test.mjs
node audit/deposit.test.mjs
node scripts/verify-circuit2.mjs https://rpc.xlayer.tech 0x3728a5dfE596F6bF7309cA911e61ecaC9b0b6813 2
```
