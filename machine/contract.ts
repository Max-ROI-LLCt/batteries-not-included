import walletSupport from "./wallet-support.json";
import {offerDefinitions,offerTerms,servicePolicy,token,type Offer} from "./offers";
import * as schemas from "./response-schemas";
import type {PublicOffer} from "./availability";
import registry from "./registry-server.json";
import {delegationView,identify,supported} from "./plan";
import {ATOMIC,BASE,PAID} from "./payment";
import {json,policy} from "./orders";
export const planSchema={type:"object",additionalProperties:false,required:["products"],properties:{
 products:{type:"array",minItems:1,maxItems:8,items:{type:"string",minLength:2,maxLength:220}},inventory:{type:"object",maxProperties:20,propertyNames:{pattern:"^(AAAA|AAA|AA|C|D|9V|CR[0-9]{4})$"},additionalProperties:{type:"integer",minimum:0,maximum:99}},tools:{type:"array",maxItems:12,items:{type:"string",minLength:2,maxLength:50,pattern:"^[a-zA-Z][a-zA-Z -]{1,49}$"}}}};
const string={type:"string"};
const object=(properties:Record<string,unknown>,required:string[]=Object.keys(properties))=>({type:"object",properties,required,additionalProperties:false});
const payer={type:"string",pattern:"^0x[0-9a-fA-F]{40}$"};
const models=(minItems:number,maxItems:number)=>({type:"array",items:string,minItems,maxItems,uniqueItems:true});
const previewInputs=[
 object({offer:{const:"plan"},...planSchema.properties,payer},["offer","products","payer"]),
 object({offer:{const:"fit"},product:string,accessory:string,payer},["offer","product","accessory"]),
 object({offer:{const:"manual"},product:string,payer},["offer","product"]),
 object({offer:{const:"cart"},...planSchema.properties,products:{...planSchema.properties.products,maxItems:10},payer},["offer","products"]),
 object({offer:{const:"resolve"},claim:{const:"battery_size"},editions:models(2,3),acceptUnresolved:{type:"boolean"},payer},["offer","claim","editions","acceptUnresolved"]),
 object({offer:{const:"catalog"},products:models(25,25),payer},["offer","products"])
];
export const tools=[
 {name:"identify_product",description:"Resolve an exact product name, model or public edition link and return evidence coverage.",inputSchema:object({product:string})},
 {name:"readiness_coverage",description:"Find editions and the exact price and scope of the independently callable REST service.",inputSchema:object({})},
 {name:"inspect_evidence",description:"Inspect the public sources, quotations and review date of a supported edition.",inputSchema:object({product:string})}
];
import editions from "./editions.json";
const commercialEvidence="https://batteries.kinganlogic.com/evidence/commercial-purchase.json";
const fixedTerms=Object.keys(offerDefinitions).map(key=>offerTerms(key as Offer));
export const coverage={qualifiedDeliveryEvidence:BASE+"/delivery-evidence",settlementSummary:BASE+"/settlement-summary",releaseIndex:"https://batteries.kinganlogic.com/release-index.json",fixedTerms,purchasedResult:{termsAreAvailability:false,network:token.chain,token:token.contract,payTo:"0x22cf7241E3e24ed0d22d710C86a497084da625cd",
    nonce:"0x + SHA256(UTF8(JSON.stringify(['bni-payment-v1', id, scopeSha256, resultSha256, payerLowercase, terms, expiresAt, checksumPayTo])))",
    resultDigest:"SHA256 of compact UTF-8 JSON.stringify(result), preserve member order, no newline",
    finalizedCheckout:{mode:"finalized_nonce_v1",authorization:"POST the job id and orderAuthorization (the same base64 x402 v2 payload supplied to the gateway in PAYMENT-SIGNATURE).",accepted:"HTTP 202 acknowledges the application instruction. Retrieve the complete JSON through the free result endpoint after independently matched Base finality.",client:new URL(walletSupport.client,BASE).href,clientSha256:walletSupport.clientSha256},buyerHeaders:["Authorization","Content-Type","Accept","BNI-Policy","PAYMENT-SIGNATURE"],gatewayChallenge:"PAYMENT-REQUIRED",gatewayReceipt:"PAYMENT-RESPONSE",privateRecovery:"Use the original bearer and job ID, including when the delivery token is missing.",
    schemaVersion:"bni-purchased-result-1",success:"HTTP 200 application/json includes the entire original result. The application receipt records the delivery attempt. Finalized financial evidence is separate. Verify the quote digest, provenance and scope. Acknowledge only after durable buyer capture.",settledWithoutOrigin:"The monitored quote can be recovered by its bearer after unique finalized nonce and transfer verification. An unavailable frozen product yields a durable private delivery exception.",recovery:BASE+"/api/v1/result",retentionSeconds:86400,observation:BASE+"/api/v1/delivery-observation"},commercialEvidence,supported,reusableTools:[...new Set(editions.flatMap(row=>row.tools.map(t=>t.name.toLowerCase())))],scope:"Edition-specific power, inclusion, installation tools and shared inventory",protocol:"x402 v2",amount:ATOMIC,asset:"USDC",preflight:BASE+"/api/v1/preflight",execution:PAID,policy:servicePolicy("plan"),historicalPlanPolicy:policy};
