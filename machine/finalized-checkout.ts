import {isOffer,type Offer} from "./offers";

export const finalizedDelivery="finalized_nonce_v1";
type Settings={FINALIZED_OFFERS?:string;CONTROLLED_BUYERS?:string;SETTLEMENT_MODE?:string};

export function finalizedOffer(env:Settings,offer:unknown):offer is Exclude<Offer,"plan">{
 return env.SETTLEMENT_MODE==="finalized-base-v1" && isOffer(offer) && offer!=="plan" &&
   (env.FINALIZED_OFFERS??"").split(",").includes(offer);
}

// Bearer hashes authorize admission only. The payer and quote-derived nonce are
// independently verified before a product can be released in this delivery mode.
export function admitted(env:Settings,offer:unknown,owner:string,payer:unknown):boolean{
 if(!finalizedOffer(env,offer) || typeof payer!=="string" || !/^0x[a-f0-9]{40}$/i.test(payer))return false;
 try{
  const rows=JSON.parse(env.CONTROLLED_BUYERS??"[]");
  return Array.isArray(rows) && rows.some(row=>row?.payer===payer.toLowerCase() && row.owners?.[offer]===owner &&
   (row.until===undefined || Number.isSafeInteger(row.until) && Date.now()<row.until));
 }catch{return false;}
}
