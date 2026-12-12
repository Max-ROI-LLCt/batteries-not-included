import { afterEach, describe, expect, it, vi } from "vitest";
import { handleRequest, VERSION, type AppEnv } from "../../src/worker/handler";
import { displayNumber, renderLanding, validPublicNumber } from "../../src/worker/landing";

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
    expect(html).toContain("Everything under the tree works on Christmas morning.");
    expect(html).toContain("Not launched yet");
    expect(html).toContain('aria-disabled="true"');
    expect(html).not.toMatch(/href="sms:/);
    expect(html).toContain("/api/health");
    expect(html).toContain(`Version ${VERSION}`);
    // no fabricated activity, users, reviews or telemetry
    expect(html).not.toMatch(/\b(users|reviews|testimonial|recent turns|last five)\b/i);
    // no scripts of any kind (no /u.js until the dashboard snippet is verified)
    expect(html).not.toMatch(/<script/i);
  });

  it("is responsive and ships hardened headers", async () => {
    const res = await get("/", okEnv());
    expect(await res.text()).toContain('name="viewport" content="width=device-width, initial-scale=1"');
    expect(res.headers.get("content-security-policy")).toMatch(/default-src 'none'/);
    expect(res.headers.get("content-security-policy")).not.toMatch(/script-src/);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("shows the sms: START button and visible number only once a valid number is configured", async () => {
    const html = await (await get("/", okEnv({ LINQ_PHONE_NUMBER: "+15551234567" }))).text();
    expect(html).toContain('href="sms:+15551234567?&amp;body=START"');
    expect(html).toContain("+1 (555) 123-4567");
    expect(html).not.toContain("Not launched yet");
  });

  it("ignores an invalid or hostile number rather than rendering it", async () => {
    for (const bad of ['+1555"><script>alert(1)</script>', "5551234567", "+0123456789", "", "   ", "tel:+15551234567"]) {
      const html = await (await get("/", okEnv({ LINQ_PHONE_NUMBER: bad }))).text();
      expect(html).not.toMatch(/href="sms:/);
      expect(html).not.toContain("<script");
      expect(html).toContain("Not launched yet");
    }
  });
});

describe("routing", () => {
  it("HEAD mirrors GET status and headers with no body", async () => {
    const res = await get("/api/health", okEnv(), "HEAD");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
    expect(res.headers.get("content-type")).toMatch(/json/);
  });

  it("405 for other methods, 404 for unknown paths (routes not built yet are not faked)", async () => {
    const post = await get("/api/health", okEnv(), "POST");
    expect(post.status).toBe(405);
    expect(post.headers.get("allow")).toBe("GET, HEAD");
    for (const p of ["/api/turns", "/api/brain", "/linq/webhook", "/u.js", "/nope"]) {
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
    expect(renderLanding({ phone: null, version: '<b>"x"</b>' })).toContain("&lt;b&gt;&quot;x&quot;&lt;/b&gt;");
  });
});
