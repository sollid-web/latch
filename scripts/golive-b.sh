#!/usr/bin/env bash
# Option B on X Layer MAINNET: the new LatchVault (the chip decides on the real safety facts) ships in a new
# LatchFactory2, plus a new LatchDeposit (the "Add funds" helper) that knows the new factory.
#
#   ./scripts/golive-b.sh
#
# 1. Rehearsal on a local copy of mainnet (free): deploys both, checks every setting, then runs a real journey
#    on the copy: create a Buy vault, add USDT0 through the helper, the agent trades, pause, and the chip
#    itself refuses (ChipSaysNo, with the paused fact in its inputs).
# 2. Type YES: deploys the new factory with exactly the settings of today's factory (read from it), checks them.
# 3. Type YES: deploys the new deposit helper, checks it.
# 4. Saves the addresses (the old factory and helper are kept as "...Old", for Withdraw only) and verifies the
#    source on Sourcify + OKLink. Costs: gas only, far under 0.01 OKB in total.
# Test runs: CONFIG=… LATCH_DEPLOYMENTS=… point both written files elsewhere.
# Resume after a stop: NEW_FACTORY=0x… (and NEW_DEPOSITOR=0x…) skip what is already deployed.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.foundry/bin:$PATH"
if [ -f keeper/.env ]; then set -a; . ./keeper/.env; set +a; fi
: "${OWNER_PRIVATE_KEY:?put OWNER_PRIVATE_KEY in keeper/.env}" "${KEEPER_PRIVATE_KEY:?put KEEPER_PRIVATE_KEY in keeper/.env}"
CONFIG="${CONFIG:-deployments/web-config.json}"
RPC="${RPC:-https://rpc.xlayer.tech}"; CHAIN_ID=196; FORK_PORT="${FORK_PORT:-8658}"; FORK="http://127.0.0.1:$FORK_PORT"
step(){ printf '\n== %s\n' "$*"; }
fail(){ printf '\nSTOP: %s\n' "$*" >&2; exit 1; }
first(){ awk '{print $1}'; }
lc(){ printf '%s' "$1" | tr A-F a-f; }
yes_or_stop(){ if [ "${YES:-}" != "1" ]; then printf '\n%s\nType YES to continue: ' "$1"; read -r ans; [ "$ans" = "YES" ] || fail "stopped by you; nothing more was sent"; fi; }
cfg(){ python3 -c "import json,sys;print(json.load(open(sys.argv[1])).get(sys.argv[2],''))" "$CONFIG" "$1"; }
BUILD=(--optimize --optimizer-runs 200 --evm-version cancun)
ZERO=0x0000000000000000000000000000000000000000
OWNER=$(cast wallet address --private-key "$OWNER_PRIVATE_KEY"); BOT=$(cast wallet address --private-key "$KEEPER_PRIVATE_KEY")
OLD_FAC=$(cfg factory2); OLD_DEP=$(cfg depositor); USDT0=$(cfg usdt)
[ -n "$(cfg factory2Old)" ] && fail "$CONFIG already has factory2Old: option B looks done already (factory2 = $OLD_FAC)"

step "Reading today's factory $OLD_FAC (its settings are copied exactly)"
[ "$(cast chain-id --rpc-url "$RPC")" = "$CHAIN_ID" ] || fail "RPC is not X Layer"
get(){ cast call "$OLD_FAC" "$1" --rpc-url "$RPC" | first; }
PROCESSOR=$(get 'processor()(address)'); CID=$(get 'circuitId()(uint256)'); ROUTER=$(get 'router()(address)'); POOL=$(get 'pool()(address)')
QUOTE=$(get 'quoteToken()(address)'); BASE=$(get 'baseToken()(address)'); TREASURY=$(get 'treasury()(address)'); HOSTED=$(get 'hostedKeeper()(address)')
TWAP=$(get 'twapWindow()(uint32)'); SLIP=$(get 'slippageBps()(uint256)'); MINB=$(get 'minBuy()(uint256)'); MINS=$(get 'minSell()(uint256)')
ADMIN=$(get 'admin()(address)')
echo "processor $PROCESSOR · circuit #$CID · pool $POOL · treasury $TREASURY · hosted agent $HOSTED · twap $TWAP s · slippage $SLIP bps · min $MINB / $MINS"
[ "$(lc "$ADMIN")" = "$(lc "$OWNER")" ] || fail "today's factory admin is $ADMIN, but OWNER_PRIVATE_KEY is $OWNER"
[ "$(lc "$HOSTED")" = "$(lc "$BOT")" ] || fail "today's hosted agent is $HOSTED, but KEEPER_PRIVATE_KEY is $BOT"
[ "$(lc "$QUOTE")" = "$(lc "$USDT0")" ] || fail "factory quote token is not the config's USDT0"
PINS="($PROCESSOR,$CID,$ROUTER,$POOL,$QUOTE,$BASE,$TREASURY,$HOSTED,$TWAP,$SLIP,$MINB,$MINS)"

