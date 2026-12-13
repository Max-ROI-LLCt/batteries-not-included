# Handoff — Execution Package 007R (production Luxor transport repair)

Date: 2026-12-13 · Commit: the one that adds this file (`git log -1 --format=%H -- handoff/LATEST.md`) · **Live Worker is still 0.7.0 (`c04e0d9e-5601-4102-a4d6-980cff92ef98`); nothing deployed or provisioned in this package** · Detail: `SHIP-LOG.md` (Package 007R) · `handoff/LUXOR-EXECUTOR.md` · `handoff/LUXOR-SPONSOR-PROOF.md`.

## Status
- **Termination and billing for the owner's receipt session are verified** (TERMINATED, billing FINAL, USD 0.000019). Recorded in SHIP-LOG and the sponsor proof.
- **Two production CHECK attempts failed**, read from `/ops/checks`: sessions `01a26dce-63b3-70cc-a643-5fd13675b9df` (05:09:33Z, 1258 ms) and `01a26dd0-265f-71d0-9c70-9758c23233ad` (05:11:28Z, 1161 ms), both `ready:bad_data_plane_host`, both terminated. Cause: my own data-plane host allowlist rejected the endpoint Luxor returned; the Run transport was never exercised. The fake I tested against had invented a matching hostname, so the tests could not catch it.
- **Repair built locally:** a full-Node executor (official SDK, AWS Lambda adapter) called by the Worker over an HMAC-signed request; Worker re-confirms all findings and the document hash. Transfer mode, parsing, evidence, duplicate protection, caps and cleanup unchanged. Tests 434/434; workerd e2e in both transports (executor mode 52/52); built bundle fails cleanly against Luxor with an invalid key. **No live evidence for the executor yet.**
- CHECK stays owner-only (`CHECK_MODE=owner`) and unadvertised. The 2 failed attempts count toward the per-chat limit (1 left until 00:00 UTC). Main Linq service untouched. No final submission.

## Owner decisions / actions (in order; details in `handoff/LUXOR-EXECUTOR.md`)
1. Approve a minimal AWS Lambda executor in the AWS account `533850701692` (**confirm it is the intended account**): about $0, ceiling well under $1 through the contest. Or tell me to use Azure/another host.
2. Optional first proof, about $0.00002: `node scripts/build-luxor-exec.mjs && node scripts/luxor-exec-selftest.mjs https://zurutoys.com/en-US/products/robo-alive-brain-rot-brian-71172 --local --run` and paste the output.
3. `scripts/deploy-luxor-exec.sh` (dry run) then `--apply`; `npx wrangler secret put CHECK_EXEC_SECRET`; approve the Worker deploy with `CHECK_EXECUTOR_URL`.
4. `node scripts/luxor-exec-selftest.mjs <maker URL> --url <function URL> --run`. **No phone test requested until this passes.**
5. Carried over: Shelled export, Ray at Linq, genuine iMessage from a family iPhone, 2/2/1 feedback gate (Wed 16 Dec 09:00).
