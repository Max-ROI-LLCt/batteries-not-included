// Christmas Eve Board routes. Capability link -> cookie exchange -> clean URL; every response is private (no-store, no referrer).
import { parseBoardAction } from "../core";
import { BOARD_MOVE_TTL_MS, clearCookie, newSecret, parseToken, readCookie, sessionCookie, sha256Hex, signSession, verifySession, COOKIE_NAME } from "../board/session";
import { BOARD_HTML, BOARD_JS } from "../board/ui";
import { ENTRY_HTML, ENTRY_JS } from "../board/entry";
import { BOARD_ORIGIN, PUBLIC_ORIGIN } from "../site";
import { readBounded } from "./body";

export interface BoardEnv {
  BOARD_ENABLED?: string;
  LOCAL_TEST_MODE?: string;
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
const NO_SESSION = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>Open your board link</title><body style="font:16px system-ui;margin:2rem;max-width:32rem"><h1>Open the board link from your text</h1><p>Tap the most recent BOARD link in your message thread to sign in on this browser. If that doesn't work, text BOARD to Batteries Not Included for a new link.</p>`;
function page(html: string, status: number, script?: "/board-entry.js" | "/board.js"): Response {
  // Served on the private origin. Keep the element directive nonce-only in WebKit.
  const nonce = newSecret();
  const trusted = `'nonce-${nonce}'`;
  const policy = [
    "default-src 'none'", "style-src 'unsafe-inline'", `script-src ${trusted} 'strict-dynamic'`, `script-src-elem ${trusted}`,
    "script-src-attr 'none'", "connect-src 'self'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
  ];
  if (script === "/board.js") policy.push("img-src data:");
  if (script) html = html.replace(`<script src="${script}"`, `<script nonce="${nonce}" src="${script}"`);
  return new Response(html, { status, headers: {
    ...PRIVATE, "content-type": "text/html; charset=utf-8", "content-security-policy": policy.join("; "),
  } });
}

async function session(request: Request, env: BoardEnv) {
  if (!env.ID_SALT) return null;
  const c = readCookie(request.headers.get("cookie"), COOKIE_NAME);
  if (!c) return null;
  const s = await verifySession(env.ID_SALT, c, Date.now());
  if (!s) return null;
  return (await env.CHAT.getByName(s.chatId).boardCheck(s.secretHash)) === null ? null : s; // revoked/rotated/expired/deleted -> no session
}

export function isBoardPath(p: string): boolean {
  return p.startsWith("/b/") || p === "/board" || p === "/board.js" || p === "/board-entry.js" || p.startsWith("/api/board");
}

function sameOrigin(request: Request, origin: string): boolean {
  const site = request.headers.get("sec-fetch-site");
  return request.headers.get("origin") === origin && (site === null || site === "same-origin");
}

function boardRedirect(path: string): Response {
  // Empty, non-HTML response: the branded edge has no document in which to insert scripts.
  return new Response(null, { status: 303, headers: {
    ...PRIVATE, location: BOARD_ORIGIN + path, "content-type": "text/plain; charset=utf-8",
  } });
}

async function claimFor(raw: unknown, moving: boolean, salt: string) {
  if (typeof raw !== "string") return null;
  if (moving) return raw.startsWith("m.") ? verifySession("board-move|" + salt, raw.slice(2), Date.now()) : null;
  const token = parseToken(raw);
  return token ? { chatId: token.chatId, secretHash: await sha256Hex(token.secret) } : null;
}

export async function handleBoard(request: Request, env: BoardEnv): Promise<Response> {
  if (env.BOARD_ENABLED !== "1") return json({ error: "not_found" }, 404);
  const url = new URL(request.url);
  const p = url.pathname;
  const branded = url.origin === PUBLIC_ORIGIN;
  const local = env.LOCAL_TEST_MODE === "1" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!branded && url.origin !== BOARD_ORIGIN && !local) return json({ error: "not_found" }, 404);
  if (branded) {
    if (request.method === "GET" && p === "/b/") return boardRedirect("/b/"); // the browser inherits the original fragment
    if (request.method === "GET" && p === "/board") return boardRedirect("/board#");
    if (p === "/api/board/signout" && request.method === "POST") return json({ ok: true }, 200, { "set-cookie": clearCookie });
    if (p.startsWith("/api/board")) return json({ error: "unauthorized" }, 401);
    if (p === "/board-entry.js") return json({ error: "not_found" }, 404);
  }

