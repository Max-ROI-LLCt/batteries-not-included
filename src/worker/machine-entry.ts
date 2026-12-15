import { PUBLIC_ORIGIN } from "../site";
import { asiChat, fetchProfile, machineBase, agentAddress } from "./public-navigation";

// The public site projects the deployed machine's discovery and prices. Keep all calls
// read-only and pin their destination; visitor headers and query strings never cross over.
export const publicDocuments: Record<string, string> = {
  "/openapi.json": "/openapi.json", "/pricing": "/pricing", "/.well-known/mcp.json": "/.well-known/mcp.json",
  "/.well-known/mcp-server.json": "/.well-known/mcp-server.json",
};
export async function machineDocument(path: string, reader?: Fetcher): Promise<Response> {
  const request = new Request(machineBase + path, { redirect: "manual", headers: { Accept: "application/json, text/plain" }, signal: AbortSignal.timeout(4000) });
  return reader ? reader.fetch(request) : fetch(request);
}

export const serviceLinks = { linkset: [{ anchor: PUBLIC_ORIGIN + "/",
  "service-desc": [{ href: machineBase + "/openapi.json", type: "application/json" }],
  "service-doc": [{ href: PUBLIC_ORIGIN + "/capabilities/machines", type: "text/html" }, { href: machineBase + "/llms.txt", type: "text/plain" }],
  "terms-of-service": [{ href: machineBase + "/legal", type: "application/json" }],
  "service-meta": [{ href: machineBase + "/.well-known/mcp.json", type: "application/json" }],
}] };

export const evidenceExample = `curl --fail-with-body '${machineBase}/mcp' \\
  -H 'Content-Type: application/json' \\
  -H 'Accept: application/json, text/event-stream' \\
  --data '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"inspect_evidence","arguments":{"product":"LER2938"}}}'`;

export async function serviceInventory(reader?: Fetcher) {
  const responses = await Promise.all([machineDocument("/.well-known/mcp.json", reader), machineDocument("/pricing", reader)]);
  if (responses.some(r => !r.ok || !r.headers.get("content-type")?.includes("application/json"))) throw Error("Machine discovery unavailable");
  const discovery = await responses[0]!.json<{ tools: string[]; version: string }>();
  const pricing = await responses[1]!.json<{ supported: unknown[]; scope: string; checkoutEnabled: boolean; qualificationOnly: boolean; amount: string; asset: string }>();
  if (!Array.isArray(discovery.tools) || !Array.isArray(pricing.supported) || typeof pricing.checkoutEnabled !== "boolean" || !/^\d+$/.test(pricing.amount)) throw Error("Incomplete discovery");
  return { origin: PUBLIC_ORIGIN, machineVersion: discovery.version, coverage: pricing.supported,
    scope: pricing.scope, firstTask: { tool: "inspect_evidence", arguments: { product: "LER2938" }, endpoint: machineBase + "/mcp" },
    services: [
      { id: "delegate", method: "POST", url: machineBase + "/api/v1/delegate", price: "free", use: "Combine shopping and installation requirements for up to eight product lines.", inputs: ["products", "inventory", "tools"], outputs: ["id", "status", "result", "expiresAt"], authorization: "A unique 32-byte bearer per job", expiryHours: 24 },
      { id: "plan", method: "POST", url: machineBase + "/api/v1/plan", amountAtomic: pricing.amount, decimals: 6, asset: pricing.asset, network: "eip155:8453", checkoutEnabled: pricing.checkoutEnabled, qualificationOnly: pricing.qualificationOnly, eligibility: machineBase + "/api/v1/preflight", recovery: machineBase + "/api/v1/result", proof: PUBLIC_ORIGIN + "/evidence/commercial-purchase.json" },
    ], mcp: { url: machineBase + "/mcp", tools: discovery.tools }, fetch: { address: agentAddress, profile: fetchProfile, chat: asiChat },
    terms: machineBase + "/legal", documentation: machineBase + "/llms.txt", openapi: machineBase + "/openapi.json" };
}
