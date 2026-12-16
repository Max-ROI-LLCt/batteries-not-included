// Historical proofs and current purchase availability have separate lifecycles.
import definitions from "./offers.json";
export const offerDefinitions=definitions;
export type Offer = keyof typeof offerDefinitions;
export const commercialBase="https://batteries.kinganlogic.com/readiness/api/v1/";
export const token={chain:"eip155:8453",asset:"USDC",contract:"0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",decimals:6} as const;
export function isOffer(value:unknown):value is Offer {
  return typeof value==="string" && Object.hasOwn(offerDefinitions,value);
}
export function offerTerms(id:Offer){
  const row=offerDefinitions[id];
  return {id,name:row.name,operation:commercialBase+id,scope:row.scope,price:{scheme:"exact",asset:token.asset,network:token.chain,amount:row.atomic,decimal:row.decimal}};
}
export function selectedOffer(exactUrl:string,method:string):Offer|undefined{
  if(method!=="POST" || !exactUrl.startsWith(commercialBase))return;
  const id=exactUrl.slice(commercialBase.length);
  return isOffer(id)?id:undefined;
}

export type AdditionalOffer=Exclude<Offer,"plan">;
export function qualificationOpen(mode:string|undefined,offer:string|undefined,job:string|undefined,requested:Offer,id:unknown){
 // New offers cannot be opened by changing the existing plan switch. A separate
 // verified commercial policy and gateway enforcement are required for general sale.
 return mode==="qualification" && offer===requested && typeof id==="string" &&
   /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id) && id===job;
}
export const servicePolicy=(offer:Offer)=>"bni-"+offer+"-1";
export function canonicalScope(v:unknown):string{
 if(Array.isArray(v))return "["+v.map(canonicalScope).join(",")+"]";
 if(v && typeof v==="object"){
  const d=v as Record<string,unknown>;
  return "{"+Object.keys(d).sort().map(k=>JSON.stringify(k)+":"+canonicalScope(d[k])).join(",")+"}";
 }
 return JSON.stringify(v);
}

export function gatewayBound(config:string|undefined,offer:Offer){return (config??"").split(",").some(id=>id.trim()===offer);}
