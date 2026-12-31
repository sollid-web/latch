#!/usr/bin/env bash
# Latch Quantum on X Layer MAINNET, in three commands. Each checks and rehearses first and asks before every transaction.
#
#   ./scripts/golive-quantum.sh              1. the factory that makes quantum safes
#   ./scripts/golive-quantum.sh challenge    2. the public challenge: its keys, its safe, the contract that counts tries and the badge
#   ./scripts/golive-quantum.sh withdraw     3. take the prize back to your own wallet, whenever you want
#
# Needs OWNER_PRIVATE_KEY in keeper/.env (never committed), and `npm install` done once in this folder.
#
# 1. Dry run against X Layer's real post-quantum verifiers (reads only): create, use and recover a safe; forgeries refused.
# 2. Rehearsal on a local copy of mainnet (free): deploys, makes a challenge, tries it with the public wallet key, claims the
#    badge, withdraws, recovers. A copy has no post-quantum verifiers, so there a stand-in gives the cryptography library's answer.
# 3. Type YES before each real transaction. What is deployed is compared with the source, byte for byte, before it is saved.
# 4. Saves the addresses in deployments/web-config.json and publishes the source (Sourcify + OKLink).
#
# The prize is never sent by this script. The challenge publishes the key of a brand-new empty wallet made here; the script
# refuses to publish your own key, an agent's key, or any wallet that was ever used.
# The two key files go to challenge-keys/, locked with your password and kept out of git. KEEP COPIES, AND KEEP BOTH SECRET:
# the challenge's wallet key is public, so either file with its password is enough to take the prize.
# REHEARSE_ONLY=1 stops after step 2. Stopped halfway? Run the same command again: it continues where it was.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.foundry/bin:$PATH"
if [ -f keeper/.env ]; then set -a; . ./keeper/.env; set +a; fi
MODE="${1:-factory}"
export RPC="${RPC:-https://rpc.xlayer.tech}"
FORK_PORT="${FORK_PORT:-8659}"; FORK="http://127.0.0.1:$FORK_PORT"
SRC=contracts/LatchQuantum.sol; BADGE_SRC=contracts/LatchQuantumBadge.sol; KEYS="challenge-keys"
BUILD=(--optimize --optimizer-runs 200 --evm-version cancun)
unset WEB_CONFIG KEYS_DIR LOCAL_COPY QUANTUM_PASSWORD
step(){ printf '\n== %s\n' "$*"; }
fail(){ printf '\nSTOP: %s\n' "$*" >&2; exit 1; }
yes_or_stop(){ local ans=""; printf '\n%s\nType YES to continue: ' "$1"; read -r ans || true; [ "$ans" = "YES" ] || fail "stopped by you; nothing more was sent"; }
tool(){ node scripts/quantum-challenge.mjs "$@" </dev/null; }
case "$MODE" in factory|challenge|withdraw) ;; *) fail "say nothing, challenge or withdraw, for example: ./scripts/golive-quantum.sh challenge" ;; esac
: "${OWNER_PRIVATE_KEY:?put OWNER_PRIVATE_KEY in keeper/.env}"
command -v node >/dev/null || fail "node is not installed (https://nodejs.org)"
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 20 ? 0 : 1)' || fail "this needs Node 20 or newer; you have $(node -v)"
[ -d node_modules/xlayer-pqc/ml-dsa ] && [ -d node_modules/viem ] || fail "run this once first: npm install"
TMP=$(mktemp -d); APID=""; PASSWORD=""
cleanup(){ [ -z "$APID" ] || kill "$APID" 2>/dev/null || true; rm -rf "$TMP"; }
trap cleanup EXIT

ask_password(){ # ask_password new|old → sets PASSWORD
  local again=""; PASSWORD=""
  if [ "$1" = old ]; then printf '\nPassword of your challenge key files (it stays hidden while you type): '; read -rs PASSWORD || true; echo; [ -n "$PASSWORD" ] || fail "no password given; nothing was sent"; return; fi
  printf '\nChoose a password for the two key files, at least 10 characters. It stays hidden while you type.\nWrite it on paper. Nobody can reset it.\nPassword: '
  read -rs PASSWORD || true; echo; [ "${#PASSWORD}" -ge 10 ] || fail "use at least 10 characters; nothing was made"
  printf 'The same password again: '; read -rs again || true; echo; [ "$PASSWORD" = "$again" ] || fail "the two passwords are different; nothing was made"
}

