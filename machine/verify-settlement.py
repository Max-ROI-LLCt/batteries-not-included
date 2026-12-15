"""After an authorized purchase, verify the buyer's gateway receipt and delivered result against Base finality.

Read-only JSON-RPC. No wallet keys, signing, transaction submission or third-party lookup of household inputs.
"""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
import tempfile
import re
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"
TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"
USED = "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5"
OPERATION = "https://batteries.kinganlogic.com/readiness/api/v1/plan"

def require(test, message):
    if not test:
        raise ValueError(message)

def buyer_commitment(job, digest, payer, nonce):
    wire=json.dumps([OPERATION,job,digest,payer.lower(),nonce.lower()],separators=(",",":")).encode()
    return hashlib.sha256(wire).hexdigest()

def verify(record, rpc, receiver):
    gateway, delivery = record["gateway"], record["origin"]
    authorization = record["challenge"]
    payer, receiver = record["payer"].lower(), receiver.lower()
    require(all(re.fullmatch("0x[0-9a-f]{40}", a) for a in (payer, receiver)), "Invalid participant address")
    require(payer != receiver, "Technical qualification requires distinct buyer and receiver roles")
    require(authorization["resource"] == OPERATION and authorization["scheme"] == "exact" and
            authorization["amount"] == "10000" and authorization["asset"].lower() == USDC and
            authorization["network"] == "eip155:8453" and authorization["payTo"].lower() == receiver, "Challenge scope mismatch")
    require(gateway.get("success") is True and gateway["network"] == authorization["network"], "Gateway settlement missing")
    if gateway.get("payer"):
        require(gateway["payer"].lower() == payer, "Gateway payer mismatch")
    tx = gateway["transaction"].lower()
    require(re.fullmatch("0x[0-9a-f]{64}", tx), "Invalid transaction reference")
    require(delivery["id"] == record["jobId"] and delivery["originAuthorization"] == "verified", "Origin delivery mismatch")
    payload = json.dumps(delivery["result"], ensure_ascii=False, separators=(",", ":")).encode()
    digest = hashlib.sha256(payload).hexdigest()
    require(digest == delivery["resultSha256"], "Delivered content hash mismatch")
    require(record["quotedResultSha256"] == digest == record["freeRecoverySha256"], "Quote, delivery and free recovery differ")
    require(delivery["buyerAuthorizationCommitment"] == buyer_commitment(record["jobId"],digest,payer,record["authorizationNonce"]), "Origin and buyer authorization commitments differ")
    return {**verify_transfer(rpc,tx,payer,receiver,record["authorizationNonce"].lower()),"resultSha256":digest,"jobId":record["jobId"]}

def verify_transfer(rpc,tx,payer,receiver,nonce,atomic=10000):
    require(re.fullmatch("0x[0-9a-f]{64}",tx) and all(re.fullmatch("0x[0-9a-f]{40}",a) for a in (payer,receiver)), "Invalid settlement references")
    require(int(rpc("eth_chainId", []), 16) == 8453, "Wrong chain")
    receipt = rpc("eth_getTransactionReceipt", [tx])
    require(receipt and receipt["transactionHash"].lower() == tx and int(receipt["status"], 16) == 1, "Unsuccessful or missing transaction")
    block = rpc("eth_getBlockByNumber", [receipt["blockNumber"], False])
    finalized = rpc("eth_getBlockByNumber", ["finalized", False])
    require(block and finalized and block["hash"] == receipt["blockHash"] and tx in [t.lower() for t in block["transactions"]] and
            int(block["number"],16) <= int(finalized["number"],16), "Canonical finalized inclusion missing")
    topics = [TRANSFER, "0x"+payer[2:].rjust(64,"0"), "0x"+receiver[2:].rjust(64,"0")]
    transfers = [log for log in receipt["logs"] if not log.get("removed") and log["address"].lower()==USDC
                 and [t.lower() for t in log["topics"]] == topics and int(log["data"],16)==atomic]
    require(len(transfers)==1, "Expected one matching USDC transfer")
    require(re.fullmatch("0x[0-9a-f]{64}", nonce), "Missing buyer authorization nonce")
    used = [log for log in receipt["logs"] if not log.get("removed") and log["address"].lower()==USDC
            and [t.lower() for t in log["topics"]]==[USED, topics[1], nonce]]
    require(len(used)==1, "This transfer did not consume the original buyer authorization")
    payer_logs=[log for log in receipt["logs"] if log["address"].lower()==USDC and len(log["topics"])>=2 and log["topics"][1].lower()==topics[1]]
    require(sum(log["topics"][0].lower()==USED for log in payer_logs)==1 and sum(log["topics"][0].lower()==TRANSFER for log in payer_logs)==1 and
            int(used[0]["logIndex"],16)+1==int(transfers[0]["logIndex"],16), "Ambiguous USDC authorization and debit")
    return {"transaction":tx,"blockNumber":int(block["number"],16),"blockHash":block["hash"],"finalizedBlock":finalized["number"],
            "transferLogIndex":transfers[0]["logIndex"],"authorizationLogIndex":used[0]["logIndex"]}

