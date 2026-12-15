import {BASE} from "./payment";
import {offerTerms, type Offer} from "./offers";
import type {PublicOffer} from "./availability";

export function publishedOffers(mode?: string, accepting: PublicOffer[] = []) {
  function listing(id: Offer, enabled: boolean, qualificationOnly: boolean, proof: string) {
    const terms = offerTerms(id);
    return {
      id, name: terms.name, price: terms.price.decimal, amountAtomic: terms.price.amount, decimals: 6,
      asset: terms.price.asset, network: terms.price.network, method: "POST", operation: terms.operation,
      terms: BASE + "/legal", scope: terms.scope, qualification: proof, checkoutEnabled: enabled, qualificationOnly,
      preflight: BASE + "/api/v1/preflight", permission: "per_job_preflight", recovery: BASE + "/api/v1/result",
    };
  }
  return [
    listing("plan", mode === "1", mode === "qualification", "https://batteries.kinganlogic.com/evidence/proof-index.json"),
    ...accepting.map(offer => listing(offer.id, true, false, offer.proofUrl)),
  ];
}
