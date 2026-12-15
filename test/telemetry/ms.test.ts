import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { INGEST_URL, isExcluded, personHash, reportIfEligible, resetTelemetryWarningsForTests, type TelemetryEnv } from "../../src/telemetry/ms";

const OWNER = "+447700900111", USER = "+447700900222";
function env(over: Partial<TelemetryEnv> = {}) {
  const reported = new Set<string>();
  const e: TelemetryEnv = {
    TELEMETRY_ENABLED: "1", MS_INGEST_KEY: "test-ingest-key-not-real", MS_PROJECT_ID: "proj_test", OWNER_PHONE: OWNER,
    AGGREGATE: { getByName: () => ({ markReported: async (h: string) => !reported.has(h) && !!reported.add(h), unmarkReported: async (h: string) => { reported.delete(h); } }) },
    ...over,
  };
  return { e, reported };
}
const okFetch = (calls: { url: string; init: RequestInit }[]) => (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response("{}", { status: 200 }); }) as unknown as typeof fetch;

describe("personHash", () => {
  it("is u_ + 24 lowercase hex, stable per person/project, different across people and projects, and never contains the number", async () => {
    const a = await personHash("k", "p", USER);
    expect(a).toMatch(/^u_[0-9a-f]{24}$/);
    expect(await personHash("k", "p", USER)).toBe(a);
    expect(await personHash("k", "p", OWNER)).not.toBe(a);
    expect(await personHash("k", "q", USER)).not.toBe(a);
    expect(a).not.toContain("7700");
  });
});

describe("reportIfEligible", () => {
  it("is OFF by default: nothing is sent unless TELEMETRY_ENABLED is exactly '1' and key + project id exist", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    for (const over of [{ TELEMETRY_ENABLED: undefined }, { TELEMETRY_ENABLED: "true" }, { MS_INGEST_KEY: undefined }, { MS_PROJECT_ID: undefined }]) {
      expect(await reportIfEligible(env(over).e, USER, "hi", okFetch(calls))).toBe("disabled");
    }
    expect(calls).toHaveLength(0);
  });
  it("never reports the owner or an excluded test sender, however formatted", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const { e } = env({ TELEMETRY_EXCLUDE: "+44 7700 900 333, tester@example.com" });
    expect(await reportIfEligible(e, "+44 (7700) 900-111", "hi", okFetch(calls))).toBe("excluded");
    expect(await reportIfEligible(e, "+447700900333", "hi", okFetch(calls))).toBe("excluded");
    expect(await reportIfEligible(e, "Tester@Example.com", "hi", okFetch(calls))).toBe("excluded");
    expect(calls).toHaveLength(0);
    expect(isExcluded(e, USER)).toBe(false);
  });
  it("never reports STOP or DELETE messages", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    expect(await reportIfEligible(env().e, USER, "STOP", okFetch(calls))).toBe("ineligible");
    expect(await reportIfEligible(env().e, USER, "delete my data", okFetch(calls))).toBe("ineligible");
    expect(calls).toHaveLength(0);
  });
  it("sends exactly the documented ping once per person: channel linq, hashed id, ingest key header only", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const { e } = env();
    expect(await reportIfEligible(e, USER, "hello", okFetch(calls))).toBe("sent");
    expect(await reportIfEligible(e, USER, "again", okFetch(calls))).toBe("duplicate");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(INGEST_URL);
    const body = JSON.parse(String(calls[0]!.init.body));
    expect(Object.keys(body).sort()).toEqual(["channel", "hashed_person_id", "project_id"]);
    expect(body.channel).toBe("linq");
    expect(body.hashed_person_id).toMatch(/^u_[0-9a-f]{24}$/);
    expect(JSON.stringify(body)).not.toContain("7700");
    expect((calls[0]!.init.headers as Record<string, string>)["x-ms-ingest-key"]).toBe("test-ingest-key-not-real");
  });
  it("a failed delivery never throws, is not counted as reported, and can be retried on the next message", async () => {
    const { e, reported } = env();
    const bad = (async () => new Response("no", { status: 500 })) as unknown as typeof fetch;
    expect(await reportIfEligible(e, USER, "hi", bad)).toBe("failed");
    expect(reported.size).toBe(0);
    const calls: { url: string; init: RequestInit }[] = [];
    expect(await reportIfEligible(e, USER, "hi", okFetch(calls))).toBe("sent");
    const boom = (async () => { throw new Error("net"); }) as unknown as typeof fetch;
    expect(await reportIfEligible(env().e, "+447700900444", "hi", boom)).toBe("failed");
  });
});

