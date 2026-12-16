import { afterEach, describe, expect, it, vi } from "vitest";
import { handleRequest, type AppEnv } from "../../src/worker/handler";
import { machineBase } from "../../src/worker/public-navigation";

const env: AppEnv = { AGGREGATE: { getByName: () => ({ health: async () => ({ schemaVersion: 1 }) }) } };
const read = (path: string, method = "GET") => handleRequest(new Request("https://example.test" + path, { method }), env);
afterEach(() => vi.unstubAllGlobals());

describe("public machine entrance", () => {
  it("uses the canonical service without forwarding visitor credentials", async () => {
    const upstream = vi.fn(async (request: Request) => {
      const url = request.url;
      expect(url.startsWith(machineBase + "/")).toBe(true);
      expect(request.headers.has("authorization")).toBe(false);
      return Response.json(url.endsWith("/pricing") ? { supported: ["LER2938"], scope: "power", checkoutEnabled: false, amount: "10000", asset: "USDC" } : { version: "0.1.0", tools: ["inspect_evidence"] });
    });
    vi.stubGlobal("fetch", upstream);
    const page = await read("/capabilities/machines");
    const html = await page.text();
    expect(html).toContain('href="/capabilities/machines" aria-current="page"');
    expect(html).toContain("0.01 USDC"); expect(html).toContain("General checkout is closed.");
    const inventory = await (await read("/capabilities/machines.json")).json<{services: Array<{ url: string; checkoutEnabled?: boolean }>}>();
    expect(inventory.services[0]!.url).toBe(machineBase + "/api/v1/delegate");
    expect(inventory.services[1]!.checkoutEnabled).toBe(false);
    expect((await read("/capabilities/machines.txt")).headers.get("content-type")).toMatch(/text\/plain/);
    expect(await (await read("/openapi.json", "HEAD")).text()).toBe("");
  });
  it("projects per-offer availability even when global checkout is enabled", async () => {
    const offers = [{id:"plan",price:"0.01",amountAtomic:"10000",checkoutEnabled:false},{id:"cart",price:"0.20",amountAtomic:"200000",checkoutEnabled:true}].map(o=>({...o,name:o.id.toUpperCase(),operation:machineBase+"/api/v1/"+o.id,scope:"example",asset:"USDC",network:"eip155:8453",qualificationOnly:false,qualification:machineBase+"/settlement-summary"}));
    vi.stubGlobal("fetch", async (r:Request)=>Response.json(r.url.endsWith("/pricing")?{supported:[],scope:"power",checkoutEnabled:true,amount:"10000",asset:"USDC",offers}:{version:"0.1.0",tools:["readiness_coverage"]}));
    const data=await (await read("/capabilities/machines.json")).json<{services:{id:string;checkoutEnabled?:boolean}[]}>();
    expect(data.services.find(x=>x.id==="plan")?.checkoutEnabled).toBe(false);
    expect(data.services.find(x=>x.id==="cart")?.checkoutEnabled).toBe(true);
    expect(await (await read("/capabilities/machines")).text()).toContain("CART · 0.20 USDC · Open for eligible orders.");
    expect(await (await read("/capabilities/machines.txt")).text()).toContain("0.20 USDC open");
  });
  it("keeps protected surfaces distinct and reports an unreadable upstream", async () => {
    vi.stubGlobal("fetch", async () => new Response("login", { headers: { "content-type": "text/html" } }));
    expect((await read("/capabilities/machines.json")).status).toBe(503);
    expect((await read("/llms-full.txt")).status).toBe(503);
    expect(await (await read("/capabilities/machines")).text()).toContain("Availability could not be verified");
    expect((await read("/api/v1/plan","POST")).status).toBe(405);
    expect((await read("/.well-known/api-catalog")).headers.get("content-type")).toMatch(/application\/linkset\+json/);
    expect((await read("/")).headers.get("link")).toContain('rel="api-catalog"');
  });
});