  if (p === "/b/" || p === "/board-entry.js") {
    if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405, { allow: "GET" });
    if (p === "/board-entry.js") return new Response(ENTRY_JS, { headers: { ...PRIVATE, "content-type": "text/javascript; charset=utf-8" } });
    return page(ENTRY_HTML, 200, "/board-entry.js");
  }
  const moving = p === "/api/board/migrate";
  const exchange = moving || p === "/api/board/session";
  if (exchange || p.startsWith("/b/")) {
    const method = exchange ? "POST" : "GET";
    if (request.method !== method) return json({ error: "method_not_allowed" }, 405, { allow: method });
    let rawToken: unknown = p.slice(3); // Previously issued path links work until their normal expiry or rotation.
    if (exchange) {
      if (!sameOrigin(request, url.origin)) return json({ error: "forbidden" }, 403);
      if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") return json({ error: "unsupported" }, 415);
      const body = await readBounded(request, moving ? 192 : 128);
      if (body === null) return json({ error: "too_large" }, 413);
      try { rawToken = JSON.parse(body); } catch { rawToken = null; }
    }
    const claim = env.ID_SALT ? await claimFor(rawToken, moving, env.ID_SALT) : null;
    const exp = claim ? await env.CHAT.getByName(claim.chatId).boardCheck(claim.secretHash) : null;
    if (!claim || !env.ID_SALT || exp === null) {
      await note(env, request, claim ? "board_link_rejected" : "board_link_malformed");
      if (branded) return new Response("This link doesn't work. Text BOARD for a new link.", { status: 404, headers: { ...PRIVATE, "content-type": "text/plain; charset=utf-8" } });
      return page(NOT_VALID, 404);
    }
    await note(env, request, "board_link_accepted");
    const now = Date.now();
    if (branded) {
      // A legacy path link already reached this host. Send only a short-lived, separately signed
      // handoff to the board host. Redemption rechecks the current gift household's link and expiry.
      const ticket = await signSession("board-move|" + env.ID_SALT, { ...claim, expiresAt: Math.min(exp, now + BOARD_MOVE_TTL_MS) });
      return boardRedirect("/b/#m." + ticket);
    }
    const cookie = await signSession(env.ID_SALT, { ...claim, expiresAt: exp });
    return new Response(null, { status: exchange ? 204 : 303, headers: { ...(exchange ? {} : { location: "/board" }), "set-cookie": sessionCookie(cookie, exp, now), ...PRIVATE } });
  }

  if (p === "/board") {
    if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405, { allow: "GET" });
    if (!(await session(request, env))) {
      await note(env, request, readCookie(request.headers.get("cookie"), COOKIE_NAME) ? "board_page_cookie_rejected" : "board_page_no_cookie");
      return page(NO_SESSION, 401);
    }
    await note(env, request, "board_page_ok");
    if (BOARD_HTML === null) return json({ error: "not_ready" }, 503, { "retry-after": "3600" });
    return page(BOARD_HTML, 200, "/board.js");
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
    if (!sameOrigin(request, url.origin)) { await note(env, request, "board_write_blocked"); return json({ error: "forbidden" }, 403); }
    if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return json({ error: "unsupported" }, 415);
    const len = Number(request.headers.get("content-length") ?? "0");
    if (len > 2000) return json({ error: "too_large" }, 413);
    const raw = await readBounded(request, 2000);
    if (raw === null) return json({ error: "too_large" }, 413);
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { return json({ error: "invalid" }, 400); }
    const action = parseBoardAction(parsed);
    if (!action) return json({ error: "invalid" }, 400);
    const r = await chat.boardWrite(s.secretHash, action);
    if (r.ok) return json({ ok: true, view: r.view });
    if (r.error === "stale_installation") return json({error:r.error},412);
    if (r.error === "verify_installation") return json({error:r.error},422);
    return json({ error: r.error }, r.error === "unauthorized" ? 401 : r.error === "not_found" ? 404 : 409);
  }

  return json({ error: "not_found" }, 404);
}
