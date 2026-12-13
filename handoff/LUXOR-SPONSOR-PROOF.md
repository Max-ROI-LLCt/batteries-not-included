# Luxor sponsor proof: genuine sandbox execution for Batteries Not Included

Updated 2026-12-13 (Package 007R). Public link: https://github.com/tlogandavis-crypto/batteries-not-included/blob/main/handoff/LUXOR-SPONSOR-PROOF.md
Everything below says who observed it and what is still unverified. Nothing here is a mock presented as live.

## 1. Receipt: first genuine Luxor sandbox execution (owner-run, transfer mode)
Observed by the owner in their own terminal with `scripts/luxor-check-demo.mjs --run`, Kingan Logic workspace, API key without Secrets access. Reported to the project; the Luxor session record itself is in the owner's workspace.

| Field | Value |
|---|---|
| Timestamp | 2026-12-13T04:36:52.299Z |
| Luxor session ID | `01a26db0-758e-735d-96a0-f9854b77441d` |
| Total execution | 1866 ms (VM execution 1708 ms) |
| Mode | `transfer` (the Worker-side fetcher retrieved the document; its exact bytes were written into the VM; the VM never needed general internet) |
| Source document | https://zurutoys.com/en-US/products/robo-alive-brain-rot-brian-71172 |
| Document size / SHA-256 | 224012 bytes / `07e5df4dd17f4ec0c072138c452bdea507f827b80d6d0ded043033354580ce6a` |
| Parser / engine | `bni-doc-parser/1` / `html.parser` (deterministic Python 3 stdlib, no model) |
| Result | AA x 3, included |
| Worker confirmation | `confirmedByWorker: text`, rejected findings: 0 |
| Identifiers in the extracted evidence | item 71172, UPC 193052098443 |

### What I (Claude Code) independently verified about that receipt
- **Same document.** On 2026-12-13 ~05:00 UTC I re-fetched the same URL with `curl`: HTTP 200, `text/html`, **224012 bytes, SHA-256 `07e5df4d...0ce6a`, identical to the receipt.** Anyone can repeat this:
  ```
  curl -sL "https://zurutoys.com/en-US/products/robo-alive-brain-rot-brian-71172" | wc -c          # 224012
  curl -sL "https://zurutoys.com/en-US/products/robo-alive-brain-rot-brian-71172" | sha256sum      # 07e5df4dd17f4ec0c072138c452bdea507f827b80d6d0ded043033354580ce6a
  ```
  (If the manufacturer changes the page later the hash will differ: that is exactly why the hash is part of the provenance.)
- **Same answer from the same parser.** Running the identical parser source and the Worker's confirmation on that exact document locally (real python3, **not Luxor**) gives AA x 3 included, confirmed, 0 rejected, and the Worker's own text extraction finds item 71172 and UPC 193052098443. This corroborates the result but is not Luxor evidence.

### Termination and billing: now verified (owner-run, read-only, real Luxor API)
The owner ran `scripts/luxor-session-status.mjs` against the real API. Result for the receipt session:

| Field | Value |
|---|---|
| Session | `01a26db0-758e-735d-96a0-f9854b77441d` (name `bni-check-188f0ae7`) |
| State | **TERMINATED** |
| Billing status | **FINAL** |
| Total | **USD 0.000019** (CPU 0.000014 + memory 0.000005) |
| Billed running seconds / paused seconds | 1 / 0 |
| Billing as of | 2026-12-13T04:37:51.418Z |

This closes the outstanding termination and cost verification for that session. Automatic reload is disabled; no purchases are authorized.

### Not verified (yet)
- **Deployed execution** (see section 2): no production CHECK has run a real sandbox yet (two attempts failed before any sandbox work; see below).

### Second genuine execution: the exact built Lambda bundle (owner-run, 2026-12-13)
The owner ran the locally built executor bundle (`dist/luxor-exec/index.mjs`, 926,041 bytes; deployment ZIP 197,388 bytes) in-process with `scripts/luxor-exec-selftest.mjs --local --run` against the real Luxor API using the official SDK:

