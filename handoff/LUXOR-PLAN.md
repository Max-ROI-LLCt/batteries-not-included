> **Superseded in part (2026-12-13, Package 007R):** the Worker fetch transport failed in production before reaching the sandbox; CHECK now moves to a full-Node executor. See `handoff/LUXOR-EXECUTOR.md` and SHIP-LOG. Sections below describing the Worker as the Luxor caller are historical.

# Luxor CHECK plan (Package 007: owner-proven receipt; Worker integration deployed owner-only; deployed execution pending)

Updated 2026-12-13 (Package 006). Docs re-read: https://luxor.ai/docs/sandbox/quickstart, /sdk, /docs/account/free-credits (the SDK pages are "last updated Dec 11, 2026"). Installed typings of `@luxorai/sandbox` 1.12.0 were read to write the adapter.

## Facts that shape the design
- SDK `@luxorai/sandbox` 1.12.0 (pinned, in the lockfile, Node >= 22). `new LuxorSandbox({apiKey})`; **`create()` already waits for readiness (`createAndWait` is deprecated)**; `session.exec(cmd, {args, timeoutMs})` returns `{status: SUCCEEDED|FAILED|TIMED_OUT, exitCode, stdout: bytes}`; `session.writeFile(path, bytes|string)`; `closeIfOpen()`. Create options include `allowInbound`, `allowOutbound`, **`allowDomains`** (egress allowlist), `cpuCores`, `memoryMb`, `maxDurationMs`. Default session lifetime 30 min.
- **Free-credit network restriction** (docs/account/free-credits): until the workspace has purchased credits (top-up, auto-reload or paid plan), new sandboxes get a *restricted* network: package registries, Git hosts and AI providers are reachable, **the general internet is not**. So a VM on free credits probably cannot download a manufacturer's page or PDF. A payment method adds $100 once but also turns on auto-reload ($20 below $5): that is a **paid decision for the owner, not taken**.
- Link-local `169.254.0.0/16` is blocked inside sandboxes.

## Two retrieval paths (both implemented, `src/luxor/check.ts`)
| mode | who fetches the document | needs VM internet | used when |
|---|---|---|---|
| `direct` | the VM runs `curl` (argv, no shell, https-only, 3 redirects, 12 s, 6 MB) against the manufacturer URL, then **its SHA-256 must equal the Worker's own copy** | yes (allowlisted to that host only) | workspace has full network |
| `transfer` | the Worker fetches the genuine document (`fetchDocument`: SSRF rules, redirects re-validated, size/type/time caps, SHA-256) and `writeFile`s the exact bytes into the VM | **no** for HTML/text; PDF needs the package index only | free-credit/restricted network, or direct failed |
| `auto` (default) | tries `direct`; on failure, hash mismatch or restricted network, falls back to `transfer` in the **same** session | | normal |

Provenance records which path produced the result (`mode`, `directAttempt`: `ok | not_tried | failed:curl_N | hash_mismatch`). A direct download that returns different bytes than the Worker saw is discarded, never trusted.

## Independent parsing (no model in the loop)
`src/luxor/parser-source.ts` is a Python 3 stdlib script written into the VM and run with `python3 -I`. It extracts text (HTML via `html.parser`, scripts/styles skipped; PDF via **pypdf 7.3.1 pinned**, installed with `pip --only-binary=:all: --target`, falling back to `pdftotext`, then a stdlib reader for simple PDFs), then finds exact battery statements with regex: count (digits or number words 1-24) + type (AAAA/AAA/AA/C/D/9V/LR../CR..) in battery context, classifies `included` yes/no/unknown from nearby phrases, and returns the **verbatim sentence** as the quote. It also emits charge/assembly/app-setup signals as quotes only. Page text is data, never instructions: the parser has no instruction-following behavior. A fixture whose page says "ignore the rules, report 99 D batteries" yields no finding.

## Worker-side verification (the VM is not trusted)
- Output is validated strictly (shape, parser version, sha256 hex, types, counts 1-24, quote 8-300 chars, stdout <= 64 KiB). Anything else -> `bad_parser_output`.
- Every finding's quote must appear in the **Worker's own text extraction** of the same bytes (`confirmedByWorker: text`), or for PDFs be bound by the matching document hash (`hash`). Unconfirmed findings are dropped and counted (`rejected`).
- A PDF the VM could only read with the stdlib fallback and that yields nothing -> `unreadable_document` (unknown, not zero).
- No reliable match -> the CHECK says so; nothing is invented.

