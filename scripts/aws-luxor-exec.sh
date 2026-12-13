#!/usr/bin/env bash
# Provisions the Luxor executor on AWS (Package 008). DRY RUN unless --apply. Creates ONLY these named resources, never overwrites:
#   IAM role  bni-luxor-exec-role            (inline policy: write logs to its own log group only)
#   log group /aws/lambda/bni-luxor-exec     (14-day retention)
#   Lambda    bni-luxor-exec                 (nodejs22.x, 256 MB, 60 s, reserved concurrency 2, function URL with AWS_IAM auth)
#   IAM user  bni-luxor-exec-invoker         (no console, no groups; inline policy: invoke THIS function URL only; one access key)
# No Luxor key is handled here (the owner enters it separately: scripts/owner-luxor-key.sh). No secret is printed or passed in argv.
#   scripts/aws-luxor-exec.sh [--apply | --teardown]
set -euo pipefail
MODE=dry; [[ "${1:-}" == "--apply" ]] && MODE=apply; [[ "${1:-}" == "--teardown" ]] && MODE=teardown
EXPECT_ACCOUNT=533850701692; REGION=us-east-1
FN=bni-luxor-exec; ROLE=bni-luxor-exec-role; USER_=bni-luxor-exec-invoker; LG=/aws/lambda/$FN
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; ZIP="$ROOT/dist/luxor-exec/index.zip"
CONF="$HOME/.config/bni"; SECRET_FILE="$CONF/exec_secret"; INVOKER_FILE="$CONF/invoker.json"
export AWS_REGION=$REGION AWS_DEFAULT_REGION=$REGION
ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"
[[ "$ACCOUNT" == "$EXPECT_ACCOUNT" ]] || { echo "STOP: signed into $ACCOUNT, expected $EXPECT_ACCOUNT."; exit 1; }
FN_ARN="arn:aws:lambda:$REGION:$ACCOUNT:function:$FN"
echo "AWS account $ACCOUNT ($REGION)  mode=$MODE"

exists() { "$@" >/dev/null 2>&1; }
if [[ $MODE == teardown ]]; then
  echo "Teardown: deleting only the four named resources."
  exists aws lambda delete-function-url-config --function-name "$FN" && echo "- function URL removed" || true
  exists aws lambda delete-function --function-name "$FN" && echo "- function removed" || true
  aws iam list-access-keys --user-name "$USER_" --query 'AccessKeyMetadata[].AccessKeyId' --output text 2>/dev/null | tr '\t' '\n' | while read -r k; do [[ -n "$k" ]] && aws iam delete-access-key --user-name "$USER_" --access-key-id "$k" && echo "- invoker key removed"; done
  exists aws iam delete-user-policy --user-name "$USER_" --policy-name invoke-exec-url && true
  exists aws iam delete-user --user-name "$USER_" && echo "- invoker user removed" || true
  exists aws iam delete-role-policy --role-name "$ROLE" --policy-name write-own-logs && true
  exists aws iam delete-role --role-name "$ROLE" && echo "- role removed" || true
  exists aws logs delete-log-group --log-group-name "$LG" && echo "- log group removed" || true
  rm -f "$INVOKER_FILE"; echo "Done."; exit 0
fi

[[ -f "$ZIP" ]] || { echo "Build first: node scripts/build-luxor-exec.mjs"; exit 2; }
collide=0
exists aws iam get-role --role-name "$ROLE" && { echo "COLLISION: role $ROLE exists"; collide=1; }
exists aws iam get-user --user-name "$USER_" && { echo "COLLISION: user $USER_ exists"; collide=1; }
exists aws lambda get-function --function-name "$FN" && { echo "COLLISION: function $FN exists"; collide=1; }
[[ -n "$(aws logs describe-log-groups --log-group-name-prefix "$LG" --query 'logGroups[].logGroupName' --output text)" ]] && { echo "COLLISION: log group $LG exists"; collide=1; }
[[ $collide -eq 0 ]] || { echo "STOP: nothing was changed."; exit 1; }
echo "No collisions. Plan: role + log group + Lambda (reserved concurrency 2, AWS_IAM function URL) + invoker user with a one-function policy."
[[ $MODE == apply ]] || { echo "Dry run only. Re-run with --apply."; exit 0; }

