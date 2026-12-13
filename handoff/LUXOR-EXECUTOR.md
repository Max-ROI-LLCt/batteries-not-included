# Luxor executor on AWS Lambda (Package 008)

Status 2026-12-13: **deployed executor proof PASSED (owner-run, real Luxor, session `01a26ded-6d83-7c8f-9fea-990003f88931`, terminated). Worker 0.8.0 is connected to it (`CHECK_EXECUTOR_URL`, three Worker secrets) and the Worker's own `LUXOR_API_KEY` is deleted. The Worker-to-executor call from a real chat (phone test) has not happened yet.** CHECK is owner-only (`CHECK_MODE=owner`) and unadvertised.

## Why this exists
Two production CHECKs failed at `ready:bad_data_plane_host` (our own endpoint allowlist; the Worker fetch transport was never exercised) and Connect's bidirectional streaming needs HTTP/2, which Workers' stubbed `node:http2` cannot give. The official `@luxorai/sandbox` SDK is proven from Node (owner receipts, below), so a tiny Node service runs it and the Worker calls it. Alternatives considered (Azure Functions, Cloudflare Containers, more fetch-transport work) are in the Package 007R notes in SHIP-LOG.

## Resources (all named `bni-luxor-exec*`; nothing else touched)
| Resource | Configuration |
|---|---|
| Lambda `bni-luxor-exec` | nodejs22.x, 256 MB, timeout 60 s, handler `index.handler`, code 197,844 bytes (bundle of `src/luxor-exec/lambda.ts`), **reserved concurrency 2**, env: `EXEC_SECRET` (+ `LUXOR_API_KEY` after the owner action) |
| Function URL | `https://c27mzk6rpe3g5saoggn3kywpla0pxujt.lambda-url.us-east-1.on.aws/` (public config), **AuthType AWS_IAM**; no resource-based policy and no public principal |
| IAM role `bni-luxor-exec-role` | trust: Lambda service. Inline policy: `logs:CreateLogStream`/`PutLogEvents` on its own log group only. No managed policies |
| Log group `/aws/lambda/bni-luxor-exec` | 14-day retention. The handler logs one content-free JSON line per run (session id, termination, stage timings) |
| IAM user `bni-luxor-exec-invoker` | no console password, no groups, no managed policies, one access key. Inline policy: `lambda:InvokeFunctionUrl` (condition `lambda:FunctionUrlAuthType=AWS_IAM`) and `lambda:InvokeFunction` (condition `lambda:InvokedViaFunctionUrl=true`), both only on this function's ARN |
The root login you use is not involved in application invocation. Provisioning used the existing authenticated CLI session (root, verified account 533850701692 first); no root access keys were created and your login method is unchanged. The invoker's access key lives in `~/.config/bni/invoker.json` (mode 600) until it is moved into the Worker secret store, then that file should be deleted.

## Authentication, two independent layers
1. **SigV4 as the invoker identity** (Lambda checks it before the function runs; unsigned requests never invoke it, so they cost nothing).
2. **HMAC-SHA256 over `timestamp.body`** with a random shared secret (60 s window), checked by the handler before it parses anything.
The Worker holds three secrets for this: `CHECK_AWS_KEY_ID`, `CHECK_AWS_SECRET`, `CHECK_EXEC_SECRET`. It refuses to send to a function URL without the AWS credentials (fail closed). SigV4 signer: `src/luxor/sigv4.ts` (WebCrypto only), verified against AWS's published example signature.

## Deployed proof receipt (2026-12-13T05:43:28.696Z, owner-run)
HTTP 200, ok, rejected 0, `matchesSentDocument` true, 3 AA included, session `01a26ded-6d83-7c8f-9fea-990003f88931` terminated. Stages (ms): create 659, mkdir 382, write parse.py 96, write doc 357, parse 305, close 128; runMs 1989; verify 591; executor total 2580; vmMs 1861; request round trip 3526 (Lambda init 431 + handler 2850 + ~245 network); document fetch 171. CloudWatch line and REPORT match (Duration 2849.84 ms, Billed 3281 ms, 114 of 256 MB). Full table: `handoff/LUXOR-SPONSOR-PROOF.md`.

