// Christmas Eve Board capability links and sessions.
// The texted /b/#<chatId>.<secret> opens a credential-free page. The browser removes the fragment
// and exchanges the 256-bit secret in a bounded same-origin POST body. A preview GET has no access.
// Chat storage checks SHA-256(secret) and expiry on every request. The sender temporarily needs
// the full link to retry delivery. Previously issued path links retain their original expiry.
//
// WHY Lax, not Strict (Package 012, 2026-12-13): the link is always opened from ANOTHER app (a text message). With SameSite=Strict the
// cookie set on /b/<token> is not sent on the 303 redirect to /board, because the whole redirect chain was started cross-site, so every
// real tap landed on "This link doesn't work" while direct navigation worked. Reproduced in Chromium (desktop and Pixel 7 emulation),
// WebKit (iPhone 14 emulation) and Firefox in scripts/board-acceptance.mjs section 12. Lax is sent on top-level GET navigations and
// never on cross-site POST/fetch/iframe/img requests; every state change here is a POST that also needs a same-origin Origin header,
// Content-Type: application/json and (when the browser sends it) Sec-Fetch-Site: same-origin, and the page cannot be framed. Every request re-checks the stored hash, so rotating (texting BOARD again),
// DELETE and STOP revoke immediately.
export const BOARD_TTL_MS = 7 * 24 * 3600 * 1000;
export const BOARD_MOVE_TTL_MS = 60_000;
/**
 * Links issued before this instant are not honoured. Package 012: every link issued before the SameSite repair could not be opened
 * on a phone anyway, and one of them was exposed in a screenshot, so all of them are retired together (texting BOARD issues a new one).
 * A link's issue time is its stored expiry minus BOARD_TTL_MS.
 */
export const BOARD_LINKS_VALID_FROM = Date.UTC(2026, 11, 13, 18, 45, 0);

/** Is this stored link record the current, unexpired, post-repair link for `secretHash`? */
export function boardLinkLive(b: { hash: string; expiresAt: number } | null, secretHash: string, now: number): b is { hash: string; expiresAt: number } {
  return b !== null && b.expiresAt > now && b.hash === secretHash && b.expiresAt - BOARD_TTL_MS >= BOARD_LINKS_VALID_FROM;
}
export const COOKIE_NAME = "__Host-bni_board";

const TOKEN_RE = /^([0-9a-f]{32})\.([A-Za-z0-9_-]{43})$/;
const SESSION_RE = /^([0-9a-f]{32})\.([0-9a-f]{64})\.(\d{10,14})\.([0-9a-f]{64})$/;

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");

export function newSecret(): string {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function sha256Hex(s: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))));
}

export function parseToken(raw: string): { chatId: string; secret: string } | null {
  const m = TOKEN_RE.exec(raw);
  return m ? { chatId: m[1]!, secret: m[2]! } : null;
}

async function mac(salt: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(`board-session|${salt}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload))));
}

export interface Session { chatId: string; secretHash: string; expiresAt: number }

export async function signSession(salt: string, s: Session): Promise<string> {
  const payload = `${s.chatId}.${s.secretHash}.${s.expiresAt}`;
  return `${payload}.${await mac(salt, payload)}`;
}

export async function verifySession(salt: string, cookie: string, now: number): Promise<Session | null> {
  const m = SESSION_RE.exec(cookie);
  if (!m) return null;
  const [, chatId, secretHash, exp, sig] = m as unknown as [string, string, string, string, string];
  const expected = await mac(salt, `${chatId}.${secretHash}.${exp}`);
  let diff = expected.length ^ sig.length;
  for (let i = 0; i < Math.min(expected.length, sig.length); i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
  if (diff !== 0) return null;
  const expiresAt = Number(exp);
  if (!Number.isFinite(expiresAt) || expiresAt <= now) return null;
  return { chatId, secretHash, expiresAt };
}

export function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

export function sessionCookie(value: string, expiresAt: number, now: number): string {
  const maxAge = Math.max(0, Math.floor((expiresAt - now) / 1000));
  return `${COOKIE_NAME}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}
export const clearCookie = `${COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
