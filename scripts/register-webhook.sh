#!/usr/bin/env bash
# HISTORICAL (used once on 2026-12-13, subscription a84cd656-...). It calls /admin/linq/* routes that were REMOVED from the
# Worker before public launch (see git history before the "Package 004" admin trim). To re-register, restore those routes
# in a throwaway build or use the Linq API directly; do not re-add them to the public Worker.
# Registers the Linq webhook subscription and stores its signing secret as the Worker secret
# LINQ_WEBHOOK_SECRET WITHOUT ever displaying it. RUN ONLY AFTER EXPLICIT OWNER APPROVAL (CLAUDE.md:
# webhook changes are protected operations). Uses the token-gated /admin routes of the deployed Worker, because
# the Linq key exists only in Cloudflare.
#   - refuses to run if a subscription for our target URL already exists (no duplicates)
#   - subscribes to message.received only, on our one line, pinned to webhook version 2026-02-03
#   - if storing the secret fails, the new subscription is deleted again (the secret is returned only once)
set -euo pipefail
BASE="${BASE:-https://batteries.kinganlogic.com}"
TARGET="$BASE/linq/webhook?version=2026-02-03"
TOKEN="$(cat "${BNI_ADMIN_TOKEN_FILE:-$HOME/.config/bni/admin_token}")"
auth=(-H "authorization: Bearer $TOKEN")

LINE="$(curl -sS -f "${auth[@]}" "$BASE/admin/status" | python3 -I -c 'import json,sys;print(json.load(sys.stdin)["vars"]["LINQ_PHONE_NUMBER"])')"
echo "line: $LINE"

existing="$(curl -sS -f "${auth[@]}" "$BASE/admin/linq/line" | TARGET="$TARGET" python3 -I -c '
import json,os,sys
d=json.load(sys.stdin); subs=d["subscriptions"]; subs=subs.get("subscriptions",subs.get("data",[])) if isinstance(subs,dict) else subs
print(sum(1 for s in subs if s.get("target_url")==os.environ["TARGET"]))')"
if [ "$existing" != "0" ]; then echo "a subscription for $TARGET already exists; refusing to create another" >&2; exit 2; fi

resp="$(curl -sS -f -X POST "${auth[@]}" -H 'content-type: application/json' \
  -d "{\"targetUrl\":\"$TARGET\",\"phoneNumber\":\"$LINE\",\"events\":[\"message.received\"]}" "$BASE/admin/linq/register")"
id="$(printf '%s' "$resp" | python3 -I -c 'import json,sys;print(json.load(sys.stdin)["id"])')"

if printf '%s' "$resp" | python3 -I -c 'import json,sys;sys.stdout.write(json.load(sys.stdin)["signing_secret"])' \
   | npx wrangler secret put LINQ_WEBHOOK_SECRET >/dev/null 2>&1; then
  echo "registered subscription $id; LINQ_WEBHOOK_SECRET stored (value not displayed)"
else
  echo "storing the secret FAILED; deleting subscription $id so it can be retried" >&2
  curl -sS -f -X POST "${auth[@]}" -H 'content-type: application/json' -d "{\"id\":\"$id\"}" "$BASE/admin/linq/unregister" >&2 || true
  exit 1
fi
