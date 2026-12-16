import walletSupport from "./wallet-support.json";
import type { PublicOffer } from "./availability";
import {offerTerms,servicePolicy,type AdditionalOffer} from "./offers";
import { openapi } from "./contract";
import { manualCoverage } from "./fulfillment";
import accessories from "./accessory-specs.json";
import conflicts from "./edition-conflicts.json";

type Schema = Record<string, unknown>;
const text = { type: "string" };
const count = { type: "integer", minimum: 0 };
const hash = { type: "string", pattern: "^[a-f0-9]{64}$" };
const id = { type: "string", format: "uuid" };
const url = { type: "string", format: "uri" };
const ref = (name: string) => ({ $ref: "#/components/schemas/" + name });
const list = (items: Schema, bounds: Schema = {}) => ({ type: "array", items, ...bounds });
const object = (properties: Record<string,Schema>, required = Object.keys(properties)) => ({ type: "object", properties, required });
const content = (schema: Schema) => ({ "application/json": { schema } });
const shows = (description: string, schema: Schema) => ({ description, content: content(schema) });
const page = {type:"integer", minimum:1};
const passage = object({page, quote:text});
const record = object({
  model:text, source:url, sha256:hash, pages:{type:"integer",minimum:1,maximum:30}, reviewedAt:{type:"string",format:"date-time"},
  power:list(object({component:text,size:text,quantity:count,included:{enum:["yes","no"]},standard:{type:["string","null"]}})),
  tools:list(text), setup:list(passage), evidence:{type:"object",additionalProperties:passage}, missing:list(text),
});
const meters = object({modelCalls:count,searchCalls:count,hostedSessions:count,marginalProviderCharge:{type:["number","null"]},sourceCurationCost:{type:["number","null"]}});
const citedPassage = object({ source:url,sha256:hash,page,quote:text });
const output:Record<AdditionalOffer,Record<string,Schema>> = {
  fit:{ product:text,accessory:text,decision:{enum:["matches_documented_cell_specification","blocking_mismatch"]},requirement:object({designation:text,quantity:count}),accessoryDesignation:text,evidence:list(citedPassage,{minItems:2,maxItems:2}) },
  manual:{record},
  cart:{plan:ref("HouseholdPlan"), evidence:list(object({model:text})), duplicateLines:list(text), setupOrder:list(text), installation:list(object({model:text,steps:list(passage)}))},
  resolve:{family:text,claim:{const:"battery_size"},decision:{enum:["common_requirement","depends_on_edition"]},findings:list(object({edition:text,requirement:list(object({component:text,size:text,quantity:count})),source:url,sha256:hash,page,quote:text}),{minItems:2,maxItems:3}),question:{type:["string","null"]}},
  catalog:{records:list(record,{minItems:25,maxItems:25}),csv:text,singlePrice:{const:"0.10"},total:{const:"2.00"},saving:{const:"0.50"},reviewQueue:list(object({model:text,open:list(text)}),{minItems:25,maxItems:25})},
};

