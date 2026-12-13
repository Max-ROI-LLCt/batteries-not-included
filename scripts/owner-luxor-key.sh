#!/usr/bin/env bash
# THE ONE OWNER CREDENTIAL ACTION (Package 008). Run it yourself in this terminal:   bash scripts/owner-luxor-key.sh
#  1. asks for your Luxor API key at a hidden prompt (never echoed, never in argv, never written outside a 0600 temp file that is deleted),
#  2. installs it into the bni-luxor-exec Lambda's environment (keeping the executor secret),
#  3. proves the DEPLOYED executor: signs one request as the dedicated invoker identity (SigV4), runs ONE real Luxor sandbox on the genuine
#     Zuru document, and prints a sanitized receipt (also saved to ~/.config/bni/exec-proof.json, no secrets in it).
# Cost of the proof run: about USD 0.00002 of Luxor credit plus fractions of a cent of Lambda. You do not need to open any secret file.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
FN=bni-luxor-exec; REGION=us-east-1; CONF="$HOME/.config/bni"
export AWS_REGION=$REGION AWS_DEFAULT_REGION=$REGION
[[ "$(aws sts get-caller-identity --query Account --output text)" == "533850701692" ]] || { echo "Wrong AWS account."; exit 1; }
[[ -s "$CONF/exec_secret" ]] || { echo "Missing $CONF/exec_secret: run scripts/aws-luxor-exec.sh --apply first."; exit 1; }
URL="$(aws lambda get-function-url-config --function-name "$FN" --query FunctionUrl --output text)"
read -r -s -p "Luxor API key (input hidden): " LK; echo
[[ -n "$LK" ]] || { echo "Empty key."; exit 2; }
umask 077; TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"; unset LK' EXIT
printf '%s' "$LK" | python3 -c '
import json,sys,os
conf=os.path.expanduser("~/.config/bni/exec_secret")
json.dump({"Variables":{"EXEC_SECRET":open(conf).read().strip(),"LUXOR_API_KEY":sys.stdin.read().strip()}},open(sys.argv[1],"w"))
' "$TMP/env.json"
unset LK
aws lambda update-function-configuration --function-name "$FN" --environment "file://$TMP/env.json" >/dev/null
aws lambda wait function-updated-v2 --function-name "$FN"
rm -f "$TMP/env.json"
echo "Luxor key installed. Running the deployed-executor proof (one real sandbox)..."
node scripts/luxor-exec-selftest.mjs https://zurutoys.com/en-US/products/robo-alive-brain-rot-brian-71172 --url "$URL" --run