| Field | Value |
|---|---|
| Timestamp | 2026-12-13T05:28:19.148Z |
| HTTP / result | 200, `ok: true`, `rejected: 0`, `matchesSentDocument: true` |
| Session | `01a26ddf-8eb9-7bd2-8ab6-91af364ead38` |
| Termination | verified terminated (re-read from Luxor by the executor) |
| Total wall time / VM time | 15966 ms / 1279 ms (see the latency note in `handoff/LUXOR-EXECUTOR.md`: the self-test timer then included the hidden key prompt) |
| Finding | 3 AA batteries, included |
| Document | 224,012 bytes, SHA-256 `07e5df4dd17f4ec0c072138c452bdea507f827b80d6d0ded043033354580ce6a` |
| Mode / parser / engine | transfer / `bni-doc-parser/1` / `html.parser` |
| Source | https://zurutoys.com/en-US/products/robo-alive-brain-rot-brian-71172 |

Reported to the project by the owner (their terminal; the Luxor session record itself is in their dashboard). Same document hash and result as the first receipt.

### Third genuine execution: the DEPLOYED Lambda executor (owner-run, 2026-12-13)
`scripts/owner-luxor-key.sh` installed the Luxor key in the Lambda, then `scripts/luxor-exec-selftest.mjs --url` sent one SigV4-signed (dedicated invoker identity) + HMAC request to the AWS_IAM function URL. Sanitized receipt as saved in `~/.config/bni/exec-proof.json`:

| Field | Value |
|---|---|
| Timestamp | 2026-12-13T05:43:28.696Z (executor `retrievedAt` 05:43:27.884Z) |
| AWS | account 533850701692, us-east-1, Lambda `bni-luxor-exec` (Node 22, 256 MB, reserved concurrency 2) |
| HTTP / result | 200, `ok: true`, `rejected: 0`, `matchesSentDocument: true` |
| Session | `01a26ded-6d83-7c8f-9fea-990003f88931`, **terminated** (re-read from Luxor by the executor) |
| Document | 224,012 bytes, SHA-256 `07e5df4dd17f4ec0c072138c452bdea507f827b80d6d0ded043033354580ce6a` (same as the earlier receipts), fetched in 171 ms |
| Finding | `AA x 3, included: yes`, quote: "...Specifications Item number 71172 Recommended age 3+ Batteries 3 x AA required, included Package size ... UPC 193052098443" |
| Mode / parser / engine | transfer / `bni-doc-parser/1` / `html.parser` |
| Source | https://zurutoys.com/en-US/products/robo-alive-brain-rot-brian-71172 |

**Stage timings (ms), preserved in full:** create 659, exec:mkdir 382, write:parse.py 96, write:doc.bin 357, exec:parse 305, close 128 -> `runMs` 1989; termination verification (`verifyMs`) 591; executor `totalMs` 2580; `vmMs` (inside runCheck) 1861; authenticated request round trip 3526; document fetch 171. **Independent corroboration (CloudWatch, read by Claude Code with the AWS CLI):** `/aws/lambda/bni-luxor-exec` has the matching log line (same session id, `terminated`, identical stage list, `coldStart: true`, `initMs` 15, `shutdownMs` 1, `handlerMs` 2820) and the Lambda REPORT: Duration 2849.84 ms, Init Duration 431.11 ms, Billed 3281 ms, Max memory 114 MB of 256. Accounting of the 3526 ms: Lambda init 431 + handler 2850 = 3281, plus about 245 ms network and TLS. The earlier 15966 ms figure was dominated by the key prompt in the old self-test timer (now excluded). Luxor-side termination/billing for this session can be read with `node scripts/luxor-session-status.mjs 01a26ded-6d83-7c8f-9fea-990003f88931` (I do not hold a Luxor key; not done by me).

