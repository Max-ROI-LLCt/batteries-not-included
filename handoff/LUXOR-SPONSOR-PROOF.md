# Luxor sponsor proof: genuine sandbox execution for Batteries Not Included

Updated 2026-12-13 (Package 007). Public link: https://github.com/tlogandavis-crypto/batteries-not-included/blob/main/handoff/LUXOR-SPONSOR-PROOF.md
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

### Not verified (yet)
- **Session termination of `01a26db0-...`.** I have no Luxor credentials. Owner can check read-only: `node scripts/luxor-session-status.mjs 01a26db0-758e-735d-96a0-f9854b77441d` (hidden key prompt; creates/changes nothing). Expected: state `TERMINATED`, a cost of a fraction of a cent. Record the output here when run.
- **Deployed execution** (see section 2): the Worker has not yet run a real sandbox.

## 2. Deployed Worker integration (Worker 0.7.0)
**Status: built, tested locally, deployed dormant for everyone but the owner; no deployed sandbox execution has happened yet.**

- **SDK in a Worker does not work.** Evidence (`handoff/spikes/luxor-worker-compat/`): with the official SDK's default transport in workerd, a call fails with `The http2.connect method is not implemented`. The control plane accepts an injected fetch transport (reached `api.luxor.ai`, answered `unauthenticated` for a deliberately invalid key), but `exec` and file writes use a hard-coded `node:http2` data plane with a bidirectional `Run` RPC. The Luxor docs describe no REST/fetch interface.
- **What runs instead:** `src/luxor/client.ts`, a small fetch client for the Connect JSON protocol (CreateSession, WriteFile, Run, TerminateSession, GetSession). Wire shapes are taken from the SDK's own protobuf definitions. Checked only against a local fake (which runs the real parser) and in workerd end-to-end against a local stand-in: **whether Luxor accepts the half-duplex `Run` call over fetch is exactly what the first deployed run decides.** If it does not, `/ops/checks` records the failing stage and the CHECK reply says it could not finish; nothing is claimed.
- **Flow** (`CHECK`, or `CHECK 2`, `CHECK zeta`): reply 1 "Checking gift N against the maker's page in an isolated sandbox"; the Worker fetches the gift's maker page itself (HTTPS only, no private/metadata hosts, redirects re-validated, 6 MB / 6 s caps); one Luxor session (1 vCPU, 1 GiB, no inbound, no outbound for HTML, no secrets or env, 60 s lifetime ceiling); the parser runs inside it; the Worker accepts only findings whose quote is also present in its own copy of the document and whose type is named in the quote; the session is terminated and **termination is re-read from Luxor**; reply 2 states what the page says and whether the list changed. Only batteries are updated; maker evidence outranks photo guesses, the user's own statements outrank the maker; no double counting.
- **Provenance kept per CHECK:** private per gift (URL, SHA-256, bytes, mode, session id, VM ms, parser) and a content-free monitoring row (`/ops/checks`, token-gated): outcome, failure stage, timings, session id, termination status, maker host, 12-character hash prefix. No chat, user, gift or message data.
- **Staged rollout:** `CHECK_MODE=owner` (only messages from the owner's own number can run it; everyone else is told "CHECK isn't available yet"). Not mentioned in HELP, the welcome message or the landing page. Public only after a genuine deployed run succeeds and billing controls are confirmed.

### Proof to attach once the deployed run succeeds (to fill in, not to assume)
| Item | Value |
|---|---|
| Deployed Worker version | |
| Timestamp / Luxor session ID | |
| `/ops/checks` row (ok, mode, totalMs, vmMs, terminated) | |
| Termination confirmed by Luxor session status (owner script) | |
| Phone screenshot of the CHECK exchange (owner's own chat) | |

## 3. Honest limits
Document types: HTML, plain text, PDF (PDF needs the VM to install the pinned `pypdf==7.3.1`, which requires registry access and is untested on the free-credit network). Only battery statements; charging/assembly/app setup are not extracted. If no exact statement exists the answer is "no exact statement found", never a guess.
