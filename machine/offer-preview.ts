import {stageOffer} from "./fulfillment";
import {isOffer,offerTerms} from "./offers";

// Free assessment of fresh public sources. A coverage response never reserves a job.
export function offerPreview(input:Record<string,unknown>,now:number) {
  const {offer,payer,...scope}=input;
  if(!isOffer(offer) || offer==="plan")return;
  if(payer!==undefined && (typeof payer!=="string" || !/^0x[a-f\d]{40}$/i.test(payer)))
    return {code:400,body:{error:"invalid_payer"}};
  const staged=stageOffer({offer,...scope},now);
  if(!staged)return {code:200,body:{status:"coverage_only",eligible:false,purchasable:false,
    requestedOffer:offer,reason:"The exact scope or current reviewed sources do not qualify."}};
  return {code:200,body:{status:"coverage_only",eligible:true,purchasable:false,
    requestedOffer:offer,terms:offerTerms(staged.offer),limitations:staged.limitations}};
}