export const manifest={qualifiedDeliveryEvidence:BASE+"/delivery-evidence",name:registry.name,version:registry.version,mcp:BASE+"/mcp",transport:"streamable-http",openapi:BASE+"/openapi.json",pricing:BASE+"/pricing",policy:BASE+"/legal",instructions:BASE+"/llms.txt",walletSupport:BASE+"/buyer/signatures.json",commercialOperations:{preflight:BASE+"/api/v1/preflight",submissionIntent:BASE+"/api/v1/submission-intent",status:BASE+"/api/v1/status",result:BASE+"/api/v1/result",separateOrderAfterFinalNonpayment:BASE+"/api/v1/new-order"},tools:tools.map(t=>t.name),commercialEvidence,settlementSummary:BASE+"/settlement-summary",releaseIndex:"https://batteries.kinganlogic.com/release-index.json",paid_execution:"REST only",purchasedResult:coverage.purchasedResult};
export function toolValue(name:string,args:Record<string,unknown>,sale:PublicOffer[] = []){
 if(name==="readiness_coverage"&&!Object.keys(args).length)return sale.length?{...coverage,accepting:sale}:coverage;
 if(typeof args.product!=="string" || args.product.length>220 || Object.keys(args).length!==1)return;
 const id=identify(args.product);
 if(name==="identify_product")return id;
 if(name==="inspect_evidence")return editions.find(r=>r.model===id.model)?.evidence??{identity:id,available:false};
}
export function rpc(body:Record<string,unknown>,sale:PublicOffer[] = [],publicSettlements?:unknown){
 const fail=(code:number,message:string)=>json({jsonrpc:"2.0",id:body.id??null,error:{code,message}});
 if(body.jsonrpc!=="2.0" || typeof body.method!=="string")return fail(-32600,"Invalid request");
 if(body.method==="notifications/initialized" && body.id===undefined)return new Response(null,{status:202});
 if(typeof body.id!=="number" && typeof body.id!=="string")return fail(-32600,"Request ID required");
 const params=body.params as {name?:string;arguments?:Record<string,unknown>}|undefined;
 let result;
 switch(body.method){
 case "initialize": result={protocolVersion:"2025-11-25",capabilities:{tools:{}},serverInfo:{name:registry.name,version:registry.version},instructions:"Free discovery and evidence. Use REST preflight before authorizing a purchase."};break;
 case "ping":result={};break;
 case "tools/list":result={tools};break;
 case "tools/call":{
   const args=params?.arguments??{};if(typeof args!=="object"||Array.isArray(args))return fail(-32602,"Invalid arguments");
   const value=toolValue(params?.name??"",args,sale);if(value===undefined)return fail(-32602,"Unknown tool or arguments");
   result={content:[{type:"text",text:JSON.stringify(params?.name==="readiness_coverage" && publicSettlements ? {...value,settlementEvidence:publicSettlements} : value)}]};break;
 }
 default:return fail(-32601,"Method not supported");
 }
 return json({jsonrpc:"2.0",id:body.id,result});
}
export { instructions } from "./instructions";

