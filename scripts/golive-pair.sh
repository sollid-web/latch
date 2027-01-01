#!/usr/bin/env bash
# Deploy one pair from deployments/pairs.json on X Layer MAINNET: its LatchFactory2 and its LatchDeposit helper.
# Same contracts as today's USDT0/OKB vaults; only the pool, tokens, minimum trade and agent wallet differ.
#
#   ./scripts/golive-pair.sh okb-usdc        (then okb-usdg, btc-usdg, eth-usdg, sol-usdg)
#
# Needs in keeper/.env (never committed): OWNER_PRIVATE_KEY, and for the first pair PAIRS_KEEPER_PRIVATE_KEY, a new wallet
# used only by the pairs' agent. Later pairs take that wallet's address from deployments/pairs.json, without its key.
# It must differ from the owner and from the USDT0/OKB agent (KEEPER_PRIVATE_KEY).
#
# 1. Checks the pair's tokens, pool and settings against mainnet and today's live factory.
# 2. Rehearsal on a local copy of mainnet (free): deploys both, checks every setting, then creates a vault, adds money
#    through the helper, lets the agent trade, and withdraws.
# 3. Type YES: deploys the factory. Type YES: deploys the helper. Each is checked on chain.
# 4. Saves both addresses in deployments/pairs.json and publishes the source (Sourcify + OKLink).
# REHEARSE_ONLY=1 stops after step 2. Resume after a stop: NEW_FACTORY=0x… skips the factory deployment.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.foundry/bin:$PATH"
if [ -f keeper/.env ]; then set -a; . ./keeper/.env; set +a; fi
ID="${1:-}"; PAIRS="deployments/pairs.json"
RPC="${RPC:-https://rpc.xlayer.tech}"; FORK_PORT="${FORK_PORT:-8659}"; FORK="http://127.0.0.1:$FORK_PORT"
ZERO=0x0000000000000000000000000000000000000000
BUILD=(--optimize --optimizer-runs 200 --evm-version cancun)
step(){ printf '\n== %s\n' "$*"; }
fail(){ printf '\nSTOP: %s\n' "$*" >&2; exit 1; }
first(){ awk '{print $1}'; }
lc(){ printf '%s' "$1" | tr A-F a-f; }
yes_or_stop(){ printf '\n%s\nType YES to continue: ' "$1"; read -r ans; [ "$ans" = "YES" ] || fail "stopped by you; nothing more was sent"; }
[ -n "$ID" ] || fail "say which pair, for example: ./scripts/golive-pair.sh okb-usdc"
: "${OWNER_PRIVATE_KEY:?put OWNER_PRIVATE_KEY in keeper/.env}"
for tool in forge cast anvil node python3; do command -v "$tool" >/dev/null || fail "$tool is not installed (Foundry: https://getfoundry.sh)"; done
OWNER=$(cast wallet address --private-key "$OWNER_PRIVATE_KEY"); SAVED_AGENT=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("hostedKeeper") or "")' "$PAIRS")
if [ -n "${PAIRS_KEEPER_PRIVATE_KEY:-}" ]; then AGENT=$(cast wallet address --private-key "$PAIRS_KEEPER_PRIVATE_KEY"); AS_AGENT=(--private-key "$PAIRS_KEEPER_PRIVATE_KEY")
else AGENT="$SAVED_AGENT"; AS_AGENT=(--from "$AGENT" --unlocked); fi # --unlocked works only on the rehearsal's local copy
[ -n "$AGENT" ] || fail "put PAIRS_KEEPER_PRIVATE_KEY in keeper/.env: this is the first pair, so its agent wallet is not in $PAIRS yet"
[ "$(lc "$AGENT")" != "$(lc "$OWNER")" ] || fail "the pairs agent must not be the owner wallet"
if [ -n "${KEEPER_PRIVATE_KEY:-}" ]; then
  [ "$(lc "$AGENT")" != "$(lc "$(cast wallet address --private-key "$KEEPER_PRIVATE_KEY")")" ] || fail "the pairs agent must be a new wallet, not the USDT0/OKB agent: two agents on one wallet block each other's transactions"
fi