## Production wiring (done)
Worker secrets `CHECK_EXEC_SECRET`, `CHECK_AWS_KEY_ID`, `CHECK_AWS_SECRET` were piped from the protected local files (never displayed); `CHECK_EXECUTOR_URL` is a public var in `wrangler.jsonc`; Worker 0.8.0. The Worker's direct `LUXOR_API_KEY` secret is deleted; the Lambda keeps its own copy. `/ops/status` shows `executor remote, configured true`, host only. `~/.config/bni/invoker.json` and `exec_secret` remain on this machine (mode 600): delete them once you are satisfied (`rm ~/.config/bni/invoker.json`; keep `exec_secret` only if `scripts/luxor-exec-selftest.mjs --url` is still wanted).

## Negative probes of the deployed endpoint (`node scripts/luxor-exec-probe.mjs <URL>`; no sandbox can start)
unsigned 403, wrong AWS secret 403, wrong HMAC 401, stale timestamp 401, SHA mismatch 400, oversize body 413, wrong version 400: 7/7.

## Verified live earlier (read-back, no Luxor involved)
- unsigned `POST` to the URL: **403** from AWS (function not invoked).
- signed as the invoker (the same signer the Worker uses): **reaches the function** (the handler answered 503 `not_configured` because no Luxor key is installed yet; 655 ms cold).
- invoker credentials attempting a direct `lambda:Invoke`: **AccessDenied**; `sts get-caller-identity` shows `user/bni-luxor-exec-invoker`.
- Lambda config read-back: runtime, memory, timeout, reserved concurrency 2 and AuthType AWS_IAM as in the table.

## Payload limits (AWS: 6 MB synchronous request payload, function URL wraps the request in an event JSON)
Documents are capped at 3,000,000 bytes (6 s fetch). Base64 of that is 4,000,000 characters + about 1 KB JSON. `MAX_REQUEST_BODY_CHARS = 4,500,000` is enforced by the Worker before sending (`payload_too_large` -> "document" reply, no invocation) and by the executor before parsing (413). Margin to the limit: 1.5 MB for the envelope, headers and JSON escaping. Tested.

## Latency: 1279 ms VM time vs 15966 ms wall time in the owner's receipt
- `vmMs` is measured inside `runCheck` from its start to the end of parsing: create, mkdir, two file writes, parse. It excludes session close, the termination re-read and SDK shutdown.
- The owner's self-test timer (`t0`) was started **before** the hidden API-key prompt in `--local` mode (code order in `scripts/luxor-exec-selftest.mjs` of that commit), so the 15966 ms includes however long the key was being typed, plus bundle import, SDK start-up, close, termination polling (up to 6 x 400 ms) and SDK shutdown. That explanation is from the code, not yet measured.
- Fix and instrumentation (no verification or cleanup was weakened): the self-test now excludes the prompt and reports `documentFetchMs`, `bundleImportMs`, `handlerMs`/`requestMs`; the executor returns `timings.stages` (create, write:parse.py, write:doc.bin, exec:mkdir, exec:parse, close), `verifyMs`, `runMs`, `totalMs`, and logs them with `coldStart`/`initMs`/`shutdownMs`. The SDK is constructed per invocation and closed after, so no connection survives a Lambda freeze. The first deployed run will give the real breakdown; it is reported in the proof table.

## Cost (unchanged estimate)
Lambda about USD 0.00002 per CHECK, inside the free tier; Luxor about USD 0.00002 observed, ceiling about 0.0011; at most 20 CHECKs/day by the Worker's global cap, 3 per chat; reserved concurrency 2 bounds parallel sandboxes. Luxor auto-reload is disabled by the owner.

## (Historical) the one owner action, now done
`bash scripts/owner-luxor-key.sh` (hidden Luxor-key prompt -> Lambda environment -> one real proof run through the deployed executor). Prints and saves a sanitized receipt (`~/.config/bni/exec-proof.json`). Afterwards, with your word that it passed, I: verify the CloudWatch line and Luxor session, put the three Worker secrets in place (piped from local files, never displayed), deploy the Worker with `CHECK_EXECUTOR_URL`, delete the Worker's direct `LUXOR_API_KEY`, and only then ask for one phone CHECK (1 left today until 00:00 UTC).

## Teardown
`bash scripts/aws-luxor-exec.sh --teardown` removes exactly the resources above and the local invoker file.

## Risks
- The executor itself is now proven live; the Worker's signed call to it from a chat is proven only by tests and workerd e2e until the phone test.
- `verify()` matches the state string `TERMINATED` as seen in the owner's status receipt.
- The Luxor key sits in the Lambda environment (encrypted at rest; visible to AWS account administrators).
