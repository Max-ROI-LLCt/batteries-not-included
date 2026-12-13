# Handoff — Execution Package 009: CHECK is public (Worker 0.9.0)

Date: 2026-12-13 · Commit: the one that adds this file (`git log -1 --format=%H -- handoff/LATEST.md`) · **Live Worker 0.9.0, version `c912586e-865c-4352-a1ce-1cfcbd4a91f6`, `CHECK_MODE=on`** · Details: `SHIP-LOG.md` (Package 009), `handoff/LUXOR-SPONSOR-PROOF.md` (four genuine executions), `handoff/LUXOR-EXECUTOR.md`, `handoff/JUDGE-DEMO.md`, `handoff/SHELLED-INTEGRATION.md`.

## Status
- **Luxor accepted in production.** Owner phone round trip 2026-12-13 17:08Z: `/ops/checks` ok, session `01a27060-7472-7544-8ca4-68cacc173195` terminated, CloudWatch matches (stages in the proof doc); about 4 s receipt to result.
- **Public CHECK released**, caps 20/day global and 3/day/chat unchanged; HELP, home page and privacy notice updated in plain language; health, landing, privacy, unsigned-webhook 401 verified live. Linq service untouched.
- Merry Shipmas: v1 recorded, **3 real users** (no per-channel breakdown), gate 0/2, 0/2, 0/1, **gate opens Wed 16 Dec 11:00 Central**, submissions close Sat 19 Dec 23:59 PT. Final submission NOT made.

## Owner decisions / actions
1. **Merry Shipmas version 2: recorded** (2026-12-13 11:26 Central; dashboard shows version 2). The Luxor proof link cannot be saved by the tool until 16 Dec; it goes in at submission: `https://github.com/tlogandavis-crypto/batteries-not-included/blob/main/handoff/LUXOR-SPONSOR-PROOF.md`.
2. **Shelled (the owner's current priority; I wait for the genuine export, no substitute UI):** follow `handoff/SHELLED-INTEGRATION.md` (sample data in `handoff/shelled/board-sample.json`); send me the export path and share link.
3. **Real iPhone/iMessage:** a family iPhone text START, a box photo, then CHECK, to verify photo-to-result on genuine iMessage and how the branded contact card looks. Outside users: ask people who are not Merry Shipmas builders.
4. Linq: ask Ray/the sponsor contact about the sandbox welcome notices and the event-line expiry (`handoff/LINQ-SANDBOX-MESSAGES.md`).
5. From Wed 16 Dec 11:00 Central: give 2 peer reviews (>= 45 s each, on the web), get 2, and ship one version answering feedback; I then use `ms_get_feedback`.
6. Optional hygiene: `rm ~/.config/bni/invoker.json`; optionally run `node scripts/luxor-session-status.mjs 01a27060-7472-7544-8ca4-68cacc173195`.
