// Christmas Eve Board capability links and sessions.
//
// A link is `https://<host>/b/<chatId>.<secret>`: chatId is the chat's own pseudonymous Durable Object name (HMAC-derived, not
// a phone number), secret is 256 random bits. Only SHA-256(secret) is stored, in that chat's own storage, with an expiry.
// Opening the link exchanges it for an HttpOnly, Secure, SameSite=Strict cookie and redirects to a clean URL, so the secret does
// not stay in history, referrers or screenshots. Every request re-checks the stored hash, so rotating (texting BOARD again),
// DELETE and STOP revoke immediately.
export const BOARD_TTL_MS = 7 * 24 * 3600 * 1000;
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
  return `${COOKIE_NAME}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`;
}
export const clearCookie = `${COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;
