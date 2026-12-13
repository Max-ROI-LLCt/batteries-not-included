# Handoff — Execution Package 007 (genuine Luxor integration, branded contact sharing)

Date: 2026-12-13 · Commit: the one that adds this file (`git log -1 --format=%H -- handoff/LATEST.md`) · Live Worker 0.7.0, version `c04e0d9e-5601-4102-a4d6-980cff92ef98` · Detail: `SHIP-LOG.md` (Package 007) · Sponsor proof: `handoff/LUXOR-SPONSOR-PROOF.md` · Judge demo: `handoff/JUDGE-DEMO.md`.

## Status
- **Contact card:** verified active through `/ops/linq`; sharing enabled (`CONTACT_CARD_SHARE=1`, 0.6.1). Not yet seen in a real iMessage chat.
- **Luxor receipt recorded** (session `01a26db0-758e-735d-96a0-f9854b77441d`, transfer mode, AA x 3 included). I independently confirmed the document identity (224012 bytes, same SHA-256) and the same parser result locally. **Termination of that session is not verified** (owner script provided).
- **Official SDK cannot run in a Worker** (`http2.connect` not implemented; data plane hard-coded). Built a fetch-based Connect JSON client instead. **Open:** whether Luxor accepts its half-duplex `Run` call: decided by the first deployed run.
- **CHECK is deployed owner-only** (`CHECK_MODE=owner`, `LUXOR_API_KEY` already a Worker secret). Duplicate-safe, bounded (20/day, 3/chat/day, 60 s VM ceiling), explicit failures, terminate-and-verify, content-free monitoring at `/ops/checks`. Not advertised anywhere.
- Main Linq experience unchanged. Final submission NOT made.

## Tests
vitest 422/422, smoke 26/26, e2e 54/54 (local mocks and a Luxor stand-in; not live proof).

## Owner actions (in order)
1. **Genuine deployed run:** from your own phone in the existing chat: `CHECK` (if the Brian gift is still on your list) or send the box photo first, then `CHECK`. Tell me; I read `/ops/checks` and record the receipt (or fix from the failing stage).
2. `node scripts/luxor-session-status.mjs 01a26db0-758e-735d-96a0-f9854b77441d` (and the new session id): confirm TERMINATED; paste the output.
3. In the Luxor dashboard confirm no payment method/auto-reload and set a spend alert if offered (billing controls).
4. Then approve `CHECK_MODE=on` (public) so I add CHECK to HELP/landing and update the judge demo.
5. Still open from earlier: Shelled export (`node scripts/board-import.mjs <folder>`), Ray at Linq (expiry, sandbox notices), a genuine iMessage test from a family iPhone and outside users, the 2/2/1 feedback gate (opens Wed 16 Dec 09:00).
