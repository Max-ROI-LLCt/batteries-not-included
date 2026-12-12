# batteries-not-included
Text a gift-box photo. Know what you need before Christmas morning. A Kingan Logic product built for Merry Shipmas 2026.

**Status: pre-launch, local only.** Nothing is deployed, no phone number exists, and no message has been sent. See `SHIP-LOG.md` for the evidence-backed history and `handoff/LATEST.md` for the current receipt. Governing instructions: `CLAUDE.md`, `LAUNCH_KIT.md`.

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
