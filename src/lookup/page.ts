import {productPowerRows,type PowerSpec} from "./structured-power";
import {hostBrandPrefix,publisherBrand} from "../core/publisher-link";
// Bounded, SSRF-conscious page retrieval used to VERIFY a lookup claim. The model's quote is not evidence until
// the quote is found on the page the Worker fetched itself.
//  * https only (http only with the test flag), standard port, a real DNS name (no IPs, no localhost/.local/.internal)
//  * redirects followed manually, at most 3, each hop re-validated
//  * size cap, timeout, text/html (or xhtml/json/plain) only
export interface PageLimits {
  maxBytes: number;
  timeoutMs: number;
  maxRedirects: number;
  parseTimeoutMs?: number;
  directory?: boolean;
  storefrontJson?: boolean;
  /** Test-only: allow http and these exact hosts. Never set in production. */
  testHosts?: readonly string[];
}
export const DEFAULT_PAGE_LIMITS: PageLimits = { maxBytes: 1_500_000, timeoutMs: 3500, maxRedirects: 3 };

export type PageResult = { ok: true; powerRows?:PowerSpec[]; product?:import("./metadata").PublisherIdentity; text: string; finalUrl: string; manualUrl?: string; title?: string; heading?: string; scoped?: string; packed?:string[]; links?: string[]; products?: Array<{url:string; label:string}>; pdf?: boolean } | { ok: false; pdf?:true; httpStatus?: number; reason: "url" | "status" | "type" | "too_large" | "timeout" | "network" | "redirect" };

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
  // Some storefronts hydrate the box contents from literal data. Read only an unambiguous
  // packageContents array of literal item names; never run or copy arbitrary script text.
  const packs = [...html.matchAll(/\bpackageContents\s*:\s*\{\s*row\s*:\s*\[([^\]]{1,5000})\]/g)];
  if (packs.length === 1) {
    for (const match of packs[0]![1]!.matchAll(/\bitem\s*:\s*"([^"\\<>]{1,160})"/g)) ld.push(match[1]!);
  }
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

