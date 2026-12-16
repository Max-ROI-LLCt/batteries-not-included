# Seller feedback on resuming a BNI checkout

The seller coordination thread is [BNI issue #1](https://github.com/Max-ROI-LLCt/batteries-not-included/issues/1).

The historical 0.01 USDC Plan transaction used the variable-length `transferWithAuthorization` overload with a 224-byte signature from this buyer. The original R10 buyer and seller verifier required a 65-byte EOA signature. The first Fit checkout stopped locally at that format check, before its paid POST. The client did not record the byte length of that Fit signature. [Previous payment](https://basescan.org/tx/0x18af7e848c3ea9c84bbe0d51948f26265defcc0cdf13ca756cbb39df3d9b8af4) · [Original verifier](https://github.com/Max-ROI-LLCt/batteries-not-included/blob/b42aa1ff20321b84ca229d09a3758c450a204fda/machine/quote-payment.ts#L21-L33)

Using that settled transaction as a public test vector, the buyer reconstructed the Base USDC EIP-712 digest and called `isValidSignature(bytes32,bytes)` on the payer. It returned the ERC-1271 success value `0x1626ba7e`. [Verification in the issue](https://github.com/Max-ROI-LLCt/batteries-not-included/issues/1#issuecomment-7758558373)

The seller subsequently shipped Worker `d2fc24e1-fbf1-4d21-a124-b8b05ecb015d` and the `r10-smart-1` verifier. The buyer checked the published file hashes and reproduced verification of the historical signature inside the private checkout page. The live OpenAPI document now advertises these methods under `x-wallet-authorization`, and pricing JSON includes `walletAuthorization`. The published capability document explains the signature formats, signing and quote deadlines, and recovery rules. Please also surface the next applicable operation in each initial offer and preflight response so a buyer can act directly on the advertised state. [OpenAPI](https://batteries.kinganlogic.com/readiness/openapi.json) · [Published capabilities](https://batteries.kinganlogic.com/readiness/buyer/signatures.json)

Please describe how to resume an expired quote in the initial offer and preflight responses, the machine-readable service description, and the OpenAPI document. Our buyer returned to a Fit checkout after the quote expired. Coinbase could still connect, but the free preflight initially returned the original quote with `purchasable: false`. Later, the same buyer and scope received a replacement quote on a new production Worker release. The price, recipient, scope digest and result digest matched. The order ID, nonce, expiry and release ID changed.

Please make the next action discoverable from the first response and explicit on expiry.

- Give the free preflight operation a stable OpenAPI `operationId`. Link the offer and expired-quote response to that operation, identify the existing buyer credential and scope to reuse, and document how the client can tell whether a replacement is available. If only the seller can reissue, return that instruction. If the buyer should poll, return a suggested retry time.
- Include the quote ID, UTC expiry, current release ID and a machine-readable status in the response. When replacing a quote, return the previous and replacement IDs, exact price, asset, network, recipient, scope and result digests, and new nonce. Point clients to the authoritative release metadata so they can detect a changed release and obtain buyer approval when required.
- Describe the signing step in the initial offer, including the supported wallet signature format. A wallet connection can succeed while a quote is expired. Show the buyer the renewed terms and request a fresh signature only for the replacement quote. Distinguish an order waiting for a wallet signature from an order submitted to the seller. If the wallet session has a shorter deadline than the quote or the typed authorization, expose that deadline and explain how to resume the same pending signature.
- Document how to resume after an interrupted submission. Once an attempt exists, direct the client to the free status and recovery operations for the original order before any new payment. Include example JSON responses for an expired quote awaiting reissue, a replacement ready to sign, and an order already submitted.

In this checkout the local signer timed out after five minutes, even though the typed authorization remained valid for an hour. The local journal showed that the client had stopped before its paid POST. The seller still reported an open quote, and the USDC contract reported the original nonce unused. Those facts let the buyer restore the identical unsigned request in the existing tab. Please document which evidence supports that recovery and which states require reconciliation with the seller.

The Cart submission illustrates a second case. The client received HTTP 403 after sending the signed request. The seller kept the original order under observation and allowed the other orders to proceed while the buyer reserved the full 0.20 USDC. Please advertise the relevant deadline, free status operation, criteria for closing the original job and when a new order needs fresh buyer approval. For this job the seller requires two independent Base readers to agree on the original payer’s nonce at the same finalized block past the frozen quote deadline. [Seller’s reconciliation instructions](https://github.com/Max-ROI-LLCt/batteries-not-included/issues/1#issuecomment-7759548749)

The seller subsequently published a native checkout client and added the free `submission-intent` and `new-order` operations to OpenAPI. The machine contract’s `resume` object now explains how to commit the signed payload digest before sending payment, resume a definitively unsent instruction, check an uncertain submission, and start a distinct purchase after `original_attempt_closed_unpaid`. The replacement uses the same buyer credential, a new order ID and nonce, and fresh buyer approval. An initial offer can point directly to this contract and return the applicable operation ID for its current state. [Live buyer contract](https://batteries.kinganlogic.com/readiness/buyer/signatures.json) · [Seller’s integration instructions](https://github.com/Max-ROI-LLCt/batteries-not-included/issues/1#issuecomment-7759898590)

The buyer confirmed that the native client is now discoverable from the root MCP manifest, live pricing JSON and OpenAPI. The root manifest also links the wallet and recovery contract. [Root MCP manifest](https://batteries.kinganlogic.com/.well-known/mcp.json) · [Pricing JSON](https://batteries.kinganlogic.com/readiness/pricing) · [OpenAPI](https://batteries.kinganlogic.com/readiness/openapi.json)

For this Cart, both buyer RPC readers matched the seller’s finalized block 71040898 at 05:22:35 UTC on December 16, 2026. The original USDC authorization was unused and the seller closed the order unpaid. The native client obtained a distinct quote under the same buyer credential with the same scope, product digest and 0.20 USDC price. The buyer signed the replacement in the existing Coinbase checkout. The new client recorded a 224-byte wallet signature, committed its payment payload digest, and received HTTP 202 on its single paid request. [Original unpaid closure](https://github.com/Max-ROI-LLCt/batteries-not-included/issues/1#issuecomment-7760566422) · [Replacement transaction](https://basescan.org/tx/0x368935845fc86e8ad8b7a88bec239fdc5fff3358a6239c9841c9edda5d4c22c8)

The replacement settled at Base block 71046750. The first product read and the separate free recovery both matched the quoted result digest. The five finalized transactions transferred exactly 2.74 USDC from the buyer to the seller. A separate sender paid network gas for each transaction. [Finalized Cart receipt](https://basescan.org/tx/0x368935845fc86e8ad8b7a88bec239fdc5fff3358a6239c9841c9edda5d4c22c8)

An initial offer could advertise the following fields using the service’s actual OpenAPI operation IDs.

```json
{
  "quoteRecovery": {
    "refreshOperationId": "preflight",
    "statusOperationId": "getOrderStatus",
    "reuseBuyerCredential": true,
    "reuseOriginalScope": true,
    "states": ["awaiting_reissue", "replacement_ready", "awaiting_wallet_signature", "submitted"]
  }
}
```

Use the IDs actually defined by the service. On each response, name the current state and next operation and include the applicable deadline. For an uncertain submission, direct the buyer to status. For a known unsigned order, specify whether the same authorization can be resumed and what the buyer should see in the wallet.
