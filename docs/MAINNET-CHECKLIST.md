# Latch X Layer mainnet checklist

Use this checklist for the current Latch system on X Layer chain 196.

## Read-only checks

```bash
cd ~/latch
node scripts/check-mainnet.mjs
node scripts/verify-circuit2.mjs https://rpc.xlayer.tech 0x3728a5dfE596F6bF7309cA911e61ecaC9b0b6813 2
```

Verify:

- the live app loads at https://okblatch.xyz
- the hosted agent loads at https://agent.okblatch.xyz
- trade history loads at https://agent.okblatch.xyz/trades
- the DeWEB copy loads at https://2-2-435.tapekit.org/
- the processor is `0x3728a5dfE596F6bF7309cA911e61ecaC9b0b6813`
- the active factory is `0x6950d27b335c88995F125B9f5Fe6F9e0b11B74d9`
- the vault template is `0xCf6b3C283D452AE4eFE6e01A378a5f7e0E8E10D1`
- the deposit helper is `0xfCa40B1336959B68047330e471424f9b1b90e646`
- Circuit #2 has 16 inputs, 3 outputs, and 101 NAND gates

## Frontend

- Home, Demo, Try it, Create, My vaults, The chip, Activity, Agents, and Safety open correctly.
- Demo mode creates a vault and runs a preview without wallet access.
- The chip page connects to the live processor.
- Activity shows chain-backed vault and trade data.
- Wallet connection supports the configured browser wallet or WalletConnect flow.
- Funding uses `LatchDeposit`.
- Owner controls pause, resume, strategy, and withdraw operations.

## Vault operation

- Create a vault through `LatchFactory2`.
- Confirm the direction, strategy, limits, reference price, and savings wallet.
- Fund Buy or Take Profit vault input tokens.
- Confirm that `preview()` reports the circuit inputs and multiplier.
- Confirm that `tick()` executes only under the on-chain rules.
- Confirm that the output recipient is the owner's savings wallet.
- Confirm that pause and withdrawal behavior matches the vault state.

## Hosted agent

- Check the read-only agent report.
- Confirm that it reads the active factory.
- Confirm that eligible vaults are simulated before sending.
- Confirm that the trade recorder exposes transaction hashes.
- Confirm that RPC batches stay within the configured public-RPC limit.

## DeWEB

- Load https://2-2-435.tapekit.org/.
- Confirm the hosted and DeWEB copies show the same active contract configuration.
- Confirm the DeWEB copy contains no required off-chain page asset.

## Automated verification

```bash
npm run build
cd keeper-worker && npm test
node audit/v2/vault.test.mjs
node audit/deposit.test.mjs
node scripts/check-onchain.mjs
```
