# Spike: does the official Luxor SDK work inside a Cloudflare Worker? (2026-12-13)

Never deployed. Run locally: `npm i @luxorai/sandbox@1.12.0 @connectrpc/connect-web@2.1.2 @connectrpc/connect@2.1.2 && npx wrangler dev --local --port 8799`, then `curl localhost:8799/default` and `curl localhost:8799/web`.
It uses a deliberately **invalid** key (`lx_invalid_spike_key`): the only thing learned is where the call fails, not any account data. No workspace key was used.

| Route | Transport | Result in workerd (wrangler 4.173.1, nodejs_compat) |
|---|---|---|
| `/default` | SDK default (`@connectrpc/connect-node` grpc over `node:http2`) | `SandboxError: [internal] The http2.connect method is not implemented` |
| `/web` | `transport: createConnectTransport({fetch})` from `@connectrpc/connect-web` | reached `api.luxor.ai`; `UnauthorizedError: [unauthenticated] sandbox: unauthorized` (expected for the invalid key) |

Reading `@luxorai/sandbox` 1.12.0: the control plane (create/terminate) accepts an injected `transport`, but the data plane (`exec`, `writeFile`) calls `createGrpcTransport` from connect-node internally and its `Run` RPC is bidirectional streaming, so `exec` cannot work from a Worker through the SDK. The Luxor docs describe no REST or fetch-compatible interface. Production therefore uses `src/luxor/client.ts`: a small fetch client for the Connect JSON protocol (create, WriteFile, Run with all client frames sent up front, TerminateSession, GetSession). Whether the service accepts the half-duplex `Run` over fetch is verified only by a real deployed run.