if [ "$MODE" = withdraw ]; then
  step "Taking the prize back"
  tool ready || exit 1
  ask_password old
  QUANTUM_PASSWORD="$PASSWORD" tool withdraw-plan "$TMP/withdraw.json" || exit 1
  yes_or_stop "Next: send this from the safe to your wallet, on X Layer mainnet (you pay the gas)."
  tool withdraw-send "$TMP/withdraw.json" || exit 1
  exit 0
fi

for t in forge cast anvil; do command -v "$t" >/dev/null || fail "$t is not installed (Foundry: https://getfoundry.sh)"; done
OWNER=$(cast wallet address --private-key "$OWNER_PRIVATE_KEY") || fail "OWNER_PRIVATE_KEY in keeper/.env is not a valid key"
eval "$(tool status)" || fail "deployments/web-config.json or $KEYS/progress.json cannot be read"
if [ "$MODE" = factory ]; then [ -z "$HAS_FACTORY" ] || fail "the factory is already deployed ($HAS_FACTORY). Next: ./scripts/golive-quantum.sh challenge"
else
  [ -n "$HAS_FACTORY" ] || fail "deploy the factory first: ./scripts/golive-quantum.sh"
  [ -z "$IS_PUBLIC" ] || fail "the challenge is already live (deployments/web-config.json). To take the prize back: ./scripts/golive-quantum.sh withdraw"
fi

