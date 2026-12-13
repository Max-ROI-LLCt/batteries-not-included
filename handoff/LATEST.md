# Handoff — Execution Package 008 (AWS Luxor executor): provisioned, one owner action left

Date: 2026-12-13 · Commit: the one that adds this file (`git log -1 --format=%H -- handoff/LATEST.md`) · **Live Worker still 0.7.0 (`c04e0d9e-5601-4102-a4d6-980cff92ef98`), CHECK owner-only, no executor configured on the Worker yet** · Details: `SHIP-LOG.md` (Package 008), `handoff/LUXOR-EXECUTOR.md`, `handoff/LUXOR-SPONSOR-PROOF.md`.

## Done
- AWS account 533850701692 / us-east-1 verified, then provisioned (collision-checked): Lambda `bni-luxor-exec` (nodejs22.x, 256 MB, 60 s, reserved concurrency 2), function URL **AWS_IAM**, execution role (own log group only), 14-day log group, dedicated invoker IAM user with a one-function policy. URL: `https://c27mzk6rpe3g5saoggn3kywpla0pxujt.lambda-url.us-east-1.on.aws/`.
- Controller corrections: both Lambda permissions with conditions; SigV4 (matches AWS's published test vector) + HMAC second layer; Luxor key never in argv; payload cap 4.5 M chars enforced before invoking; stage-by-stage timing instrumentation; latency gap analysed.
- Verified live: unsigned 403; signed invoker reaches the function; invoker cannot `Invoke` directly. Second owner Luxor receipt (session `01a26ddf-…`, bundle run, 3 AA) recorded.
- 443 tests, workerd e2e 54/54 (direct) and 52/52 (executor).

## Not done (blocked on the owner's hidden-prompt key entry)
Luxor key is not in the Lambda yet, so no sandbox has run through the deployed executor. Then still to do: Worker secrets (`CHECK_EXEC_SECRET`, `CHECK_AWS_KEY_ID`, `CHECK_AWS_SECRET`, piped from local files, never shown), Worker deploy with `CHECK_EXECUTOR_URL`, deletion of the Worker's `LUXOR_API_KEY`, then one phone CHECK (1 left today until 00:00 UTC). Public CHECK stays disabled. No final submission.

## The one executable action
`bash scripts/owner-luxor-key.sh` — hidden Luxor-key prompt -> Lambda env -> one real sandbox proof through the deployed executor (about $0.00002). Then tell me "passed" (or paste the receipt; it is also in `~/.config/bni/exec-proof.json`).
