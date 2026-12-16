# R10 smart-wallet continuation

Keep the connected wallet, original private job directories, quote, and signing journal. Extract this package into a separate code directory. Existing R10 dependency versions and commands still apply. The wallet adapter returns its complete hex signature on stdout. The client verifies 65-byte EOA signatures and deployed EIP-1271 signatures, including the historical 224-byte Coinbase format.

For an existing browser integration, vendor the included `buyer/wallet-verifier.mjs` into the local buyer page. Use the original `eth_signTypedData_v4` fields and complete returned hex. Replace its 65-byte-only test with the call below after the existing quote, price, fee, wallet, nonce, and deadline checks. Keep the signature private. The verifier executes the Base account’s signature check locally. Its RPC calls read public account code and storage.

```js
import {verifyFrozenWalletAuthorization} from "./buyer/wallet-verifier.mjs";
if (!await verifyFrozenWalletAuthorization(frozenQuote, decodedChallenge, approvedTypedData, walletSignature, expectedPayer)) {
  throw Error("Wallet signature could not be verified. Keep this request pending.");
}
```

Use free POST /readiness/api/v1/status with the original bearer and {"id":"<original job>"} before resuming. Check status, execution, financial state, quoteExpiresAt (milliseconds), and the wallet request’s own validBefore (seconds). A null authorizationValidBefore means the origin has no recorded signing deadline. The buyer has its original deadline locally. For an already-submitted, possibly submitted, or settled request, use status and result only.

For a definite local pre-POST format rejection, resume the original request and verify its exact bytes. When a local wallet result was discarded, the buyer must explicitly approve any request to reproduce the same still-valid typed data. Keep the original job, payer, nonce, validBefore, network, receiver, amount and fee limit. Use a durable, exclusive submitted marker before the first paid POST. The gateway header PAYMENT-SIGNATURE and JSON orderAuthorization both carry the same base64 x402 v2 payload. Never post a second time after the marker exists, even if the connection fails. Use free result and status.

After the signing deadline, stop using that authorization. If the quote is still valid and the buyer can establish that the old request never reached a paid POST, independently verify that the native USDC authorizationState(payer,nonce) is false at a finalized Base block timestamp at or after the old validBefore. Obtain a fresh, explicit buyer approval for the same original job, nonce, price, and result before requesting a new signing deadline. A different nonce is a different order. Use recovery for any uncertain submission. Leave existing attempts intact.

If only an unsigned quote expired, select Reload live quote. The client archives the expired quote and old approval, retains the original bearer, and reads the replacement through free preflight. Verify the actual deployed release before approval. A previously recorded release approval requires a new explicit review after a release change. Keep the older approval in the journal.

A controlled paid POST returns 202 with the accepted job while settlement is pending. Read the purchased JSON with authenticated free POST /readiness/api/v1/result. Use the package's finish and reconcile commands to verify the product digest, independent Base settlement, and second free recovery. Plan is already settled. Skip Plan.

## Previously reviewed deployment

If the quote's original pending attempt records an earlier Worker revision, retain it. Before a definitively unsubmitted purchase, use `node buyer/client.mjs review-release "$JOB" "$REVISION" "$APPROVER"` to review the live revision against that same order. For an existing independently recorded pre-submission approval, use `node buyer/client.mjs import-release-review "$JOB" "$ABSOLUTE_PRIVATE_REVIEW_FILE"`. The sidecar contains job, lowercase payer, offer, oldRevision, revision, nonce, scopeSha256, resultSha256, atomic amount as a decimal string, maxExtraBuyerFeeAtomic as "0", expiresAt in Unix milliseconds, approvedBy and approvedAtUtc. Only an authentic review that predates the recorded origin execution can authorize that revision. The client preserves the attempt, checks both delivery revisions, and exports the revision that actually executed. For an unresolved paid POST use only free status and result. A terminal original_attempt_closed_unpaid includes the finalized block supporting its unused nonce. The original job remains locked.

## Production triggers and a separate order after confirmed nonpayment

The supported client uses free authenticated POST /readiness/api/v1/submission-intent after signing and before a paid POST. A browser can pass createDispatchCommitment(frozenQuote, encodedPayment, Number(authorization.validBefore)) to its own local backend. That backend sends the free request with the original bearer. Node relays can call commitSubmission(frozenQuote, encodedPayment, Number(authorization.validBefore), bearer) directly. BNI stores the job, payload hash and nonce relationship in its Durable Object. Its alarm watches finalized Base state even if the gateway never sends the paid request to BNI. A free commitment does not transfer funds or release a product. In the CLI, if the signed payload was saved but no paid-post-started.json exists, the explicit continue-dispatch command can continue the original unsent instruction with its original validity. Once the marker exists, use free finish and recovery only.

The seller's status response original_attempt_closed_unpaid includes the matching finalized block and timestamp after the entire quote deadline, with the nonce still unused. The original job remains permanently locked. A buyer choosing to place a *separate* purchase can run these commands. The buyer supplies its original directory and a separate absolute directory for the new order. This does not submit a payment.

    node buyer/client.mjs new-order "$OLD_JOB" "$NEW_JOB"
    node buyer/client.mjs preflight "$NEW_JOB"
    node buyer/client.mjs review "$NEW_JOB"

Review the new job, nonce, frozen result, scope, price, fee ceiling, challenge and deadline. Authorize a new payment only if the buyer still wants the product. Use the existing wallet and bearer. Prior payments or unsettled attempts cannot open this path. Both the old terminal record and the new result remain retrievable using their own job IDs. Discovery, client downloads, status, commitment, checkout, settlement publication and result recovery are served from batteries.kinganlogic.com.
