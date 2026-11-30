# Latch's hosted agent (Cloudflare cron Worker)

Runs Latch's agent 24/7 on Cloudflare, every minute, at https://agent.okblatch.xyz. No server, and it keeps
running when your computer is off. It can only call `tick()`: the vault and TapeOut circuit #2 decide whether a
trade happens and how big, and the agent can never withdraw, raise a limit or send money anywhere but the owner's wallet.

Each run:
- lists the vaults of the current factory (`FACTORY2_ADDRESS` in `wrangler.jsonc`), at most `MAX_CHECKS_PER_RUN` per run, taking turns fairly
- reads the OKB price from several exchanges (OKX, CoinGecko, Gate, KuCoin, MEXC, LBank, XT) and skips the run if they disagree with each other or with the Uniswap pool's 30-minute average
- asks each vault `preview()` what the chip would say, and gives a plain reason when a vault waits (for example "add funds")
- simulates, then sends `tick()` only when the vault says yes
- RPC batches are capped at 8 calls, because X Layer's public RPC refuses batches over 10

A second cron (every 2 minutes) records every Latch trade for the full history at `/trades`, pacing itself under the public RPC's rate limit.

## Deploy (from this folder)

```
npm install
grep KEEPER_PRIVATE_KEY ../keeper/.env | cut -d= -f2 | npx wrangler secret put KEEPER_PRIVATE_KEY
npx wrangler deploy
```

## Check it

- https://agent.okblatch.xyz/ : a read-only report (prices, market check, every vault and why it waits). It never sends a transaction.
- https://agent.okblatch.xyz/trades : every recorded trade, with its transaction hash.
- `npx wrangler tail` : live log of every cron run.

## Test locally (no real money)

`npm test` (or `node test/local.mjs`) deploys the real contracts to a throwaway anvil chain, puts a stand-in for X Layer's
RPC limits in front of it, and runs 46 checks: trades and refusals, fair turns, plain reasons, the trade recorder and its
pacing. Needs `anvil` (Foundry) on PATH.
