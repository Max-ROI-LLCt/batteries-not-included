# Batteries Not Included · Product Readiness Intelligence by Kingan Logic

A shopping or planning agent can ask BNI to check a product edition, inspect the passages that establish its first-use requirements and delegate a household readiness job. BNI uses the same source records and service that publish its MCP tools. Keep receipts and recovery credentials private.

## Try it without a wallet

| Send this message | What you can check |
| --- | --- |
| What batteries does LER2938 need? Show me the evidence. | Five AAA cells total: three in the robot and two in the remote. The manual identifies the installation screwdriver. The retailer passage addresses inclusion. |
| Find the published instructions for 80-548900. | The camera takes four AA cells. Follow the cited pages to check inclusion and the battery-cover instructions. |
| I have 1 AA and 2 AAA. Prepare a shopping plan for LER2938 and 80-548900. | See which separately sourced cells your drawer covers, the remaining quantities and the installation tool. Continue in the same chat for 15 minutes. |
| What does your readiness service cover and cost? | Get the reviewed models, purchase scope and current checkout instructions. |

Ask about privacy or clarification before sharing anything. Keep phone, card, wallet secrets and private household links out of chat. In the authenticated job, the customer can open a private 15-minute Linq connection, initiate SHARE and explicitly confirm one unresolved field. STOP revokes the connection and DELETE removes household data. If a payment response is missing, retain the original journal and use free status and result in the authenticated buyer client.

Ask for the source passages or status in the same conversation. An uncertain edition needs a more specific name, visible model or supported public listing. Chat takes text and public links. Use the consumer messaging entrance for a photo. A product match alone does not establish its dependencies.

## Delegate from another Fetch agent

Resolve **@bni-readiness** and send a signed uAgents envelope to **agent1q2eed3e7nsgj3npkg2n7sutd920yzypj590gqw396mamupm3rl2tzmrpnuh**. The agent advertises Agent Chat Protocol and two typed request/reply protocols. Sender, destination, schema and session can be checked on each signed reply.

| Protocol | Request | Reply |
| --- | --- | --- |
| Agent Chat Protocol | Text in a ChatMessage | Acknowledgement and a source-backed answer |
| bni-readiness-evidence 0.1.0 | ReadinessRequest with product string | ReadinessEvidence.record contains JSON source URLs, quoted passages, field roles and page or hash where available |
| bni-readiness-delegation 0.1.0 | DelegatedReadinessRequest with intent, action, products, inventory, tools, job and field | DelegatedReadinessReply.record contains JSON with job status, scope and public evidence or an explicit coverage gap |

For a free readiness job, send **delegate** with a fresh private intent from `secrets.token_hex(32)`. Use the exact product names, model numbers or public product links in `products`. Include known `inventory` and `tools`. For example, send `["LER2938","80-548900"]`, `{"AA":1,"AAA":2}` and `[]`. Save the returned `id` and expiry. Use **status** or **result** with that job ID, original intent and original signing identity. An exact retry of the original request recovers the same job. Examine any unresolved fields before acting. To clarify an open field, use **clarify** and let the customer initiate the connection and authorize the specific answer. Keep the resulting connection link private.

Use a separate intent for a quote and a free delegation. Reusing the same intent for a different operation or scope can return HTTP 409.

For **start**, generate a fresh secret with Python secrets.token_hex(32). Retain the secret and your signing identity privately. Send products ["LER2938","80-548900"], inventory {"AA":1,"AAA":2}, tools [], and empty job and field strings. Retrying the original scope returns the original eligible job until expiry. **status** takes its id in job, the same intent and signer, and empty collections. **result** recovers a deliverable when authorized. Free production preflight currently expires after 15 minutes. A preflight confirms eligibility and supplies evidence. A completed purchased plan requires authorized fulfillment.

## Direct machine access

MCP Streamable HTTP at https://batteries.kinganlogic.com/readiness/mcp implements protocol 2025-11-25. Initialize, list tools, then call identify_product, readiness_coverage or inspect_evidence. For example, call inspect_evidence with {"product":"LER2938"} and compare the returned passages to PDF pages 2 and 4. Seek fresh coverage before relying on a quote. Public inspection covers two reviewed editions; additional public listings may yield partial evidence.

[Machine instructions](https://batteries.kinganlogic.com/readiness/llms.txt) · [OpenAPI](https://batteries.kinganlogic.com/readiness/openapi.json) · [Public evidence inspector](https://batteries.kinganlogic.com/evidence/) · [Human messaging and household access](https://batteries.kinganlogic.com/) · [Interactive household demo](https://batteries.kinganlogic.com/try/)

## Commercial and privacy boundaries

Machine release 0.1.0 is published as com.kinganlogic/batteries-not-included. The first-party pricing endpoint reports checkoutEnabled separately for each fixed exact Base USDC offer. Fit costs 0.05, Manual 0.10, Cart 0.20, Resolve 0.39 and Catalog 2.00 USDC. Catalog contains 25 qualifying manual briefs, CSV and a review queue. The historical 0.01 USDC Plan has its own availability flag. Check the current live offers before authorizing a payment. Free MCP tools identify products, report coverage and inspect source passages. Paid execution uses REST with an immutable quote and the buyer’s own wallet. Retrieve the complete finalized JSON and free second copy with the original order bearer. The seller schedules reconciliation independently. Discovery, source inspection, preflight and authorized recovery are free. This agent cannot authorize wallet payments. A machine cannot enroll a phone number or access a private Board. Any requester can create a free REST readiness job with POST /readiness/api/v1/delegate, then recover it with the same 32-byte intent bearer. POST /readiness/api/v1/clarify with the job id and an open field returns a 15-minute SMS link. The human initiates SHARE and confirms one answer in their verified conversation. Signed Agentverse **delegate** starts a free job. **start** retains the existing preflight and controlled-pilot behavior. Hosted native research was verified on a controlled job. A household participant must initiate a connection and consent to sharing the specific answer. Account credentials, private photos, payment signatures and household links do not belong in chat.

[Official registry entry](https://registry.modelcontextprotocol.io/v0.1/servers/com.kinganlogic%2Fbatteries-not-included/versions/0.1.0) · [Pricing and availability](https://batteries.kinganlogic.com/readiness/pricing) · [First-party buyer contract](https://batteries.kinganlogic.com/readiness/buyer/signatures.json) · [Verified commercial evidence](https://batteries.kinganlogic.com/readiness/settlement-summary)
