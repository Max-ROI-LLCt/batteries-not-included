import { afterEach, describe, expect, it, vi } from "vitest";
import { BOARD_ORIGIN, PUBLIC_ORIGIN } from "../../src/site";
import { handleRequest, VERSION, type AppEnv } from "../../src/worker/handler";
import { checkIsPublic } from "../../src/luxor/access";
import { displayNumber, renderLanding, renderPrivacy, validPublicNumber } from "../../src/worker/landing";

const okEnv = (extra: Partial<AppEnv> = {}): AppEnv => ({
  AGGREGATE: { getByName: () => ({ health: async () => ({ schemaVersion: 1 }) }) },
  ...extra,
});
const failingEnv = (err: unknown): AppEnv => ({
  AGGREGATE: { getByName: () => ({ health: async () => { throw err; } }) },
});
const get = (path: string, env: AppEnv, method = "GET") =>
  handleRequest(new Request(`https://example.test${path}`, { method }), env);

afterEach(() => vi.restoreAllMocks());

describe("GET /api/health", () => {
  it("200 only when storage answers, with version and no secret details", async () => {
    const res = await get("/api/health", okEnv());
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ ok: true, service: "batteries-not-included", version: VERSION, storage: "ok" });
  });

  it("503 when the storage call throws, without leaking the error text", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await get("/api/health", failingEnv(new Error("SECRET-INTERNAL sqlite path /x/y")));
    expect(res.status).toBe(503);
    const body = await res.text();
    expect(JSON.parse(body)).toEqual({ ok: false, service: "batteries-not-included", version: VERSION, storage: "unavailable" });
    expect(body).not.toMatch(/SECRET|sqlite/);
    expect(spy.mock.calls.flat().join(" ")).not.toMatch(/SECRET|sqlite/);
  });

  it("503 when storage returns a nonsense schema version", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const env: AppEnv = { AGGREGATE: { getByName: () => ({ health: async () => ({ schemaVersion: 0 }) }) } };
    expect((await get("/api/health", env)).status).toBe(503);
  });

  it("503 when storage hangs (bounded by a timeout)", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const env: AppEnv = { AGGREGATE: { getByName: () => ({ health: () => new Promise(() => {}) }) } };
    const p = get("/api/health", env);
    await vi.advanceTimersByTimeAsync(2500);
    expect((await p).status).toBe(503);
    vi.useRealTimers();
  });
});

