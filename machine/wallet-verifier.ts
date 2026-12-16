import {hashTypedData,isAddress,sha256,stringToBytes,verifyTypedData,type Hex} from "viem";
import {contractSignature} from "./contract-signature";
import {canonicalScope,isOffer,offerTerms,token} from "./offers";
export const transferTypes={TransferWithAuthorization:[
 {name:"from",type:"address"},{name:"to",type:"address"},{name:"value",type:"uint256"},
 {name:"validAfter",type:"uint256"},{name:"validBefore",type:"uint256"},{name:"nonce",type:"bytes32"}
]} as const;
// The paid route also validates the canonical resource, price, validity and frozen quote.
export async function verifyWalletAuthorization(typed:{primaryType:string;domain:{name?:string;version?:string;chainId?:number|string;verifyingContract?:string};message:Record<string,unknown>},signature:unknown,payer:string){
 if(typeof signature!=="string" || !/^0x(?:[0-9a-f]{2}){1,2048}$/i.test(signature) || !isAddress(payer) ||
  typed.primaryType!=="TransferWithAuthorization" || typed.domain.name!=="USD Coin" || typed.domain.version!=="2" ||
  Number(typed.domain.chainId)!==8453 || typed.domain.verifyingContract?.toLowerCase()!==token.contract.toLowerCase() ||
  String(typed.message.from).toLowerCase()!==payer.toLowerCase())return false;
 const m=typed.message;
 const data={primaryType:"TransferWithAuthorization" as const,domain:{name:"USD Coin",version:"2",chainId:8453,verifyingContract:token.contract},
  types:transferTypes,message:{from:payer as Hex,to:m.to as Hex,value:BigInt(String(m.value)),validAfter:BigInt(String(m.validAfter)),validBefore:BigInt(String(m.validBefore)),nonce:m.nonce as Hex}};
 if(signature.length===132){try{if(await verifyTypedData({...data,address:payer as Hex,signature:signature as Hex}))return true;}catch{/* A deployed account may use this length too. */}}
 return contractSignature(payer as Hex,hashTypedData(data),signature as Hex);
}

// Browser relay adapter for an already prepared transaction-specific wallet request.
export async function verifyFrozenWalletAuthorization(q:any,challenge:any,typed:Parameters<typeof verifyWalletAuthorization>[0],signature:unknown,payer:string){
 if(!isAddress(payer) || !isOffer(q?.terms?.id) || q.terms.id==="plan" || !q.eligible || !q.purchasable || !Number.isSafeInteger(q.expiresAt) ||
    q.expiresAt<=Date.now() || !/^[0-9a-f]{64}$/.test(q.scopeSha256) || !/^[0-9a-f]{64}$/.test(q.resultSha256))return false;
 const terms=offerTerms(q.terms.id),recipient="0x22cf7241E3e24ed0d22d710C86a497084da625cd";
 const nonce=sha256(stringToBytes(JSON.stringify(["bni-payment-v1",q.id,q.scopeSha256,q.resultSha256,payer.toLowerCase(),terms,q.expiresAt,recipient])));
 const a=challenge?.accepts?.[0],m=typed.message,now=Date.now()/1000;
 if(canonicalScope(q.terms)!==canonicalScope(terms) || q.policy!=="bni-"+q.terms.id+"-1" || q.authorizationNonce!==nonce || m.nonce!==nonce ||
    challenge.x402Version!==2 || challenge.resource?.url!==terms.operation || challenge.accepts?.length!==1 || a.scheme!=="exact" ||
    a.network!==token.chain || a.asset?.toLowerCase()!==token.contract.toLowerCase() || a.payTo?.toLowerCase()!==recipient.toLowerCase() ||
    !Number.isInteger(a.maxTimeoutSeconds) || a.maxTimeoutSeconds<1 || a.maxTimeoutSeconds>3600 ||
    a.amount!==terms.price.amount || String(m.value)!==a.amount || String(m.to).toLowerCase()!==recipient.toLowerCase() ||
    !Number.isSafeInteger(Number(m.validAfter)) || !Number.isSafeInteger(Number(m.validBefore)) || Number(m.validAfter)<0 || Number(m.validAfter)>=now ||
    Number(m.validBefore)<=now || Number(m.validBefore)*1000>q.expiresAt || Number(m.validBefore)>now+a.maxTimeoutSeconds)return false;
 return verifyWalletAuthorization(typed,signature,payer);
}
