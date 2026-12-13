#!/usr/bin/env bash
# Provisions the Luxor executor on AWS Lambda (one function, one role, one function URL). DRY RUN unless --apply.
#   scripts/deploy-luxor-exec.sh [--apply]
# Needs: AWS CLI authenticated to the intended account, the built bundle (node scripts/build-luxor-exec.mjs), and
# ~/.config/bni/exec_secret (created here if missing; random, never printed). The Luxor key is read from a hidden prompt (or LUXOR_API_KEY).
# Never overwrites: it stops if the role or the function already exists. Prints the function URL (public config), never a secret.
set -euo pipefail
APPLY=0; [[ "${1:-}" == "--apply" ]] && APPLY=1
REGION="${AWS_REGION:-us-east-1}"; FN=bni-luxor-exec; ROLE=bni-luxor-exec-role
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; ZIP="$ROOT/dist/luxor-exec/index.zip"
SECRET_FILE="$HOME/.config/bni/exec_secret"
[[ -f "$ZIP" ]] || { echo "Build first: node scripts/build-luxor-exec.mjs"; exit 2; }
ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"
echo "AWS account: $ACCOUNT   region: $REGION   function: $FN   role: $ROLE"
echo "Plan: create IAM role (basic Lambda logging only) -> Lambda nodejs22.x 256MB/60s, reserved concurrency 2 -> public function URL (every request must carry a valid HMAC)."
if aws iam get-role --role-name "$ROLE" >/dev/null 2>&1; then echo "STOP: role $ROLE already exists."; exit 1; fi
if aws lambda get-function --function-name "$FN" --region "$REGION" >/dev/null 2>&1; then echo "STOP: function $FN already exists."; exit 1; fi
if [[ $APPLY -ne 1 ]]; then echo "Dry run: no collision, nothing created. Re-run with --apply."; exit 0; fi

umask 077
mkdir -p "$(dirname "$SECRET_FILE")"
[[ -s "$SECRET_FILE" ]] || openssl rand -hex 32 > "$SECRET_FILE"
LK="${LUXOR_API_KEY:-}"
if [[ -z "$LK" ]]; then read -r -s -p "Luxor API key (input hidden): " LK; echo; fi
[[ -n "$LK" ]] || { echo "Empty Luxor key."; exit 2; }
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
cat > "$TMP/trust.json" <<'JSON'
{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}
JSON
python3 - "$TMP/env.json" "$SECRET_FILE" "$LK" <<'PY'
import json,sys
json.dump({"Variables":{"EXEC_SECRET":open(sys.argv[2]).read().strip(),"LUXOR_API_KEY":sys.argv[3]}},open(sys.argv[1],"w"))
PY
ROLE_ARN="$(aws iam create-role --role-name "$ROLE" --assume-role-policy-document "file://$TMP/trust.json" --query Role.Arn --output text)"
aws iam attach-role-policy --role-name "$ROLE" --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole
sleep 10  # IAM propagation
aws lambda create-function --function-name "$FN" --region "$REGION" --runtime nodejs22.x --handler index.handler --role "$ROLE_ARN" \
  --timeout 60 --memory-size 256 --zip-file "fileb://$ZIP" --environment "file://$TMP/env.json" --description "Batteries Not Included: Luxor CHECK executor" >/dev/null
aws lambda put-function-concurrency --function-name "$FN" --region "$REGION" --reserved-concurrent-executions 2 >/dev/null
URL="$(aws lambda create-function-url-config --function-name "$FN" --region "$REGION" --auth-type NONE --query FunctionUrl --output text)"
aws lambda add-permission --function-name "$FN" --region "$REGION" --statement-id public-url --action lambda:InvokeFunctionUrl --principal '*' --function-url-auth-type NONE >/dev/null
echo "Executor URL (public config, not a secret): $URL"
echo "Next: wrangler secret put CHECK_EXEC_SECRET  (paste the contents of $SECRET_FILE), then set CHECK_EXECUTOR_URL in wrangler.jsonc."
