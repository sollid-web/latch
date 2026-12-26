#!/usr/bin/env bash
# Rehearse every trading pair on a private copy of X Layer mainnet. Free: no wallet, no keys, nothing sent to mainnet.
#   ./scripts/fork-tests.sh                 all pairs        ./scripts/fork-tests.sh btc-usdg okb-usdc     only these
# Needs Node 20+ and Foundry's anvil (https://getfoundry.sh). Two pairs run at a time, so the public RPC is not overloaded.
# Full logs: $LOGS (default: a new temporary folder, printed at the end). BLOCK=<n> repeats an earlier run exactly.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.foundry/bin:$PATH" ANVIL="${ANVIL:-anvil}"
command -v "$ANVIL" >/dev/null || { echo "STOP: anvil not found. Install Foundry: https://getfoundry.sh"; exit 1; }
for d in audit/swap keeper-worker; do [ -d "$d/node_modules" ] || (cd "$d" && npm ci --silent); done
RPC="${RPC:-https://rpc.xlayer.tech}"; export RPC
LOGS="${LOGS:-$(mktemp -d)}"; mkdir -p "$LOGS"
BLOCK="${BLOCK:-$(curl -fsS -X POST "$RPC" -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"eth_blockNumber","params":[]}' | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(Number(JSON.parse(s).result)-5))')}"
[ $# -gt 0 ] || set -- okb-usdc okb-usdg btc-usdg eth-usdg sol-usdg okb-usdt0
echo "Copying X Layer at block $BLOCK. The first run takes several minutes per pair (it downloads real chain data)."
status=0; port=8570
one() { if node audit/multi/fork.test.mjs "$1" "$BLOCK" "$2" > "$LOGS/$1.log" 2>&1; then :; else echo "  $1 FAILED, see $LOGS/$1.log"; grep '^FAIL' "$LOGS/$1.log" || true; return 1; fi; }
while [ $# -gt 0 ]; do
  pids=()
  for _ in 1 2; do [ $# -gt 0 ] || break; port=$((port + 1)); one "$1" "$port" & pids+=($!); shift; done
  for p in "${pids[@]}"; do wait "$p" || status=1; done
done
echo; grep -h '^== .*passed' "$LOGS"/*.log || true; echo "Full logs: $LOGS"
exit $status
