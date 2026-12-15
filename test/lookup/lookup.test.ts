import { describe, expect, it } from "vitest";
import { checkPageUrl, fetchPage, htmlToText, type PageLimits } from "../../src/lookup/page";
import { isMakerHost, lookupGift, verifyClaim } from "../../src/lookup/lookup";

const claim = (over: Record<string, unknown> = {}) => ({
  product_match: "exact", product_name: "Zeta Widget Brain Rot Brian", source_url: "https://zeta.example/p/1", source_type: "manufacturer",
  identified: true, model_or_identifier_if_visible: null,
  batteries: [{ type: "AA", count: 3, included: "yes", evidence: "Batteries 3 × AA required, included" }],
  tools: [], other_items: [], charge_needed: "unknown", account_or_app_setup: "unknown", assembly: "unknown",
  estimated_prep_minutes: null, question_for_user: null, prep_evidence: { charge: "", setup: "", assemble: "" }, ...over,
});
const PAGE = "<html><body><h1>Zeta Widget Brain Rot Brian</h1><p>Batteries 3 &times; AA required, included</p></body></html>";

describe("verifyClaim: a model quote is not evidence until it is on the page", () => {
  it("quote found on the maker's page -> manufacturer source, canonical name", () => {
    const f = verifyClaim(claim(), htmlToText(PAGE), "zeta.example", "Zeta Widget Brian");
    expect(f).toMatchObject({ source: "manufacturer", host: "zeta.example", canonicalName: "Zeta Widget Brain Rot Brian" });
  });
  it("same quote on a non-maker host -> listing", () => {
    expect(verifyClaim(claim(), htmlToText(PAGE), "bigshop.example", "Zeta Widget Brian")?.source).toBe("listing");
  });
  it("checks a visible model against complete words on the fetched page", () => {
    const page = htmlToText(PAGE) + " Model ZW-210.";
    expect(verifyClaim(claim(), page, "zeta.example", "Zeta Widget Brian", null, "ZW-21")).toBeNull();
    expect(verifyClaim(claim(), page.replace("ZW-210", "ZW-21-XL"), "zeta.example", "Zeta Widget Brian", null, "ZW-21")).toBeNull();
    expect(verifyClaim(claim(), page, "zeta.example", "Zeta Widget Brian", null, "ZW-210")?.source).toBe("manufacturer");
    expect(verifyClaim(claim(), page.replace("Zeta Widget Brain Rot Brian", "Other Toy"), "zeta.example", "Zeta Widget Brian")).toBeNull();
  });
  it("a retailer stays a retailer even with a brand word in its host", () => {
    expect(verifyClaim(claim({ source_type: "retailer" }), htmlToText(PAGE), "zeta-store.example", "Zeta Widget Brian")?.source).toBe("listing");
  });
  it("a maker may omit its own brand from the product title", () => {
    const page = "Robo Alive Brain Rot Brian. Item number 71172. Batteries 3 × AA required, included.";
    const c = claim({ product_name: "Robo Alive Brain Rot Brian" });
    expect(verifyClaim(c, page, "zurutoys.com", "ZURU ROBO ALIVE BRAIN ROT BRIAN")?.source).toBe("manufacturer");
  });
  it("quote NOT on the page -> downgraded to estimate, no rename", () => {
    const f = verifyClaim(claim(), "A page about something else entirely.", "zeta.example", "Zeta Widget Brian");
    expect(f).toMatchObject({ source: "estimate", canonicalName: null });
  });
  it("page could not be fetched -> estimate, never confirmed", () => {
    expect(verifyClaim(claim(), null, "zeta.example", "Zeta Widget Brian")?.source).toBe("estimate");
  });
  it("a hallucinated entry is dropped while a verified one is kept", () => {
    const f = verifyClaim(claim({ batteries: [
      { type: "AA", count: 3, included: "yes", evidence: "Batteries 3 × AA required, included" },
      { type: "D", count: 9, included: "no", evidence: "Nine D cells needed for the rocket" },
    ] }), htmlToText(PAGE), "zeta.example", "Zeta Widget Brian");
    expect((f!.extraction as { batteries: unknown[] }).batteries).toHaveLength(1);
  });
  it("only an EXACT product match is used", () => {
    expect(verifyClaim(claim({ product_match: "similar" }), htmlToText(PAGE), "zeta.example", "Zeta")).toBeNull();
    expect(verifyClaim(claim({ product_match: "none" }), htmlToText(PAGE), "zeta.example", "Zeta")).toBeNull();
  });
  it("box contents listed as 'included' items are not requirements", () => {
    const f = verifyClaim(claim({ other_items: [{ name: "Test tube", count: 1, included: "yes", evidence: "Batteries 3 × AA required, included" }] }), htmlToText(PAGE), "zeta.example", "Zeta");
    expect((f!.extraction as { other_items: unknown[] }).other_items).toHaveLength(0);
  });
  it("a quote that is too short to mean anything does not verify", () => {
    const f = verifyClaim(claim({ batteries: [{ type: "AA", count: 3, included: "yes", evidence: "AA" }] }), htmlToText(PAGE), "zeta.example", "Zeta");
    expect(f).toMatchObject({ source: "estimate" });
  });
  it("prep flags need a verified quote too", () => {
    const f = verifyClaim(claim({ batteries: [], charge_needed: "yes", prep_evidence: { charge: "Charge for 4 hours", setup: "", assemble: "" } }), htmlToText(PAGE + "<p>Charge for 4 hours</p>"), "zeta.example", "Zeta");
    expect((f!.extraction as { charge_needed: string }).charge_needed).toBe("yes");
    const g = verifyClaim(claim({ batteries: [], charge_needed: "yes", prep_evidence: { charge: "Charge for 4 hours", setup: "", assemble: "" } }), htmlToText(PAGE), "zeta.example", "Zeta");
    expect(g).toBeNull();
  });
});

