// Read-only historical regression. The transaction's authorization has already been consumed on Base.
import assert from "node:assert/strict";
import {build} from "esbuild";
import {decodeAbiParameters,parseAbiParameters,hashTypedData} from "viem";
import {writeFileSync} from "node:fs";
const tx="0x18af7e848c3ea9c84bbe0d51948f26265defcc0cdf13ca756cbb39df3d9b8af4";
const url="https://mainnet.base.org",token="0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const bundle=await build({entryPoints:["machine/contract-signature.ts"],platform:"browser",bundle:true,format:"esm",write:false});
const {contractSignature}=await import("data:text/javascript;base64,"+Buffer.from(bundle.outputFiles[0].text).toString("base64"));
const result=await fetch(url,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"eth_getTransactionByHash",params:[tx]})}).then(r=>r.json());
assert.equal(result.result.to.toLowerCase(),token.toLowerCase());
const raw=result.result.input;assert.equal(raw.slice(0,10),"0xcf092995");
const params=parseAbiParameters("address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce,bytes signature");
const fields=decodeAbiParameters(params,"0x"+raw.slice(10)),signature=fields[6],payer=fields[0];
assert.equal((signature.length-2)/2,224);assert.equal(fields[2],10000n);
assert.equal(payer.toLowerCase(),"0x7013916fd4a3e64d77f1d81809d61d466258fb7a");
const typed={primaryType:"TransferWithAuthorization",domain:{name:"USD Coin",version:"2",chainId:8453,verifyingContract:token},types:{TransferWithAuthorization:params.slice(0,6)},message:Object.fromEntries(params.slice(0,6).map((p,i)=>[p.name,fields[i]]))};
if(process.argv[2])writeFileSync(process.argv[2],JSON.stringify({digest:hashTypedData(typed),changedDigest:hashTypedData({...typed,message:{...typed.message,value:50000n}}),signature}),{mode:0o600});
const realFetch=fetch;let reads=0;
globalThis.fetch=async(url,opts)=>{
 assert(!opts.body.toLowerCase().includes(signature.slice(2).toLowerCase()),"signature left the verifier");
 reads++;return realFetch(url,opts);
};
assert.equal(await contractSignature(payer,hashTypedData(typed),signature),true);
assert.equal(await contractSignature(payer,hashTypedData({...typed,message:{...typed.message,value:50000n}}),signature),false);
console.log("PASS already-settled 224-byte Coinbase EIP-1271 authorization verified locally against finalized Base state; changed price rejected; "+reads+" state requests without signature transmission.");