def verify_offer(record, rpc, receiver):
    offers = json.loads(Path(__file__).with_name("offers.json").read_text())
    offer = record.get("offer")
    require(offer in offers and offer != "plan", "Unexpected qualification offer")
    origin, original, paid, recovered = (record[k] for k in ("origin", "quote", "settlement", "recovery"))
    terms = original["terms"]
    amount = offers[offer]["atomic"]
    operation = OPERATION.rsplit("/", 1)[0] + "/" + offer
    require(terms["operation"] == operation and terms["id"] == offer and terms["price"] == {
        "scheme":"exact","asset":"USDC","network":"eip155:8453","amount":amount,"decimal":offers[offer]["decimal"]}, "Offer or amount mismatch")
    require(terms == origin["purchaseTerms"] and original["id"] == origin["id"] == recovered["id"] and
            original["policy"] == origin["policy"] == "bni-"+offer+"-1", "Fulfillment identity mismatch")
    digest = hashlib.sha256(json.dumps(origin["result"], ensure_ascii=False, separators=(",",":")).encode()).hexdigest()
    recovered_digest = hashlib.sha256(json.dumps(recovered["result"], ensure_ascii=False, separators=(",",":")).encode()).hexdigest()
    require(digest == original["resultSha256"] == origin["resultSha256"] == recovered_digest == recovered["resultSha256"], "Delivery or free recovery mismatch")
    payer, nonce = record["payer"].lower(), original["authorizationNonce"].lower()
    commitment = hashlib.sha256(json.dumps([payer, nonce], separators=(",",":")).encode()).hexdigest()
    require(paid.get("success") is True and paid["network"] == "eip155:8453" and
            (not paid.get("payer") or paid["payer"].lower() == payer) and origin["buyerAuthorizationCommitment"] == commitment, "Settlement or authorization mismatch")
    require(original["scopeSha256"] == origin["scopeSha256"] and origin["originAuthorization"] == "verified", "Scope or origin authorization mismatch")
    # Independently recompute the same immutable quote nonce as the origin's quoteNonce.
    require(payer!=receiver.lower() and re.fullmatch("0x[0-9a-f]{40}",payer),"Invalid payer roles")
    row=offers[offer]
    expected_terms={"id":offer,"name":row["name"],"operation":operation,"scope":row["scope"],"price":{
        "scheme":"exact","asset":"USDC","network":"eip155:8453","amount":amount,"decimal":row["decimal"]}}
    require(terms==expected_terms and isinstance(original["expiresAt"],int),"Noncanonical quote")
    scope_digest=original["scopeSha256"]
    require(re.fullmatch("[0-9a-f]{64}",scope_digest),"Invalid scope digest")
    encoded=json.dumps(["bni-payment-v1",original["id"],scope_digest,digest,payer,expected_terms,original["expiresAt"],"0x22cf7241E3e24ed0d22d710C86a497084da625cd"],ensure_ascii=False,separators=(",",":")).encode()
    require(receiver.lower()=="0x22cf7241e3e24ed0d22d710c86a497084da625cd" and nonce=="0x"+hashlib.sha256(encoded).hexdigest(),"Quote-to-signed-nonce binding mismatch")
    require(re.fullmatch("[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}",record["machineRevision"]) and re.fullmatch("[0-9a-f]{64}",origin["sourceSha256"]), "Missing deployment correspondence")
    require(origin.get("releaseRevision")==record["machineRevision"] and recovered.get("releaseRevision")==record["machineRevision"], "Origin release and recovery revision mismatch")
    return {**verify_transfer(rpc,paid["transaction"].lower(),payer,receiver.lower(),nonce,int(amount)),
            "offer":offer,"operation":operation,"atomicAmount":amount,"chainId":8453,"token":USDC,"recipient":receiver,
            "jobId":original["id"],"policy":original["policy"],"resultSha256":digest,"machineRevision":record["machineRevision"],
            "sourceSha256":origin["sourceSha256"],"machineVersion":origin["release"],"scopeSha256":scope_digest,"authorizationCommitment":commitment,
            "verifiedAt":datetime.now(timezone.utc).isoformat(),"explorer":"https://basescan.org/tx/"+paid["transaction"].lower()}

