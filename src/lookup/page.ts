// Bounded, SSRF-conscious page retrieval used to VERIFY a lookup claim. The model's quote is not evidence until
// the quote is found on the page the Worker fetched itself.
//  * https only (http only with the test flag), standard port, a real DNS name (no IPs, no localhost/.local/.internal)
//  * redirects followed manually, at most 3, each hop re-validated
//  * size cap, timeout, text/html (or xhtml/json/plain) only
export interface PageLimits {
  maxBytes: number;
  timeoutMs: number;
  maxRedirects: number;
  /** Test-only: allow http and these exact hosts. Never set in production. */
  testHosts?: readonly string[];
}
export const DEFAULT_PAGE_LIMITS: PageLimits = { maxBytes: 1_500_000, timeoutMs: 3500, maxRedirects: 3 };

export type PageResult = { ok: true; text: string; finalUrl: string } | { ok: false; reason: "url" | "status" | "type" | "too_large" | "timeout" | "network" | "redirect" };

const BAD_HOST = /^(localhost|.*\.localhost|.*\.local|.*\.internal|.*\.lan|.*\.home|.*\.corp)$/i;

export function checkPageUrl(raw: string, limits: Pick<PageLimits, "testHosts">): URL | null {
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.username || u.password) return null;
  const host = u.host.toLowerCase();
  if (limits.testHosts?.includes(host)) return u.protocol === "http:" || u.protocol === "https:" ? u : null;
  if (u.protocol !== "https:") return null;
  if (u.port && u.port !== "443") return null;
  const h = u.hostname.toLowerCase();
  if (!h.includes(".") || BAD_HOST.test(h)) return null;
  if (/^[\d.]+$/.test(h) || h.includes(":") || h.startsWith("[")) return null; // IPv4/IPv6 literals
  if (!/^[a-z0-9.-]+$/.test(h)) return null; // punycode only: no odd unicode hosts
  return u;
}

const NAMED: Record<string, string> = { middot: "\u00b7", bull: "\u2022", ndash: "\u2013", mdash: "\u2014", hellip: "\u2026", rsquo: "\u2019", lsquo: "\u2018", rdquo: "\u201d", ldquo: "\u201c", trade: "\u2122", reg: "\u00ae", copy: "\u00a9", deg: "\u00b0", frac12: "\u00bd", frac14: "\u00bc", frac34: "\u00be", plusmn: "\u00b1", ensp: " ", emsp: " ", thinsp: " " };

export function htmlToText(html: string): string {
  const ld: string[] = [];
  html = html.replace(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi, (_m, body: string) => { ld.push(body); return " "; });
  html = html.replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, " ");
  html = html.replace(/<!--[\s\S]*?-->/g, " ").replace(/<[^>]+>/g, " ");
  const text = (html + " " + ld.join(" "))
    .replace(/&nbsp;|&#160;/gi, " ").replace(/&amp;/gi, "&").replace(/&quot;|&#34;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&times;|&#215;/gi, "x").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/&(middot|bull|ndash|mdash|hellip|rsquo|lsquo|rdquo|ldquo|trade|reg|copy|deg|frac12|frac14|frac34|plusmn|ensp|emsp|thinsp);/gi, (_m, n: string) => NAMED[n.toLowerCase()] ?? " ")
    .replace(/&#x([0-9a-f]+);/gi, (_m, n: string) => String.fromCodePoint(Math.min(parseInt(n, 16), 0x10ffff)))
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)));
  return text.replace(/\s+/g, " ").trim();
}