**Negative probes of the deployed endpoint (`scripts/luxor-exec-probe.mjs`, no sandbox can start):** unsigned 403; wrong AWS secret 403; wrong HMAC 401; stale timestamp 401; SHA mismatch 400; body over the 4.5 M-char cap 413; wrong protocol version 400: 7/7 as expected.

### Fourth execution, and the first production phone round trip (owner phone -> Worker -> Lambda -> Luxor -> phone), 2026-12-13
The owner texted `LIST`, then `CHECK 1`, from an Android phone over RCS in the existing chat. The conversation they saw: "1 gift: 1 ready. Robo Alive Brain Rot Brian: ready. 3 AA batteries included in the box." then, after the progress message, "Checked in an isolated sandbox: the maker's page for Robo Alive Brain Rot Brian (item 71172) says 3 AA batteries (included)." with the exact manufacturer URL and "That matches your list, so nothing changed." (reported by the owner from the phone; the screenshot clock is not used for timing).

**Operational evidence read by Claude Code afterwards:**
| Source | Evidence |
|---|---|
| Worker webhook arrival log (`/ops/webhooks`) | inbound `message.received` queued at 17:08:03Z (LIST) and 17:08:17Z (CHECK 1); no rejected or duplicate deliveries around them |
| Worker `/ops/checks` row | 2026-12-13T17:08:21Z, `ok: true`, mode `transfer`, 1 finding, 0 rejected, `totalMs 3593`, `vmMs 1781`, session `01a27060-7472-7544-8ca4-68cacc173195`, `terminated: terminated`, host `zurutoys.com`, document fingerprint `07e5df4dd17f` (first 12 hex of the SHA-256 `07e5df4d...0ce6a` seen in every receipt; the Worker stores only the prefix, the executor compared the full hash and the Worker re-checked it) |
| AWS CloudWatch `/aws/lambda/bni-luxor-exec` | one run at 17:08:21.3Z, same session id, `terminated`, `coldStart: true`; stages (ms): create 579, exec:mkdir 523, write:parse.py 94, write:doc.bin 373, exec:parse 136, close 114; `verifyMs` 573; `runMs` 1895; executor `totalMs` 2468; `handlerMs` 2707. Lambda REPORT: Duration 2750.19 ms, Init 422.45 ms, Billed 3173 ms, 114 of 256 MB |
| Worker aggregate metrics (`/ops/metrics`) | `check` kind: 3 runs recorded (2 earlier failures, 1 ok), p95 3605 ms for the Worker-side check run |

**Latency, from operational evidence:** inbound CHECK received 17:08:17Z, check recorded complete 17:08:21Z, so receipt-to-result is about 4 s (whole-second clocks: 4 s plus or minus 1 s; the reply send time itself is not recorded in the check row); the Worker-side check call took 3593 ms of which the executor handler was 2707 ms (cold start included, init 422 ms) and 1895 ms was inside the sandbox work. The progress message goes out before the run starts. **Evidence ceiling:** the phone text content comes from the owner's report; nothing here proves what the phone displayed beyond that. Luxor's own dashboard/status for session `01a27060-...` was not read by me (no Luxor key); the executor re-read the session state from Luxor and reported `terminated`.

## 2. Production attempts and the repair (Package 007R)
**Status (2026-12-13): two genuine owner CHECK attempts over Android RCS failed in the Worker; neither reached any sandbox command. Repair built and tested locally; not yet deployed or run.**

| Attempt | Time (UTC) | Session | Failure stage | Total | Termination |
|---|---|---|---|---|---|
| 1 | 2026-12-13T05:09:33Z | `01a26dce-63b3-70cc-a643-5fd13675b9df` | `ready:bad_data_plane_host` | 1258 ms | terminated (re-read from Luxor) |
| 2 | 2026-12-13T05:11:28Z | `01a26dd0-265f-71d0-9c70-9758c23233ad` | `ready:bad_data_plane_host` | 1161 ms | terminated (re-read from Luxor) |

