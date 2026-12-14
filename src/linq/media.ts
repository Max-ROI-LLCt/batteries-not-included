// Bounded, SSRF-safe download of an inbound photo.
//  * https only, host must be on the allowlist (cdn.linqapp.com), no credentials in the URL
//  * redirects are NEVER followed (a redirect would let an allowed host bounce us to an internal address)
//  * size cap enforced on both Content-Length and the streamed bytes; hard timeout
//  * type is checked against an allowlist AND by magic bytes (the header alone is not trusted)

export interface MediaLimits {
  allowedHosts: readonly string[];
  maxBytes: number;
  timeoutMs: number;
  /** Test-only: permit http://. Never enabled in production config. */
  allowHttp?: boolean;
}

export type MediaResult =
  | { ok: true; bytes: Uint8Array; mime: string }
  | { ok: false; status?: number; reason: "url" | "host" | "redirect" | "status" | "too_large" | "type" | "timeout" | "network" };

export const DEFAULT_ALLOWED_HOSTS = ["cdn.linqapp.com"] as const;
export const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;

export function sniffImage(b: Uint8Array): "image/jpeg" | "image/png" | "image/gif" | "image/webp" | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return "image/gif";
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return null;
}

export function checkUrl(raw: string, limits: Pick<MediaLimits, "allowedHosts" | "allowHttp">): URL | "url" | "host" {
  let u: URL;
  try { u = new URL(raw); } catch { return "url"; }
  if (u.protocol !== "https:" && !(limits.allowHttp && u.protocol === "http:")) return "url";
  if (u.username || u.password) return "url";
  if (!limits.allowedHosts.includes(u.host.toLowerCase())) return "host";
  return u;
}

export async function fetchMedia(rawUrl: string, limits: MediaLimits, fetchImpl: typeof fetch = fetch): Promise<MediaResult> {
  const u = checkUrl(rawUrl, limits);
  if (typeof u === "string") return { ok: false, reason: u };

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), limits.timeoutMs);
  try {
    const res = await fetchImpl(u.toString(), { method: "GET", redirect: "manual", signal: ctl.signal, headers: { accept: "image/*" } });
    if (res.status >= 300 && res.status < 400) { void res.body?.cancel(); return { ok: false, reason: "redirect" }; }
    if (!res.ok) { void res.body?.cancel(); return { ok: false, reason: "status", status: res.status }; }
    const declared = Number(res.headers.get("content-length") ?? "0");
    if (declared > limits.maxBytes) { void res.body?.cancel(); return { ok: false, reason: "too_large" }; }
    if (!res.body) return { ok: false, reason: "network" };

    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limits.maxBytes) { void reader.cancel(); return { ok: false, reason: "too_large" }; }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) { bytes.set(c, off); off += c.byteLength; }

    const sniffed = sniffImage(bytes);
    if (!sniffed) return { ok: false, reason: "type" };
    return { ok: true, bytes, mime: sniffed };
  } catch (e) {
    return { ok: false, reason: (e as { name?: string })?.name === "AbortError" ? "timeout" : "network" };
  } finally {
    clearTimeout(timer);
  }
}
