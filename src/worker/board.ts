// Christmas Eve Board routes. Capability link -> cookie exchange -> clean URL; every response is private (no-store, no referrer).
import { parseBoardAction } from "../core";
import { clearCookie, parseToken, readCookie, sessionCookie, sha256Hex, signSession, verifySession, COOKIE_NAME } from "../board/session";
import { BOARD_HTML, BOARD_JS } from "../board/ui";

export interface BoardEnv {
  BOARD_ENABLED?: string;
  ID_SALT?: string;
  CHAT: { getByName(name: string): {
    boardCheck(secretHash: string): Promise<number | null>;
    boardRead(secretHash: string): Promise<unknown | null>;
    boardWrite(secretHash: string, action: import("../core").BoardAction): Promise<{ ok: true; view: unknown } | { ok: false; error: string }>;
  } };
  /** Optional content-free diagnostics (outcome and Sec-Fetch-Site only: never a path, token, chat id or cookie). */
  AGGREGATE?: { getByName(name: string): { recordWebhook(outcome: string, kind: string, etype: string): Promise<void> } };
}

/** Records WHICH step failed for a real person (link rejected, cookie not kept, ...) without recording anything about who or what. */
async function note(env: BoardEnv, request: Request, outcome: string): Promise<void> {
  try { await env.AGGREGATE?.getByName("aggregate").recordWebhook(outcome, "board", request.headers.get("sec-fetch-site") ?? "-"); } catch { /* diagnostics never block a request */ }
}

const PRIVATE: Record<string, string> = {
  "cache-control": "no-store, private",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, nofollow, noarchive",
  "x-content-type-options": "nosniff",
  "strict-transport-security": "max-age=31536000",
};
const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "content-security-policy": "default-src 'none'; frame-ancestors 'none'", ...PRIVATE, ...extra } });

const NOT_VALID = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>Link not valid</title><body style="font:16px system-ui;margin:2rem;max-width:32rem"><h1>This link doesn't work</h1><p>It may have expired or been replaced. Text BOARD to Batteries Not Included for a new one.</p>`;
// /board without a usable session: the link itself was not judged here, so say what to do rather than "invalid".
const NO_SESSION = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>Open your board link</title><body style="font:16px system-ui;margin:2rem;max-width:32rem"><h1>Your browser didn't keep the sign-in</h1><p>Open the link in your text message again. If that doesn't work, text BOARD to Batteries Not Included for a new link.</p>`;
const page = (html: string, status = 200, extra: Record<string, string> = {}) =>
  new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'", ...PRIVATE, ...extra } });

async function session(request: Request, env: BoardEnv) {
  if (!env.ID_SALT) return null;
  const c = readCookie(request.headers.get("cookie"), COOKIE_NAME);
  if (!c) return null;
  const s = await verifySession(env.ID_SALT, c, Date.now());
  if (!s) return null;
  return (await env.CHAT.getByName(s.chatId).boardCheck(s.secretHash)) === null ? null : s; // revoked/rotated/expired/deleted -> no session
}

export function isBoardPath(p: string): boolean {
  return p.startsWith("/b/") || p === "/board" || p === "/board.js" || p.startsWith("/api/board");
}

export async function handleBoard(request: Request, env: BoardEnv): Promise<Response> {
  if (env.BOARD_ENABLED !== "1") return json({ error: "not_found" }, 404);
  const url = new URL(request.url);
  const p = url.pathname;

  if (p.startsWith("/b/")) {
    if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405, { allow: "GET" });
    const tok = parseToken(p.slice(3));
    if (!tok || !env.ID_SALT) { await note(env, request, "board_link_malformed"); return page(NOT_VALID, 404); }
    const secretHash = await sha256Hex(tok.secret);
    const exp = await env.CHAT.getByName(tok.chatId).boardCheck(secretHash);
    if (exp === null) { await note(env, request, "board_link_rejected"); return page(NOT_VALID, 404); } // one answer for invalid, expired, rotated and deleted: no oracle
    await note(env, request, "board_link_accepted");
    const now = Date.now();
    const cookie = await signSession(env.ID_SALT, { chatId: tok.chatId, secretHash, expiresAt: exp });
    return new Response(null, { status: 303, headers: { location: "/board", "set-cookie": sessionCookie(cookie, exp, now), ...PRIVATE } });
  }

  if (p === "/board") {
    if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405, { allow: "GET" });
    if (!(await session(request, env))) {
      await note(env, request, readCookie(request.headers.get("cookie"), COOKIE_NAME) ? "board_page_cookie_rejected" : "board_page_no_cookie");
      return page(NO_SESSION, 401);
    }
    await note(env, request, "board_page_ok");
    if (BOARD_HTML === null) return json({ error: "not_ready" }, 503, { "retry-after": "3600" });
    return page(BOARD_HTML);
  }
  if (p === "/board.js") {
    if (BOARD_JS === null) return json({ error: "not_found" }, 404);
    return new Response(BOARD_JS, { headers: { "content-type": "text/javascript; charset=utf-8", ...PRIVATE } });
  }

  if (p === "/api/board" || p === "/api/board/action" || p === "/api/board/signout") {
    const s = await session(request, env);
    if (p === "/api/board/signout") {
      if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405, { allow: "POST" });
      return json({ ok: true }, 200, { "set-cookie": clearCookie });
    }
    if (!s) { await note(env, request, "board_api_unauthorized"); return json({ error: "unauthorized" }, 401); }
    const chat = env.CHAT.getByName(s.chatId);
    if (p === "/api/board") {
      if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405, { allow: "GET" });
      const view = await chat.boardRead(s.secretHash);
      return view ? json({ view, expiresAt: new Date(s.expiresAt).toISOString() }) : json({ error: "unauthorized" }, 401);
    }
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405, { allow: "POST" });
    // Writes: same-origin only. The cookie is SameSite=Lax (not sent on cross-site POSTs); the Origin and Sec-Fetch-Site checks are the
    // explicit locks, then JSON only, small.
    const sfs = request.headers.get("sec-fetch-site");
    if (request.headers.get("origin") !== url.origin || (sfs !== null && sfs !== "same-origin")) { await note(env, request, "board_write_blocked"); return json({ error: "forbidden" }, 403); }
    if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return json({ error: "unsupported" }, 415);
    const len = Number(request.headers.get("content-length") ?? "0");
    if (len > 2000) return json({ error: "too_large" }, 413);
    const raw = await request.text();
    if (raw.length > 2000) return json({ error: "too_large" }, 413);
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { return json({ error: "invalid" }, 400); }
    const action = parseBoardAction(parsed);
    if (!action) return json({ error: "invalid" }, 400);
    const r = await chat.boardWrite(s.secretHash, action);
    if (r.ok) return json({ ok: true, view: r.view });
    return json({ error: r.error }, r.error === "unauthorized" ? 401 : r.error === "not_found" ? 404 : 409);
  }

  return json({ error: "not_found" }, 404);
}
