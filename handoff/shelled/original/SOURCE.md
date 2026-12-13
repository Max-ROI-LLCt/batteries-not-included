# Original Shelled AI contribution (preserved unchanged)

**Do not edit anything in this directory.** It is the evidence of what Shelled AI (app.shelled.ai) generated for the Christmas Eve Board.

| File | SHA-256 |
|---|---|
| `index.html` (2,135 bytes) | `b8c04a60c012df6fed0f6c7917dda689801327e1476cd31c04484bb93a41fc37` |
| `board.css` (5,745 bytes) | `3afe8079be1d78dde1c68263e01efa082cb7ed9332fe70347b20ac6b61f38be5` |
| `board.js` (10,920 bytes) | `4bcf3a4366276f4e9013de1622b2068c19ef37495b6c594d42121555ee5f72ae` |
| `shelled-board-original.zip` (archive as delivered) | `54c46367e98792d4e3b849b57838c3712fb806bc0eae0a0b7e84b9274c76990c` |
(`SHA256SUMS` in this directory verifies them: `sha256sum -c SHA256SUMS`.)

## Provenance, stated precisely
- Authored by Shelled AI's coding agents from the brief in `handoff/SHELLED-BRIEF.md` (a warm Christmas-themed design with three views: Gifts, Shopping List, Tonight; interactive controls; same-origin API calls).
- **This archive was reconstructed from the owner's direct copy of Shelled's "Files" interface.** It is not a native Shelled export, and it has **not** been verified byte-for-byte against Shelled's remote workspace. Do not describe it as one.
- Shelled's own internal browser verification repeatedly failed, its GitHub OAuth failed with a redirect-URI mismatch, and its cloud execution repeatedly entered checkpoint recovery; further Shelled retries were rejected. These are facts about the session as reported by the owner; the private feedback itself is not in this repository.
- As delivered, the page is refused by this project's import validator (`node scripts/board-import.mjs handoff/shelled/original`): `<a href="/"> must not load or link anything`. It also reads a different data shape than the real backend returns (see `../INTEGRATION.md`).

Attribution: the design, structure and code in `../integration/` are derived from this contribution by Shelled AI. Corrections made afterwards by Claude Code (owner-authorized, narrow compatibility / correctness / accessibility / privacy repairs) are listed in `../INTEGRATION.md` and in `../original-to-integration.patch`.