describe("isMakerHost", () => {
  it("matches a brand word inside the host", () => {
    expect(isMakerHost("www.zurutoys.com", "ZURU Robo Alive Brain Bot Brian", null)).toBe(true);
    expect(isMakerHost("amazon.com", "ZURU Robo Alive", null)).toBe(false);
  });
});

describe("checkPageUrl (SSRF)", () => {
  it.each([
    "http://zeta.example/a", "https://localhost/a", "https://10.0.0.1/a", "https://169.254.169.254/latest", "https://[::1]/a",
    "https://printer.local/a", "https://intranet/a", "https://user:pw@zeta.example/a", "https://zeta.example:8443/a", "file:///etc/passwd", "https://metadata.internal/a",
  ])("rejects %s", (u) => expect(checkPageUrl(u, {})).toBeNull());
  it("accepts a normal https page", () => expect(checkPageUrl("https://www.zeta.example/p?x=1", {})).toBeInstanceOf(URL));
});

describe("fetchPage", () => {
  const limits: PageLimits = { maxBytes: 5000, timeoutMs: 400, maxRedirects: 3 };
  const html = (body: string, headers: Record<string, string> = {}) => async () => new Response(body, { status: 200, headers: { "content-type": "text/html", ...headers } });
  it("returns text with entities decoded", async () => {
    const r = await fetchPage("https://zeta.example/p", limits, html(PAGE));
    expect(r.ok && r.text).toContain("3 x AA required");
  });
  it("follows a redirect only to an allowed URL, and stops at an internal target", async () => {
    let n = 0;
    const r = await fetchPage("https://zeta.example/p", limits, async () => { n++; return new Response(null, { status: 302, headers: { location: "https://169.254.169.254/latest" } }); });
    expect(r).toEqual({ ok: false, reason: "redirect" });
    expect(n).toBe(1);
  });
  it("gives up on redirect loops", async () => {
    const r = await fetchPage("https://zeta.example/p", limits, async () => new Response(null, { status: 302, headers: { location: "https://zeta.example/p" } }));
    expect(r).toEqual({ ok: false, reason: "redirect" });
  });
  it("rejects non-text types, oversize bodies, errors and hangs", async () => {
    expect(await fetchPage("https://zeta.example/p", limits, async () => new Response("x", { headers: { "content-type": "application/pdf" } }))).toEqual({ ok: false, reason: "type" });
    expect(await fetchPage("https://zeta.example/p", limits, html("x".repeat(9000)))).toEqual({ ok: false, reason: "too_large" });
    expect(await fetchPage("https://zeta.example/p", limits, async () => new Response("no", { status: 403 }))).toEqual({ ok: false, reason: "status" });
    const hang = (_u: unknown, init?: RequestInit) => new Promise<Response>((_r, rej) => init?.signal?.addEventListener("abort", () => rej(Object.assign(new Error("x"), { name: "AbortError" }))));
    expect(await fetchPage("https://zeta.example/p", { ...limits, timeoutMs: 30 }, hang as typeof fetch)).toEqual({ ok: false, reason: "timeout" });
  });
  it("ignores script/style content", () => {
    expect(htmlToText("<script>var a='3 AA';</script><style>.x{}</style><p>Hello</p>")).toBe("Hello");
  });
});

describe("lookupGift (end to end with fakes)", () => {
  const azure = (c: unknown, status = 200) => async (url: string | URL | Request) => {
    if (String(url).endsWith("/responses")) return new Response(JSON.stringify(status === 200 ? { output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(c) }] }] } : { error: {} }), { status });
    return new Response(PAGE, { headers: { "content-type": "text/html" } });
  };
  const cfg = (f: typeof fetch) => ({ baseUrl: "https://az.example/openai/v1", apiKey: "k", deployment: "d", searchTimeoutMs: 500, fetchImpl: f });
  it("search + page verification -> manufacturer finding", async () => {
    const r = await lookupGift(cfg(azure(claim()) as typeof fetch), { name: "Zeta Widget Brian", identifier: null });
    expect(r.ok && r.finding?.source).toBe("manufacturer");
  });
  it("a search failure is reported as retryable only for 429/5xx", async () => {
    expect(await lookupGift(cfg(azure({}, 500) as typeof fetch), { name: "Zeta", identifier: null })).toMatchObject({ ok: false, retryable: true });
    expect(await lookupGift(cfg(azure({}, 400) as typeof fetch), { name: "Zeta", identifier: null })).toMatchObject({ ok: false, retryable: false });
  });
  it("no exact match or no source url -> nothing found, page never fetched", async () => {
    let pages = 0;
    const f = (async (url: string) => { if (!String(url).endsWith("/responses")) pages++; return azure(claim({ source_url: null }))(url); }) as unknown as typeof fetch;
    const r = await lookupGift(cfg(f), { name: "Zeta", identifier: null });
    expect(r).toMatchObject({ ok: true, finding: null });
    expect(pages).toBe(0);
  });
  it("a source URL pointing at an internal address is never fetched; the claim is demoted to an estimate", async () => {
    let pages = 0;
    const f = (async (url: string) => { if (!String(url).endsWith("/responses")) pages++; return azure(claim({ source_url: "https://169.254.169.254/latest" }))(url); }) as unknown as typeof fetch;
    const r = await lookupGift(cfg(f), { name: "Zeta", identifier: null });
    expect(pages).toBe(0);
    expect(r.ok && r.finding?.source).toBe("estimate");
  });
});