describe("GET /", () => {
  it("200 HTML with the brand, honest pre-launch state, and no text link when no number is configured", async () => {
    const res = await get("/", okEnv());
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^text\/html/);
    const html = await res.text();
    expect(html).toContain("<span>Everything you need.</span> <em>Before you need it.</em>");
    expect(html).toContain("Texting hasn't opened yet");
    expect(html).toContain('aria-disabled="true"');
    expect(html).not.toMatch(/href="sms:/);
    expect(html).toContain("/api/health");
    expect(html).toContain(`<small>Version ${VERSION}`);
    expect(html).toContain("Online");
    // no fabricated activity, users, reviews or telemetry
    expect(html).not.toMatch(/\b(reviews|testimonial)\b/i);
    expect(html).toContain("No live conversations yet");
    expect(html).not.toMatch(/<li class="[ps]">/); // the feed is empty until real traffic
    // our own script plus the official competition counter, exactly as the dashboard snippet specifies (and nothing else)
    expect(html).toContain('<script src="https://app.merryshipmas.com/u.js" data-project="batteries-not-included" defer></script>');
    expect([...html.matchAll(/<script[^>]*>/g)].map((m) => m[0])).toEqual(['<script type="module" src="/season.js">', '<script src="/app.js" defer>', '<script src="https://app.merryshipmas.com/u.js" data-project="batteries-not-included" defer>']);
  });

  it("is responsive and ships hardened headers", async () => {
    const res = await get("/", okEnv());
    expect(await res.text()).toContain('name="viewport" content="width=device-width, initial-scale=1"');
    const csp = res.headers.get("content-security-policy")!;
    expect(csp).toMatch(/default-src 'none'/);
    // The only script ever allowed is the zone's first-party bridge path; no 'unsafe-*' for scripts.
    expect(csp).toContain("script-src 'self' https://example.test/.webmcp/bridge.js https://app.merryshipmas.com/u.js;");
    expect(csp).toContain("connect-src 'self' https://app.merryshipmas.com;");
    expect(csp).not.toMatch(/script-src[^;]*'unsafe/);
    expect(csp).toContain("frame-ancestors 'self' https://app.merryshipmas.com");
    expect(res.headers.get("x-frame-options")).toBeNull();
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("permits the event iframe only for the public demo document and keeps its script hashes and network policy", async () => {
    for (const path of ["/try/", "/try/index.html"]) {
      const response = await get(path, okEnv());
      expect(response.status).toBe(200);
      expect(response.headers.get("x-frame-options")).toBeNull();
      const policy = response.headers.get("content-security-policy");
      expect(policy).toContain("frame-ancestors 'self' https://app.merryshipmas.com;");
      expect(policy).toContain("script-src 'sha256-");
      expect(policy).toContain("connect-src 'none'");
    }
    for (const path of ["/try/demo.js","/try/missing","/privacy","/api/health"]) {
      const response = await get(path, okEnv());
      expect(response.headers.get("x-frame-options")).toBe("DENY");
      expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    }
  });

  it("shows the sms: START button and visible number only once a valid number is configured", async () => {
    const html = await (await get("/", okEnv({ LINQ_PHONE_NUMBER: "+15551234567", PUBLIC_LAUNCH: "1" }))).text();
    expect(html).toContain('href="sms:+15551234567?&amp;body=START"');
    expect(html).toContain("+1 (555) 123-4567");
    expect(html).not.toContain("Texting hasn't opened yet");
  });

  it("ignores an invalid or hostile number rather than rendering it", async () => {
    for (const bad of ['+1555"><script>alert(1)</script>', "5551234567", "+0123456789", "", "   ", "tel:+15551234567"]) {
      const html = await (await get("/", okEnv({ LINQ_PHONE_NUMBER: bad, PUBLIC_LAUNCH: "1" }))).text();
      expect(html).not.toMatch(/href="sms:/);
      expect(html).not.toMatch(/href="sms:/); expect(html).not.toMatch(/<script(?![^>]*src="(\/app\.js|\/season\.js|https:\/\/app\.merryshipmas\.com\/u\.js)")/);
      expect(html).toContain("Texting hasn't opened yet");
    }
  });
});

describe("routing", () => {
  it("the private hostname sends public pages back to the brand without a query or inherited fragment", async () => {
    for (const path of ["/", "/privacy"]) {
      const r = await handleRequest(new Request(BOARD_ORIGIN + path + "?extra=yes"), okEnv());
      expect(r.status).toBe(303);
      expect(r.headers.get("location")).toBe(PUBLIC_ORIGIN + path + "#");
      expect(r.headers.get("referrer-policy")).toBe("no-referrer");
      expect(await r.text()).toBe("");
    }
  });
  it("HEAD mirrors GET status and headers with no body", async () => {
    const res = await get("/api/health", okEnv(), "HEAD");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
    expect(res.headers.get("content-type")).toMatch(/json/);
  });

  it("405 for other methods, 404 for unknown paths (routes not built are not faked)", async () => {
    const post = await get("/api/health", okEnv(), "POST");
    expect(post.status).toBe(405);
    expect(post.headers.get("allow")).toBe("GET, HEAD");
    for (const p of ["/api/brain", "/linq/webhook", "/u.js", "/mcp", "/nope"]) {
      expect((await get(p, okEnv())).status).toBe(404);
    }
  });

  it("ignores query strings on /", async () => {
    expect((await get("/?utm=x", okEnv())).status).toBe(200);
  });
});

describe("landing helpers", () => {
  it("validates E.164 and formats NANP numbers", () => {
    expect(validPublicNumber("+15551234567")).toBe("+15551234567");
    expect(validPublicNumber(" +447700900123 ")).toBe("+447700900123");
    expect(validPublicNumber(undefined)).toBeNull();
    expect(displayNumber("+15551234567")).toBe("+1 (555) 123-4567");
    expect(displayNumber("+447700900123")).toBe("+447700900123");
  });
  it("escapes the version string", () => {
    expect(renderLanding({ phone: null, version: '<b>"x"</b>', storageOk: true })).toContain("&lt;b&gt;&quot;x&quot;&lt;/b&gt;");
  });
});

describe("redesigned landing page", () => {
  it("renders a real storage status, and stays 200 (honestly) when storage is down", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await get("/", failingEnv(new Error("boom")));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Not responding");
    expect(html).not.toContain("boom");
  });

  it("the illustrated conversation is produced by the real core and is labelled as an illustration", async () => {
    const html = await (await get("/", okEnv())).text();
    expect(html).toContain("Example · Camera");
    expect(html).toContain("In your drawer");
    expect(html).toContain("Needs 4 AA");
    expect(html).toContain("<strong>Buy 2 AA</strong>");
    expect(html).toContain("In your drawer: 2 AA");
  });

  it("leads with texting and keeps machine, evidence and version links in the footer", async () => {
    const html = await (await get("/", okEnv())).text();
    expect(html).toContain('<a class="skip" href="#main">');
    expect(html).toContain('id="wt-form"');
    const footer = html.split("<footer>")[1];
    for (const item of ["/readiness/llms.txt", "/evidence/", "Fetch agent", "/api/health", `Version ${VERSION}`]) expect(footer).toContain(item);
    expect(html.split("<footer>")[0]).not.toContain(`Version ${VERSION}`);
  });

  it("serves the direct START QR only for the launched number it encodes", async () => {
    for (const phone of [undefined, "+15551234567", "+14152946420"]) {
      const env = okEnv({ PUBLIC_LAUNCH: "1", LINQ_PHONE_NUMBER: phone });
      expect((await get("/start-qr.svg", env)).status).toBe(phone === "+14152946420" ? 200 : 404);
      expect((await (await get("/", env)).text()).includes('href="/start-qr.svg"')).toBe(phone === "+14152946420");
    }
    expect((await get("/start-qr.svg", okEnv({ LINQ_PHONE_NUMBER: "+14152946420" }))).status).toBe(404);
  });

  it("makes no claim of live users, reviews or telemetry", async () => {
    const html = (await (await get("/", okEnv())).text()).toLowerCase();
    for (const bad of ["testimonial", "5-star", "★", "customers love", "as seen", "thousands", "trusted by"]) {
      expect(html).not.toContain(bad);
    }
  });
});

describe("GET /llms.txt and /robots.txt", () => {
  it("llms.txt is text/plain and strictly states pre-launch status and what is not live", async () => {
    const res = await get("/llms.txt", okEnv());
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^text\/plain/);
    const body = await res.text();
    expect(body).toContain("PRE-LAUNCH");
    expect(body).toContain("Texting is not live. No phone number is published yet.");
    expect(body).toContain("https://batteries.kinganlogic.com/readiness/mcp");
    expect(body).toContain("Unknown is never zero");
    expect(body).toContain(`Version ${VERSION}`);
  });

  it("llms.txt names the line only when a valid number is configured", async () => {
    const on = await (await get("/llms.txt", okEnv({ LINQ_PHONE_NUMBER: "+15551234567", PUBLIC_LAUNCH: "1" }))).text();
    expect(on).toContain("Texting line: +15551234567");
    const bad = await (await get("/llms.txt", okEnv({ LINQ_PHONE_NUMBER: "<script>", PUBLIC_LAUNCH: "1" }))).text();
    expect(bad).not.toContain("<script>");
    expect(bad).toContain("Texting is not live");
  });

  it("robots.txt allows crawling", async () => {
    const res = await get("/robots.txt", okEnv());
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("User-agent: *\nAllow: /\n");
  });
});

describe("launch gating", () => {
  it("a configured number stays hidden everywhere until PUBLIC_LAUNCH is explicitly 1", async () => {
    for (const flag of [undefined, "", "0", "true", "yes"]) {
      const env = okEnv({ LINQ_PHONE_NUMBER: "+14152946420", ...(flag === undefined ? {} : { PUBLIC_LAUNCH: flag }) });
      const html = await (await get("/", env)).text();
      expect(html).not.toContain("4152946420");
      expect(html).not.toMatch(/href="sms:/);
      expect(html).toContain("Texting hasn't opened yet");
      expect(await (await get("/llms.txt", env)).text()).not.toContain("4152946420");
    }
    const live = okEnv({ LINQ_PHONE_NUMBER: "+14152946420", PUBLIC_LAUNCH: "1" });
    expect(await (await get("/", live)).text()).toContain('href="sms:+14152946420?&amp;body=START"');
  });
});

describe("CHECK on the public pages", () => {
  it("home page and privacy notice mention CHECK only when it is public", () => {
    const off = renderLanding({ phone: "+14152946420", version: "x", storageOk: true });
    expect(off).not.toMatch(/Text CHECK|id="check"/);
    const on = renderLanding({ phone: "+14152946420", version: "x", storageOk: true, checkPublic: true });
    expect(on).toMatch(/Not sure\? Text CHECK\./);
    expect(on).toMatch(/Our own code then checks that very sentence is on the page/);
    expect(on).toMatch(/Up to 3 checks per chat per day/);
    expect(on).not.toMatch(/lambda|AWS_IAM|SigV4|HMAC/i); // plain language, no internals on the consumer page
    expect(renderPrivacy({ telemetryOn: true, version: "x" })).not.toMatch(/Sandbox checks/);
    const p = renderPrivacy({ telemetryOn: true, version: "x", checkOn: true });
    expect(p).toMatch(/Sandbox checks \(CHECK\)/);
    expect(p).toMatch(/never your photos, messages, name or number/);
  });
  it("checkIsPublic needs mode on AND a configured route", () => {
    const base = { CHECK_EXECUTOR_URL: "https://abcd.lambda-url.us-east-1.on.aws/", CHECK_EXEC_SECRET: "s", CHECK_AWS_KEY_ID: "k", CHECK_AWS_SECRET: "x" };
    expect(checkIsPublic({ ...base, CHECK_MODE: "on" })).toBe(true);
    expect(checkIsPublic({ ...base, CHECK_MODE: "owner" })).toBe(false);
    expect(checkIsPublic({ CHECK_MODE: "on" })).toBe(false);
    expect(checkIsPublic({ ...base, CHECK_MODE: "on", CHECK_AWS_SECRET: "" })).toBe(false);
  });
});

describe("BOARD on the public pages and in HELP", () => {
  it("home page and privacy notice describe BOARD only when it is switched on", () => {
    const off = renderLanding({ phone: "+14152946420", version: "x", storageOk: true });
    expect(off).not.toMatch(/Text BOARD|id="board"/);
    const on = renderLanding({ phone: "+14152946420", version: "x", storageOk: true, boardPublic: true });
    expect(on).toMatch(/Text BOARD for your private preparation board/);
    expect(on).toMatch(/works for 7 days/);
    expect(on).toMatch(/Anyone who has the link can see your list/);
    expect(renderPrivacy({ telemetryOn: true, version: "x" })).not.toMatch(/Christmas Eve Board \(BOARD\)/);
    const p = renderPrivacy({ telemetryOn: true, version: "x", boardOn: true });
    expect(p).toMatch(/Christmas Eve Board \(BOARD\)/);
    expect(p).toMatch(/no analytics|uses no analytics/);
  });
  it("the Worker serves the BOARD sections only when BOARD_ENABLED=1", async () => {
    const off = okEnv({ LINQ_PHONE_NUMBER: "+14152946420", PUBLIC_LAUNCH: "1" });
    const on = okEnv({ LINQ_PHONE_NUMBER: "+14152946420", PUBLIC_LAUNCH: "1", BOARD_ENABLED: "1" });
    expect(await (await get("/", off)).text()).not.toMatch(/id="board"/);
    expect(await (await get("/", on)).text()).toMatch(/id="board"/);
    expect(await (await get("/privacy", off)).text()).not.toMatch(/Christmas Eve Board \(BOARD\)/);
    expect(await (await get("/privacy", on)).text()).toMatch(/Christmas Eve Board \(BOARD\)/);
  });
});
