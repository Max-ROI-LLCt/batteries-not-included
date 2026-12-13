# Luxor CHECK plan (code prepared, never run against Luxor; needs the owner's workspace key)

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

## Where it runs (decision needed, not taken)
`src/luxor/sdk.ts` adapts the real SDK to the orchestrator and is **not imported by the Worker** (the deployed bundle is unchanged). The SDK is Node-oriented (connect-node HTTP/2 + ws). A throwaway spike showed it bundles and constructs under workerd with `nodejs_compat`, but real network calls from a Worker are **unverified**. Options once a key exists: (1) run the owner's first real CHECK from Node with `scripts/luxor-check-demo.mjs` to get genuine proof; (2) then try the same adapter inside a Worker; if connect-node fails there, a small `connect-web`/`fetch` adapter behind the same `SandboxClientLike` interface. No new infrastructure either way.

## Owner steps
1. Create the Luxor workspace (https://luxor.ai/events/merry-shipmas) and an `lx_` key. Do not paste it in chat.
2. In your own terminal: `node scripts/luxor-check-demo.mjs <manufacturer URL or PDF> --mode auto` (dry run, shows the Worker-side retrieval and hash), then add `--run` (creates one real sandbox session; hidden key prompt; prints the sanitized receipt). Try `--mode direct` to learn whether your workspace's network is restricted.
3. Decide whether to purchase credits/add a payment method (unlocks full network, may auto-reload): not required, the transfer path works without it.
4. Later: `npx wrangler secret put LUXOR_API_KEY` only if CHECK is wired into the Worker, and approve a daily cap.

## Evidence ceiling
Tests use a local fake VM that runs the real parser in real python3 (21 tests). That proves the orchestration, validation, hash binding, fallback and cleanup logic, **not Luxor**. No Luxor API call has been made.
