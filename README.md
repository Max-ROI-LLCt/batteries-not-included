# batteries-not-included
Text a gift-box photo. Know what you need before Christmas morning. A Kingan Logic product built for Merry Shipmas 2026.

The live consumer application is **0.11.19**. Text START for the household service, or try the free browser demo. GitHub main contains the historical 0.10.1 application package. The published machine protocol is 0.1.0. [Consumer service](https://batteries.kinganlogic.com/) · [Demo](https://batteries.kinganlogic.com/try/) · [Current deployment IDs, source commits and Merry Shipmas release](https://batteries.kinganlogic.com/release-index.json)

Independent shopping agents can check coverage and product evidence through free MCP tools, then use authenticated preflight for five fixed-price Base USDC REST offers. The public settlement summary links each qualification to the original payment. The one-cent Plan has separate historical evidence. [Machine guide](https://batteries.kinganlogic.com/capabilities/machines) · [Live pricing and availability](https://batteries.kinganlogic.com/readiness/pricing) · [Settlement evidence](https://batteries.kinganlogic.com/readiness/settlement-summary)

See `SHIP-LOG.md` and `handoff/LATEST.md` for the Package 012 history.

## Layout
- `src/core/` — deterministic gift-readiness core (no Linq, no network, no clock). Validates untrusted recognition output, merges follow-up photos, does inventory arithmetic, handles START/STOP/DELETE/LIST/SHOP/TONIGHT/DONE/REMOVE and event dedup plus a duplicate-reply guard.
- `src/worker/` — Cloudflare Worker: landing page `GET /`, storage-backed `GET /api/health`, and the SQLite Durable Object `AggregateStore`.
- `test/` — credential-free tests; fixtures are labelled, hand-written test data, never live evidence.
- `scripts/smoke-local.mjs` — runs `wrangler dev --local` (real workerd) and checks the endpoints.

## Commands
```
npm ci
npm run check        # wrangler types + tsc + vitest (no credentials needed)
npm run smoke:local  # local workerd smoke test (no Cloudflare login needed)
npm run dev          # wrangler dev (local)
```
Deploying needs the owner's explicit approval and Cloudflare authentication; see `handoff/LATEST.md`. Secrets are never committed: names only in `.dev.vars.example`.