def journal_proof(directory, proof):
    """Atomically preserve one verified settlement. Call only after real chain and delivery verification."""
    directory=Path(directory).absolute()
    require(directory.is_dir() and not directory.is_symlink() and directory.stat().st_uid==os.getuid()
            and directory.stat().st_mode & 0o077==0,"Use a private owner-only evidence directory")
    require(re.fullmatch("0x[0-9a-f]{64}",proof["transaction"]),"Invalid transaction identifier")
    target=directory/(proof["transaction"]+".json")
    content=(json.dumps(proof,sort_keys=True,indent=2)+"\n").encode()
    with tempfile.NamedTemporaryFile(dir=directory,delete=False) as temp:
        try:
            os.fchmod(temp.fileno(),0o400)
            temp.write(content)
            temp.flush()
            os.fsync(temp.fileno())
            os.link(temp.name,target)
            fd=os.open(directory,os.O_RDONLY)
            try:os.fsync(fd)
            finally:os.close(fd)
        finally:os.unlink(temp.name)
    return target

def verify_public(record, rpc, receiver):
    """Recompute the seller delivery and check public chain events. Recovery is a buyer observation."""
    chain, origin, buyer = record["payment"], record["sellerDelivery"], record["buyerRecovery"]
    require(chain["network"] == "eip155:8453" and chain["scheme"] == "exact" and
            chain["atomicAmount"] == "10000" and chain["token"].lower() == USDC and
            chain["recipient"].lower() == receiver.lower() and record["operation"] == OPERATION, "Purchase terms differ")
    wire = json.dumps(origin["result"], ensure_ascii=False, separators=(",", ":")).encode()
    digest = hashlib.sha256(wire).hexdigest()
    require(digest == origin["resultSha256"] == record["quote"]["resultSha256"] == buyer["resultSha256"], "Result digest mismatch")
    require(origin["jobId"] == record["quote"]["id"] == buyer["jobId"] and
            origin["originAuthorization"] == "verified", "Wrong job or missing origin authorization")
    require(buyer["httpStatus"] == 200 and datetime.fromisoformat(buyer["retrievedAtUtc"].replace("Z", "+00:00")) >
            datetime.fromisoformat(record["checkoutClosedAtUtc"].replace("Z", "+00:00")), "Missing post-closure observation")
    require(origin["buyerAuthorizationCommitment"] == buyer_commitment(origin["jobId"], digest, chain["payer"], chain["authorizationNonce"]), "Job and on-chain nonce differ")
    return {**verify_transfer(rpc, chain["transaction"], chain["payer"].lower(), receiver.lower(), chain["authorizationNonce"]),
            "resultSha256": digest, "jobId": origin["jobId"], "recoveryEvidence": "buyer-supplied observation"}

if __name__ == "__main__":
    p=argparse.ArgumentParser()
    p.add_argument("receipt",type=Path,help="Public delivery record, or private durable buyer attempt when --interrupted-tx is supplied");p.add_argument("--interrupted-tx",help="Verify only the original nonce and final transfer for seller reconciliation");p.add_argument("--base-rpc",required=True);p.add_argument("--expected-receiver",required=True)
    p.add_argument("--journal-dir",type=Path,help="Private existing 0700 directory for one immutable verified offer receipt per transaction")
    a=p.parse_args()
    endpoint=urlsplit(a.base_rpc)
    require(endpoint.scheme=="https" and endpoint.hostname and not endpoint.username and not endpoint.password,"Use a trusted HTTPS Base RPC")
    def rpc(method, params):
        request=Request(a.base_rpc,data=json.dumps({"jsonrpc":"2.0","id":1,"method":method,"params":params}).encode(),headers={"Content-Type":"application/json","User-Agent":"BNI settlement verification"})
        with urlopen(request,timeout=15) as r:
            return json.load(r)["result"]
    record=json.loads(a.receipt.read_text())
    if a.interrupted_tx:
        require(record["commitment"]==buyer_commitment(record["job"],record["resultSha256"],record["payer"],record["nonce"]), "Buyer journal mismatch")
        proof=verify_transfer(rpc,a.interrupted_tx.lower(),record["payer"].lower(),a.expected_receiver.lower(),record["nonce"].lower())
        output={"category":"finalized transfer for seller reconciliation; gateway receipt and delivery unproven","jobId":record["job"],"quotedResultSha256":record["resultSha256"],"buyerAuthorizationCommitment":record["commitment"],**proof}
    elif record.get("format") == "bni-offer-qualification-1":
        output=verify_offer(record,rpc,a.expected_receiver)
    elif record.get("format") == "bni-public-purchase-1":
        output=verify_public(record,rpc,a.expected_receiver)
    else:
        output=verify(record,rpc,a.expected_receiver)
    if a.journal_dir:
        require(record.get("format")=="bni-offer-qualification-1" and not a.interrupted_tx,"Journal only a fully verified offer qualification")
        journal_proof(a.journal_dir,output)
    print(json.dumps(output,indent=2))