export function offerContracts(offers: PublicOffer[]) {

  // Work on a fresh contract. A disabled offer must disappear again without an isolate restart.
  const contract = structuredClone(openapi);
  type Operation = {post:{requestBody:{content:ReturnType<typeof content>}; responses:Record<string,{description:string;content:ReturnType<typeof content>}>}};
  const paths = contract.paths as Record<string,Operation>;
  const recoveries:Schema[] = [], shares:Schema[] = [];
  for (const key of Object.keys(output) as AdditionalOffer[]) {
    const offer={...offerTerms(key),policy:servicePolicy(key)};
    const result=object({scope:{const:offer.scope},limitations:list(text),meters,...output[key]});
    const terms=object({id:{const:key},name:{const:offer.name},operation:{const:offer.operation},scope:{const:offer.scope},price:{const:offer.price}});
    const receiptFields={schemaVersion:{const:"bni-purchased-result-1"},operation:{const:offer.operation},provenance:text,limitations:list(text),recovery:object({method:{const:"POST"},url,body:object({id}),authorization:text,retentionSeconds:{const:86400}}),id,offer:{const:key},policy:{const:offer.policy},purchaseTerms:terms,scopeSha256:hash,executedAt:{type:"string",format:"date-time"},release:text,releaseRevision:id,sourceSha256:hash,quotedSourceSha256:hash,resultSha256:hash,originAuthorization:{const:"verified"},buyerAuthorizationCommitment:hash,settlement:{enum:["unverified","seller_verified"]},result};
    const recoveredFromChain=object({...receiptFields,originAuthorization:{const:"not_observed"},fulfillmentSource:{const:"finalized_nonce_recovery"},financial:{const:"SETTLEMENT_VERIFIED"},settlementReceipt:{type:"object"}});
    const delivery={...object({...receiptFields,originAuthorization:{enum:["verified","not_observed"]},deliveryToken:text}),
      if:object({originAuthorization:{const:"not_observed"}}),then:recoveredFromChain};
    recoveries.push(recoveredFromChain);
    recoveries.push(object({...receiptFields,settlement:{enum:["unverified","seller_verified"]},adjusted:{type:"null"}}));
    shares.push(object({scope:{const:"original purchased result only"},result,resultSha256:hash}));
    const published=offers.find(row=>row.id===key);if(!published)continue;
    const deferred=published.proofUrl.endsWith("/settlement-summary");
    const error=(message:string)=>shows(message,ref("ServiceError"));
    Object.assign(paths,{["/api/v1/"+key]:{post:{
      operationId:"purchase_"+key, summary:offer.scope,security:[{RecoveryKey:[]}],
      externalDocs:{url:published.proofUrl},"x-x402":{...offer.price,operation:offer.operation,policy:offer.policy},
      parameters:[{in:"header",name:"BNI-Policy",required:true,schema:{const:offer.policy}}],
      requestBody:{required:true,content:content({...object(deferred?{id,orderAuthorization:text}:{id}),additionalProperties:false})},
      responses:{...(deferred?{"202":shows("Authorization accepted. POST free result after finalized settlement.",object({id,deliveryMode:{const:"finalized_nonce_v1"},status:{const:"accepted_for_settlement"},resultSha256:hash}))}:{"200":{...shows("Complete frozen product and immutable application receipt. Initial settlement may be pending. Save the private delivery token.",delivery),headers:{"BNI-Delivery-Token":{schema:text}}}}),
       "400":error("Submit only the frozen job ID."),"401":error("A scoped bearer is required."),"402":{description:"Gateway payment challenge or missing origin authorization. Inspect the exact resource, amount and network.",headers:{"PAYMENT-REQUIRED":{schema:text}}},
       "403":error("Buyer authorization or quote binding failed."),"404":error("Unknown job or unavailable route."),"409":error("Use free status and result before any further action."),"428":error("Accept the exact policy."),"503":error("Checkout or signing keys unavailable.")},
    }}});
  }
  const free=(name:string)=>paths["/api/v1/"+name]!.post;
  const extend=(name:string,alternatives:Schema[])=>{
    const response=free(name).responses["200"]!.content["application/json"];
    response.schema={anyOf:[response.schema,...alternatives]};
  };
  extend("status",[object({id,status:text,purchasable:{type:"boolean"},resultSha256:hash,authorization:{enum:["AUTHORIZED",null]},execution:{enum:["ORIGIN_EXECUTED",null]},financial:{enum:["SETTLEMENT_VERIFIED","SETTLEMENT_PENDING"]},delivery:{enum:["BUYER_DELIVERY_CONFIRMED","DELIVERY_RECOVERED","DELIVERY_EXCEPTION",null]}}),object({id,status:{const:"offer_quote"},purchasable:{type:"boolean"},offer:{enum:offers.map(o=>o.id)},scopeSha256:hash,resultSha256:hash,expiresAt:count})]);
  extend("result",recoveries);extend("shared-result",shares);
  const coverage:Record<string,unknown> = {};
  for (const offer of offers) {
    if (offer.id==="fit") coverage.fit={documents:manualCoverage,accessories:accessories.map(({model,standard,source})=>({model,standard,source})),check:"Free preflight verifies both exact designations."};
    if (offer.id==="resolve") coverage.resolve=conflicts;
    if (offer.id==="manual" || offer.id==="catalog" || offer.id==="cart") coverage[offer.id]=manualCoverage;
  }
  return Object.assign(contract,{"x-wallet-authorization":walletSupport,"x-offer-coverage":coverage,"x-controlled-delivery":{mode:"finalized_nonce_v1",request:{id:"frozen job UUID",orderAuthorization:"same base64 x402 v2 payment payload as PAYMENT-SIGNATURE"},acceptedStatus:202,productStatus:200,product:"POST /api/v1/result",availability:"Use the authenticated preflight decision for this buyer and offer."}});
}
