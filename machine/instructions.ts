import walletSupport from "./wallet-support.json";
import { BASE } from "./payment";

const example = {products:["LER2938","80-548900"],inventory:{AA:1,AAA:2},tools:[]};
const rpc = (method: string, params: object, id?: number) => JSON.stringify({jsonrpc:"2.0", ...(id === undefined ? {} : {id}), method, params});
const mcp = (envelope: string) => `curl -sS '${BASE}/mcp' -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' -H 'MCP-Protocol-Version: 2025-11-25' --data '${envelope}'`;
const call = (operation: string, input: string) => `curl --fail-with-body -sS '${BASE}/api/v1/${operation}' -H @"$jobdir/auth" -H 'Content-Type: application/json' ${input}`;

export const instructions = `# Batteries Not Included · Machine instructions

## First free job
Use an exact model to check its power, included batteries and installation requirements. Reuse one private bearer and identical request to recover one job. Free jobs need no payment. The consumer browser tester at https://batteries.kinganlogic.com/api/brain is restricted to same-origin browsers.

Run in a private shell with curl, Python 3 and jq. Save the printed directory path for recovery. The authorization file is private. For a second product scope use a new directory.

umask 077
jobdir=$(mktemp -d)
python3 -c 'import secrets; print("Authorization: Bearer "+secrets.token_hex(32))' > "$jobdir/auth"
printf '%s' '${JSON.stringify(example)}' > "$jobdir/scope.json"
${call('delegate','--data-binary @"$jobdir/scope.json"')} > "$jobdir/job.json"
jq -e '{id:(.id | strings)}' "$jobdir/job.json" > "$jobdir/id.json"
for attempt in 1 2 3 4 5; do
  ${call('status','--data-binary @"$jobdir/id.json"')} > "$jobdir/status.json" || break
  case $(jq -r .status "$jobdir/status.json") in accepted|researching) sleep 1 ;; *) break ;; esac
done
${call('result','--data-binary @"$jobdir/id.json"')} > "$jobdir/result.json"
jq '{status, shopping:.result.plan.shopping, tools:.result.plan.tools, unresolved:.result.unresolved, sources:.result.evidence}' "$jobdir/result.json"
printf 'Keep this directory private for recovery: %s\\n' "$jobdir"

This input produced three AA and three AAA to buy and a Phillips screwdriver to have available. The robot uses three AAA and its remote uses two. These quantities cover the reviewed power and installation scope. Additional setup can remain unassessed. A free job expires after 24 hours. Stop polling if the result is partial, unresolved, interrupted or awaits input. Read issues and source passages. For a network interruption retry the same free operation with the same bearer and ID. If the initial create response was lost, resubmit the exact original input and bearer. A 409 on changed input protects the original job. A missing or expired reference returns 404. Never use a different key to retrieve another household’s job.

Runnable Node example: https://batteries.kinganlogic.com/evidence/free-job.mjs . Save locally and run node free-job.mjs /private/directory/bni-job.json. Run it again with the same file for recovery. The local file contains the private bearer.

## Public evidence through MCP
Use Streamable HTTP at ${BASE}/mcp. This deployment implements protocol 2025-11-25. Read the negotiated version from initialize and stop if the client does not support it. Responses use JSON. No session header is issued. The initialized notification has HTTP 202 and no body. Each command is independent of cookies or JavaScript.

${mcp(rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'readiness-client',version:'1.0'}},1))}
${mcp(rpc('notifications/initialized',{}))}
${mcp(rpc('tools/list',{},2))}
${mcp(rpc('tools/call',{name:'inspect_evidence',arguments:{product:'LER2938'}},3))}
${mcp(rpc('tools/call',{name:'identify_product',arguments:{product:'unidentified countertop device'}},4))}

Tools are identify_product, readiness_coverage and inspect_evidence. Parse result.content[0].text as JSON. An unknown edition has no verified purchase recommendation. Invalid tool arguments produce JSON-RPC error -32602. Delegation, status, research and human clarification use REST. Identify-image accepts public reference bytes up to 2,000,000 and returns an identity hint or unresolved. Size alone cannot verify compatibility.

## Missing information
Use ${BASE}/api/v1/clarify with the job ID and one eligible field. Only the customer may initiate the 15-minute Linq connection and explicitly confirm an answer. STOP or DELETE revokes the relationship. Never send a phone number, private photograph, chat history or Board credentials. Public research uses approved publisher inputs and returns cited facts or unresolved requirements. Isolated recovery depends on availability. Timeouts and unavailable research keep gaps visible.

## Fetch
Open https://agentverse.ai/agents/details/agent1q2eed3e7nsgj3npkg2n7sutd920yzypj590gqw396mamupm3rl2tzmrpnuh/profile or https://asi1.ai/ai/agent1q2eed3e7nsgj3npkg2n7sutd920yzypj590gqw396mamupm3rl2tzmrpnuh . Ask “What batteries does LER2938 need? Show me the evidence.” Three AAA in the robot plus two in the remote; five total, batteries not included. The guide cites the installation tool. The actual hosted agent supports Agent Chat and typed uAgents protocols bni-readiness-evidence and bni-readiness-delegation, version 0.1.0. ReadinessRequest is {product: string}; ReadinessEvidence is {record: string}, containing a JSON result. DelegatedReadinessRequest is {intent: string, action: string, products: string[], inventory: object, tools: string[], job: string, field: string}; DelegatedReadinessReply is {record: string}. Use a new 64-character lowercase hex intent per delegated scope. An exact retry uses the original signer and intent. For delegate or start, use the products and inventory above with job and field empty. Use separate private intents for free delegation and commercial preflight. For status and result, reuse the job ID with empty products, tools and inventory. For clarify specify only the open field. The hosted agent binds the bearer to both sender and intent. For a public signed start, it returns free preflight and source evidence. For a free consolidated household result, send the signed delegate action or call the public REST delegation endpoint. The original sender and intent can recover the job. A different signer using the same intent cannot access it. A chat acknowledgment only confirms receipt. For signed requests verify the response envelope's signature and sender against the published address and match the session and reply schema to your request. A listing readback cannot establish a successful agent exchange.

## Pricing, terms and recovery
Read ${BASE}/pricing and ${BASE}/legal. Free discovery, separate commercial preflight, status and authorized result recovery are available without a wallet. For preflight use a fresh private intent at ${BASE}/api/v1/preflight. Five additional fixed scopes support a free coverage_only response without reserving a job. Plan quotes last up to 15 minutes. Fit, Manual, Cart, Resolve, and Catalog quotes last up to two hours, capped by source freshness. Reload an expired unsigned quote through the same preflight with the original bearer, payer and scope. A payment signature expires at its own validBefore, capped by the quote and the fresh gateway challenge. Preserve signed or submitted attempts and use free status and result recovery. See /readiness/buyer/signatures.json for supported wallet verification, the first-party client and resumption. Before the single paid POST, send a free authenticated submission-intent with the original job, nonce, signed validBefore and SHA-256 of the exact encoded payment payload. BNI persists it and monitors Base even if the gateway or connection fails. Poll status and result on the original job. Only after original_attempt_closed_unpaid may the buyer explicitly request a distinct new-order with a fresh requestId and approve the newly prepared quote. Every step uses BNI production endpoints. Check both eligible and purchasable and the disclosed scope. Read current checkout status from pricing and the exact frozen quote. An unsigned payment challenge is not permission to purchase. Never submit payment on a free job. A new eligible order must present the policy supplied by its nonce-bound quote. The historical Plan used bni-readiness-pilot-2. Its qualification must never be repeated. Keep the BNI-Delivery-Token private. Following an interrupted paid delivery use the original scoped bearer and ID at ${BASE}/api/v1/status and ${BASE}/api/v1/result. Supply the delivery token when available. For a nonce-bound order the seller watches finalized Base USDC events. Poll free status and result, including after checkout closes. No owner action is required to reconcile a normal order. Never repeat payment for recovery. Origin delivery, on-chain settlement and integrity of the recovered result are separately verifiable.

General public-manual recovery requires a qualified and enabled reader. While access is limited, an authorized qualification job can use the free manual recovery operation with its id, the original publisher URL, a public PDF linked on that page, the edition title and printed model. Publisher refusals and ambiguous hosted attempts remain final for this job. After an explicitly reported acquisition interruption before a sandbox was started, one exact retry may be available on the next UTC day before job expiry. Use the original bearer at ${BASE}/api/v1/recover-research. Supported instruction libraries are Hasbro and Mattel, up to 12 MiB. BNI checks the physical page, document hash and edition before adding findings to the original job. Status and result recover that job without further execution. The bounded launch window ends 2026-12-20 07:59 UTC or sooner if capacity is unavailable. A household photo or document cannot be submitted here.

For an open offer, POST JSON to the free preflight endpoint with a 32-byte private random hex bearer, offer, exact product scope, and lowercase public payer. Keep that bearer per order. Only proceed on eligible:true and purchasable:true. SHA-256 the compact UTF-8 scope with recursively sorted object keys. Preserve array order. Check the frozen result digest, scope hash, terms and expiry. Send the job ID only to the exact quoted POST URL, with Content-Type and Accept application/json, Authorization: Bearer and BNI-Policy set to the quoted policy.

Decode the gateway's base64 PAYMENT-REQUIRED. Require x402Version 2, canonical URL, a single exact option on eip155:8453, Base USDC 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913, recipient 0x22cf7241E3e24ed0d22d710C86a497084da625cd, and the exact quoted atomic amount. The EIP-3009 nonce is 0x plus SHA-256 of UTF-8 JSON.stringify(["bni-payment-v1",id,scopeSha256,resultSha256,payerLowercase,terms,expiresAt,checksumRecipient]). Preserve the returned terms member order. Use an independent EIP-712 wallet with USD Coin domain version 2, chainId 8453 and that USDC contract. Sign TransferWithAuthorization(from,to,value,validAfter,validBefore,nonce) with validAfter 0, validBefore capped by the quote expiry and challenge timeout in whole seconds. Require transaction-specific buyer authority. Record the attempt privately first. Submit the same request once with the base64 x402 v2 PAYMENT-SIGNATURE. Use free recovery for any uncertain outcome. Normal open offers require no seller-owner approval.

For a quote declaring deliveryMode finalized_nonce_v1, submit the job ID and orderAuthorization containing the same base64 x402 payload used in PAYMENT-SIGNATURE. Do this once. HTTP 202 accepts the payment instruction. A complete purchased product comes by authenticated free POST result after the exact finalized USDC authorization and transfer. Use the same job and bearer through interruptions. The independent client is available at ${new URL(walletSupport.client,BASE).href}. Its ZIP SHA-256 is ${walletSupport.clientSha256}.

A commercial HTTP 200 has application/json and the complete frozen product. Read and save the original body before parsing. Match operation, job, schemaVersion, revision, scope, resultSha256, product completeness and provenance. The PAYMENT-RESPONSE belongs to the gateway. For a 202, broken connection, incomplete batch or malformed result use free recovery. Keep the scoped bearer for 24 hours from delivery. The immutable application receipt records the attempted response. Its settlement field describes fulfillment time. Free status and result expose later financial and settlementReceipt evidence separately. A fixed-price origin error can still be followed by settlement. With a finalized quote-bound payment and no recorded origin execution, recovery returns the frozen product with originAuthorization "not_observed" and fulfillmentSource "finalized_nonce_recovery". A verified payment whose frozen product cannot be restored yields a private DELIVERY_EXCEPTION. Continue using the same job. Financial verification and buyer observations progress independently. An authorized buyer may POST {id,resultSha256,observation} to ${BASE}/api/v1/delivery-observation after local verification.

HTTP request/response schemas: ${BASE}/openapi.json
Service directory: https://batteries.kinganlogic.com/capabilities/machines.json
Current release index: https://batteries.kinganlogic.com/release-index.json
Finalized technical qualifications: ${BASE}/settlement-summary
Five independent qualification results and their second free retrievals have verified public digests at https://batteries.kinganlogic.com/evidence/qualified-delivery.json. Free MCP readiness_coverage returns the same transaction-specific verifiedDelivery records.
For original evidence file bytes, GET the manifest filename with Accept: application/octet-stream. Browser HTML views can include edge scripts.
Evidence file hashes: https://batteries.kinganlogic.com/evidence/manifest.json`;