export async function fetchPage(rawUrl: string, limits: PageLimits = DEFAULT_PAGE_LIMITS, fetchImpl: typeof fetch = fetch): Promise<PageResult> {
  const first = checkPageUrl(rawUrl, limits);
  if (!first) return { ok: false, reason: "url" };
  let url: URL = first;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), limits.timeoutMs);
  try {
    for (let hop = 0; hop <= limits.maxRedirects; hop++) {
      const res: Response = await fetchImpl(url.toString(), { method: "GET", redirect: "manual", signal: ctl.signal, headers: { accept: "text/html,application/xhtml+xml,application/json;q=0.8,text/plain;q=0.5", "user-agent": "BatteriesNotIncludedBot/1.0 (+https://batteries.kinganlogic.com/)" } });
      if (res.status >= 300 && res.status < 400) {
        void res.body?.cancel();
        const loc: string | null = res.headers.get("location");
        const next: URL | null = loc ? checkPageUrl(new URL(loc, url).toString(), limits) : null;
        if (!next) return { ok: false, reason: "redirect" };
        url = next;
        continue;
      }
      if (!res.ok) { void res.body?.cancel(); return { ok: false, reason: "status" }; }
      const type = (res.headers.get("content-type") ?? "").toLowerCase();
      if (!/(text\/html|application\/xhtml|application\/json|text\/plain)/.test(type)) { void res.body?.cancel(); return { ok: false, reason: "type" }; }
      if (Number(res.headers.get("content-length") ?? "0") > limits.maxBytes) { void res.body?.cancel(); return { ok: false, reason: "too_large" }; }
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
      const buf = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) { buf.set(c, off); off += c.byteLength; }
      return { ok: true, text: htmlToText(new TextDecoder("utf-8", { fatal: false, ignoreBOM: true }).decode(buf)), finalUrl: url.toString() };
    }
    return { ok: false, reason: "redirect" };
  } catch (e) {
    return { ok: false, reason: (e as { name?: string })?.name === "AbortError" ? "timeout" : "network" };
  } finally {
    clearTimeout(timer);
  }
}

export type DocResult =
  | { ok: true; bytes: Uint8Array; contentType: string; finalUrl: string; sha256: string }
  | { ok: false; reason: "url" | "status" | "type" | "too_large" | "timeout" | "network" | "redirect" };

/**
 * Fetch a manufacturer document (HTML, plain text or PDF) as raw bytes with the SAME URL rules, manual redirect
 * re-validation, size and time bounds as fetchPage. The bytes are hashed so a later copy (inside the sandbox) can be proven to be
 * the same document. Nothing here parses or executes the content.
 */
export async function fetchDocument(rawUrl: string, limits: PageLimits & { maxBytes: number } = { ...DEFAULT_PAGE_LIMITS, maxBytes: 6_000_000 }, fetchImpl: typeof fetch = fetch): Promise<DocResult> {
  const first = checkPageUrl(rawUrl, limits);
  if (!first) return { ok: false, reason: "url" };
  let url: URL = first;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), limits.timeoutMs);
  try {
    for (let hop = 0; hop <= limits.maxRedirects; hop++) {
      const res: Response = await fetchImpl(url.toString(), { method: "GET", redirect: "manual", signal: ctl.signal, headers: { accept: "application/pdf,text/html,application/xhtml+xml,text/plain;q=0.8", "user-agent": "BatteriesNotIncludedBot/1.0 (+https://batteries.kinganlogic.com/)" } });
      if (res.status >= 300 && res.status < 400) {
        void res.body?.cancel();
        const loc: string | null = res.headers.get("location");
        const next: URL | null = loc ? checkPageUrl(new URL(loc, url).toString(), limits) : null;
        if (!next) return { ok: false, reason: "redirect" };
        url = next;
        continue;
      }
      if (!res.ok) { void res.body?.cancel(); return { ok: false, reason: "status" }; }
      const contentType = (res.headers.get("content-type") ?? "").toLowerCase().split(";")[0]!.trim();
      if (!/^(text\/html|application\/xhtml\+xml|text\/plain|application\/pdf)$/.test(contentType)) { void res.body?.cancel(); return { ok: false, reason: "type" }; }
      if (Number(res.headers.get("content-length") ?? "0") > limits.maxBytes) { void res.body?.cancel(); return { ok: false, reason: "too_large" }; }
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
      const sha = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
      return { ok: true, bytes, contentType, finalUrl: url.toString(), sha256: sha };
    }
    return { ok: false, reason: "redirect" };
  } catch (e) {
    return { ok: false, reason: (e as { name?: string })?.name === "AbortError" ? "timeout" : "network" };
  } finally {
    clearTimeout(timer);
  }
}