export async function fetchPage(rawUrl: string, limits: PageLimits = DEFAULT_PAGE_LIMITS, fetchImpl: typeof fetch = fetch, identity?:{name:string;model:string|null}): Promise<PageResult> {
  const doc = await fetchDocument(rawUrl, limits, fetchImpl);
  if (!doc.ok) return doc;
  if (doc.contentType === "application/pdf") {
    if(new TextDecoder().decode(doc.bytes.subarray(0,5))!=="%PDF-")return {ok:false,reason:"type"};
    try {
      const { manualText } = await import("./manual");
      const text = await manualText(doc.bytes, Date.now() + (limits.parseTimeoutMs ?? limits.timeoutMs));
      return text.trim() ? { ok: true, text, finalUrl: doc.finalUrl, pdf: true } : { ok: false, reason: "type",pdf:true };
    } catch { return { ok: false, reason: "type",pdf:true }; }
  }
  const html = new TextDecoder().decode(doc.bytes);
  if (doc.contentType === "text/markdown" || doc.contentType === "text/plain") {
    const heading = html.match(/^# +([^\n]{2,180})/m)?.[1]?.trim();
    const primary = html.match(/^#{1,4} Primary Products?\s*\n([\s\S]{1,8000}?)(?=^#{1,2} [^#]|$(?![\s\S]))/im)?.[1] ?? "";
    const products = [];
    for (const link of primary.matchAll(/\[([^\]\n]{3,150})\]\((https:\/\/[^)\s]{1,450})\)/g)) {
      const u=checkPageUrl(link[2]!,limits);
      if (u && /\/(?:products?|items?)\/[a-z0-9-]{2,30}\/?$/i.test(u.pathname)) products.push({url:u.href,label:link[1]!});
      if (products.length===16) break;
    }
    const text = html.split(/^#{1,3} (?:Primary Products?|Related Products?|Accessories and Add-ons)\s*$/im)[0]!.replace(/!\[[^\]]*\]\([^\n)]*\)/g, " ").replace(/\[([^\]]+)\]\(https?:[^\n)]*\)/g, "$1").replace(/\*\*/g, "");
    return {ok:true, finalUrl:doc.finalUrl, text, heading, scoped:text,products};
  }
  let manualUrl: string | undefined;
  for (const match of html.matchAll(/<a\b[^>]*?\shref=["']([^"']{1,600})["'][^>]*>([\s\S]{0,500}?)<\/a>/gi)) {
    const label = htmlToText(match[2]!);
    if (!/\b(?:manual|instruction(?:s)?|(?:activity|user|parent.s?|robot) guide)\b/i.test(label + " " + match[1])) continue;
    try {
      const candidate = checkPageUrl(new URL(match[1]!.replace(/&amp;/g, "&"), doc.finalUrl).href, limits);
      if (candidate) { manualUrl = candidate.href; break; }
    } catch { /* malformed link */ }
  }
  const title = html.match(/<title(?:\s[^>]*)?>([\s\S]{1,500}?)<\/title>/i)?.[1];
  const heading = htmlToText(html.match(/<h1\b[^>]*>([\s\S]{1,650}?)<\/h1>/i)?.[1] ?? "");
  const blocks = html.match(/<section\b[^>]*\bid=["']description["'][^>]*>[\s\S]*?<\/section>/i)
    ?? html.match(/<article\b[^>]*>[\s\S]{300,}?<\/article>/i) ?? html.match(/<main\b[^>]*>[\s\S]*?<\/main>/i);
  const selected = blocks?.[0];
  const article = (selected && htmlToText(selected).length >= 150 ? selected : html).replace(/<(nav|aside|footer|header|form|script|style|template)\b[^>]*>[\s\S]*?<\/\1>/gi, " ");
  // Some shops use a bold paragraph as a heading. Bind only an adjacent list and decline competing cartons.
  const contentsArea=html.replace(/<(script|style|template|nav|aside|footer)\b[^>]*>[\s\S]*?<\/\1>/gi," ")
    .split(/<(?:h[1-6]|legend)\b[^>]*>\s*(?:related products|compare products|customers also|you may also)/i)[0]!;
  const cartons=[...contentsArea.matchAll(/<(h[2-5]|p)\b[^>]*>\s*(?:<(?:strong|b)\b[^>]*>)?\s*(?:what[’']s in the box|in the box|package contents|what[’']s included)\s*:?(?:<\/(?:strong|b)>)?\s*<\/\1>\s*<ul\b[^>]*>([\s\S]{1,3000}?)<\/ul>/gi)];
  const packed=cartons.length===1 ? [...cartons[0]![2]!.matchAll(/<li\b[^>]*>([\s\S]{1,650}?)<\/li>/gi)].slice(0,16).map(m=>htmlToText(m[1]!)) : [];
  const scoped = htmlToText(article.split(/<(?:h[1-6]|legend)\b[^>]*>\s*(?:related products|customer reviews|user reviews|compare products|customers also|you (?:may|might) also|accessories and add-ons)/i)[0]!);
  const links: string[] = [];
  const products: Array<{url:string; label:string}> = [];
  for (const a of html.matchAll(/<a\b[^>]*?\shref=["']([^"'<>]{1,450})["'][^>]*>([\s\S]{1,300}?)<\/a>/gi)) {
    const label = htmlToText(a[2]!);

    try {
      const link = checkPageUrl(new URL(a[1]!.replace(/&amp;/g, "&"), doc.finalUrl).href, limits);
      if (link && products.length < 16 && /\/(?:products?|items?)\/[a-z0-9-]{2,30}\/?$/i.test(link.pathname))
        products.push({url:link.href,label});
      if (link && links.length < 6 && /\b(?:guide|manual|instructions?|getting started|specifications?)\b/i.test(label) && !links.includes(link.href)) links.push(link.href);
    } catch { /* invalid publisher link */ }
    if (links.length === 6 && products.length === 16) break;
  }
  // Reuse the edition-bound product, FAQ and carton reader for pages nominated by any discovery provider.
  if(identity) {
    const {productMetadata}=await import("./metadata");
    const brand=publisherBrand(identity.name) ?? hostBrandPrefix(new URL(doc.finalUrl).hostname,identity.name) ?? identity.name.trim().split(/\s+/)[0]!;
    const meta=productMetadata(html,doc.finalUrl,doc.sha256,brand,identity.name,identity.model);
    if(meta){
      const carton=meta.packed.length || meta.identity.scope==="variant" ? meta.packed : packed;
      const scope=[meta.identity.name,...meta.sections,...carton].join(". ");
      return {ok:true,powerRows:meta.identity.scope==="product" || meta.componentSectionBound?productPowerRows(html,identity.name,brand,!!meta.componentSectionBound):undefined,product:meta.identity,heading:meta.identity.name,scoped:scope,text:scope,links,packed:carton,finalUrl:doc.finalUrl};
    }
  }
  return { ok: true, heading, scoped, links, products, packed, title: title ? htmlToText(title) : undefined, text: htmlToText(html), finalUrl: doc.finalUrl, ...(manualUrl ? { manualUrl } : {}) };
}

export type DocResult =
  | { ok: true; bytes: Uint8Array; contentType: string; finalUrl: string; sha256: string }
  | { ok: false; httpStatus?: number; reason: "url" | "status" | "type" | "too_large" | "timeout" | "network" | "redirect" };

/**
 * Fetch a manufacturer document (HTML, plain text or PDF) as raw bytes with the SAME URL rules, manual redirect
 * re-validation, size and time bounds as fetchPage. The bytes are hashed so a later copy (inside the sandbox) can be proven to be
 * the same document. Nothing here parses or executes the content.
 */
export async function fetchDocument(rawUrl: string, limits: PageLimits & { maxBytes: number } = { ...DEFAULT_PAGE_LIMITS, maxBytes: 6_000_000 }, fetchImpl: typeof fetch = fetch): Promise<DocResult> {
  const first = checkPageUrl(rawUrl, limits);
  if (!first) return { ok: false, reason: "url" };
  let url: URL = first;
  const visited = new Set<string>();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), limits.timeoutMs);
  try {
    for (let hop = 0; hop <= limits.maxRedirects; hop++) {
      if (visited.has(url.href)) return { ok: false, reason: "redirect" };
      visited.add(url.href);
      const res: Response = await fetchImpl(url.toString(), { method: "GET", redirect: "manual", signal: ctl.signal, headers: { accept: "application/pdf,text/html,application/xhtml+xml,text/markdown,text/plain;q=0.8", "user-agent": "BatteriesNotIncludedBot/1.0 (+https://batteries.kinganlogic.com/)" } });
      if (res.status >= 300 && res.status < 400) {
        void res.body?.cancel();
        const loc: string | null = res.headers.get("location");
        const next: URL | null = loc ? checkPageUrl(new URL(loc, url).toString(), limits) : null;
        if (!next) return { ok: false, reason: "redirect" };
        url = next;
        continue;
      }
      if (!res.ok) { void res.body?.cancel(); return { ok: false, reason: "status", httpStatus: res.status }; }
      const contentType = (res.headers.get("content-type") ?? "").toLowerCase().split(";")[0]!.trim();
      if (!(limits.storefrontJson && /^(?:application|text)\/javascript$/.test(contentType)) && !(limits.directory && /^(text|application)\/xml$/.test(contentType)) && !/^(text\/html|application\/xhtml\+xml|text\/plain|text\/markdown|application\/pdf|application\/json)$/.test(contentType)) { void res.body?.cancel(); return { ok: false, reason: "type" }; }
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