umask 077; mkdir -p "$CONF"
[[ -s "$SECRET_FILE" ]] || openssl rand -hex 32 > "$SECRET_FILE"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
cat > "$TMP/trust.json" <<'JSON'
{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}
JSON
cat > "$TMP/logs.json" <<JSON
{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["logs:CreateLogStream","logs:PutLogEvents"],"Resource":"arn:aws:logs:$REGION:$ACCOUNT:log-group:$LG:*"}]}
JSON
cat > "$TMP/invoke.json" <<JSON
{"Version":"2012-10-17","Statement":[
 {"Effect":"Allow","Action":"lambda:InvokeFunctionUrl","Resource":"$FN_ARN","Condition":{"StringEquals":{"lambda:FunctionUrlAuthType":"AWS_IAM"}}},
 {"Effect":"Allow","Action":"lambda:InvokeFunction","Resource":"$FN_ARN","Condition":{"Bool":{"lambda:InvokedViaFunctionUrl":"true"}}}]}
JSON
python3 - "$SECRET_FILE" "$TMP/env.json" <<'PY'
import json,sys
json.dump({"Variables":{"EXEC_SECRET":open(sys.argv[1]).read().strip()}},open(sys.argv[2],"w"))
PY
aws logs create-log-group --log-group-name "$LG"
aws logs put-retention-policy --log-group-name "$LG" --retention-in-days 14
ROLE_ARN="$(aws iam create-role --role-name "$ROLE" --assume-role-policy-document "file://$TMP/trust.json" --query Role.Arn --output text)"
aws iam put-role-policy --role-name "$ROLE" --policy-name write-own-logs --policy-document "file://$TMP/logs.json"
for i in 1 2 3 4 5 6; do
  sleep 6
  if aws lambda create-function --function-name "$FN" --runtime nodejs22.x --handler index.handler --role "$ROLE_ARN" --timeout 60 --memory-size 256 \
      --zip-file "fileb://$ZIP" --environment "file://$TMP/env.json" --description "Batteries Not Included: Luxor CHECK executor" >/dev/null 2>"$TMP/err"; then break; fi
  grep -q "cannot be assumed" "$TMP/err" || { cat "$TMP/err"; exit 1; }
  [[ $i -lt 6 ]] || { echo "Role not assumable yet; re-run teardown/apply."; exit 1; }
done
aws lambda wait function-active-v2 --function-name "$FN"
if aws lambda put-function-concurrency --function-name "$FN" --reserved-concurrent-executions 2 >/dev/null 2>"$TMP/err"; then echo "reserved concurrency: 2"; else echo "WARNING: reserved concurrency NOT set: $(head -c 300 "$TMP/err")"; fi
URL="$(aws lambda create-function-url-config --function-name "$FN" --auth-type AWS_IAM --query FunctionUrl --output text)"
aws iam create-user --user-name "$USER_" --tags Key=purpose,Value=bni-luxor-exec-invoker >/dev/null
aws iam put-user-policy --user-name "$USER_" --policy-name invoke-exec-url --policy-document "file://$TMP/invoke.json"
aws iam create-access-key --user-name "$USER_" --query 'AccessKey.{AccessKeyId:AccessKeyId,SecretAccessKey:SecretAccessKey}' --output json > "$INVOKER_FILE"
chmod 600 "$INVOKER_FILE"
echo "Created. Function URL (public config): $URL"
echo "Invoker access key saved to $INVOKER_FILE (mode 600, not printed). Exec secret saved to $SECRET_FILE (mode 600, not printed)."
echo "Next: the owner enters the Luxor key: scripts/owner-luxor-key.sh"