(Both rows are from the live `/ops/checks`; document SHA-256 prefix `07e5df4dd17f`, the same Zuru page as the receipt.) **Cause:** my own safety check rejected the data-plane endpoint Luxor returned (it required a hostname under `luxor.ai`; my local fake had invented a matching hostname, the real endpoint evidently differs). The failure was in *our host policy*, so the half-duplex `Run` transport was never exercised and **the fetch transport is neither proven nor disproven**. The VMs were created, correctly cleaned up within about a second, and cost a negligible amount (owner can read exact billing with the status script).

**Decision.** Connect's protocol specification requires HTTP/2 for bidirectional streaming, and Workers' `node:http2` is a stub, so even with the host check fixed the Run call is a credible incompatibility and cannot be debugged cheaply by repeated production attempts. CHECK therefore moves to the supported path: **a small full-Node executor that uses the already-proven official SDK**, called by the Worker over a signed HTTPS request. The Worker's fetch client stays in the repo as an unused fallback.

## 2a. Executor architecture (deployed to AWS 2026-12-13; executor proof PASSED; production phone round trip PASSED; public release 2026-12-13)
`src/luxor-exec/core.ts` (platform-neutral handler), `src/luxor-exec/lambda.ts` (AWS Lambda function-URL adapter), `src/luxor/remote.ts` + `protocol.ts` (Worker side and shared signing), bundle by `scripts/build-luxor-exec.mjs` (197 KB zip).
- The Worker still fetches the maker page itself (SSRF-bounded) and hashes it; it sends only the public document bytes, never a user, chat, number or message. The request is signed: HMAC-SHA256 over `timestamp.body`, 60-second window, constant-time compare, checked before parsing anything.
- The executor recomputes the SHA-256, rejects mismatches, caps concurrency, then runs the same `runCheck` in **transfer mode** (no inbound, no outbound for HTML, no env, no secrets, 1 vCPU / 1 GiB / 60 s ceiling) with the official SDK, closes the session, and re-reads the session state from Luxor.
- **The Worker does not trust the executor**: it re-confirms every returned quote against its own copy of the document, requires the returned SHA-256 and byte count to equal what it sent, and records the executor's session id and termination as reported. Duplicate-event protection, per-chat/global caps and the checkpoint-before-run are unchanged (they live in the processor, upstream of this transport).
- With the executor configured the Worker no longer needs the Luxor key (least privilege).
- Local evidence: 11 new executor tests (signature window, replay, SHA mismatch, concurrency, fabricated finding rejected, identity mismatch, mid-run failure still records the session and termination, Luxor auth refusal leaks nothing); workerd end-to-end with a signed local stand-in 52/52; the built bundle run with a deliberately invalid Luxor key reaches Luxor through the real SDK and fails cleanly (`UnauthorizedError`, no session). **None of this is live Luxor evidence.**

### Worker-side CHECK behaviour (same for both transports)

