# Handoff — Execution Package 003 (live Linq integration: built, deployed dark)

Date: 2026-12-13 · Base: `2715f43` · Package commit: the commit that adds this file (`git log -1 -- handoff/LATEST.md`).
Evidence and commands: `SHIP-LOG.md` ("Execution Package 003"). Benchmark: `scripts/bench/RESULTS.md`. Route: `handoff/LINQ-ROUTE.md`.

## Status: code complete and deployed but NOT live
The Worker is deployed (version `12a0d59b-b954-4c41-902a-7be939cd4f6b`, package 0.3.0) and fails closed: `POST /linq/webhook` returns 503 until a signing secret exists; the page shows no number or START button until `PUBLIC_LAUNCH=1`. No Linq subscription, no outbound message, no live photo exchange has happened. **Everything below "local" is fixture/mocked, not live proof.**

| Check | Result |
|---|---|
| `npm run check` | tsc clean, 202/202 vitest |
| `npm run smoke:local` | 21/21 (workerd) |
| `npm run e2e:local` | 25/25 (workerd + SQLite DO + alarms, LOCAL mocks of Linq/CDN/Azure) |
| Live: `/api/health` | 200 v0.3.0 storage ok |
| Live: unsigned `POST /linq/webhook` | 503 (not yet configured) |
| Live: `/admin/*` without token | 404 |
| Live: landing page | no number, no `sms:` link |

## Decisions needing the controller/owner
1. **PHONE NUMBER MISMATCH (blocker for launch).** Linq's API says the account's only line is **+14152946420** (ACTIVE, iMessage, HEALTHY). The owner's message said +14152946120. I used the API value everywhere. Owner: confirm 420 is the number you were assigned.
2. **Vision deployment:** `npl-q1-gpt54mini-20260317` chosen (synthetic benchmark: 27/27 for all six candidates; p50 1.3 s, p95 1.8 s, the fastest). Synthetic renders only; real-photo accuracy unmeasured. The twin `npl-q1-drvde-gpt54mini-600k` was left alone (looks purpose-specific). Say if you prefer another.
3. **Merry Shipmas project does not exist** (`ms_next_step`: "You have no project yet"). I did not create it. Owner creates it in the dashboard (or approves `ms_update_project {create:true}`), then provides `MS_PROJECT_ID`, `MS_PROJECT_SLUG`, and enters `MS_INGEST_KEY` directly. Telemetry is not built until then.
4. **Spend caps:** `VISION_DAILY_CAP`=300 vision calls/day (~1.7k input + 120 output tokens each), 60 inbound messages/hour/chat. Approve or change.

## Consolidated go-live approvals (one reply covers all)
- (a) Confirm the line number above.
- (b) Approve registering the Linq webhook: `scripts/register-webhook.sh` (subscribes `message.received` only, on the one line, version 2026-02-03, target `https://batteries.kinganlogic.com/linq/webhook`; stores the signing secret straight into `LINQ_WEBHOOK_SECRET` without displaying it; refuses duplicates; rolls back the subscription if storing fails). Linq's own sandbox subscription is left untouched.
- (c) Approve the first real exchange: you text START from your own phone to the line (sandbox rule: the user must message first), then send one real gift-box photo. The Worker replies only to you. I will record sanitized logs and the real receipt-to-reply latency.
- (d) Approve flipping `PUBLIC_LAUNCH=1` (shows the number and START button) only after (c) works.
- (e) Spend cap (item 4). Optionally a real photo set from you/family to re-benchmark.

## Not done (honest list)
Real-photo accuracy; real latency; Linq media URL lifetime; whether STOP's `override_optout` acknowledgement is accepted by Linq; `/api/turns` mirror, `/api/brain`, telemetry, BOARD (Shelled), CHECK (Luxor); text answers to clarifications ("it takes 4 AA") are not parsed (only follow-up photos correct a gift); privacy copy must be finalised when the mirror exists; `ADMIN_TOKEN` should be deleted after launch (`wrangler secret delete ADMIN_TOKEN` disables every `/admin/*` route; regenerate by `wrangler secret put`).

## Next executable action
On approval (a)-(c): `bash scripts/register-webhook.sh`, then owner texts START and a photo; I then read `wrangler tail` (sanitized event logs only) and `/admin/metrics`, record the real latency in SHIP-LOG, and fix whatever the first real exchange reveals.
