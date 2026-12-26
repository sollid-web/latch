# BTC, ETH, SOL and OKB against USDG / USDC: verified facts and the fork test plan

Read on X Layer mainnet (chain 196) on 26 December 2026, blocks 79,495,793 to 79,496,438. Status: addresses and token behaviour
verified; rehearsals passed for all five new pairs and for today's live OKB/USDT0 setup (see "Rehearsal results"); agent, website and
deployment script written and tested. **Not deployed.** Settings and deployment steps: [PAIRS.md](PAIRS.md).

## Tokens

Every address matches its issuer's own page: Circle for USDC, Paxos's `usdg-contract` repository for USDG, OKX's X-RWA page for
xBTC, xETH and xSOL. WOKB is the token Latch already uses and is the Uniswap router's own `WETH9`.

| Token | Address | Decimals | Upgradeable | Freeze an address | Pause everything |
|---|---|---|---|---|---|
| xBTC | `0xb7C00000bcDEeF966b20B3D884B98E64d2b06b4f` | 8 | yes | yes, `denyList` | yes |
| xETH | `0xE7B000003A45145decf8a28FC755aD5eC5EA025A` | 18 | yes | yes, `denyList` | yes |
| xSOL | `0x505000008DE8748DBd4422ff4687a4FC9bEba15b` | 9 | yes | yes, `denyList` | yes |
| WOKB | `0xe538905cf8410324e03A5A23C1c177a474D59b2b` | 18 | no proxy found | no | no |
| USDG | `0x4ae46a509F6b1D9056937BA4500cb143933D2dc8` | 6 | yes | yes, `isFrozen`; can also **wipe** a frozen balance | yes |
| USDC | `0xB6CEceAB302E2E4948951eE7843FC24E92933061` | 6 | yes | yes, `isBlacklisted` | yes |

Tested with the real contracts on a fork (`audit/multi/token-probe.mjs`, block 79,496,438), the same for all six:
transfers exact to the unit (7/7, no fee, no rounding), and no balance change over a simulated year. A freeze is refused for a frozen sender,
recipient or spender; a pause refuses every transfer. The router, the Latch treasury and the pools are not frozen today.

Limits of this evidence:
- The xBTC, xETH, xSOL and USDG source is not verified on Sourcify. Their functions were read from bytecode.
- **USDG's live code (`0x50607322caa9ce5c27b8cc403c476838caaa9202`) is not the implementation Paxos's README links
  (`0xa96f210674b11da59e6d1c354a2e1445d39673e1`).** It was upgraded. The live code contains `SharesOverflow` / `RateOverflow` errors and a
  `globalTransferSettings()` whose rate-like fields are all 0 today. What those fields do is **not established**; Paxos should be asked.
- USDC's `owner` is an ordinary account (no contract code). xBTC, xETH and xSOL share one upgrade owner, the contract
  `0x9Fe97748C1F357350492214C7eCDd5cB7452f00A`.

## Pools

