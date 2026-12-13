// Adapter from the real @luxorai/sandbox SDK to the small interface the CHECK orchestrator uses. NOT imported by the Worker
// entrypoint: the SDK is Node-oriented (gRPC/connect-node, ws) and has only been bundle/construct-checked under workerd, never
// proven against the live API from a Worker. Today it runs from Node (scripts/luxor-check-demo.mjs). Moving it into the Worker
// is a separate, explicit decision (see handoff/LUXOR-PLAN.md).
import { LuxorSandbox, stdoutText, stderrText } from "@luxorai/sandbox";
import type { ExecResultLike, SandboxClientLike, SandboxCreateOptions, SandboxSessionLike } from "./check";

export function luxorClient(apiKey: string, baseUrl?: string, existing?: LuxorSandbox): SandboxClientLike {
  const sdk = existing ?? new LuxorSandbox({ apiKey, ...(baseUrl ? { baseUrl } : {}) });
  return {
    async create(o: SandboxCreateOptions): Promise<SandboxSessionLike> {
      // create() waits for readiness (createAndWait is deprecated in 1.12.0). No env, no secrets are passed to the VM.
      const session = await sdk.create({
        name: o.name,
        allowInbound: o.allowInbound,
        allowOutbound: o.allowOutbound,
        ...(o.allowDomains && o.allowDomains.length > 0 ? { allowDomains: o.allowDomains } : {}),
        maxDurationMs: o.maxDurationMs,
        cpuCores: o.cpuCores,
        memoryMb: o.memoryMb,
      });
      return {
        id: session.id,
        writeFile: (p, data) => session.writeFile(p, data),
        async exec(argv, opts): Promise<ExecResultLike> {
          const [cmd, ...args] = argv;
          const r = await session.exec(cmd!, { args, timeoutMs: opts.timeoutMs });
          // A timed-out or failed command is never reported as success.
          return { exitCode: r.status === "SUCCEEDED" ? r.exitCode : r.exitCode || 1, stdout: stdoutText(r), stderr: stderrText(r).slice(0, 500) };
        },
        close: () => session.closeIfOpen(),
      };
    },
  };
}
