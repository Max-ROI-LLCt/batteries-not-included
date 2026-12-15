// Construct a payload for an explicitly selected, staged quote. No submitter or network transport.
import {createHash} from "node:crypto";
import {ExactEvmScheme} from "@x402/evm/exact/client";
import {x402Client} from "@x402/core/client";
import offers from "../offers.json" with {type:"json"};

const base = "https://batteries.kinganlogic.com/readiness/api/v1/";
const network = "eip155:8453";
const token = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const payTo = "0x22cf7241E3e24ed0d22d710C86a497084da625cd";
const types = {TransferWithAuthorization:[
  {name:"from",type:"address"},{name:"to",type:"address"},{name:"value",type:"uint256"},
  {name:"validAfter",type:"uint256"},{name:"validBefore",type:"uint256"},{name:"nonce",type:"bytes32"},
]};
const hash = v => createHash("sha256").update(JSON.stringify(v)).digest("hex");

export async function createQuotePayload(challenge, quote, approvedOffer, signer) {
  if (approvedOffer==="plan" || !Object.hasOwn(offers,approvedOffer)) throw Error("Unsupported quote policy");
  const row=offers[approvedOffer],operation=base+approvedOffer;
  const price={scheme:"exact",asset:"USDC",network,amount:row.atomic,decimal:row.decimal};
  const terms={id:approvedOffer,name:row.name,operation,scope:row.scope,price};
  if (quote.eligible!==true || quote.purchasable!==true || quote.policy!=="bni-"+approvedOffer+"-1" ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(quote.id) ||
      ![quote.scopeSha256,quote.resultSha256].every(s=>typeof s==="string" && /^[0-9a-f]{64}$/.test(s)) ||
      !Number.isSafeInteger(quote.expiresAt) || quote.terms?.operation!==operation ||
      quote.terms?.id!==approvedOffer || quote.terms?.scope!==terms.scope || quote.terms?.name!==terms.name ||
      Object.entries(price).some(([k,v])=>quote.terms.price?.[k]!==v)) throw Error("Quote does not match approved offer");
  const nonce="0x"+hash(["bni-payment-v1",quote.id,quote.scopeSha256,quote.resultSha256,signer.address.toLowerCase(),terms,quote.expiresAt,payTo]);
  if (nonce!==quote.authorizationNonce) throw Error("Payer or quote commitment changed");
  const a=challenge.accepts?.[0];
  if (challenge.x402Version!==2 || challenge.resource?.url!==operation || challenge.accepts?.length!==1 ||
      Object.keys(challenge.extensions??{}).length || a?.scheme!=="exact" || a.network!==network ||
      a.asset?.toLowerCase()!==token.toLowerCase() || a.payTo?.toLowerCase()!==payTo.toLowerCase() ||
      a.amount!==row.atomic || !Number.isInteger(a.maxTimeoutSeconds) || a.maxTimeoutSeconds<1 || a.maxTimeoutSeconds>3600 ||
      a.extra?.name!=="USD Coin" || a.extra?.version!=="2" || Object.keys(a.extra).some(k=>k!=="name" && k!=="version"))
    throw Error("Challenge differs from the approved exact Base USDC transfer");
  const exact=new ExactEvmScheme(signer);
  const controls={allowedAssets:[{network,asset:token,maxAmountPerPayment:row.atomic}]};
  const client=new x402Client().setSpendControls(controls).register(network,{scheme:"exact",findDefaultAsset:exact.findDefaultAsset.bind(exact),async createPaymentPayload(version){
    const now=Math.floor(Date.now()/1000),end=Math.min(Math.floor(quote.expiresAt/1000),now+a.maxTimeoutSeconds);
    if (end<=now+5) throw Error("Quote too close to expiry");
    const authorization={from:signer.address,to:payTo,value:row.atomic,validAfter:"0",validBefore:String(end),nonce};
    const signature=await signer.signTypedData({domain:{name:"USD Coin",version:"2",chainId:8453,verifyingContract:token},
      types,primaryType:"TransferWithAuthorization",message:{...authorization,value:BigInt(row.atomic),validAfter:0n,validBefore:BigInt(end)}});
    return {x402Version:version,payload:{authorization,signature}};
  }});
  return client.createPaymentPayload(challenge);
}
