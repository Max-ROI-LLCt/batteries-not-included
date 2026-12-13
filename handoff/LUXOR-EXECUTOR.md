# Luxor executor: why, what, cost, how to provision (Package 007R)

Status 2026-12-13: **built and tested locally; NOT provisioned, NOT deployed.** Needs owner approval (CLAUDE.md: paid/new infrastructure).

## Why
Two production CHECKs failed at `ready:bad_data_plane_host` (our own endpoint allowlist, see SHIP-LOG). The Worker-side fetch transport also rests on an unproven assumption: Connect requires HTTP/2 for bidirectional streaming, Workers stub `node:http2`. The official `@luxorai/sandbox` SDK is proven (owner receipt, 1866 ms, terminated, USD 0.000019) but needs full Node. So a tiny Node service runs the SDK and the Worker calls it.

## Shape
Worker -> (signed HTTPS POST, public document bytes only) -> Lambda function URL -> official SDK -> Luxor sandbox (transfer mode). The Worker re-confirms everything it gets back. Details: `handoff/LUXOR-SPONSOR-PROOF.md` section 2a.

## Options considered
| Option | Verdict |
|---|---|
| **AWS Lambda (Node 22) + function URL** | Chosen: smallest thing that is real Node, zip upload (197 KB), no containers, no VPC, near-zero cost. The AWS CLI on this machine is already authenticated (account `533850701692`, **owner to confirm intended**). |
| Azure Functions / Container Apps | Equivalent, but no Azure CLI on this machine and storage account + plan to create. The handler core is platform-neutral, so this stays possible. |
| Cloudflare Containers | Keeps everything in Cloudflare but needs Docker images, a beta product and a Durable Object wrapper: more moving parts than the problem needs. |
| Keep fixing the Worker fetch transport | Rejected by the controller (do not repeat unsupported transports); host allowlist unknown, half-duplex Run unproven. |

## Expected cost (before provisioning)
- Lambda: 256 MB x ~5 s per CHECK is about 0.0000208 USD; at the 20/day cap about 0.0004 USD/day; inside the always-free tier (1M requests, 400k GB-s) anyway. Logs: the handler logs nothing; CloudWatch only gets Lambda's own start/end lines (pennies at most).
- Luxor: about 0.00002 USD per CHECK observed (1 s), ceiling about 0.0011 USD (60 s). 20/day at ceiling: 0.022 USD/day. Credits do not auto-reload (owner disabled).
- Total worst case for the rest of the contest: well under 1 USD.

## What gets created (`scripts/deploy-luxor-exec.sh --apply`)
1. IAM role `bni-luxor-exec-role` with only `AWSLambdaBasicExecutionRole`.
2. Lambda `bni-luxor-exec` (nodejs22.x, 256 MB, 60 s), env `EXEC_SECRET` (random, from `~/.config/bni/exec_secret`, never printed) and `LUXOR_API_KEY` (hidden prompt). Lambda env vars are encrypted at rest and visible to anyone with AWS console access to that function.
3. Reserved concurrency 2 (hard ceiling on parallel sandboxes and spend). If the account's unreserved concurrency would drop below the AWS minimum the call fails; the script then still has the Worker caps and the in-process cap. Tell me and I will decide with you.
4. Public function URL (auth NONE): every request must carry a valid HMAC signature, checked before anything is parsed; unsigned traffic gets a cheap 401.
The script is dry-run by default and stops if the role or function already exists (never overwrites). It touches nothing else.

## Owner steps (in order; none done yet)
1. (optional, about $0.00002) prove the bundle against real Luxor locally: `node scripts/build-luxor-exec.mjs && node scripts/luxor-exec-selftest.mjs https://zurutoys.com/en-US/products/robo-alive-brain-rot-brian-71172 --local --run` (hidden key prompt). Expect `ok:true`, AA x 3 included, `closed.verified: "terminated"`, `matchesSentDocument: true`. Paste the output.
2. Approve provisioning in the AWS account above; run `scripts/deploy-luxor-exec.sh` (dry run), then `--apply`. It prints the function URL.
3. `npx wrangler secret put CHECK_EXEC_SECRET` (paste the contents of `~/.config/bni/exec_secret`), tell me the URL; I set `CHECK_EXECUTOR_URL` and deploy the Worker (separate approval for the Worker deploy).
4. `node scripts/luxor-exec-selftest.mjs <maker URL> --url <function URL> --run` (hidden secret prompt): proves the deployed executor with one real sandbox.
5. Only then: one owner CHECK from the phone (1 left today until 00:00 UTC; 3/day per chat afterwards). I read `/ops/checks` and the Luxor status of the session.
6. After the executor is live, remove the Worker's own key: `npx wrangler secret delete LUXOR_API_KEY` (least privilege; the Worker will not need it).

## Risks I can name
- The SDK path is proven only from the owner's Node terminal; the Lambda environment (Node 22, bundled) is checked only up to the Luxor auth refusal with an invalid key.
- `verify()` reads the session state string from the SDK; it matched `TERMINATED` in the owner's receipt format but is untested in the bundle against a live session until step 1/4.
- Public function URL means anyone can send junk; they get 401 and never reach Luxor.
