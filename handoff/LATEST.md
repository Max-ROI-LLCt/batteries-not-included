# Handoff — Execution Package 008: executor proven, Worker 0.8.0 connected, phone test pending

Date: 2026-12-13 · Commit: the one that adds this file (`git log -1 --format=%H -- handoff/LATEST.md`) · **Live Worker 0.8.0 (`31e6be6f-39cf-4bd1-8a1f-f4eee25d6518`, code version `1f2e8f55-5411-46bb-9ac6-36b5ba3d21da`)** · `CHECK_MODE=owner`, executor remote · Details: `SHIP-LOG.md`, `handoff/LUXOR-EXECUTOR.md`, `handoff/LUXOR-SPONSOR-PROOF.md`.

## Status
- **Deployed AWS executor proof passed** (owner-run): 2026-12-13T05:43:28.696Z, 3 AA included, document SHA-256 matches, session `01a26ded-6d83-7c8f-9fea-990003f88931` terminated, executor total 2580 ms (create 659, mkdir 382, writes 96+357, parse 305, close 128, verify 591), request 3526 ms. CloudWatch corroborates (read by me).
- Worker connected: three secrets installed from protected local files (not shown), `CHECK_EXECUTOR_URL` set, deployed; the Worker's direct `LUXOR_API_KEY` deleted. Health 200, ops show `executor remote, configured`; 7/7 negative probes pass on the deployed endpoint.
- Linq service unchanged and healthy. No final submission. Public CHECK disabled.
- Not proven: a real chat -> Worker -> Lambda -> Luxor -> chat exchange.

## Owner phone test (the only remaining step for CHECK; uses your last CHECK of the day)
Allowance: 2 of 3 per-chat CHECKs used today (UTC); **1 remains until 00:00 UTC / 4:00 pm Pacific**; after that 3 more. Do it from your own phone in the existing chat:
1. Text `LIST`. Make sure the Brian gift (Zuru Robo Alive Brain Rot Brian) is on it; if not, send its box photo first and wait for the reply. Note its number.
2. Text `CHECK` (or `CHECK <number>`). Expect a "Checking gift N … in an isolated sandbox" message, then within about 10 s "Checked in an isolated sandbox: the maker's page for … says 3 AA batteries (included)" with the link.
3. Tell me the time you sent it. I read `/ops/checks` (mode, session id, stage timings, termination), CloudWatch and the new Luxor session id, and record the receipt. If it fails I read the stage and fix; do not retry before I say so.
After success: approval for `CHECK_MODE=on` (public), then I add CHECK to HELP/landing and finalize the judge demo. Optional hygiene: `rm ~/.config/bni/invoker.json` once satisfied.

## Carried over
Shelled export (`scripts/board-import.mjs`), Ray at Linq, a genuine iMessage from a family iPhone, 2/2/1 feedback gate (Wed 16 Dec 09:00), final submission check before Sat 19 Dec 23:59 PT (not now).