const jobId={type:"string",format:"uuid"};
const job=object({id:jobId});
const recover=object({id:jobId,deliveryToken:string},["id"]);
const info=<T=Record<string,unknown>>(description:string,schema:T={type:"object",additionalProperties:true} as T)=>({
 description,content:{"application/json":{schema}}
});
const response=(description:string,properties:Record<string,unknown>,required:string[])=>info(description,{
 type:"object",properties,required,additionalProperties:true
});
const status=response("Current purchase state",{id:jobId,status:string,settlement:string,purchasable:{type:"boolean"},resultSha256:{type:"string"},policy:string,expiresAt:{type:"integer"}},["id","status","settlement"]);
const receipt=response("Immutable origin result with source passages, household plan and digest",{
 resultSha256:{type:"string",pattern:"^[a-f0-9]{64}$"},result:{type:"object",required:["plan","evidence","scope","meters"]},
 schemaVersion:string,operation:string,id:jobId,provenance:string,recovery:{type:"object"},limitations:{type:"array",items:string},settlement:string,deliveryToken:string
},["result","resultSha256"]);
const preflight=response("Coverage decision. Only a purchasable intent may begin checkout.",{
 eligible:{type:"boolean"},purchasable:{type:"boolean"},id:jobId,price:{type:"object"},scope:string,limitations:{type:"array",items:string},resultSha256:{type:"string",pattern:"^[0-9a-f]{64}$"},expiresAt:{type:"integer"}
},["eligible","purchasable"]);
const actions=[
 ["delegate",planSchema,info("Free self-service readiness job. Save id and recover using the original bearer.",schemas.delegated)],
 ["research",object({url:{type:"string",format:"uri",maxLength:450}}),info("Verified evidence or explicit unresolved state",schemas.research)],
 ["recover-research",{oneOf:[object({}),object({id:jobId,publisher:{type:"string",format:"uri"},document:{type:"string",format:"uri"},edition:{type:"string",maxLength:90},model:{type:"string",maxLength:24}})]},info("Recovered ordinary research or the original delegated job with validated manual evidence",{oneOf:[schemas.recovery,schemas.delegated]})],
 ["new-order",object({id:jobId,requestId:jobId,decision:{const:"request_distinct_order_after_verified_nonpayment"}}),preflight],
 ["submission-intent",object({id:jobId,nonce:{type:"string",pattern:"^0x[0-9a-f]{64}$"},payloadSha256:{type:"string",pattern:"^[0-9a-f]{64}$"},validBefore:{type:"integer"}}),info("Free durable dispatch commitment before the single paid POST")],
 ["preflight",{oneOf:[planSchema,...previewInputs]},preflight],["plan",job,info("Complete synchronous Plan delivery. Recovery supports the original historical receipt.",{...receipt.content["application/json"].schema,required:["schemaVersion","id","offer","operation","releaseRevision","result","resultSha256","provenance","limitations","recovery","deliveryToken"]})],["status",job,info("Delegated progress or quote state",{oneOf:[schemas.delegated,{...status.content["application/json"].schema,required:["id","settlement","purchasable","policy","expiresAt"]}]})],["result",recover,info("Delegated job progress and partial or completed source-backed plan, or a purchased execution receipt",{oneOf:[schemas.delegated,receipt.content["application/json"].schema]})],
 ["delivery-observation",object({id:jobId,resultSha256:{type:"string",pattern:"^[a-f0-9]{64}$"},observation:{enum:["BUYER_DELIVERY_CONFIRMED","DELIVERY_RECOVERED","DELIVERY_EXCEPTION"]},publishQualification:{type:"boolean"}},["id","resultSha256","observation"]),info("Private buyer observation and independent financial state")],
 ["clarify",object({id:jobId,field:string,deliveryToken:string},["id","field"]),info("Customer-initiated text link and expiry for one open field",schemas.clarification)],
 ["share-result",recover,info("Expiring read-only grant for the original result",schemas.share)],
 ["shared-result",object({}),info("Original result and digest for this expiring share",schemas.shared)]
] as const;
const exampleJob="00000000-0000-4000-8000-000000000001";
const exampleScope={products:["LER2938","80-548900"],inventory:{AA:1,AAA:2},tools:[]};
const sampleRequest:Record<string,unknown>={"new-order":{id:exampleJob,requestId:"00000000-0000-4000-8000-000000000002",decision:"request_distinct_order_after_verified_nonpayment"},"submission-intent":{id:exampleJob,nonce:"0x"+"0".repeat(64),payloadSha256:"0".repeat(64),validBefore:Math.floor(Date.parse("2026-12-16T12:00:00Z")/1000)},"delivery-observation":{id:exampleJob,resultSha256:"0".repeat(64),observation:"DELIVERY_RECOVERED"},delegate:exampleScope,preflight:exampleScope,status:{id:exampleJob},result:{id:exampleJob},plan:{id:exampleJob},research:{url:"https://thamesandkosmos.com/products/mega-cyborg-hand"},"recover-research":{},clarify:{id:exampleJob,field:"AA"},"share-result":{id:exampleJob},"shared-result":{}};
const examples:Record<string,unknown>={
  delegate:{id:exampleJob,status:"complete_within_scope",expiresAt:Date.parse("2026-12-16T12:00:00Z"),result:delegationView(exampleScope,{},Date.parse("2026-12-15T12:00:00Z")),issues:[],openHouseholdField:null,settlement:"none",scope:"delegated product readiness"},
  preflight:{eligible:false,purchasable:false,reason:"Edition or reviewed preparation coverage is incomplete.",identities:[]},
  research:{state:"unresolved",source:"https://thamesandkosmos.com/products/mega-cyborg-hand",billable:false},
  status:{id:exampleJob,status:"eligible",purchasable:false,settlement:"unverified",policy,expiresAt:1797355200000},
};
const message:Record<string,string>={"new-order":"Free explicit request for a distinct purchase after original_attempt_closed_unpaid. Reuse the same bearer. The original order stays locked. Retry the identical requestId to recover the new quote.","submission-intent":"Free before-send commitment to the SHA-256 of the exact base64 x402 payment payload, quote nonce and signed Unix-second validBefore. This arms the original order for recovery even if a paid POST never reaches the origin.","delivery-observation":"Submit the private buyer observation after verifying the committed content.",delegate:"Same random bearer and normalized scope recover one free 24-hour job. Unsupported products can return partial or unresolved evidence.",research:"One allowed public publisher URL per intent, up to two ordinary requests and a 5.5-second acquisition budget. Retained for 15 minutes.","recover-research":"With an empty body, recover ordinary research under this intent where available. For a delegated job with an unresolved supported publisher URL, submit its id, publisher, linked public PDF document URL, edition title and printed model. Use the original bearer. The result is recoverable on status and result. Exact retries recover the original outcome. A confirmed transient failure before VM creation can resume once next UTC day, before job expiry. One bounded hosted read per UTC day across jobs, through December 20 07:59 UTC, 12 MiB maximum.",preflight:"Free. Plan quotes last up to 15 minutes. The other five quotes last up to two hours. Reload an expired unsigned quote with the same bearer, payer and scope. Use status and result for signed or submitted attempts. Both eligible and purchasable must be true before a buyer considers checkout.",plan:"Fixed-price x402 v2 at the exact canonical POST operation. An unsigned 402 supplies terms; it cannot prove settlement or delivery. The seller returns the complete staged product before finality. An origin error can still accompany settlement. Recover an ambiguous attempt for free.",status:"Recover the original free job or quote state using its own bearer and ID.",result:"Recover the original job without payment. For an interrupted paid delivery use the original bearer, job ID and delivery token if available.",clarify:"Request one open field. The actual customer must initiate the SMS link and confirm one answer. Invite expires after 15 minutes. STOP or DELETE revokes it. Requests cannot enroll a phone number.","share-result":"Create a 15-minute read-only grant for a delivered result. A replacement grant invalidates its predecessor.","shared-result":"Only the bearer holding the explicit share grant can retrieve the original purchased result. It cannot see the household conversation or revised result."};
const jsonBody=(schema:unknown)=>({required:true,content:{"application/json":{schema}}});
const paths:Record<string,unknown>={};
for(const [action,schema,success] of actions){
 const paid=action==="plan";
 paths["/api/v1/"+action]={post:{operationId:action,security:[{RecoveryKey:[]}],
  description:message[action],externalDocs:{url:BASE+"/legal"},
  ...(paid?{parameters:[{in:"header",name:"BNI-Policy",required:true,schema:{type:"string",const:"bni-plan-1"}}]}:{}),
  requestBody:{required:true,content:{"application/json":{schema,example:sampleRequest[action]}}},responses:{"200":paid?{...success,headers:{"BNI-Delivery-Token":{description:"Private recovery credential for this purchased job",schema:string}}}:examples[action]?{...success,content:{"application/json":{...success.content["application/json"],example:examples[action]}}}:success,...(paid?{}:{"202":info("Pending evidence or delivery proof",schemas.pending)}),"400":info("Malformed JSON, invalid scope or oversized JSON",schemas.serviceError),"403":info("Insufficient pilot permission",schemas.serviceError),"410":info("Connection revoked",schemas.serviceError),"429":info("Bounded service at capacity",schemas.serviceError),"401":info("Missing scoped credential",schemas.serviceError),
    ...(paid?{"402":{...info("Unsigned gateway challenge or origin authorization failure",schemas.serviceError),headers:{"PAYMENT-REQUIRED":{description:"Base64 encoded x402 v2 challenge from the gateway when applicable",schema:string}}},"428":info("Policy acceptance required",schemas.serviceError)} :{}),
    "404":info("Job or grant unavailable",schemas.serviceError),"409":info("Duplicate or conflicting intent",schemas.serviceError),"422":info("Unsupported field or edition",schemas.serviceError),"503":info("Capability currently unavailable",schemas.serviceError)}
 }};
}
paths["/api/v1/identify-image"]={post:{operationId:"identifyPublicReference",description:"Exact public image fingerprint, maximum 2,000,000 bytes. Returns identity evidence only.",
 requestBody:{required:true,content:Object.fromEntries(["image/jpeg","image/png","image/webp"].map(m=>[m,{schema:{type:"string",format:"binary"}}]))},
 responses:{"200":info("Public reference match or unresolved",schemas.image),"400":info("Empty image",schemas.serviceError),"413":info("Image too large",schemas.serviceError),"415":info("Unsupported representation",schemas.serviceError)}}};
