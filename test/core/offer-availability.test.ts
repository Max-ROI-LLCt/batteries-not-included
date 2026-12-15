import {describe,it,expect} from "vitest";
import {acceptingOffers,offerInstructions} from "../../machine/availability";
import {offerContracts} from "../../machine/offer-contract";
import {publishedOffers} from "../../machine/public-offers";
import publishedContract from "../../machine/openapi.json";
import {offerTerms,servicePolicy,token} from "../../machine/offers";
const terms=offerTerms("manual"),now=Date.parse("2026-12-15T15:00:00Z"),tx="0x"+"1".repeat(64),digest="2".repeat(64);
const both={ENABLED_PAID_OFFERS:"manual",GATEWAY_BOUND_OFFERS:"manual"};
const example={verifiedAt:"2026-12-15T14:00:00Z",reviewBefore:"2026-12-16T14:00:00Z",policy:servicePolicy("manual"),operation:terms.operation,
 amount:"100000",asset:token.contract,network:token.chain,transaction:tx,transferLogIndex:"0x1",resultSha256:digest,freeRecoverySha256:digest,
 finality:"finalized" as const,sourceSha256:"3".repeat(64),releaseRevision:"00000000-0000-4000-8000-000000000000",
 proofSha256:"f".repeat(64),proofUrl:"https://batteries.kinganlogic.com/evidence/qualifications/manual-"+tx+".json"};
describe("publication and operation availability",()=>{
 it("publishes no new paid offers from switches alone",()=>expect(acceptingOffers(both,now)).toEqual([]));
 it("requires a current scope-matched proof, active operation and enforced gateway binding",()=>{
  const evidence={manual:example};
  const files={["qualifications/manual-"+tx+".json"]:example.proofSha256};
  expect(acceptingOffers({},now,evidence,files)).toEqual([]);
  expect(acceptingOffers({ENABLED_PAID_OFFERS:"manual"},now,evidence,files)).toEqual([]);
  expect(acceptingOffers(both,Date.parse(example.reviewBefore),evidence,files)).toEqual([]);
  for(const patch of [{amount:"10000"},{operation:offerTerms("cart").operation},{freeRecoverySha256:"4".repeat(64)},{proofUrl:"https://example.test/receipt"},{policy:"older"}])
   expect(acceptingOffers(both,now,{manual:{...example,...patch}},files)).toEqual([]);
  expect(acceptingOffers(both,now,evidence,{})).toEqual([]);
  expect(acceptingOffers(both,now,{manual:{...example,proofSha256:"a".repeat(64)}},files)).toEqual([]);
  const active=acceptingOffers(both,now,evidence,files);
  expect(active).toHaveLength(1);expect(offerInstructions(active)).toContain("0.10 USDC");expect(offerInstructions(active)).toContain(terms.operation);
  expect(offerContracts([])).toEqual(publishedContract);
  const paths=offerContracts(active).paths as Record<string,{post:{"x-x402":{amount:string}}}>;
  expect(Object.keys(paths).filter(path=>!Object.hasOwn(publishedContract.paths,path))).toEqual(["/api/v1/manual"]);
  expect(publishedOffers("0",active).map(row=>[row.id,row.checkoutEnabled])).toEqual([["plan",false],["manual",true]]);
  expect(offerContracts([])).toEqual(publishedContract);
  expect(paths["/api/v1/manual"]?.post["x-x402"].amount).toBe("100000");
 });
});
