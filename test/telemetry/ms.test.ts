import { describe, expect, it } from "vitest";
import { INGEST_URL, isExcluded, personHash, reportIfEligible, type TelemetryEnv } from "../../src/telemetry/ms";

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
