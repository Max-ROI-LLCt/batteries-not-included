// Fixed-price Base USDC. New offer qualification additionally binds the signed EIP-3009
// nonce to the frozen scope and the buyer's original recovery key. No signing occurs here.
import {transferTypes,verifyWalletAuthorization} from "./wallet-verifier";
export {transferTypes} from "./wallet-verifier";
import {isAddress,type Address,type Hex} from "viem";
import {offerTerms,token,type Offer} from "./offers";
import {sha} from "./payment";

export const payTo="0x22cf7241E3e24ed0d22d710C86a497084da625cd" as const;
export class WalletVerificationUnavailable extends Error {}
export type BuyerAuthorization={payer:string;nonce:string;validUntil:number;commitment:string};
export const quoteNonce=async(id:string,scope:string,result:string,payer:string,offer:Offer,expires:number)=>
 "0x"+await sha(JSON.stringify(["bni-payment-v1",id,scope,result,payer.toLowerCase(),offerTerms(offer),expires,payTo]));
export async function inspectAuthorization(req:Request,offer:Offer):Promise<BuyerAuthorization|undefined>{
 return inspectPayload(req.headers.get("payment-signature"),offer);
}
export async function inspectPayload(header:unknown,offer:Offer):Promise<BuyerAuthorization|undefined>{
 if(typeof header!=="string" || !header || header.length>12000)return;
 try{
  const x=JSON.parse(atob(header)),terms=offerTerms(offer),a=x.payload?.authorization,sig=x.payload?.signature;
  const accept=x.accepted;
  if(x.x402Version!==2 || x.resource?.url!==terms.operation || !accept || accept.network!==token.chain ||
    accept.scheme!=="exact" || accept.amount!==terms.price.amount || accept.asset?.toLowerCase()!==token.contract.toLowerCase() ||
    accept.payTo?.toLowerCase()!==payTo.toLowerCase() || !a || !isAddress(a.from)|| a.to?.toLowerCase()!==payTo.toLowerCase() ||
    a.value!==terms.price.amount||!/^0x[\da-f]{64}$/i.test(a.nonce)||(typeof sig!=="string" || !/^0x(?:[\da-f]{2}){1,2048}$/i.test(sig)))return;
  const seconds=(n:unknown)=>typeof n==="string"&&/^\d{1,12}$/.test(n)?Number(n):NaN;
  const start=seconds(a.validAfter),end=seconds(a.validBefore),now=Date.now()/1000;
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||now<=start||now>=end || (offer!=="plan" && end>now+3600))return;
  const typed={domain:{name:"USD Coin",version:"2",chainId:8453,verifyingContract:token.contract},
   types:transferTypes,primaryType:"TransferWithAuthorization" as const,message:{from:a.from as Address,to:payTo,value:BigInt(a.value),validAfter:BigInt(start),validBefore:BigInt(end),nonce:a.nonce as Hex}};
  let verified;
  try{verified=await verifyWalletAuthorization(typed,sig,a.from);}catch{throw new WalletVerificationUnavailable("wallet_verification_unavailable");}
  if(!verified)return;
  return {payer:a.from.toLowerCase(),nonce:a.nonce.toLowerCase(),validUntil:end*1000,commitment:await sha(JSON.stringify([a.from.toLowerCase(),a.nonce.toLowerCase()]))};
 }catch(e){if(e instanceof WalletVerificationUnavailable)throw e;return;}
}
