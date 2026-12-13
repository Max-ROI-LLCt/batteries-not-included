// The board page itself is built in Shelled (app.shelled.ai) by the owner and integrated here as a real commit.
// Until then there is deliberately NO substitute UI: /board answers 503 "not ready" and BOARD_ENABLED stays unset, so the
// BOARD text command says the board isn't open. See handoff/SHELLED-BRIEF.md for the API contract the UI is built against.
export const BOARD_HTML: string | null = null;
/** Optional single script served at /board.js (same-origin; the board CSP allows only 'self'). */
export const BOARD_JS: string | null = null;
