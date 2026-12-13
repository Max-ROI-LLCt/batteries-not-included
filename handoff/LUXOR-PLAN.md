# Luxor CHECK plan (not started; needs owner inputs)

Date 2026-12-13. Checked https://luxor.ai/docs/sandbox/quickstart and /sdk (both "last updated Dec 11, 2026").

## Facts from the docs
- Package `@luxorai/sandbox` (npm, 1.12.0; legacy `@tenkicloud/sandbox`). Auth: workspace API key `lx_...` as bearer, read from `LUXOR_API_KEY`; default base `https://api.luxor.ai`.
- API: `const sandbox = new LuxorSandbox(); await using session = await sandbox.createAndWait({ name }); const r = await session.exec("bash", { args: ["-lc", "..."] }); stdoutText(r)`. `await using` closes the session.
- Dependencies: `@connectrpc/connect`, `@connectrpc/connect-node`, `ws`, `@bufbuild/protobuf`; engines node >= 22.

## Workers compatibility (spike, no key, nothing deployed)
In a throwaway directory outside this repo: the SDK bundles with `wrangler deploy --dry-run` (787 KiB) and imports and constructs under `wrangler dev --local` with `nodejs_compat`. **Not verified:** actual network calls (connect-node uses Node HTTP/2; Workers may not support it) and session lifecycle: that needs a real key. If calls fail, the fallback is the same Connect protocol over `fetch` via `@connectrpc/connect-web`, or a documented HTTPS path, in one small adapter file (`src/luxor/adapter.ts`), no new infrastructure.

## Design for `CHECK <gift>` (only after main flow is solid)
1. Resolve the exact product identity from the gift record (name + identifier).
2. Source discovery = the existing sourced lookup (web search tool + page URL). Only an `https` public host passes `checkPageUrl`.
3. Inside a fresh Luxor VM: `curl --max-time 8 --max-filesize 1500000 -L --max-redirs 3 <url>` (URL passed as a quoted argument, never interpolated into a script; no secrets in the VM; no page content ever executed), parse text/PDF with `pdftotext`/`python3 -I` already in the base image or installed from a pinned package, extract the quoted battery/tool lines, print JSON.
4. The Worker re-verifies the quote on the returned text, ties it to the product, and stores source URL, excerpt and the VM session id as provenance.
5. Bounds: 25 s wall clock, one VM per CHECK, per-chat and global daily caps, immediate progress text ("Checking the maker's manual in an isolated sandbox"), result sent as a separate duplicate-safe event, `finally` always closes the session. If nothing reliable: say so.
6. Proof for the challenge: the dashboard session record plus the stored provenance of one real run; never advertised before it exists.

## Needs from the owner
A Luxor workspace via https://luxor.ai/events/merry-shipmas, then `npx wrangler secret put LUXOR_API_KEY` typed in their own terminal; approval of a small daily cap (suggest 20 CHECKs/day); confirmation of free credits and billing behaviour. Until then: no network call to Luxor has been made.
