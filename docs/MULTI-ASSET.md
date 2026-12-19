# Latch for BTC, ETH and SOL: progress

This branch (`multi-asset`) adds more assets to Latch, starting with BTC, ETH and SOL against USDT0. `main` stays exactly as
submitted to X Layer TapeOut Accelerate; work here is merged only after it is tested and rehearsed on a copy of mainnet.

The tokens are OKX's own wrapped versions on X Layer, listed at https://www.okx.com/en-us/x-rwa:
xBTC `0xb7c00000bcdeef966b20b3d884b98e64d2b06b4f`, xETH `0xe7b000003a45145decf8a28fc755ad5ec5ea025a`,
xSOL `0x505000008de8748dbd4422ff4687a4fc9beba15b`. BNB is not on X Layer as far as we can find, so it is not on the list.

All of that lives in one file, `deployments/assets.json`, read by `scripts/assets.mjs`. Nothing else hardcodes an
asset: the command line carries a generated copy of it (`node scripts/sync-cli-assets.mjs`, because the command line
ships as a single file) and a test fails if the two ever drift.

## Why this is not a rebuild

Every vault factory is deployed with its token pair and pool as settings (`baseToken`, `quoteToken`, `pool` in
`LatchFactory2`'s constructor). The vault reads each token's decimals from the token itself and handles either token
order in the pool. The chip only sees "how far has the price moved, how jumpy is the market, what's the strategy, do the
7 safety facts hold", never which asset it is. So a new asset is a new factory, not new contract code.

## Steps

| # | Step | Status |
|---|---|---|
| 1 | Prove today's contracts work unchanged for other assets | **Done, 30 Nov.** `audit/multi/assets.test.mjs`: 80 checks on Uniswap's real V3 code, for an 8-decimal BTC, 18-decimal ETH, 9-decimal SOL and OKB as the control, each in both pool token orders. It reads the right price, a Smart buy 23% under the reference gets 3×, Take Profit sells above the floor, fees go to the treasury in the right token, volume counts in USDT0 for the fee ladder, and the ceiling and floor still refuse. |
| 2 | Check the real X Layer pools: decimals, liquidity, 30-minute history | **Done, 30 Nov: the tokens are fine, the USDT0 pools are not ready yet** (results below). |
| 3 | Find a deep enough route for each asset: other stablecoin pools (USDT, USDC, USDG) and OKX DEX's aggregator | To do: this is now the first job |
| 3b | Rehearse a BTC factory on a copy of mainnet (create, fund, buy, take profit, withdraw) | To do |
| 4 | Agent: check every factory, not only OKB's | To do |
| 5 | Command line: `--asset btc / eth / sol / okb` on every command | **Done, 19 Dec.** Every command takes `--asset`, and `latch assets` lists what trades today and what each of the rest is waiting for, in the registry's own words. An asset with no factory is refused with that sentence as ordinary JSON, not a crash. `agent/asset.test.mjs`: 16 checks against a stub chain, including that the same pool tick prices an 8-decimal token 10^10 away from an 18-decimal one — the bug a plain `--asset btc` would otherwise have shipped. |
| 6 | Website: an asset picker on Create, Try it and Demo; vault cards and Activity per asset | To do |
| 7 | Deploy the factories on mainnet (after the rehearsal, with the builder's approval for each), then merge into `main` | To do |

## Step 2 results: the real X Layer pools (30 Nov 2026)

Read on mainnet with `scripts/check-asset-pools.mjs`, on the same Uniswap V3 deployment as Latch's OKB pool
(`0x4B2a…6804`). The token decimals match what step 1 tested: xBTC 8, xETH 18, xSOL 9.

| Asset | Best USDT0 pool | Size | Price in that pool | Price history kept | Ready for a vault? |
|---|---|---|---|---|---|
| OKB (today) | `0xe3BE…5082`, 0.05% | ≈ 147,000 USDT0 | 85.85, in line with exchanges | 2,048 slots | Yes, in use |
| xBTC | `0x5fcF…4D73`, 0.05% | ≈ 5,600 USDT0 | **58,148**, about 20% under exchange prices | 1 slot | No: too thin and mispriced |
| xETH | `0x77ef…7dcC`, 0.05% | ≈ 4,500 USDT0 held, but **no active liquidity** | reads 0 | 1 slot | No: nothing tradable |
| xSOL | `0x4651…9c7d`, 0.05% | ≈ 7,100 USDT0 | 71.70 | 1 slot | Not yet: thin, no history |

What this means:

- **Latch's agent is built to refuse a pool like this.** For OKB it compares the pool's average price with several
  exchanges before every trade and skips the run if they disagree. Step 4 extends that check to each new asset, and a
  BTC pool 20% under the market would then be refused every time. That check is what stops a thin or mispriced pool
  from hurting a vault owner.
- **The OKB pool is about 20 to 30 times deeper** than any of the new USDT0 pools. One small trade could move the
  BTC, ETH or SOL pools noticeably.
- **Price history is cheap to fix:** anyone can pay a little gas to make a pool keep more history
  (`increaseObservationCardinalityNext`), and the vault's 30-minute average needs it. Liquidity and a fair price are
  not something Latch can fix on its own.

So the next step is not deploying BTC, ETH and SOL factories against these pools. It is finding where each asset
actually trades deeply on X Layer: pools against other stablecoins, other DEXes, or OKX DEX's aggregator, which routes
across all of them. That routing is also what larger OKB trades need, so it moves both goals forward.

## How to check this yourself

```
git checkout multi-asset
cd audit/swap && npm i && cd ../..
node audit/multi/assets.test.mjs          # needs anvil (Foundry)
node scripts/check-asset-pools.mjs        # reads X Layer mainnet, sends nothing
node scripts/assets.test.mjs              # the registry, and that the command line's copy of it matches
cd agent && npm i && node asset.test.mjs  # --asset, on a stub chain; no network, no anvil
```

No anvil? `npm i @foundry-rs/anvil` publishes the same binary, and
`node_modules/@foundry-rs/anvil-linux-amd64/bin` on `PATH` is enough to run every suite above.