- **SDK in a Worker does not work.** Evidence (`handoff/spikes/luxor-worker-compat/`): with the official SDK's default transport in workerd, a call fails with `The http2.connect method is not implemented`. The control plane accepts an injected fetch transport (reached `api.luxor.ai`, answered `unauthenticated` for a deliberately invalid key), but `exec` and file writes use a hard-coded `node:http2` data plane with a bidirectional `Run` RPC. The Luxor docs describe no REST/fetch interface.
- **First attempt (Worker 0.7.0, superseded):** `src/luxor/client.ts`, a small fetch client for the Connect JSON protocol (CreateSession, WriteFile, Run, TerminateSession, GetSession). Wire shapes are taken from the SDK's own protobuf definitions. Checked only against a local fake (which runs the real parser) and in workerd end-to-end against a local stand-in: **whether Luxor accepts the half-duplex `Run` call over fetch is exactly what the first deployed run decides.** If it does not, `/ops/checks` records the failing stage and the CHECK reply says it could not finish; nothing is claimed.
- **Flow** (`CHECK`, or `CHECK 2`, `CHECK zeta`): reply 1 "Checking gift N against the maker's page in an isolated sandbox"; the Worker fetches the gift's maker page itself (HTTPS only, no private/metadata hosts, redirects re-validated, 6 MB / 6 s caps); one Luxor session (1 vCPU, 1 GiB, no inbound, no outbound for HTML, no secrets or env, 60 s lifetime ceiling); the parser runs inside it; the Worker accepts only findings whose quote is also present in its own copy of the document and whose type is named in the quote; the session is terminated and **termination is re-read from Luxor**; reply 2 states what the page says and whether the list changed. Only batteries are updated; maker evidence outranks photo guesses, the user's own statements outrank the maker; no double counting.
- **Provenance kept per CHECK:** private per gift (URL, SHA-256, bytes, mode, session id, VM ms, parser) and a content-free monitoring row (`/ops/checks`, token-gated): outcome, failure stage, timings, session id, termination status, maker host, 12-character hash prefix. No chat, user, gift or message data.
- **Staged rollout:** `CHECK_MODE=owner` (only messages from the owner's own number can run it; everyone else is told "CHECK isn't available yet"). Not mentioned in HELP, the welcome message or the landing page. Public only after a genuine deployed run succeeds and billing controls are confirmed.

AWS side (live, read back 2026-12-13): Lambda `bni-luxor-exec`, function URL with **AWS_IAM** auth and SigV4 as a dedicated least-privilege invoker identity, HMAC as a second layer; unsigned request 403, signed request reaches the function, invoker's direct `Invoke` denied. Details and resource table: `handoff/LUXOR-EXECUTOR.md`.

### Proof table (filled 2026-12-13)
The Worker's own signed call from a real chat is now proven by the fourth execution above.
| Item | Value |
|---|---|
| Deployed Worker version | 0.9.0 `c912586e-865c-4352-a1ce-1cfcbd4a91f6` (public CHECK); the phone test ran on 0.8.0, `1f2e8f55-5411-46bb-9ac6-36b5ba3d21da` (deployed 2026-12-13T05:46Z with `CHECK_EXECUTOR_URL`); after the Worker's direct Luxor secret was deleted: `31e6be6f-39cf-4bd1-8a1f-f4eee25d6518` |
| Timestamp / Luxor session ID | 2026-12-13T17:08:21Z / `01a27060-7472-7544-8ca4-68cacc173195` |
| `/ops/checks` row (ok, mode, totalMs, vmMs, terminated) | ok, transfer, 3593 ms, 1781 ms, terminated |
| Termination confirmed by Luxor session status (owner script) | executor re-read from Luxor: terminated; owner script for this session not yet run |
| Phone screenshot of the CHECK exchange (owner's own chat) | owner has it; text recorded above from the owner's report. Screenshot is not stored in the public repo |

## 2b. Public release (Worker 0.9.0, 2026-12-13)
`CHECK_MODE=on`: any chat can text CHECK; HELP, the home page ("Not sure? Text CHECK.") and the privacy notice describe it in plain language. Unchanged: 20/day global and 3/day/chat caps, SigV4 + HMAC to the executor, exact document hashing, deterministic parser, the Worker's own quote confirmation, duplicate protection (checkpoint before the paid run; redelivery spends nothing), verified termination. **Evidence ceiling:** one outside-user CHECK has not happened yet; the live proof is the owner's. A public-release check from a second person is a good follow-up and is not claimed.

## 3. Honest limits
Document types: HTML, plain text, PDF (PDF needs the VM to install the pinned `pypdf==7.3.1`, which requires registry access and is untested on the free-credit network). Only battery statements; charging/assembly/app setup are not extracted. If no exact statement exists the answer is "no exact statement found", never a guess.
