# Trading pairs: OKB/USDC, OKB/USDG, BTC/USDG, ETH/USDG, SOL/USDG

How these pairs are built, their exact settings, and how the owner puts one on X Layer mainnet.
`deployments/pairs.json` is the single source: the deploy script, agent, website and tests all read it.
A pair is live once its `factory` and `depositor` are filled in there; until then the agent ignores it and the website does not show it.

USDT0/OKB is separate: its factory, vaults, deposit helper, agent (`latch-keeper`) and history are not touched by anything below.

## What each pair is made of

| Part | What it is |
|---|---|
| Factory | A new deployment of `contracts/LatchFactory2.sol`, unchanged. It creates that pair's vaults, copies of the unchanged `LatchVault` |
| Deposit helper | A new deployment of `contracts/LatchDeposit.sol`, unchanged, accepting only that factory's vaults |
| Agent | One Worker for all five pairs, `latch-pairs-keeper` (`keeper-worker/src/pairs.js`), with its own wallet |
| Website | A "What to trade" choice on Create; My vaults and Activity show every pair |

The contracts need no code change: they read each token's decimals and the pool's token order themselves.
TapeOut circuit #2 still sizes every trade, and the vault still enforces its own limits, price-jump guard and fixed output wallet.

## Factory settings

The same for every pair, and equal to today's live factory (`npm run check:pairs` compares them on chain):

| Setting | Value |
|---|---|
| `processor` | `0x3728a5dfE596F6bF7309cA911e61ecaC9b0b6813` |
| `circuitId` | 2 |
| `router` | `0x4f0C28f5926AFDA16bf2506D5D9e57Ea190f9bcA` (Uniswap SwapRouter02) |
| `treasury` | `0xb4bDEAc86CBdd0C148BB98504e1c35d8451A23a4` |
| `hostedKeeper` | the pairs agent's wallet, taken from `PAIRS_KEEPER_PRIVATE_KEY` |
| `twapWindow` | 1800 (30 minutes) |
| `slippageBps` | 100 (1%) |
| `minBuy` | 1000000 (1 USDC or USDG) |

Different for each pair. Every pool is Uniswap V3 at 0.05%:

| Pair | `pool` | `quoteToken` | `baseToken` (decimals) | `minSell` |
|---|---|---|---|---|
| OKB/USDC | `0x9f73888Fb725A3409548BC8d2e42365AC063E148` | USDC `0xB6CEceAB302E2E4948951eE7843FC24E92933061` | WOKB `0xe538905cf8410324e03A5A23C1c177a474D59b2b` (18) | 10000000000000000 (0.01) |
| OKB/USDG | `0x5d7E3Ad08B0C52e460787677B0632Cd024Df437C` | USDG `0x4ae46a509F6b1D9056937BA4500cb143933D2dc8` | WOKB `0xe538905cf8410324e03A5A23C1c177a474D59b2b` (18) | 10000000000000000 (0.01) |
| BTC/USDG | `0x520F8c07A529FFb5230e76bCb8EA553D664e5b76` | USDG `0x4ae46a509F6b1D9056937BA4500cb143933D2dc8` | xBTC `0xb7C00000bcDEeF966b20B3D884B98E64d2b06b4f` (8) | 2000 (0.00002) |
| ETH/USDG | `0x6E18CEbFb9C5BBcf127b97a6daB026E941FfF6D5` | USDG `0x4ae46a509F6b1D9056937BA4500cb143933D2dc8` | xETH `0xE7B000003A45145decf8a28FC755aD5eC5EA025A` (18) | 700000000000000 (0.0007) |
| SOL/USDG | `0x1284d2df2bF7DaC317D219d055Bd16F8259E06Df` | USDG `0x4ae46a509F6b1D9056937BA4500cb143933D2dc8` | xSOL `0x505000008DE8748DBd4422ff4687a4FC9bEba15b` (9) | 20000000 (0.02) |

`LatchFactory2` takes one argument, these values in this order:
`(processor, circuitId, router, pool, quoteToken, baseToken, treasury, hostedKeeper, twapWindow, slippageBps, minBuy, minSell)`.

`LatchDeposit` takes three: `classicFactory` = `0x0000000000000000000000000000000000000000`, `factory2` = the new factory,
`classicToken` = `0x0000000000000000000000000000000000000000` (the pairs have no classic vaults).

Compiler: Solidity 0.8.24, optimizer 200 runs, EVM `cancun`. The wallet that deploys a factory becomes its admin, as with today's factory.

## The agent

- It runs every minute. Four minutes in five it checks up to 10 vaults, taking turns across all pairs, and sends at most 3 trades. The only call it ever sends is `tick()`.
- Before using a factory it confirms on chain that the factory's pool and tokens are the listed ones.
- It holds a pair unless at least two exchanges answer, agree with each other, and are within 2% of the pool's 30-minute average.
  OKB uses the USDT0/OKB agent's seven sources. BTC, ETH and SOL use XT, Kraken, Coinbase, CoinGecko and Gate.
- A held pair does not stop the others. The vault's own checks apply on top, whatever the agent does.
- It has its own wallet, because two agents sending from one wallet block each other's transactions.
- Every fifth minute it records these pairs' trades at `/trades` instead, under its own `pairs:` keys in the existing storage.
- Settings: `keeper-worker/wrangler.pairs.jsonc`. Address: https://pairs-agent.okblatch.xyz

