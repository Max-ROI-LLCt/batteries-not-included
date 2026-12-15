import registry from "./registry-server.json";
import {identify,supported} from "./plan";
import {ATOMIC,BASE,PAID} from "./payment";
import {json,policy} from "./orders";
export const planSchema={type:"object",additionalProperties:false,required:["products"],properties:{
 products:{type:"array",minItems:1,maxItems:8,items:{type:"string",minLength:2,maxLength:220}},inventory:{type:"object",propertyNames:{pattern:"^(AAAA|AAA|AA|C|D|9V|CR[0-9]{4})$"},additionalProperties:{type:"integer",minimum:0,maximum:99}},tools:{type:"array",maxItems:12,items:{type:"string",maxLength:50}}}};
const string={type:"string"};
const object=(properties:Record<string,unknown>,required:string[]=Object.keys(properties))=>({type:"object",properties,required,additionalProperties:false});
export const tools=[
 {name:"identify_product",description:"Resolve an exact product name, model or public edition link and return evidence coverage.",inputSchema:object({product:string})},
 {name:"readiness_coverage",description:"Find editions and the exact price and scope of the independently callable REST service.",inputSchema:object({})},
 {name:"inspect_evidence",description:"Inspect the public sources, quotations and review date of a supported edition.",inputSchema:object({product:string})}
];
import editions from "./editions.json";
const commercialEvidence="https://batteries.kinganlogic.com/evidence/commercial-purchase.json";
export const coverage={commercialEvidence,supported,reusableTools:[...new Set(editions.flatMap(row=>row.tools.map(t=>t.name.toLowerCase())))],scope:"Edition-specific power, inclusion, installation tools and shared inventory",protocol:"x402 v2",amount:ATOMIC,asset:"USDC",preflight:BASE+"/api/v1/preflight",execution:PAID,policy};
export const manifest={name:registry.name,version:registry.version,mcp:BASE+"/mcp",transport:"streamable-http",openapi:BASE+"/openapi.json",pricing:BASE+"/pricing",policy:BASE+"/legal",instructions:BASE+"/llms.txt",tools:tools.map(t=>t.name),commercialEvidence,paid_execution:"REST only"};
export function toolValue(name:string,args:Record<string,unknown>){
 if(name==="readiness_coverage"&&!Object.keys(args).length)return coverage;
 if(typeof args.product!=="string" || args.product.length>220 || Object.keys(args).length!==1)return;
 const id=identify(args.product);
 if(name==="identify_product")return id;
 if(name==="inspect_evidence")return editions.find(r=>r.model===id.model)?.evidence??{identity:id,available:false};
}
export function rpc(body:Record<string,unknown>){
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
   const value=toolValue(params?.name??"",args);if(value===undefined)return fail(-32602,"Unknown tool or arguments");
   result={content:[{type:"text",text:JSON.stringify(value)}]};break;
 }
 default:return fail(-32601,"Method not supported");
 }
 return json({jsonrpc:"2.0",id:body.id,result});
}
export const instructions="Resolve the following paths relative to "+BASE+". Free delegated jobs: generate a separate 32-byte random intent per job and send its 64 lowercase hex characters as Authorization: Bearer. POST /api/v1/delegate with products, inventory and tools. An exact retry returns the same job for 24 hours. Read /api/v1/status and /api/v1/result with {id}. For an open field POST /api/v1/clarify with {id,field}. The customer opens the returned 15-minute smsUrl, reviews the question and confirms one answer. STOP or DELETE revokes their connection. For commercial preflight use a separate intent. 1. Inspect /pricing, /legal and public machine tools. 2. Generate a unique, cryptographically random 32-byte recovery key (64 lowercase hex); save it before checkout. Send it only as Authorization: Bearer to this origin. POST /api/v1/preflight with products, inventory and tools. 3. Proceed only when eligible and purchasable are both true for this job. Public checkout can stay closed during a single-job qualification. For an open purchase, review the scope and limitations, save the job ID and resultSha256, authorize the disclosed price once, and POST {id} to /api/v1/plan with BNI-Policy: "+policy+" through the gateway. Qualification also requires BNI-Authorization-Commitment, the lowercase SHA-256 of UTF-8 compact JSON [operation,id,resultSha256,lowercasePayer,lowercaseAuthorizationNonce]. Save the deliveryToken from the successful response header BNI-Delivery-Token or the body. Save the result. Verify the SHA-256 of the UTF-8 serialized result against the preflight digest. 4. Use the free /api/v1/status and /api/v1/result with {id,deliveryToken}. After disconnection never repeat checkout. If the delivery token was lost, request seller reconciliation with job ID and settlement transaction. 5. /api/v1/clarify takes id, deliveryToken and field. Only a willing person may initiate SHARE and confirm one answer. No public chat history or unsolicited outreach. Historical paid fulfillment and free recovery: "+commercialEvidence+". Current availability is reported per job. Download the verifier, optional buyer-side export utility and their checksums at https://batteries.kinganlogic.com/evidence/. Run the scripts locally. A repository path is not an HTTP operation. A separate agent may export its own sanitized job, transfer and recovery observations. Keep signatures, raw gateway receipts, delivery tokens and private state private.";

