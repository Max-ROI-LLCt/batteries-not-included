# Handoff — Execution Package 004 (first real exchange, sourced lookup, public surface)

Date: 2026-12-13 · Package commit: the commit that adds this file (`git log -1 -- handoff/LATEST.md`). Evidence: `SHIP-LOG.md` ("Execution Package 004"). Worker version 0.4.0.

## Status
- **Real exchange done once** (owner, Android RCS, real ZURU product): webhook accepted, photo read, 3 replies delivered. Receipt-to-first-reply **2,152 ms** (photo), 91 ms (START), vision 1,827 ms. Server-side measure, excludes carrier delivery.
- That exchange exposed 7 product problems (an invented "UNKNOWN" battery, UNKNOWN wording, long questions, unconfirmed prep shown as tasks, 3 messages for incomplete info, name misread, and **asking for a photo instead of looking it up**). All fixed and deployed; **the new flow has not yet been run on a real phone**.
- **Automatic sourced lookup** built: web search finds the product page, the Worker opens it itself, only page-verified quotes become facts (labeled maker's site / retailer listing), unverifiable claims are labeled estimates, nothing is invented. Live probe on the real product found the maker's page: **3 x AA, included**, and corrected the name.
- **Public surface live**: `/api/turns` (empty until real use), web test `/api/brain` + page UI, `/privacy`, MIRROR OFF, updated `/llms.txt`. Admin mutation/benchmark routes removed.
- **Not launched**: `PUBLIC_LAUNCH` unset (page shows no number/START), telemetry disabled.

## Acceptance gate for public launch
| Check | State |
|---|---|
| Webhook verified live (401 bad sig; real signed events accepted) | done |
| Real owner photo exchange, latency measured | done (old flow) |
| New flow (lookup, short replies) on a real phone | **needs owner (below)** |
| Public mirror, web test, privacy page live and verified | done |
| Admin mutation/benchmark routes removed | done; delete `ADMIN_TOKEN` at launch |
| Telemetry contract confirmed from the dashboard | **needs owner (below)** |
| Spend caps approved (lookup 150/day, web test 150 photos/day, 6/visitor) | **needs owner (below)** |

## Needs the owner (one reply)
1. **Retest on your phone** (about a minute): text `DELETE`, then `START`, then send the same ZURU box photo (front only). Expect: reply 1 "Gift 1: ... checking online", reply 2 from the maker's site "3 AA batteries: included", name corrected to "Robo Alive Brain Rot Brian". Tell me what you see. I am capturing the sanitized logs.
2. **Telemetry snippet**: open `/ms/build` -> "Connect your app" and paste the snippet **with the key removed** (I need `project_id` and the line that builds `hashed_person_id`). I will not send any ping until it matches the intended contract (`HMAC-SHA256(MS_INGEST_KEY, "<project_id>:linq:<sender>")` truncated to 24 hex), then I set `MS_PROJECT_ID` + `TELEMETRY_ENABLED=1`. `MS_INGEST_KEY` is already uploaded.
3. **Approve the caps**: online lookup 150/day (the Azure search tool bills per call, about 9k input tokens each), web test 150 photos/day and 6 per visitor, vision 300/day.
4. Confirm in the dashboard that +14152946420 is your assigned number.
Then I set `PUBLIC_LAUNCH=1`, delete `ADMIN_TOKEN`, enable telemetry, re-verify, and the family can start.

## Honest limits
Lookup accuracy is verified on one real product plus synthetic boxes, not a photo set. The web test and lookup have never been exercised by a stranger. Azure search availability/cost beyond the credits is unknown. Shelled board, Luxor CHECK, feedback gate, versions: not started (CHECK still a stub).