check_factory(){ # check_factory <rpc> <address>
  local r="$1" f="$2" got
  for pair in "processor()(address)=$PROCESSOR" "circuitId()(uint256)=$CID" "router()(address)=$ROUTER" "pool()(address)=$POOL" \
    "quoteToken()(address)=$QUOTE" "baseToken()(address)=$BASE" "treasury()(address)=$TREASURY" "hostedKeeper()(address)=$HOSTED" \
    "twapWindow()(uint32)=$TWAP" "slippageBps()(uint256)=$SLIP" "minBuy()(uint256)=$MINB" "minSell()(uint256)=$MINS" "admin()(address)=$OWNER"; do
    got=$(cast call "$f" "${pair%%=*}" --rpc-url "$r" | first)
    [ "$(lc "$got")" = "$(lc "${pair#*=}")" ] || fail "new factory ${pair%%=*} is $got, expected ${pair#*=}"
  done
  echo "new factory settings match today's factory exactly ($f)"
}
check_helper(){ # check_helper <rpc> <helper> <factory>
  local r="$1" a="$2" f="$3"
  [ "$(lc "$(cast call "$a" 'factory2()(address)' --rpc-url "$r")")" = "$(lc "$f")" ] || fail "helper does not point at the new factory"
  [ "$(lc "$(cast call "$a" 'classicFactory()(address)' --rpc-url "$r")")" = "$(lc "$ZERO")" ] || fail "helper should not accept retired classic vaults"
  if cast call "$a" 'deposit(address,address,uint256)' "$USDT0" "$OWNER" 1 --from "$OWNER" --rpc-url "$r" >/dev/null 2>&1; then fail "helper accepted a non-vault address"; fi
  echo "helper checks OK at $a"
}
deploy(){ # deploy <rpc> <key> <contract> <args...>  → prints the address
  local r="$1" k="$2" c="$3"; shift 3
  local out; out=$(forge create "$c" "${BUILD[@]}" --rpc-url "$r" --chain "$CHAIN_ID" --private-key "$k" --broadcast --constructor-args "$@" 2>&1) || { echo "$out" >&2; return 1; }
  echo "$out" | grep -E "Transaction hash" >&2 || true
  echo "$out" | awk '/Deployed to/{print $3}'
}

if [ -z "${NEW_FACTORY:-}" ]; then
  step "1. Rehearsal on a local copy of mainnet (free)"
  anvil --fork-url "$RPC" --port "$FORK_PORT" --chain-id "$CHAIN_ID" --silent & APID=$!; trap 'kill $APID 2>/dev/null || true' EXIT
  for i in $(seq 1 90); do cast chain-id --rpc-url "$FORK" >/dev/null 2>&1 && break; kill -0 $APID 2>/dev/null || fail "the local copy of mainnet (anvil) stopped; check your internet and run again"; sleep 1; done
  cast chain-id --rpc-url "$FORK" >/dev/null 2>&1 || fail "the local copy of mainnet did not start within 90 s; run again"
  F=$(deploy "$FORK" "$OWNER_PRIVATE_KEY" contracts/LatchFactory2.sol:LatchFactory2 "$PINS") || fail "rehearsal: factory deploy failed"
  check_factory "$FORK" "$F"
  D=$(deploy "$FORK" "$OWNER_PRIVATE_KEY" contracts/LatchDeposit.sol:LatchDeposit "$ZERO" "$F" "$USDT0") || fail "rehearsal: helper deploy failed"
  check_helper "$FORK" "$D" "$F"

  echo "-- journey on the copy: create, add funds, agent trades, pause, chip refuses"
  T=0xa0Ee7A142d267C1f36714E4a8F75612F20a79720   # an anvil test account (has OKB for gas on the copy only)
  TK=0x2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6
  SAVE=0x00000000000000000000000000000000CafE0001
  cast rpc anvil_impersonateAccount "$POOL" --rpc-url "$FORK" >/dev/null; cast rpc anvil_setBalance "$POOL" 0x56BC75E2D63100000 --rpc-url "$FORK" >/dev/null
  cast send "$USDT0" 'transfer(address,uint256)' "$T" 5000000 --from "$POOL" --unlocked --rpc-url "$FORK" >/dev/null || fail "rehearsal: could not get test USDT0 on the copy"
  REF=$(cast call "$F" 'createVault(uint8,uint8,address,uint256,uint256,uint256,uint256,uint256,uint256,address)(address)' 0 0 "$SAVE" 1000000 1000000 3000000 100000000000 100000000000 0 "$ZERO" --from "$T" --rpc-url "$FORK" | first)
  cast send "$F" 'createVault(uint8,uint8,address,uint256,uint256,uint256,uint256,uint256,uint256,address)' 0 0 "$SAVE" 1000000 1000000 3000000 100000000000 100000000000 0 "$ZERO" --private-key "$TK" --rpc-url "$FORK" >/dev/null || fail "rehearsal: createVault failed"
  V=$(cast call "$F" 'vaultsOf(address)(address[])' "$T" --rpc-url "$FORK" | tr -d '[] ' | tr ',' '\n' | tail -n 1)
  [ "$(lc "$V")" = "$(lc "$REF")" ] || fail "rehearsal: vault address mismatch"
  cast send "$USDT0" 'approve(address,uint256)' "$D" 3000000 --private-key "$TK" --rpc-url "$FORK" >/dev/null
  cast send "$D" 'deposit(address,address,uint256)' "$USDT0" "$V" 3000000 --private-key "$TK" --rpc-url "$FORK" >/dev/null || fail "rehearsal: deposit through the helper failed"
  [ "$(cast call "$USDT0" 'balanceOf(address)(uint256)' "$V" --rpc-url "$FORK" | first)" = "3000000" ] || fail "rehearsal: vault did not receive 3 USDT0"
  PV=$(cast call "$V" 'preview(address)(uint16,uint8,uint256,uint256,uint256,uint256)' "$BOT" --rpc-url "$FORK" | tr '\n' ' ')
  echo "preview for the agent: $PV"
  W0=$(cast call "$BASE" 'balanceOf(address)(uint256)' "$SAVE" --rpc-url "$FORK" | first)
  cast send "$V" 'tick()' --private-key "$KEEPER_PRIVATE_KEY" --rpc-url "$FORK" --gas-limit 3000000 >/dev/null || fail "rehearsal: the agent's trade failed (preview: $PV)"
  W1=$(cast call "$BASE" 'balanceOf(address)(uint256)' "$SAVE" --rpc-url "$FORK" | first)
  python3 -c "import sys; sys.exit(0 if int('$W1') > int('$W0') else 1)" || fail "rehearsal: no OKB arrived in the savings wallet"
  echo "agent traded 1 USDT0 → $W1 WOKB-wei in the savings wallet"
  cast send "$V" 'setPaused(bool)' true --private-key "$TK" --rpc-url "$FORK" >/dev/null
  R=$(cast call "$V" 'tick()' --from "$BOT" --rpc-url "$FORK" 2>&1 || true)
  SEL=$(cast sig 'ChipSaysNo(uint16)')
  echo "$R" | grep -qi "${SEL#0x}" || fail "rehearsal: paused vault was not refused by the chip (got: $(echo "$R" | tail -n 1))"
  echo "paused vault: refused by the chip itself (ChipSaysNo)"
  kill $APID 2>/dev/null || true; trap - EXIT
  echo "REHEARSAL OK"

  yes_or_stop "Next: deploy the new LatchFactory2 on X Layer mainnet from $OWNER, same settings as today (gas only)."
  step "2. Deploying the new factory on mainnet"
  NEW_FACTORY=$(deploy "$RPC" "$OWNER_PRIVATE_KEY" contracts/LatchFactory2.sol:LatchFactory2 "$PINS") || fail "deploy failed; nothing else was sent"
  [ -n "$NEW_FACTORY" ] || fail "deploy failed"
  echo "new factory: $NEW_FACTORY  (if anything stops later: NEW_FACTORY=$NEW_FACTORY ./scripts/golive-b.sh)"
fi
check_factory "$RPC" "$NEW_FACTORY"

if [ -z "${NEW_DEPOSITOR:-}" ]; then
  yes_or_stop "Next: deploy the new deposit helper (Add funds) for the new factory (gas only)."
  step "3. Deploying the new deposit helper on mainnet"
  NEW_DEPOSITOR=$(deploy "$RPC" "$OWNER_PRIVATE_KEY" contracts/LatchDeposit.sol:LatchDeposit "$ZERO" "$NEW_FACTORY" "$USDT0") || fail "helper deploy failed (resume: NEW_FACTORY=$NEW_FACTORY ./scripts/golive-b.sh)"
  [ -n "$NEW_DEPOSITOR" ] || fail "helper deploy failed"
fi
check_helper "$RPC" "$NEW_DEPOSITOR" "$NEW_FACTORY"

step "4. Saving the addresses"
python3 - "$CONFIG" "$NEW_FACTORY" "$NEW_DEPOSITOR" "$OLD_FAC" "$OLD_DEP" <<'PY'
import json, sys, datetime, os
p, fac, dep, ofac, odep = sys.argv[1:6]
d = json.load(open(p)); d.update({"factory2": fac, "depositor": dep, "factory2Old": ofac, "depositorOld": odep})
open(p, 'w').write(json.dumps(d, indent=2) + '\n')
x = os.environ.get('LATCH_DEPLOYMENTS', 'deployments/xlayer-latch.json')
try:
    j = json.load(open(x)); j.update({"LatchFactory2": fac, "LatchDeposit": dep, "LatchFactory2Old": ofac, "LatchDepositOld": odep,
      "optionBDeployedAt": datetime.datetime.now(datetime.timezone.utc).isoformat()}); open(x, 'w').write(json.dumps(j, indent=2) + '\n')
except FileNotFoundError: pass
print('saved: factory2', fac, '· depositor', dep, '· old ones kept as factory2Old / depositorOld (Withdraw only)')
PY

if [ "${SKIP_VERIFY:-}" != 1 ]; then
  step "5. Publishing the source (Sourcify + OKLink, free)"
  FACTORY2="$NEW_FACTORY" ./scripts/verify-contracts.sh || true
  ENC=$(cast abi-encode 'c(address,address,address)' "$ZERO" "$NEW_FACTORY" "$USDT0")
  for v in sourcify oklink; do
    extra=(--verifier sourcify); [ "$v" = oklink ] && extra=(--verifier oklink --verifier-url "https://www.oklink.com/api/v5/explorer/contract/verify-source-code-plugin/XLAYER")
    echo "-- deposit helper → $v"
    forge verify-contract "$NEW_DEPOSITOR" contracts/LatchDeposit.sol:LatchDeposit --chain 196 --compiler-version 0.8.24 --optimizer-runs 200 \
      --evm-version cancun --constructor-args "$ENC" --rpc-url "$RPC" "${extra[@]}" --watch 2>&1 | tail -n 4 || true
  done
fi

cat <<EOF

DONE. New factory $NEW_FACTORY · new deposit helper $NEW_DEPOSITOR
Next: git add deployments && git commit -m "Option B live" && git push   — then tell Claude (the agent, site and CLI switch over).
EOF
