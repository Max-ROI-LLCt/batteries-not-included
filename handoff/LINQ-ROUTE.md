# Linq integration route and consolidated owner-action list

Prepared 2026-12-12 from the official docs (`llms-full.txt`, canonical OpenAPI `linq-api-v3.yaml` v1.0.0) plus a scratch compatibility test. Nothing here has touched a live Linq account. No secrets are recorded.

## 1. Verified facts

| Topic | Finding | Evidence |
|---|---|---|
| SDK on Workers | `@linqapp/sdk@0.90.2` (Apache-2.0) **bundles for Workers with no `nodejs_compat`**: 164 KiB / 42.7 KiB gzip. Runs under workerd. | Scratch project outside the repo: `wrangler deploy --dry-run` + `wrangler dev --local` |
| Webhook verification | `client.webhooks.unwrap(rawBody, { headers })` works under workerd: valid accepted; tampered body, 10-min-old timestamp, wrong secret and missing headers all rejected (`WebhookVerificationError`). **Gotcha:** pass `Object.fromEntries(request.headers)`, not the `Headers` object (a `Headers` object makes even valid signatures fail). | same scratch test, 6 cases |
| Send shape | `client.chats.messages.send(chatId, { message: { parts, idempotency_key } })` -> `POST /api/partner/v3/chats/{chatId}/messages`; bearer auth. Captured request only (custom `fetch`); **nothing was sent**. | same scratch test |
| Webhook payload | `message.received` (version `2026-02-03`): `data.chat.id`, `data.chat.is_group`, `data.chat.owner_handle.handle` (= **our line**, `is_me:true`), `data.sender_handle.handle`, `data.direction`, `data.parts[]` (`text` / `media`), `data.chat.health_status.status`, top-level `event_id` (dedup key). | docs sample |
| Media part | `{type:"media", id, url, filename, mime_type, size_bytes}`. Hosts: `cdn.linqapp.com`. Inbound HEIC/HEIF/TIFF is **already converted to JPEG** on iMessage lines. **Conflict in the docs:** the schema says the `url` is presigned and expires in **1 hour**; the guide says persistent-tier URLs are long-lived. Treat it as expiring and fetch immediately. Zero-day-retention lines carry real content only in the webhook and its retries. | OpenAPI `MediaPartResponse`; attachments + ZDR guides |
| Media limits | URL-based sends max 10 MB; pre-upload up to 100 MB. We never send media. Inbound: enforce our own cap (proposal 8 MB) and type allowlist (JPEG/PNG/GIF). | docs |
| Attachment deletion | `DELETE /v3/attachments/{id}` removes an attachment you own (persistent tier). We can delete the inbound photo after reading it. **Not yet verified** that inbound attachments can be deleted this way; test in the sandbox. | attachments guide |
| Webhook delivery | at-least-once; response timeout **10 s**; 5xx/429 retried with exponential backoff up to 1 h; 4xx (except 429) not retried; **dedupe on `event_id`**; single static source IP `54.157.59.12` (may allowlist, still verify signature). | webhooks guide |
| Subscription | `POST /v3/webhook-subscriptions` `{target_url (HTTPS, unique per account), subscribed_events[], phone_numbers[]}`; pin `?version=2026-02-03` on the URL. The **signing secret is returned once** and cannot be retrieved later. | OpenAPI |
| Opt-out | Linq blocks sends to an opted-out recipient with **403 / 2024**, but only for the exact keywords (STOP, UNSUBSCRIBE, OPTOUT, CANCEL, END, QUIT; case-sensitive; "OPT OUT" any casing). Conversational stops are *our* job. Even a courtesy confirmation is rejected unless that single request sets `override_optout: true` (once per opt-out, never in a retry loop). Gate on `chat.health_status` = `OPTED_OUT`; Linq clears it when the recipient writes again. | best-practices + `SendMessageToChatRequest` |
| Sandbox | Sign-up at `https://dashboard.linqapp.com/sandbox-signup/` (event page: `https://linqapp.com/s/events/merry-shipmas`). Error 2008: in sandbox the **recipient must message first** (matches our inbound-first design). Daily send cap and per-minute cap apply to sandbox. | error 2008, rate-limit docs |
| Claude plugin | `/plugin marketplace add linq-team/linq-ai`, `/plugin install linq@linq-ai`; exposes `search_docs` and `execute`. **`execute` runs against the live account and can send real messages**, so it is not installed. Use the plain docs + SDK instead. | AI-agents page |

## 2. Implementation route (build step 3, after owner actions below)

1. **Core change already made:** `Outbound.overrideOptout` is set only on the single STOP acknowledgement (tested). The sender applies `override_optout` to that one request only.
2. `src/linq/` adapter (no core imports of Linq):
   - `verify.ts`: `webhooks.unwrap(raw, { headers: Object.fromEntries(headers) })` on the exact raw body; 401 on any failure; our own 300 s timestamp check kept as a second guard.
   - `parse.ts`: validate with a strict allowlist: `event_type = message.received`, `webhook_version = 2026-02-03`, `direction = inbound`, `!sender.is_me`, `!chat.is_group`, `chat.owner_handle.handle === LINQ_PHONE_NUMBER`. Ignore everything else with 200.
3. `POST /linq/webhook`: verify -> derive stable chat id `HMAC(ID_SALT, normalized_sender)` -> `ChatDO.enqueue(event)` which, in **one SQLite transaction**, inserts `events(event_id PRIMARY KEY)` + a minimal pending job and sets an alarm -> `200` well under 10 s. Persistence failure -> `503` (retryable).
4. `ChatDO` (SQLite, one per direct chat) alarm: for each pending job, in order:
   typing indicator -> fetch media (https only, host `cdn.linqapp.com`, `redirect:"error"`, <=8 MB, type allowlist, 4 s timeout) -> vision call -> `handleEvent` (core) -> persist state **and** outbound plan atomically -> send each reply with its idempotency key -> `markSent` -> delete the inbound attachment -> delete the job's content. Bounded retries with backoff; a failed send is retried from the stored plan and **never re-applies the gift mutation**. An ambiguous send result is reconciled by re-sending with the same `idempotency_key`.
