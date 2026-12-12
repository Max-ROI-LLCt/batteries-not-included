import { defineConfig } from "vitest/config";

// Credential-free tests run in plain Node: the core and request handlers are runtime-agnostic.
// Real-runtime (workerd) checks are done by scripts/smoke-local.mjs against `wrangler dev`.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
  },
});
