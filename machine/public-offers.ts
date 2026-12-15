import definitions from "./offers.json";
import { BASE } from "./payment";

export type OfferId = keyof typeof definitions;
// Only contracts with an installed fulfillment path may appear in an execution directory.
const implemented: readonly OfferId[] = ["plan"];
export function publishedOffers(mode?: string) {
  return implemented.map(id => ({id, name:definitions[id].name, price:definitions[id].decimal,
    amountAtomic:definitions[id].atomic, decimals:6, asset:"USDC", network:"eip155:8453", method:"POST",
    operation:BASE+"/api/v1/"+id, terms:BASE+"/legal", scope:definitions[id].scope,
    qualification:"https://batteries.kinganlogic.com/evidence/proof-index.json", checkoutEnabled:mode==="1", qualificationOnly:mode==="qualification",
    preflight:BASE+"/api/v1/preflight", permission:"per_job_preflight", recovery:BASE+"/api/v1/result" }));
}
