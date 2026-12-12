# Handoff — Execution Package 001 (build step 1 + local part of step 2)

Date: 2026-12-12 · Base commit: `cb016e5` · Package commit: the commit that adds this file (SHA reported in the reply and visible via `git log -1 -- handoff/LATEST.md`).
Full evidence, commands and caveats: `SHIP-LOG.md` (entry "Execution Package 001").

## Status
**Local implementation complete; nothing live.** No deploy, DNS, paid resource, real message or existing-infrastructure change was made.

| Item | Result |
|---|---|
| Repo/remote verified | `tlogandavis-crypto/batteries-not-included`, clean, `pull --ff-only` cb016e5 |
| Merry Shipmas MCP | **Blocked: needs human OAuth.** Registered; `/mcp` is a web page, real endpoint is `/api/mcp` (from the server's own OAuth metadata; I re-registered there). Status `Needs authentication`, 401. `ms_next_step` **not called**; no tools inspected |
| Linq docs | Inspected (webhook signing, retries, ZDR, error 2008, SDK 0.90.2, Claude plugin). Plugin and SDK **not installed** (plugin `execute` can send real messages; SDK Workers-compat untested) |
| Core | Implemented, independent of Linq/network/clock |
| Tests | `npm run check`: tsc clean; **94/94** vitest tests (commands 35, engine 46, worker 13) |
| Local runtime | `npm run smoke:local` (wrangler dev --local / workerd): **16/16**. `/` 200 (20 ms), `/api/health` 200 `{"ok":true,...,"storage":"ok"}` (15 ms, real SQLite DO), HEAD/405/404 as designed |
| Deploy preflight | `wrangler deploy --dry-run` OK (9.88 KiB); Wrangler **not authenticated**; no `CLOUDFLARE_*` env vars; nothing uploaded |

## Changed files (all new unless noted)
`package.json`, `package-lock.json`, `tsconfig.json`, `vitest.config.ts`, `wrangler.jsonc`, `.dev.vars.example` (names only), `.gitignore` (+generated types), `README.md` (updated), `SHIP-LOG.md` (appended), `handoff/LATEST.md`, `src/core/{types,text,extraction,gifts,readiness,commands,render,engine,index}.ts`, `src/worker/{handler,landing,storage,index}.ts`, `test/core/{engine,commands}.test.ts`, `test/worker/handler.test.ts`, `test/fixtures/extractions.ts`, `scripts/smoke-local.mjs`.

## Evidence ceiling
Local tests + local workerd only. Fixtures are labelled hand-written data, not live proof. Not verified: live HTTPS, Linq line/webhook/send, OpenAI, MCP tools, telemetry, `/u.js`, Shelled, Luxor, users/reviews. The landing page was not viewed in a browser. Localhost latencies are not production latency.

## Blockers (exact)
1. **MCP auth (owner, human):** in Claude Code run `/mcp` -> `merry-shipmas` -> approve in browser (restart session if tools don't appear). Then `ms_next_step` can be called.
2. **Cloudflare auth (owner, human):** `npx wrangler login` in the owner's terminal (OAuth) — or an API token the owner exports themselves; I never see it. Exact token scopes were not verified in docs; OAuth login avoids guessing.
3. **Collision check (owner, dashboard) before first deploy:** confirm which Cloudflare account owns zone `kinganlogic.com` (NS are Cloudflare's: `elma`/`carmelo`); confirm no existing Worker named `batteries-not-included`, no Workers route, and no DNS record/custom domain for `batteries.kinganlogic.com` (public DNS shows no A/AAAA/CNAME, which is not proof). A Custom Domain cannot be created over an existing CNAME. Durable Objects with SQLite work on the Free plan per Cloudflare docs; no paid plan is needed for this slice.
4. **Release approval:** one explicit approval for a bounded first release.

## Exact next action
After blockers 1-4: `npx wrangler whoami` (confirm account) -> `npm run check` -> `npx wrangler deploy` to `workers.dev` first, record the real HTTPS 200s for `/` and `/api/health` plus the version; then, after the collision check, add `"routes": [{"pattern": "batteries.kinganlogic.com", "custom_domain": true}]` and deploy again. Then build step 3 (secrets via `wrangler secret put` entered by the owner, Linq webhook verification/dedup, media fetch, real owner/family photo exchange). Do not start step 3 before the release is proven.

## Carried-forward open items
START/privacy copy to finalize once the public mirror + exclusion + privacy page exist; `/u.js` and CSP `script-src` only after the dashboard snippet is verified; telemetry owner/test exclusion; `@linqapp/sdk` Workers compatibility; text answers to clarifications are not parsed (follow-up photos only); `BOARD`/`CHECK` are honest stubs; `/api/turns`, `/api/brain`, `/linq/webhook` intentionally 404.