Uniswap V3 factory `0x4B2ab38DBF28D31D467aA8993f6c2585981D6804`, SwapRouter02 `0x4f0c28f5926afda16bf2506d5d9e57ea190f9bca` (both match
Uniswap's X Layer page). All fee levels were asked for; these are the only usable pools. All are 0.05%, and the stablecoin is `token0` in each.

| Pair | Pool | Holds | Trade that moves the price 1% (buy / sell) | Price | OKX price | History slots |
|---|---|---|---|---|---|---|
| xBTC/USDG | `0x520F8c07A529FFb5230e76bCb8EA553D664e5b76` | 23.12 xBTC + 605,089 USDG | $10,400 / $10,300 | 49,009 | 48,969 | 1,801 |
| xETH/USDG | `0x6E18CEbFb9C5BBcf127b97a6daB026E941FfF6D5` | 488.85 xETH + 1,278,306 USDG | $17,200 / $16,900 | 1,560.8 | 1,559.9 | 1,801 |
| xSOL/USDG | `0x1284d2df2bF7DaC317D219d055Bd16F8259E06Df` | 11,209 xSOL + 1,110,034 USDG | $6,800 / $6,700 | 59.90 | 59.90 | 3,601 |
| OKB/USDG | `0x5d7E3Ad08B0C52e460787677B0632Cd024Df437C` | 8,067 WOKB + 405,819 USDG | $6,800 / $6,700 | 81.31 | 81.24 | 1,801 |
| OKB/USDC | `0x9f73888Fb725A3409548BC8d2e42365AC063E148` | 8,134 WOKB + 402,885 USDC | $9,800 / $11,100 | 81.34 | 81.24 | 2,000 |

- **There is no xBTC/USDC, xETH/USDC or xSOL/USDC pool on Uniswap V3.** Those three can only be USDG.
- **Pool size overstates depth.** Most of the money sits far from the current price. For comparison, today's live OKB/USDT0 pool moves 1% on
  roughly $770 (estimated from its active liquidity only), so these are about 9 to 22 times deeper.
- History slots cover 30 minutes even if a new one were written every second (1,801 or more).

## What the code did with this before the pairs were added

- `LatchVault` and `LatchFactory2` read decimals and token order themselves, so each pair is a new deployment, not new contract code.
- `LatchDeposit` accepts any v2 vault's own input token, but only for the two factories fixed at deployment. USDG and USDC need new
  deployments of it (`classicFactory` = zero), again with no new contract code.
- The USDT0/OKB agent checks **one** pool price against **OKB** exchange prices for all vaults, and assumes 6 and 18 decimals, so it must not be
  given a factory for another pair. The new pairs have their own agent (`keeper-worker/src/pairs.js`).

## Risks to accept or refuse before going further

1. **Issuer freeze on a vault:** funds in it are stuck, and Latch cannot help. USDG frozen balances can also be wiped.
2. **Issuer freeze on the Latch treasury:** the fee transfer would revert, stopping every trade in vaults paying fees in that token. Withdrawals do not touch the treasury.
3. **Pause:** trades and withdrawals of that token both stop until the issuer unpauses.
4. **Upgrade:** a future fee or rounding should make `tick()` revert (`SwapAccounting` / `SwapShort`) rather than lose money. Test T10 checks it.

USDT0, live in Latch today, is also upgradeable and has `addToBlockedList` and `destroyBlockedFunds`. This is a class of risk existing owners already carry, not a new one.

## Fork test plan

One fork per pair, at a recorded block, with the real tokens, pool, router, processor and circuit #2, and freshly deployed `LatchFactory2` and
`LatchDeposit`. On the copy, test dollars are lent by a stablecoin pool that is not under test, and BTC, ETH and SOL are bought in the real pool. Every test runs for all five pairs. Any failure stops that pair.

| # | Test | Passes when |
|---|---|---|
| T1 | Create Buy and Take Profit vaults | Pinned tokens, pool, decimals and limits read back exactly |
| T2 | Fund through `LatchDeposit` and by direct transfer | Exact balances; wrong token, wrong vault and zero refused |
| T3 | Buy | Tokens reach only `savings`; fee reaches the treasury; price within 1% + pool fee of the average |
| T4 | Take Profit | Same, selling; refused below the floor |
| T5 | Circuit sizing | 0x, 1x, 2x and 3x, across all four strategies, match `spec()` for the vault's real inputs |
| T6 | Limits | Per-trade, daily (including the UTC reset), spacing, ceiling and floor each refuse |
| T7 | Price-jump guard | A real large swap moves spot more than 100 ticks from the average: refused; trades again once it settles |
| T8 | Agent constraints | Agent cannot withdraw, change limits, agent, savings or owner; stranger and revoked agent refused |
| T9 | Withdraw | Owner empties both tokens, also while the vault is paused |
| T10 | Hostile token changes | Token code replaced on the fork by one that takes a fee, and one that rounds: `tick()` reverts with nothing lost, or trades with the owner receiving at least the vault's minimum; owner can still withdraw |
| T11 | Freeze and pause | Vault, savings, treasury and pool each frozen, then the token paused: trades revert cleanly, and which withdrawals still work is recorded |
| T12 | Zero liquidity and missing history | Refused, with no funds moved |
| T13 | Size against depth | Trades of $100, $1,000, $5,000 and $20,000: real fill recorded; oversized ones refused by the slippage limit |
| T14 | Existing path unchanged | Existing v2, swap and deposit suites pass; live USDT0 factory, vaults and helper behave the same on the fork |
| T15 | The shipped agent (`keeper-worker/src/pairs.js`), new pairs only | Buys and sells on the real pool with both outputs in `savings`; sends nothing when exchange prices are 5% away |

## Rehearsal results

`audit/multi/fork.test.mjs`, X Layer block 79,512,942, 26 December 2026. Repeat it with `BLOCK=79512942 ./scripts/fork-tests.sh`
(needs Node and Foundry; no wallet or keys).

| Pair | T1 to T13, T15 | $1,000 trade | $5,000 trade | $20,000 trade | Most gas |
|---|---|---|---|---|---|
| BTC/USDG | 122 passed, 0 failed | 0.09% to 0.11% | 0.28% to 0.30% | 0.99% to 1.00% | 839,260 |
| ETH/USDG | 122 passed, 0 failed | 0.07% to 0.08% | 0.19% to 0.20% | 0.62% to 0.63% | 773,136 |
| SOL/USDG | 122 passed, 0 failed | 0.12% | 0.41% | refused by the slippage limit | 730,419 |
| OKB/USDG | 116 passed, 0 failed | 0.12% to 0.13% | 0.42% | refused by the slippage limit | 708,069 |
| OKB/USDC | 116 passed, 0 failed | 0.09% to 0.10% | 0.28% to 0.30% | buy refused, sell 0.95% | 886,414 |
| OKB/USDT0, the live factory and deposit helper | 111 passed, 0 failed | 0.68% to 0.70% | refused by the slippage limit | refused by the slippage limit | 745,463 |

The new pairs ran with the exact settings in `deployments/pairs.json`. OKB pairs have fewer checks because WOKB has no freeze or pause to test.

Trade costs are measured against the 30-minute average and include the pool's 0.05% fee, not Latch's fee.

T14, existing suites on unchanged contracts: vault 53, swap 76, maths 6 and deposit helper 11 checks, all passed.
(`audit/swap/factory.review.test.mjs` does not run on current contracts, as its own header says.)

What the rehearsals showed beyond pass or fail:
- **A frozen treasury stops trading on the new pairs, but not on USDT0.** USDG, USDC, xBTC, xETH and xSOL refuse transfers to a frozen address;
  USDT0 blocks only a frozen sender (`TetherToken.sol`). The first OKB/USDT0 run failed 3 checks because the test assumed otherwise. The test
  now asks the real token which rule applies. Owners can withdraw in either case.
- **A frozen vault's money really is stuck**, and a paused token cannot be withdrawn until it is unpaused.
- **A small new fee on the token being bought would not stop trading.** If an issuer added 0.1%, trades would continue inside the owner's
  1% slippage limit and the owner would receive slightly less. A 5% fee, or any fee on the token the vault pays with, stops trades.
- **BTC trades near $20,000 sit at the edge of the 1% slippage limit**, and SOL cannot fill that size. The site should suggest smaller trades.

What they do not show: a rehearsal cannot predict what an issuer will do.