This agent uses one Cloudflare schedule and `latch-keeper` two. The free plan allows 5 per account, counting every other project in it. 
## Telegram, command-line tool and on-chain page

All three read the same `deployments/pairs.json` and cover a pair once it is live.

| Part | What it does for these pairs | Updated by |
|---|---|---|
| Telegram Mini App | It is the website, so it shows the same pairs | Step 5 |
| Telegram bot (`keeper-worker/src/telegram.js`, in the `latch-keeper` Worker) | `/vaults`, `/watch`, `/trades` and trade alerts cover every live pair; `/market` adds BTC, ETH and SOL. It reads the history the pairs agent records, and trades nothing | Step 7 |
| `latch` tool (`agent/latch.mjs`, npm `latch-xlayer`) | `latch pairs` lists them; `market`, `try` and `create` take `--pair okb-usdc`; commands with `--vault` find the pair themselves. Without `--pair` it is USDT0/OKB | Step 8 |
| On-chain page (https://2-2-435.tapekit.org/) | The website's on-chain copy | Step 9 |

## Put a pair on mainnet (owner)

Needs Node, Foundry (https://getfoundry.sh) and `npm install` in the repository root and in `keeper-worker`.
Do one pair at a time, in this order: `okb-usdc`, `okb-usdg`, `btc-usdg`, `eth-usdg`, `sol-usdg`.

**1. Once: make the pairs agent's wallet.** Run `cast wallet new`. Put its key in `keeper/.env` (never committed), next to `OWNER_PRIVATE_KEY`:

```
PAIRS_KEEPER_PRIVATE_KEY=0x…
```

Send its address a little OKB for gas, for example 0.05 OKB. It must be a new wallet, not the owner's or the current agent's.
Only the first pair needs the key here. Later pairs take the wallet's address from `deployments/pairs.json`.

**2. Rehearse.** Free, on a local copy of mainnet:

```
REHEARSE_ONLY=1 ./scripts/golive-pair.sh okb-usdc
```

It must end with `REHEARSAL OK`.

**3. Deploy.** The script rehearses again, then asks for `YES` before each of the two transactions:

```
./scripts/golive-pair.sh okb-usdc
```

It checks every setting on chain, saves both addresses in `deployments/pairs.json` and publishes the source. Commit that file.
If it stops after the factory, run it again with `NEW_FACTORY=0x…` in front, as it prints, so a second factory is not deployed.

**4. Deploy the agent.** Repeat the first command after every new pair, because the list is built into the agent:

```
cd keeper-worker
npx wrangler deploy -c wrangler.pairs.jsonc
npx wrangler secret put PAIRS_KEEPER_PRIVATE_KEY -c wrangler.pairs.jsonc     # first time only; paste the key when asked
cd ..
```

**5. Deploy the website.**

```
npm run build && npm run deploy
```

**6. Check everything.** Read-only:

```
npm run check:pairs
```

It must end with `ALL OK`. Then create a small vault on the site, add a few dollars, and see its first trade in Activity.

**7. Update the Telegram bot.** This deploys the `latch-keeper` Worker, which also runs the USDT0/OKB agent; its trading code and settings do not change:

```
npm --prefix keeper-worker run deploy
```

Then open https://agent.okblatch.xyz/tg/setup once. It must show `"ok":true`.

**8. Update the command-line tool.** Raise `version` in `agent/package.json` (for example 0.2.0 to 0.2.1), then:

```
cd agent && npm publish && cd ..
```

**9. Update the on-chain page.** The whole page is stored on X Layer again: 32 transactions from the owner wallet, about 0.004 OKB at a gas price of 0.02 gwei.
The first command only shows the cost; the second publishes, and picks up where it stopped if it is interrupted. The page may not load until it finishes:

```
ONCHAIN=1 npm run build && node scripts/publish-deweb.mjs
SEND=1 node scripts/publish-deweb.mjs
```

Commit `deployments/web-config.json` afterwards.

**To take a pair off the website and stop its agent:** set its `factory` and `depositor` back to `null` in `deployments/pairs.json`, then repeat
steps 4 and 5. Existing vaults stay on chain and their owners can still withdraw from the contract directly. To stop only the agent, the factory's
admin can revoke its wallet with `setRevoked(<agent address>, true)`, as for USDT0/OKB.

## Tests

| Command | What it covers |
|---|---|
| `npm --prefix keeper-worker run test:pairs` | The agent, with all five pairs on a local chain: prices, trades with exact balances, holds, limits, the price-jump guard, what its key cannot do, request budget, history |
| `npm --prefix keeper-worker run test:pairs:tools` | The `latch` tool and the Telegram bot with all five pairs: every command signed on a local chain, balances, trade alerts sent once |
| `npm run test:web:pairs` | The website in a real browser: create, fund, manage and check trades for each pair, USDT0/OKB on the same site, phone layout |
| `BLOCK=79512942 ./scripts/fork-tests.sh` | Real tokens, pools, router and circuit on a copy of mainnet, with the settings above and the shipped agent |
| `npm --prefix keeper-worker run typecheck` | Types of the agent code |

All use fixed prices or a fixed block and exit non-zero on any failure, so they can run in CI. They need `anvil` on PATH, the website test
needs Playwright, and the mainnet-copy test needs X Layer's public RPC. Results: `docs/MULTI-ASSET-VERIFICATION.md`.