const jobId={type:"string",format:"uuid"};
const job=object({id:jobId});
const recover=object({id:jobId,deliveryToken:string},["id"]);
const info=(description:string,schema:unknown={type:"object",additionalProperties:true})=>({
 description,content:{"application/json":{schema}}
});
const response=(description:string,properties:Record<string,unknown>,required:string[])=>info(description,{
 type:"object",properties,required,additionalProperties:true
});
const status=response("Current purchase state",{id:jobId,status:string,settlement:string,purchasable:{type:"boolean"},resultSha256:{type:"string"},policy:string,expiresAt:{type:"integer"}},["id","status","settlement"]);
const receipt=response("Immutable origin result with source passages, household plan and digest",{
 resultSha256:{type:"string",pattern:"^[a-f0-9]{64}$"},result:{type:"object",required:["plan","evidence","scope","meters"]},
 settlement:string,deliveryToken:string
},["result","resultSha256"]);
const preflight=response("Coverage decision. Only a purchasable intent may begin checkout.",{
 eligible:{type:"boolean"},purchasable:{type:"boolean"},id:jobId,price:{type:"object"},scope:string,limitations:{type:"array",items:string},resultSha256:{type:"string",pattern:"^[0-9a-f]{64}$"},expiresAt:{type:"integer"}
},["eligible","purchasable"]);
const actions=[
 ["delegate",planSchema,info("Free self-service readiness job. Save id and recover using the original bearer.")],
 ["research",object({url:{type:"string",format:"uri"}}),info("Verified evidence or explicit unresolved state")],
 ["recover-research",object({}),info("Original and assisted findings where configured")],
 ["preflight",planSchema,preflight],["plan",job,receipt],["status",job,status],["result",recover,info("Delegated job progress and partial or completed source-backed plan, or a purchased execution receipt",{oneOf:[{type:"object",required:["id","status","result","expiresAt"]},receipt.content["application/json"].schema]})],
 ["clarify",object({id:jobId,field:string,deliveryToken:string},["id","field"]),info("Customer-initiated text link and expiry for one open field")],
 ["share-result",recover,info("Expiring read-only grant for the original result")],
 ["shared-result",object({}),receipt]
] as const;
const jsonBody=(schema:unknown)=>({required:true,content:{"application/json":{schema}}});
const paths:Record<string,unknown>={};
for(const [action,schema,success] of actions){
 const paid=action==="plan";
 paths["/api/v1/"+action]={post:{operationId:action,security:[{RecoveryKey:[]}],
  description:paid?"Single fixed-price x402 v2 checkout through Monetization Gateway.":action==="shared-result"?"Free. Supply the read-only share grant as bearer.":"Free scoped operation.",
  ...(paid?{parameters:[{in:"header",name:"BNI-Policy",required:true,schema:{type:"string",const:policy}},{in:"header",name:"BNI-Authorization-Commitment",required:false,description:"Required for a qualification job. Binds the buyer nonce to the frozen result for reconciliation.",schema:{type:"string",pattern:"^[a-f0-9]{64}$"}}]}:{}),
  requestBody:jsonBody(schema),responses:{"200":paid?{...success,headers:{"BNI-Delivery-Token":{description:"Private recovery credential for this purchased job",schema:string}}}:success,"202":info("Pending evidence or delivery proof"),"401":info("Missing scoped credential"),
    ...(paid?{"402":info("Verified gateway authorization required"),"428":info("Policy acceptance required")} :{}),
    "404":info("Job or grant unavailable"),"409":info("Duplicate or conflicting intent"),"422":info("Unsupported field or edition"),"503":info("Capability currently unavailable")}
 }};
}
paths["/api/v1/identify-image"]={post:{operationId:"identifyPublicReference",description:"Exact public image fingerprint, maximum 2,000,000 bytes. Returns identity evidence only.",
 requestBody:{required:true,content:Object.fromEntries(["image/jpeg","image/png","image/webp"].map(m=>[m,{schema:{type:"string",format:"binary"}}]))},
 responses:{"200":info("Public reference match or unresolved"),"413":info("Image too large"),"415":info("Unsupported representation")}}};
paths["/mcp"]={post:{operationId:"invokeMcp",requestBody:jsonBody({type:"object",required:["jsonrpc","method"]}),responses:{"200":info("JSON-RPC response"),"202":{description:"Notification accepted"}}}};
for(const [path,operationId] of [["/.well-known/mcp.json","machineDiscovery"],["/.well-known/mcp-server.json","registryManifest"],["/version","serviceVersion"],["/pricing","pricing"],["/legal","policies"],["/openapi.json","openapi"]]){
 paths[path!]={get:{operationId,responses:{"200":info("Public service information")}}};
}
paths["/llms.txt"]={get:{operationId:"machineInstructions",responses:{"200":{description:"Machine instructions",content:{"text/plain":{schema:string}}}}}};
export const openapi={openapi:"3.1.0",info:{title:"BNI delegated product readiness",version:registry.version},servers:[{url:BASE}],
 components:{securitySchemes:{RecoveryKey:{type:"http",scheme:"bearer",description:"32 random bytes in lowercase hex per intent, or an explicit result-sharing grant on shared-result only."}}},paths};
export {registry};