5. **Latency budget (target < 15 s):** typing indicator immediately; media <= 4 s; vision <= 8 s (hard timeout); send <= 2 s; if vision isn't back by ~12 s send a clarification ("still reading it, text again if nothing in a minute") and **don't count it as completion**. Record receipt-to-reply latency per event.
6. **Vision:** OpenAI Responses API, `store:false`, strict JSON schema = the core's `Extraction`, `OPENAI_MODEL` configurable (default `gpt-4.1-mini` per CLAUDE.md), validated by `parseExtraction` (fail closed). Photo text is untrusted data. Measure accuracy/latency on real photos before trusting it.
7. **Subscription:** `target_url = https://batteries.kinganlogic.com/linq/webhook?version=2026-02-03`, `subscribed_events = [message.received, message.failed, phone_number.status_updated]`, `phone_numbers = [<our line>]`. Created by a small script run **in the owner's terminal** that reads `LINQ_API_KEY` from the environment and pipes the returned signing secret straight into `wrangler secret put LINQ_WEBHOOK_SECRET` without printing it. Verify the line/project association (`GET /v3/phone_numbers`) before subscribing.
8. Telemetry to Merry Shipmas only for verified, deduplicated, eligible human inbound messages (CLAUDE.md contract), after confirming the project's "Connect your app" snippet.

## 3. Enterprise infrastructure that gives a real advantage (each needs approval before use; none enabled)

- **Cloudflare AI Gateway** in front of the OpenAI call: request logging, per-key rate limits and spend caps, retries/fallback. (Verify the OpenAI route and caps in the docs before enabling.)
- **WAF / rate-limiting rules + Turnstile** on the public `/api/brain` web test, plus the global durable daily budget the spec requires.
- **Workers Analytics Engine** for latency and event counters (privacy-safe, no identifiers).
- **Azure OpenAI** (your Azure credits) as the vision backend instead of OpenAI direct: same model family, credits-funded. CLAUDE.md forbids switching providers without authorization, so this is your call; the core is provider-independent either way.
- **Cloudflare Access** to protect any owner-only admin/diagnostic routes.
- Not recommended: R2/D1/Queues for chat state (the per-chat SQLite Durable Object already gives per-chat serialization and atomic transactions) and any persistence of photo bytes.

## 4. Consolidated owner-action list

**A. Linq access (needed first)**
1. Confirm Merry Shipmas / Linq enrollment and sign up for the sandbox: `https://linqapp.com/s/events/merry-shipmas` and/or `https://dashboard.linqapp.com/sandbox-signup/`.
2. Tell me the assigned **public line number** (not a secret). I will set it as `LINQ_PHONE_NUMBER` (the START button and number then appear).
3. Confirm whether your assigned line is iMessage-capable and which of your devices may message it first (sandbox: recipients must message first). Your non-iPhone will exchange SMS/RCS; a family iPhone gives the real iMessage proof.

**B. Secrets (you enter them; I never see or print them)**
4. `LINQ_API_KEY`: from the Linq dashboard. Use `npx wrangler secret put LINQ_API_KEY` in your terminal (hidden prompt) or the Cloudflare dashboard. Use a sandbox token.
5. `OPENAI_API_KEY` (or tell me to use Azure OpenAI instead; then the Azure endpoint/key names change).
6. `LINQ_WEBHOOK_SECRET`: produced by the subscription script (section 2.7); no manual copy.
7. `MS_INGEST_KEY` + `MS_PROJECT_ID` / `MS_PROJECT_SLUG`: after Merry Shipmas MCP auth and the dashboard snippet.
8. `OWNER_PHONE` (or explicit test-sender exclusion list) so your own tests never count as users.
9. `ID_SALT`: I can generate this privately (`openssl rand -hex 32 | wrangler secret put ID_SALT`) without printing it; say "go" to authorize.

**C. Approvals**
10. OpenAI (or Azure) spend cap for development and for the public web test; approve AI Gateway and WAF/Turnstile use (section 3).
11. One explicit approval for the step-3 release: set secrets, create the webhook subscription, and run the first owner photo exchange (this is the first real outbound message, to your own device).

**D. Parallel / independent**
12. Merry Shipmas MCP: `/mcp` -> `merry-shipmas` -> approve; then I call `ms_next_step` and verify the project's snippet.
13. Zone-level note for you: your zone injects a WebMCP bridge script and a Cloudflare analytics beacon snippet into HTML responses. Our CSP blocks the beacon (verified `csp` failure in a real browser) and allows only `/.webmcp/bridge.js`. If you do not want the analytics beacon injected on this hostname, that is a zone setting I did not touch.

## Addendum 2026-12-13 (Package 003) — corrections and facts verified against the live account
- The API key's account owns one line, **+14152946420** (ACTIVE, iMessage, HEALTHY). The earlier-quoted +14152946120 was wrong by one digit; config now uses the API value (owner to confirm).
- Linq error bodies are `{ "error": { status, code, message, doc_url }, "success": false }`; the SDK reads `code` from the inner `error`. `classifyError` relies on that (tested with the real shape).
- A validly signed but non-JSON body is rejected by the verifier as 401 (it parses the body), still fail-closed.
- Webhook registration is staged in `scripts/register-webhook.sh` (not yet run). Linq's own sandbox subscription (`chat.created` -> `webhook.linqapp.com/sandbox-welcome`) exists on the line and must not be removed.
