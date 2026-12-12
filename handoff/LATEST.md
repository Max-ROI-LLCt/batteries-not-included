# Handoff — Execution Package 002 (first real release)

Date: 2026-12-12 · Base: `8236925` · Package commit: the commit that adds this file (SHA reported in the reply; `git log -1 -- handoff/LATEST.md`).
Evidence and commands: `SHIP-LOG.md` ("Execution Package 002" and the auth/collision entry). Linq route and owner actions: `handoff/LINQ-ROUTE.md`.

## Status: LIVE (landing + health only)
| URL | Result |
|---|---|
| https://batteries.kinganlogic.com/ | 200 text/html, valid TLS, HTTP/2 |
| https://batteries.kinganlogic.com/api/health | 200 `{"ok":true,"service":"batteries-not-included","version":"0.2.0","storage":"ok"}` (real SQLite Durable Object read) |
| https://batteries.kinganlogic.com/llms.txt | 200 text/plain (states PRE-LAUNCH, what is not live) |
| https://batteries-not-included.t-logandavis.workers.dev/ (+ `/api/health`, `/llms.txt`) | same, 200 |
| `/api/turns`, `/mcp`, `/linq/webhook`, `/u.js` | 404 (not built, not faked) |

**Worker version (current):** `c310c573-c275-4f67-9e4e-8b4268b81360` (package 0.2.0). History: `c54fcb14-…` (0.1.0), `e44c5d0d-…` (0.2.0).
**Tests:** 102/102 vitest, tsc clean, 19/19 local workerd smoke checks.

## What changed
Deployed Worker + SQLite DO; attached `batteries.kinganlogic.com` via the Cloudflare API with all overrides **false** after a clean changeset (`conflicting: []`); redesigned landing (consumer identity, Kingan Logic structure, core-generated labelled illustration, live storage status, Human|Machine); `/llms.txt`, `/robots.txt`; well-formed CSP; STOP `overrideOptout` marker in the core; docs. Files: `src/worker/{landing,handler,sample}.ts`, `src/core/{types,engine,render}.ts`, `test/worker/handler.test.ts`, `test/core/engine.test.ts`, `scripts/smoke-local.mjs`, `wrangler.jsonc` (comment), `package.json`/lock (0.2.0), `SHIP-LOG.md`, `handoff/*`.

## Things the controller should know
1. **Wrangler hazard:** in a non-TTY shell, Wrangler overrides existing DNS records for `custom_domain` routes without asking. Never declare the custom domain in `wrangler.jsonc`; the attach was done by direct API with overrides false. Domain persists across deploys (verified).
2. **Zone injection (not ours, not changed):** WebMCP bridge script, Cloudflare analytics beacon, speculation rules. Our CSP allows only `/.webmcp/bridge.js`; the beacon is blocked (real browser: `csp` failure); cookies `[]`.
3. **Scoped auth:** Wrangler OAuth has only account/user/zone read + Workers scripts/routes write + tail read; it cannot read DNS. OAuth cannot be limited to one Worker; only `batteries-not-included` was acted on. No other Worker/domain/route/zone setting was touched (custom domains 10 -> 11).
4. Merry Shipmas MCP still needs owner OAuth (`/mcp` -> `merry-shipmas`); not a blocker for this package.

## Evidence ceiling / not verified
Live: page, health, llms.txt only. Not verified: any Linq account/line/webhook/send, OpenAI call, MCP tools, telemetry, Lighthouse/axe, physical-phone rendering, load behaviour. Latencies are single-client Codespace measurements.

## Next actions (owner first; details in `handoff/LINQ-ROUTE.md` section 4)
1. Linq sandbox sign-up and the **public line number** (I then set `LINQ_PHONE_NUMBER`).
2. Enter secrets yourself (`wrangler secret put`): `LINQ_API_KEY`, `OPENAI_API_KEY` (or choose Azure OpenAI), later `MS_INGEST_KEY`, `OWNER_PHONE`; authorize me to generate `ID_SALT` privately.
3. Approve spend caps and the step-3 release (subscription + first owner photo exchange).
4. Merry Shipmas MCP approval so `ms_next_step` can be called and the project snippet verified.
Then: build step 3 (`src/linq/` adapter, `ChatDO`, media fetch, vision call, subscription script) per the route.