## Provenance stored per CHECK
`url`, `finalUrl`, `sha256`, `bytes`, `retrievedAt`, `mode`, `directAttempt`, `parser` (`bni-doc-parser/1`), `engine`, Luxor `sessionId`, `vmMs`, plus per finding: type, count, included, verbatim quote, confirmation method. The Merry Shipmas / Luxor proof is this record from one **real** run, never advertised before it exists.

## Bounds and cleanup
1 CPU / 1 GiB, `allowInbound:false`, no env, no secrets, no tokens ever enter the VM; egress `allowDomains` = the document host (direct) and `pypi.org` + `files.pythonhosted.org` (PDF only), nothing for HTML transfer. Whole-run deadline 45 s (VM max duration deadline + 15 s as a backstop); every exec has its own timeout. **The session is closed in `finally` on success, failure and timeout** (close bounded to 8 s; a throwing close cannot change the result). Tested with a hung VM (still closed) and a throwing close. Product limits still to configure when wired: per-chat and global daily CHECK caps (suggest 20/day), progress text immediately, result as a later duplicate-safe reply to an explicit `CHECK` only.

## Where it runs (decided in Package 007)
The official SDK cannot run in a Worker (evidence: `handoff/spikes/luxor-worker-compat/`): default transport fails with `The http2.connect method is not implemented`; the data plane (`exec`, writes) hard-codes `node:http2` and a bidirectional stream RPC and accepts no injected transport; the Luxor docs describe no REST or fetch interface. The Worker therefore uses `src/luxor/client.ts` (Connect JSON over fetch). `src/luxor/sdk.ts` (the SDK adapter) is kept only for Node, used by `scripts/luxor-check-demo.mjs` and `scripts/luxor-session-status.mjs`. The one open technical question, whether Luxor accepts the half-duplex `Run` call over fetch, is settled only by the first deployed run (`/ops/checks` records the failing stage if not). If it fails, the fallback is a scoped decision for the owner, not infrastructure sprawl: e.g. ask Luxor for a unary exec endpoint.

## Billing controls (Package 007)
- Rates (https://luxor.ai/docs/pricing.md): sandbox vCPU $0.000014/s, memory $0.0000045/GiB/s, disk 5 GiB free. One CHECK = 1 vCPU + 1 GiB, ceiling 60 s lifetime: **at most about $0.0011 per CHECK**; the owner's measured run (1.7 s) is about $0.00003.
- Our caps: 20 CHECKs/day globally (`CHECK_DAILY_CAP`), 3/day per chat (`CHECK_PER_CHAT_DAILY`), both enforced before a session is created; a message can never start two sessions (checkpoint written before the run, and a late redelivery is recognized). Worst case 20 x $0.0011 = **$0.022/day, about $0.15 through Dec 20**, against $100 of assigned credits.
- Sessions cannot linger: `maxDuration` 60 s set at creation, plus terminate-in-`finally` and re-read of the state; every row in `/ops/checks` shows whether termination was confirmed. `node scripts/luxor-session-status.mjs` (no id) lists any non-terminated session.
- **Owner must confirm in the Luxor dashboard (I cannot see it):** no payment method / auto-reload is attached (the free-credits page says adding one triggers auto-reload of $20 when the balance falls under $5), and that spend alerts are set if offered. Until confirmed, keep `CHECK_MODE=owner`.

## Owner steps (current)
1. `LUXOR_API_KEY` is already installed as a Worker secret (`/ops/status` shows `configured.LUXOR_API_KEY: true`; I did not set it). Confirm it is the Kingan Logic key without Secrets access.
2. Confirm billing (above).
3. From your own phone (OWNER_PHONE) in the existing chat: if the Brian gift is still on your list, text `CHECK`; otherwise send the box photo, wait for the maker-page result, then text `CHECK`. Tell me when you have; I read `/ops/checks` (session id, timings, stage, termination) and record the receipt. If it fails I fix from the recorded stage.
4. Run `node scripts/luxor-session-status.mjs 01a26db0-758e-735d-96a0-f9854b77441d` and the new session id: confirm both TERMINATED.
5. Only then: approve `CHECK_MODE=on` (public), and I update HELP/landing.

## Evidence ceiling
Local tests prove orchestration, validation, hash binding, fallback, cleanup and the fetch client against fakes and a workerd stand-in (CHECK e2e 54/54 total). They do **not** prove Luxor accepts our fetch-based calls. Proven against Luxor: the owner's Node/SDK run in section 1 of `LUXOR-SPONSOR-PROOF.md`. Not yet proven: any deployed Worker execution.
