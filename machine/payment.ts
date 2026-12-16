import {offerTerms,type Offer} from "./offers";
import type {BuyerAuthorization} from "./quote-payment";
import {createLocalJWKSet, jwtVerify, type JSONWebKeySet} from "jose";
export const ORIGIN="https://batteries.kinganlogic.com";
export const PREFIX="/readiness";
export const BASE=ORIGIN+PREFIX;
export const PAID=offerTerms("plan").operation;
export const ATOMIC=offerTerms("plan").price.amount;
export type GatewayAuthorization={authorization:string;expires:number;buyerCommitment?:string;verifiedBuyerCommitment?:string;buyer?:BuyerAuthorization;applicationPayloadSha256?:string};
export function purchaseEnabled(mode:string|undefined,qualificationJob:string|undefined,id:unknown){
 if(mode==="1")return true;
 return mode==="qualification" && typeof id==="string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id) && id===qualificationJob;
}
const CERTS="https://payments.cloudflare.com/certs";
let cached:{end:number;keys:JSONWebKeySet}|undefined;
async function gatewayKeys(){
  if(cached && cached.end>Date.now())return cached.keys;
  const res=await fetch(CERTS,{redirect:"manual",signal:AbortSignal.timeout(3000)});
  if(!res.ok)throw Error("keys unavailable");
  const raw=await res.text();
  if(raw.length>32768)throw Error("unexpected JWKS");
  const keys:JSONWebKeySet=JSON.parse(raw);
  const age=/\bmax-age=(\d+)/i.exec(res.headers.get("cache-control")??"");
  cached={end:Date.now()+Math.min(3600,Number(age?.[1]??0))*1000,keys};
  return keys;
}
export async function sha(text:string|Uint8Array){
 const data=typeof text==="string"?new TextEncoder().encode(text):Uint8Array.from(text);
 return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",data)),n=>n.toString(16).padStart(2,"0")).join("");
}
export async function verifyPayment(request:Request,keys:()=>Promise<JSONWebKeySet>=gatewayKeys,offer:Offer="plan"):Promise<GatewayAuthorization|undefined>{
 const terms=offerTerms(offer);
 const token=request.headers.get("payment-context");
 if(request.method!=="POST" || request.url!==terms.operation || !token || token.length>8192)return;
 const jwks=await keys();
 try{
   const {payload,protectedHeader}=await jwtVerify(token,createLocalJWKSet({keys:jwks.keys.filter(k=>k.kty==="OKP" && k.crv==="Ed25519")}),{audience:terms.operation,algorithms:["EdDSA"],requiredClaims:["aud","exp","nbf","iat"],maxTokenAge:"5m"});
   const {iat,nbf,exp}=payload;
   if(typeof protectedHeader.kid!=="string" || !protectedHeader.kid ||
     payload.aud!==terms.operation || payload.scheme!=="exact" || payload.amount!==terms.price.amount || ![iat,nbf,exp].every(Number.isSafeInteger) || exp!<=Math.max(iat!,nbf!) || exp!-iat!>300)return;
   return {authorization:await sha(token),expires:exp!*1000};
 }catch{return;}
}