describe("the dashboard snippet contract", () => {
  const snippet = (key: string, project: string, raw: string) => "u_" + createHmac("sha256", key.trim()).update(`${project}:linq:${raw.trim()}`).digest("hex").slice(0, 24);

  it("is byte-for-byte equivalent to the snippet's node createHmac for many keys and senders", async () => {
    const keys = ["k", "a-much-longer-ingest-key-0123456789abcdef", " padded-key \n", "ms_ingest_\u00e9"];
    const senders = ["+14155550123", "+447700900111", " +14155550123 ", "person@example.com", "+819012345678"];
    for (const k of keys) for (const x of senders) expect(await personHash(k, "batteries-not-included", x)).toBe(snippet(k, "batteries-not-included", x));
  });

  it("posts exactly {project_id, channel, hashed_person_id} as application/json without following redirects and with a 3 s timeout", async () => {
    resetTelemetryWarningsForTests();
    const seen: RequestInit[] = [];
    const f = (async (_u: string, init: RequestInit) => { seen.push(init); return new Response("{}", { status: 200 }); }) as unknown as typeof fetch;
    const { e } = env({ MS_PROJECT_ID: "batteries-not-included", MS_INGEST_KEY: " key-with-space \n" });
    expect(await reportIfEligible(e, "+14155550123", "hi", f)).toBe("sent");
    const init = seen[0]!;
    expect(init.redirect).toBe("manual");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect((init.headers as Record<string, string>)["content-type"]).toBe("application/json");
    expect((init.headers as Record<string, string>)["x-ms-ingest-key"]).toBe("key-with-space");
    expect(JSON.parse(String(init.body))).toEqual({ project_id: "batteries-not-included", channel: "linq", hashed_person_id: snippet("key-with-space", "batteries-not-included", "+14155550123") });
  });

  it("warns once per reason (missing key, HTTP status, network) and never prints identifiers or keys", async () => {
    resetTelemetryWarningsForTests();
    const warns: string[] = [];
    const orig = console.warn; console.warn = (m: string) => { warns.push(String(m)); };
    try {
      const noKey = env({ MS_INGEST_KEY: "  " }).e;
      await reportIfEligible(noKey, "+14155550123", "hi"); await reportIfEligible(noKey, "+14155550124", "hi");
      const http = (async () => new Response("x", { status: 401 })) as unknown as typeof fetch;
      const net = (async () => { throw new TypeError("fetch failed +14155550125"); }) as unknown as typeof fetch;
      for (let i = 0; i < 3; i++) await reportIfEligible(env().e, "+1415555010" + i, "hi", http);
      for (let i = 0; i < 3; i++) await reportIfEligible(env().e, "+1415555020" + i, "hi", net);
    } finally { console.warn = orig; }
    expect(warns.map((w) => JSON.parse(w).reason)).toEqual(["missing_key", "http_401", "network"]);
    expect(warns.join("")).not.toMatch(/4155550|test-ingest-key/);
  });

  it("rejects an actual redirect without forwarding the ingest key or acknowledging the user", async () => {
    const redir = (async (_url, options) => {
      expect(options?.redirect).toBe("manual");
      return Response.redirect("https://elsewhere.example/", 307);
    }) as typeof fetch;
    expect(await reportIfEligible(env().e, USER, "hi", redir)).toBe("failed");
  });
});