src(){ [ "$1" = LatchQuantumBadge ] && echo "$BADGE_SRC" || echo "$SRC"; } # the file a contract is in
deploy(){ # deploy <rpc> <contract> [constructor args...]  → prints the address; the transaction goes to $TMP/tx
  local r="$1" c="$2" out; shift 2
  local args=(); [ $# = 0 ] || args=(--constructor-args "$@")
  out=$(forge create "$(src "$c"):$c" "${BUILD[@]}" --rpc-url "$r" --chain 196 --private-key "$OWNER_PRIVATE_KEY" --broadcast ${args[@]+"${args[@]}"} 2>&1 </dev/null) || { echo "$out" >&2; return 1; }
  [ "$r" = "$FORK" ] || echo "$out" | grep -E "Transaction hash" >&2 || true
  echo "$out" | awk '/Transaction hash/{print $3}' > "$TMP/tx"
  echo "$out" | awk '/Deployed to/{print $3}'
}
publish_source(){ # publish_source <address> <contract> [abi-encoded constructor args]
  local v extra args=(); [ -z "${3:-}" ] || args=(--constructor-args "$3")
  for v in sourcify oklink; do
    extra=(--verifier sourcify); [ "$v" = sourcify ] || extra=(--verifier oklink --verifier-url "https://www.oklink.com/api/v5/explorer/contract/verify-source-code-plugin/XLAYER")
    [ "$v" = sourcify ] || [ -z "${OKLINK_API_KEY:-}" ] || extra+=(--verifier-api-key "$OKLINK_API_KEY")
    echo "-- $2 → $v"
    forge verify-contract "$1" "$(src "$2"):$2" --chain 196 --compiler-version 0.8.24 --optimizer-runs 200 --evm-version cancun \
      ${args[@]+"${args[@]}"} --rpc-url "$RPC" "${extra[@]}" --watch 2>&1 </dev/null | tail -n 4 || true
  done
}

step "1. Checking against X Layer's real verifiers (reads only)"
tool ready || exit 1
forge build "$SRC" "$BADGE_SRC" "${BUILD[@]}" --out "$TMP/out" --cache-path "$TMP/cache" >"$TMP/build.log" 2>&1 </dev/null || { cat "$TMP/build.log" >&2; fail "the contracts did not build; nothing was sent"; }
export ARTIFACTS="$TMP/out"
echo "Making throwaway keys and signatures: about half a minute…"
if [ "$MODE" = challenge ]; then tool check-factory "$HAS_FACTORY" || exit 1; tool proof "$HAS_FACTORY" || exit 1; else tool proof || exit 1; fi

if [ -z "${NEW_FACTORY:-}" ]; then
  step "2. Rehearsal on a local copy of mainnet (free)"
  echo "The copy has no post-quantum verifiers. In the rehearsal a stand-in says yes only to signatures the cryptography library has checked."
  if cast chain-id --rpc-url "$FORK" >/dev/null 2>&1; then fail "something else is using port $FORK_PORT; close it, or run again with FORK_PORT=8660 in front"; fi
  anvil --fork-url "$RPC" --port "$FORK_PORT" --chain-id 196 --silent </dev/null & APID=$!
  for _ in $(seq 1 90); do cast chain-id --rpc-url "$FORK" >/dev/null 2>&1 && break; kill -0 "$APID" 2>/dev/null || fail "the local copy of mainnet stopped; check your internet and run again"; sleep 1; done
  cast chain-id --rpc-url "$FORK" >/dev/null 2>&1 || fail "the local copy of mainnet did not start within 90 s; run again"
  cast rpc anvil_setBalance "$OWNER" 0x56BC75E2D63100000 --rpc-url "$FORK" >/dev/null
  cp deployments/web-config.json "$TMP/web-config.json"
  copy(){ RPC="$FORK" LOCAL_COPY=1 WEB_CONFIG="$TMP/web-config.json" KEYS_DIR="$TMP/keys" QUANTUM_PASSWORD="only for the rehearsal" tool "$@" 2>&1 | sed 's/^/  rehearsal · /' || fail "rehearsal: $1 failed; nothing was sent to mainnet"; }
  if [ "$MODE" = factory ]; then
    F=$(deploy "$FORK" LatchQuantumFactory) && [ -n "$F" ] || fail "rehearsal: factory deployment failed"
    copy check-factory "$F"; copy save-factory "$F"
  fi
  copy keys >/dev/null; copy safe
  S=$(RPC="$FORK" WEB_CONFIG="$TMP/web-config.json" KEYS_DIR="$TMP/keys" tool status | sed -n 's/.*HAS_SAFE=\(0x[0-9a-fA-F]*\).*/\1/p')
  C=$(deploy "$FORK" LatchQuantumChallenge "$S") && [ -n "$C" ] || fail "rehearsal: challenge deployment failed"
  copy note-challenge "$C" "$(cat "$TMP/tx")"
  B=$(deploy "$FORK" LatchQuantumBadge "$C") && [ -n "$B" ] || fail "rehearsal: badge deployment failed"
  copy note-badge "$B" "$(cat "$TMP/tx")"; copy publish
  cast send "$S" --value 1ether --private-key "$OWNER_PRIVATE_KEY" --rpc-url "$FORK" >/dev/null </dev/null || fail "rehearsal: the safe did not accept OKB"
  copy rehearse-try; copy rehearse-badge; copy withdraw-plan "$TMP/rehearsal.json"; copy withdraw-send "$TMP/rehearsal.json"
  [ "$(cast balance "$S" --rpc-url "$FORK")" = 0 ] || fail "rehearsal: the prize did not leave the safe"
  copy rehearse-recover
  kill "$APID" 2>/dev/null || true; APID=""
  echo "REHEARSAL OK: safe made, prize added, a try with the public wallet key refused, its badge claimed, prize withdrawn with both keys, wallet replaced with the backup and everyday keys"
fi
[ "${REHEARSE_ONLY:-}" != 1 ] || exit 0

if [ "$MODE" = factory ]; then
  if [ -z "${NEW_FACTORY:-}" ]; then
    yes_or_stop "Next: deploy the quantum safe factory on X Layer mainnet from $OWNER (gas only)."
    step "3. Deploying the factory on mainnet"
    NEW_FACTORY=$(deploy "$RPC" LatchQuantumFactory) && [ -n "$NEW_FACTORY" ] || fail "factory deployment failed; run the same command again"
    echo "factory: $NEW_FACTORY  (if anything stops later: NEW_FACTORY=$NEW_FACTORY ./scripts/golive-quantum.sh)"
  fi
  AGAIN="NEW_FACTORY=$NEW_FACTORY ./scripts/golive-quantum.sh"
  tool check-factory "$NEW_FACTORY" || fail "the factory is not saved. If X Layer was only slow to answer, run: $AGAIN"
  echo "The same dry run again, now with the deployed factory…"
  tool proof "$NEW_FACTORY" || fail "the factory is not saved. If X Layer was only slow to answer, run: $AGAIN"
  step "4. Saving the address and publishing the source"
  tool save-factory "$NEW_FACTORY"
  publish_source "$NEW_FACTORY" LatchQuantumFactory
  publish_source "$(cast call "$NEW_FACTORY" 'template()(address)' --rpc-url "$RPC")" LatchQuantumSafe
  printf '\nDONE: the factory is on chain and saved in deployments/web-config.json. Next: ./scripts/golive-quantum.sh challenge\n'
  exit 0
fi

step "3. The challenge's keys"
if [ -z "$HAS_KEYS" ]; then
  ask_password new
  QUANTUM_PASSWORD="$PASSWORD" tool keys || exit 1
  printf '\nCopy the whole %s folder to a USB stick or another safe place NOW, before going on.\nThe prize can only be taken back with these files and your password. If all copies are lost, the prize is lost for good.\nEITHER file with its password is enough to take the prize, because the wallet key will be public. Never send, upload or show them to anyone.\n' "$PWD/$KEYS"
else
  echo "Using the keys already in $KEYS."
  [ -n "$HAS_SAFE" ] || ask_password old
fi
if [ -z "$HAS_CHALLENGE" ]; then
  [ -n "$HAS_SAFE" ] || yes_or_stop "Have you copied the folder? Next: create the challenge's safe on X Layer mainnet from $OWNER (gas only)."
  QUANTUM_PASSWORD="$PASSWORD" tool safe || fail "run the same command again: ./scripts/golive-quantum.sh challenge"
  PASSWORD=""
  eval "$(tool status)"
  yes_or_stop "Next: deploy the contract that counts tries at safe $HAS_SAFE (gas only)."
  HAS_CHALLENGE=$(deploy "$RPC" LatchQuantumChallenge "$HAS_SAFE") && [ -n "$HAS_CHALLENGE" ] || fail "deployment failed; run the same command again: ./scripts/golive-quantum.sh challenge"
  echo "challenge: $HAS_CHALLENGE"
  tool note-challenge "$HAS_CHALLENGE" "$(cat "$TMP/tx")" || fail "run the same command again: ./scripts/golive-quantum.sh challenge"
fi
if [ -z "$HAS_BADGE" ]; then
  yes_or_stop "Next: deploy the badge for people whose try was refused, for challenge $HAS_CHALLENGE (gas only)."
  HAS_BADGE=$(deploy "$RPC" LatchQuantumBadge "$HAS_CHALLENGE") && [ -n "$HAS_BADGE" ] || fail "deployment failed; run the same command again: ./scripts/golive-quantum.sh challenge"
  echo "badge: $HAS_BADGE"
  tool note-badge "$HAS_BADGE" "$(cat "$TMP/tx")" || fail "the badge is not saved. Run the same command again: ./scripts/golive-quantum.sh challenge"
fi

step "4. Making the wallet key public"
yes_or_stop "Next: check everything once more, then write the challenge into the website's settings. This makes the key of its new, empty wallet public when you deploy the site."
tool publish || fail "nothing was published. Run the same command again: ./scripts/golive-quantum.sh challenge"
publish_source "$HAS_CHALLENGE" LatchQuantumChallenge "$(cast abi-encode 'c(address)' "$HAS_SAFE")"
publish_source "$HAS_BADGE" LatchQuantumBadge "$(cast abi-encode 'c(address)' "$HAS_CHALLENGE")"
cat <<TEXT

DONE: the challenge is on chain. The prize goes to this safe, on X Layer:

  $HAS_SAFE

Do these in order:
  1. From OKX Wallet, send a very small test amount, for example 0.001 OKB, to that address on the X Layer network.
     Send from your own wallet, not straight from an exchange account: some exchanges cannot pay into a contract.
  2. Run ./scripts/golive-quantum.sh withdraw and check that the test amount is back in your wallet.
     This proves that your key files and your password work.
  3. Only then send the real prize to the same address, in OKB, USDT0 or WOKB. withdraw returns these three.
  4. Put the challenge on the website: npm run build && npm run deploy. Then commit deployments/web-config.json.
Never send anything to the challenge's public wallet itself: everyone will have its key.
Keep both files in $KEYS secret. Everyone has the wallet key, so either file with its password is enough to take the prize.
TEXT
