# Latch for BTC, ETH and SOL: progress

This branch (`multi-asset`) adds more assets to Latch, starting with BTC, ETH and SOL against USDT0. `main` stays exactly as
submitted to X Layer TapeOut Accelerate; work here is merged only after it is tested and rehearsed on a copy of mainnet.

The tokens are OKX's own wrapped versions on X Layer, listed at https://www.okx.com/en-us/x-rwa:
xBTC `0xb7c00000bcdeef966b20b3d884b98e64d2b06b4f`, xETH `0xe7b000003a45145decf8a28fc755ad5ec5ea025a`,
xSOL `0x505000008de8748dbd4422ff4687a4fc9beba15b`. BNB is not on X Layer as far as we can find, so it is not on the list.

## Why this is not a rebuild

Every vault factory is deployed with its token pair and pool as settings (`baseToken`, `quoteToken`, `pool` in
`LatchFactory2`'s constructor). The vault reads each token's decimals from the token itself and handles either token
order in the pool. The chip only sees "how far has the price moved, how jumpy is the market, what's the strategy, do the
7 safety facts hold", never which asset it is. So a new asset is a new factory, not new contract code.

## Steps

| # | Step | Status |
|---|---|---|
| 1 | Prove today's contracts work unchanged for other assets | **Done, 30 Nov.** `audit/multi/assets.test.mjs`: 80 checks on Uniswap's real V3 code, for an 8-decimal BTC, 18-decimal ETH, 9-decimal SOL and OKB as the control, each in both pool token orders. It reads the right price, a Smart buy 23% under the reference gets 3×, Take Profit sells above the floor, fees go to the treasury in the right token, volume counts in USDT0 for the fee ladder, and the ceiling and floor still refuse. |
| 2 | Check the real X Layer pools: decimals, liquidity, 30-minute history | **Script ready, 30 Nov:** `node scripts/check-asset-pools.mjs` (read-only). Results go here when it is run. |
| 3 | Rehearse a BTC factory on a copy of mainnet (create, fund, buy, take profit, withdraw) | To do |
| 4 | Agent: check every factory, not only OKB's | To do |
| 5 | Command line: `--asset btc / eth / sol / okb` on every command | To do |
| 6 | Website: an asset picker on Create, Try it and Demo; vault cards and Activity per asset | To do |
| 7 | Deploy the factories on mainnet (after the rehearsal, with the builder's approval for each), then merge into `main` | To do |

## How to check this yourself

```
git checkout multi-asset
cd audit/swap && npm i && cd ../..
node audit/multi/assets.test.mjs          # needs anvil (Foundry)
node scripts/check-asset-pools.mjs        # reads X Layer mainnet, sends nothing
```