paths["/mcp"]={post:{operationId:"invokeMcp",requestBody:jsonBody(schemas.rpcRequest),responses:{"200":info("JSON-RPC method result or error",schemas.rpcResponse),"202":{description:"Notification accepted"}}}};
for(const [path,operationId] of [["/.well-known/mcp.json","machineDiscovery"],["/.well-known/mcp-server.json","registryManifest"],["/settlement-summary","publicSettlementSummary"],["/delivery-evidence","verifiedBuyerDeliveries"],["/version","serviceVersion"],["/pricing","pricing"],["/legal","policies"],["/openapi.json","openapi"]]){
 paths[path!]={get:{operationId,responses:{"200":info("Public service information")}}};
}
paths["/llms.txt"]={get:{operationId:"machineInstructions",responses:{"200":{description:"Machine instructions",content:{"text/plain":{schema:string}}}}}};
const namedSchemas = {
  HouseholdPlan: schemas.householdPlan, DelegatedJob: schemas.delegated, Research: schemas.research,
  ResearchRecovery: schemas.recovery, Clarification: schemas.clarification, ShareGrant: schemas.share,
  SharedResult: schemas.shared, ImageIdentity: schemas.image, RpcRequest: schemas.rpcRequest,
  RpcResponse: schemas.rpcResponse, ServiceError: schemas.serviceError, Pending: schemas.pending,
  PlanInput: planSchema, JobReference: job, RecoveryRequest: recover,
};
const schemaNames = new Map<unknown,string>(Object.entries(namedSchemas).map(([name,value]) => [value,name]));
function references(value: unknown, root?: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const name = schemaNames.get(value);
  if (name && value !== root) return { $ref: "#/components/schemas/"+name };
  if (Array.isArray(value)) return value.map(entry => references(entry));
  return Object.fromEntries(Object.entries(value).map(([key,entry]) => [key,references(entry)]));
}
export const openapi={openapi:"3.1.0",info:{title:"BNI delegated product readiness",version:registry.version,termsOfService:BASE+"/legal"},externalDocs:{url:BASE+"/llms.txt"},servers:[{url:BASE}],
 components:{schemas:Object.fromEntries(Object.entries(namedSchemas).map(([name,schema])=>[name,references(schema,schema)])),securitySchemes:{RecoveryKey:{type:"http",scheme:"bearer",description:"32 random bytes in lowercase hex per intent, or an explicit result-sharing grant on shared-result only."}}},paths:references(paths)};
export {registry};