# pin <key>: a value for this pair, e.g. pin pool, pin quote.address; shared settings are read from the top level
pin(){ python3 - "$PAIRS" "$ID" "$1" <<'PY'
import json, sys
d = json.load(open(sys.argv[1])); p = next((x for x in d['pairs'] if x['id'] == sys.argv[2]), None)
if p is None: sys.exit('no pair ' + sys.argv[2])
v = {**{k: x for k, x in d.items() if k != 'pairs'}, **p}
for k in sys.argv[3].split('.'): v = v[k]
print('' if v is None else v)
PY
}
save(){ # save <from> <to> <factory> <helper>: the list with this pair's addresses filled in
  python3 - "$1" "$2" "$ID" "$3" "$4" "$AGENT" <<'PY'
import json, sys
src, dst, pid, factory, helper, agent = sys.argv[1:7]
d = json.load(open(src)); d['hostedKeeper'] = agent
p = next(x for x in d['pairs'] if x['id'] == pid); p['factory'] = factory; p['depositor'] = helper
open(dst, 'w').write(json.dumps(d, indent=2) + '\n')
PY
}
POOL=$(pin pool) || fail "no pair \"$ID\" in $PAIRS"
[ -z "$(pin factory)" ] || fail "$ID is already deployed (factory $(pin factory))"
[ -z "$SAVED_AGENT" ] || [ "$(lc "$SAVED_AGENT")" = "$(lc "$AGENT")" ] || fail "the other pairs use agent $SAVED_AGENT, but PAIRS_KEEPER_PRIVATE_KEY is $AGENT"
QUOTE=$(pin quote.address); BASE=$(pin base.address); QSYM=$(pin quote.symbol)
PINS="($(pin processor),$(pin circuitId),$(pin router),$POOL,$QUOTE,$BASE,$(pin treasury),$AGENT,$(pin twapWindow),$(pin slippageBps),$(pin minBuy),$(pin minSell))"

deploy(){ # deploy <rpc> <contract> <args...>  → prints the address
  local r="$1" c="$2" out; shift 2
  out=$(forge create "$c" "${BUILD[@]}" --rpc-url "$r" --chain 196 --private-key "$OWNER_PRIVATE_KEY" --broadcast --constructor-args "$@" 2>&1) || { echo "$out" >&2; return 1; }
  echo "$out" | grep -E "Transaction hash" >&2 || true
  echo "$out" | awk '/Deployed to/{print $3}'
}
TMP=$(mktemp -d); APID=""
cleanup(){ [ -z "$APID" ] || kill "$APID" 2>/dev/null || true; rm -rf "$TMP"; }
trap cleanup EXIT
check(){ save "$PAIRS" "$TMP/pairs.json" "$2" "$3"; PAIRS_CONFIG="$TMP/pairs.json" RPC_URL="$1" node scripts/check-pairs.mjs "$ID"; } # check <rpc> <factory> <helper>

step "1. Checking $ID against mainnet"
RPC_URL="$RPC" node scripts/check-pairs.mjs "$ID" || fail "the list does not match mainnet; nothing was sent"
echo "owner $OWNER · pairs agent $AGENT"
echo "factory settings: $PINS"

