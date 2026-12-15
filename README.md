# Batteries Not Included

**Everything you need. Before you need it.** Text a product name or a box photo. BNI finds first-use requirements, reconciles what you own and gives you a shopping and preparation plan.

[Text START](sms:+14152946420?&body=START) · [Try the demo](https://batteries.kinganlogic.com/try/) · [Machine services](https://batteries.kinganlogic.com/capabilities/machines) · [Privacy](https://batteries.kinganlogic.com/privacy)

## Machine release 0.1.0

The official MCP provides free identification, coverage and evidence inspection. A separate free REST job accepts a product list, inventory and tools. Keep the same job-scoped bearer to recover the result. The hosted Fetch agent uses BNI’s service. Check current per-job availability and the published terms before considering an eligible commercial assessment.

Run `npm ci`, `npm ci --prefix machine`, `node machine/contract-files.mjs --check`, `node machine/source-lock.mjs --check` and `python3 machine/verify-package.py` from this release branch. Build the Worker with `npx wrangler deploy --dry-run --config machine/wrangler.jsonc --outdir /tmp/bni-machine`. Use `node machine/acceptance.mjs /tmp/bni-machine/worker.js /tmp/bni-local-acceptance.json` for local Workerd and SQLite checks. This uses a simulated signing key locally.

[Machine instructions](https://batteries.kinganlogic.com/readiness/llms.txt) · [OpenAPI](https://batteries.kinganlogic.com/readiness/openapi.json) · [Evidence and verifiers](https://batteries.kinganlogic.com/evidence/) · [Consumer release](https://github.com/Max-ROI-LLCt/batteries-not-included/tree/release/0.11.15-installed-stock)
