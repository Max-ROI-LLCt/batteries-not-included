# Handoff — Execution Package 006 (read-only monitoring, Linq evidence, Luxor and Shelled preparation)

Date: 2026-12-13 · Commit: the one that adds this file (`git log -1 --format=%H -- handoff/LATEST.md`) · Live Worker 0.6.0, version `626097a5-67a6-43f6-a9fa-339fada62fda` · Detail: `SHIP-LOG.md` (Package 006).

## Status
- **Live and unchanged for users:** landing, `/api/health` (0.6.0), START/photo/LIST flow, telemetry on, `/u.js`, caps. Final submission NOT made.
- **New, live:** read-only `/ops/*` monitoring (bearer `OPS_TOKEN`, GET only, no admin/mutation/benchmark routes). Stored at `~/.config/bni/ops_token` in the dev environment only.
- **Gravity Rover:** Linq's own record shows only the tester's START (text), no media message: no photo reached the line. Not an app defect.
- **Users:** we sent 1 Linq ping (02:43Z). The dashboard's 3 real users include others we did not send, plausibly web `/u.js` visits (check the dashboard telemetry tab for the split).
- **Linq:** both subscriptions untouched; extra outbound items in the tester's chat are consistent with Linq's own notices (inference). Contact card: none exists yet.

## Prepared, not live (no Luxor/Shelled/Linq key used)
- Luxor CHECK: direct-in-VM and transfer-into-VM paths, deterministic parser, Worker-side verification, provenance, cleanup; free-credit network restriction documented; 21 local tests with a fake VM. **No Luxor call made.** `handoff/LUXOR-PLAN.md`.
- Shelled board: backend (off) + `scripts/board-import.mjs` validator/packager; no substitute UI. `handoff/SHELLED-BRIEF.md`.

## Tests
vitest 373/373, smoke 26/26, e2e 44/44 (local mocks; not live proof).

## Owner actions
1. `node scripts/contact-card.mjs` (dry run) then `node scripts/contact-card.mjs --apply` in your terminal (hidden key prompt). Tell me when done; I verify via `/ops/linq`, then enable `CONTACT_CARD_SHARE=1` and deploy.
2. Luxor: create the workspace/key; `node scripts/luxor-check-demo.mjs <manufacturer URL> --run` (try `--mode direct` to learn if your network is restricted). Adding a payment method is a paid decision, not required.
3. Shelled: hand over the export; `node scripts/board-import.mjs <folder>`.
4. Ray at Linq: sandbox expiry (Dec 20 vs Jan 1), suppressing the sandbox-welcome message/promo link.
5. Wed 16 Dec 09:00: feedback gate (give 2, receive 2, log 1 change). A genuine iMessage test from a family iPhone and real outside users are still needed.