if [ -z "${NEW_FACTORY:-}" ]; then
  step "2. Rehearsal on a local copy of mainnet (free)"
  anvil --fork-url "$RPC" --port "$FORK_PORT" --chain-id 196 --silent & APID=$!
  for _ in $(seq 1 90); do cast chain-id --rpc-url "$FORK" >/dev/null 2>&1 && break; kill -0 "$APID" 2>/dev/null || fail "the local copy of mainnet stopped; check your internet and run again"; sleep 1; done
  cast chain-id --rpc-url "$FORK" >/dev/null 2>&1 || fail "the local copy of mainnet did not start within 90 s; run again"
  for a in "$OWNER" "$AGENT" "$POOL"; do cast rpc anvil_setBalance "$a" 0x56BC75E2D63100000 --rpc-url "$FORK" >/dev/null; done
  F=$(deploy "$FORK" contracts/LatchFactory2.sol:LatchFactory2 "$PINS") || fail "rehearsal: factory deployment failed"
  D=$(deploy "$FORK" contracts/LatchDeposit.sol:LatchDeposit "$ZERO" "$F" "$ZERO") || fail "rehearsal: helper deployment failed"
  check "$FORK" "$F" "$D" || fail "rehearsal: a setting is wrong"

  T=0xa0Ee7A142d267C1f36714E4a8F75612F20a79720; TK=0x2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6 # anvil's public test account
  SAVINGS=0x00000000000000000000000000000000CafE0001
  bal(){ cast call "$1" 'balanceOf(address)(uint256)' "$2" --rpc-url "$FORK" | first; }
  tx(){ cast send "$@" --rpc-url "$FORK" >/dev/null; }
  cast rpc anvil_setBalance "$T" 0x56BC75E2D63100000 --rpc-url "$FORK" >/dev/null
  for a in "$POOL" "$AGENT"; do cast rpc anvil_impersonateAccount "$a" --rpc-url "$FORK" >/dev/null; done
  START=$(bal "$QUOTE" "$T")
  tx "$QUOTE" 'transfer(address,uint256)' "$T" 5000000 --from "$POOL" --unlocked || fail "rehearsal: could not get test $QSYM on the copy"
  tx "$F" 'createVault(uint8,uint8,address,uint256,uint256,uint256,uint256,uint256,uint256,address)' 0 0 "$SAVINGS" 1000000 1000000 3000000 1000000000000 1000000000000 0 "$ZERO" --private-key "$TK" || fail "rehearsal: createVault failed"
  V=$(cast call "$F" 'vaults(uint256)(address)' 0 --rpc-url "$FORK")
  tx "$QUOTE" 'approve(address,uint256)' "$D" 5000000 --private-key "$TK"
  tx "$D" 'deposit(address,address,uint256)' "$QUOTE" "$V" 5000000 --private-key "$TK" || fail "rehearsal: adding money through the helper failed"
  [ "$(bal "$QUOTE" "$V")" = 5000000 ] || fail "rehearsal: the vault did not receive exactly 5 $QSYM"
  WAS=$(bal "$BASE" "$SAVINGS")
  tx "$V" 'tick()' "${AS_AGENT[@]}" --gas-limit 3000000 || fail "rehearsal: the agent's trade failed. If the market is moving fast right now, that is the vault's guard at work: try again in 30 minutes"
  [ "$(bal "$QUOTE" "$V")" = 3990000 ] || fail "rehearsal: the vault should hold 3.99 $QSYM after a 1 $QSYM trade and its 1% fee"
  [ "$(bal "$BASE" "$SAVINGS")" != "$WAS" ] || fail "rehearsal: nothing arrived in the savings wallet"
  if cast call "$V" 'withdraw(address,address,uint256)' "$QUOTE" "$AGENT" 1 --from "$AGENT" --rpc-url "$FORK" >/dev/null 2>&1; then fail "rehearsal: the agent could withdraw"; fi
  tx "$V" 'withdraw(address,address,uint256)' "$QUOTE" "$T" "$(cast max-uint)" --private-key "$TK" || fail "rehearsal: the owner could not withdraw"
  [ "$(python3 -c "print(int('$(bal "$QUOTE" "$T")') - int('$START'))")" = 3990000 ] || fail "rehearsal: the owner did not get everything back"
  kill "$APID" 2>/dev/null || true; APID=""
  echo "REHEARSAL OK: created, funded, traded 1 $QSYM, agent refused a withdrawal, owner withdrew the rest"
  [ "${REHEARSE_ONLY:-}" != 1 ] || exit 0

  yes_or_stop "Next: deploy the $ID factory on X Layer mainnet from $OWNER (gas only)."
  step "3. Deploying the factory on mainnet"
  NEW_FACTORY=$(deploy "$RPC" contracts/LatchFactory2.sol:LatchFactory2 "$PINS") || fail "factory deployment failed"
  [ -n "$NEW_FACTORY" ] || fail "factory deployment failed"
  echo "factory: $NEW_FACTORY  (if anything stops later: NEW_FACTORY=$NEW_FACTORY ./scripts/golive-pair.sh $ID)"
fi
yes_or_stop "Next: deploy the $ID deposit helper for factory $NEW_FACTORY (gas only)."
NEW_HELPER=$(deploy "$RPC" contracts/LatchDeposit.sol:LatchDeposit "$ZERO" "$NEW_FACTORY" "$ZERO") || fail "helper deployment failed (resume: NEW_FACTORY=$NEW_FACTORY ./scripts/golive-pair.sh $ID)"
[ -n "$NEW_HELPER" ] || fail "helper deployment failed (resume: NEW_FACTORY=$NEW_FACTORY ./scripts/golive-pair.sh $ID)"
echo "deposit helper: $NEW_HELPER"
for i in 1 2 3 4 5; do check "$RPC" "$NEW_FACTORY" "$NEW_HELPER" && break; [ "$i" -lt 5 ] || fail "a setting is wrong on mainnet; do not use factory $NEW_FACTORY"; sleep 5; done

step "4. Saving the addresses and publishing the source"
save "$PAIRS" "$PAIRS" "$NEW_FACTORY" "$NEW_HELPER"
FACTORY2="$NEW_FACTORY" ./scripts/verify-contracts.sh || true
ENC=$(cast abi-encode 'c(address,address,address)' "$ZERO" "$NEW_FACTORY" "$ZERO")
for v in sourcify oklink; do
  extra=(--verifier sourcify); [ "$v" = sourcify ] || extra=(--verifier oklink --verifier-url "https://www.oklink.com/api/v5/explorer/contract/verify-source-code-plugin/XLAYER")
  echo "-- deposit helper → $v"
  forge verify-contract "$NEW_HELPER" contracts/LatchDeposit.sol:LatchDeposit --chain 196 --compiler-version 0.8.24 --optimizer-runs 200 \
    --evm-version cancun --constructor-args "$ENC" --rpc-url "$RPC" "${extra[@]}" --watch 2>&1 | tail -n 4 || true
done
printf '\nDONE: %s is on chain and saved in %s. Next: deploy the agent, then the website (docs/PAIRS.md, steps 4 and 5).\n' "$ID" "$PAIRS"
