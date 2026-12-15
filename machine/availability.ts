import manifest from "./public/evidence/manifest.json";
import published from "./qualification-index.json";
import {commercialBase,isOffer,offerTerms,servicePolicy,token,type AdditionalOffer} from "./offers";

type Switches = {ENABLED_PAID_OFFERS?:string;GATEWAY_BOUND_OFFERS?:string};
type Certification = {
  verifiedAt:string;reviewBefore:string;policy:string;operation:string;amount:string;asset:string;network:string;
  transaction:string;transferLogIndex:string;resultSha256:string;freeRecoverySha256:string;
  finality:"finalized";sourceSha256:string;releaseRevision:string;proofUrl:string;proofSha256:string;
};
type Index = Partial<Record<AdditionalOffer,Certification>>;
const digest = /^[a-f0-9]{64}$/;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
function enabled(value:string|undefined,id:string){return (value??"").split(",").map(s=>s.trim()).includes(id);}

// Only screened, separately published qualifications appear in this build-time index.
// Operations may remove availability immediately without erasing a transaction's history.
export function acceptingOffers(env:Switches,now=Date.now(),index:Index=published as Index,files:Record<string,string>=manifest.files) {
  return Object.entries(index).flatMap(([key,proof])=>{
    if(!isOffer(key)||key==="plan"||!proof||!enabled(env.ENABLED_PAID_OFFERS,key)||!enabled(env.GATEWAY_BOUND_OFFERS,key))return [];
    const file="qualifications/"+key+"-"+proof.transaction+".json";
    const terms=offerTerms(key),from=Date.parse(proof.verifiedAt),until=Date.parse(proof.reviewBefore);
    if(!(from<=now&&now<until)||proof.policy!==servicePolicy(key)||proof.operation!==commercialBase+key||
       proof.amount!==terms.price.amount||proof.asset!==token.contract||proof.network!==token.chain||
       proof.finality!=="finalized"||!/^0x[a-f0-9]{64}$/.test(proof.transaction)||!/^0x[0-9a-f]+$/.test(proof.transferLogIndex)||
       !digest.test(proof.sourceSha256)||!uuid.test(proof.releaseRevision)||!digest.test(proof.resultSha256)||
       proof.resultSha256!==proof.freeRecoverySha256||
       (!digest.test(proof.proofSha256) || files[file]!==proof.proofSha256) ||
       proof.proofUrl!=="https://batteries.kinganlogic.com/evidence/"+file)return [];
    return [{...terms,policy:proof.policy,proofUrl:proof.proofUrl}];
  });
}
export type PublicOffer=ReturnType<typeof acceptingOffers>[number];
export function offerInstructions(rows:PublicOffer[]){
  if(!rows.length)return "";
  return "\nAvailable paid assessments. Use free preflight to stage your exact scope and agree to its price before a payment.\n"+
    rows.map(offer=>offer.name+" — "+offer.price.decimal+" USDC. "+offer.scope+". POST "+offer.operation+". Qualification: "+offer.proofUrl).join("\n");
}
