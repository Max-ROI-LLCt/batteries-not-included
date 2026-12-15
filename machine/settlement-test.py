"""Synthetic offline settlement-verifier regression. No transaction or network."""
import hashlib, json, runpy
from pathlib import Path
m=runpy.run_path(str(Path(__file__).with_name("verify-settlement.py")))
a="0x"+"11"*20;b="0x"+"22"*20;t="0x"+"33"*32
result={"scope":"fixture"};digest=hashlib.sha256(b'{"scope":"fixture"}').hexdigest()
r={"payer":a,"jobId":"fixture","challenge":{"resource":m["OPERATION"],"scheme":"exact","network":"eip155:8453","amount":"10000","asset":m["USDC"],"payTo":b},
    "gateway":{"success":True,"network":"eip155:8453","transaction":t},"origin":{"id":"fixture","originAuthorization":"verified","result":result,"resultSha256":digest}}
nonce="0x"+"44"*32
r.update(authorizationNonce=nonce,quotedResultSha256=digest,freeRecoverySha256=digest)
r["origin"]["buyerAuthorizationCommitment"]=m["buyer_commitment"](r["jobId"],digest,a,nonce)
used={"address":m["USDC"],"topics":[m["USED"],"0x"+a[2:].rjust(64,"0"),nonce],"logIndex":"0x0"}
log={"address":m["USDC"],"topics":[m["TRANSFER"],"0x"+a[2:].rjust(64,"0"),"0x"+b[2:].rjust(64,"0")],"data":hex(10000),"logIndex":"0x1"}
def rpc(method,params):
    if method=="eth_chainId":return hex(8453)
    if method=="eth_getTransactionReceipt":return {"transactionHash":t,"status":"0x1","blockNumber":"0x2","blockHash":"fixture-block","logs":[used,log]}
    return {"hash":"fixture-block","number":"0x2","transactions":[t]}
assert m["verify"](r,rpc,b)["resultSha256"]==digest
for mutate in (lambda:log.update(data=hex(9999)),lambda:r["origin"].update(resultSha256="changed")):
    mutate()
    try:m["verify"](r,rpc,b)
    except ValueError:pass
    else:raise AssertionError("Expected rejection")
    log["data"]=hex(10000)
r["origin"]["resultSha256"]=digest
for key in ["quotedResultSha256","freeRecoverySha256","authorizationNonce"]:
    saved=r[key];r[key]="0x"+"55"*32
    try:m["verify"](r,rpc,b)
    except ValueError:pass
    else:raise AssertionError("Expected rejection for "+key)
    r[key]=saved
assert m["verify_transfer"](rpc,t,a,b,nonce)["authorizationLogIndex"]=="0x0"
try:m["verify_transfer"](rpc,t,a,b,"0x"+"77"*32)
except ValueError:pass
else:raise AssertionError("Unrelated authorization cannot qualify the same transfer")
def pending(method,params):
    if method=="eth_getBlockByNumber" and params[0]=="finalized":return {"number":"0x1"}
    return rpc(method,params)
try:m["verify"](r,pending,b)
except ValueError:pass
else:raise AssertionError("Unfinalized delivery incorrectly qualified")
print("Synthetic finality, buyer nonce, exact transfer, frozen quote, delivery and recovery verified.")

# These simulate chain responses offline. Only the CLI's HTTPS finality path may certify a live purchase.
from copy import deepcopy
import tempfile,os
expected_receiver="0x22cf7241E3e24ed0d22d710C86a497084da625cd"
offers=json.loads(Path(__file__).with_name("offers.json").read_text())
offer="fit";definition=offers[offer];scope="ab"*32;job="fixture-order";expires=1797410000000
terms={"id":offer,"name":definition["name"],"operation":m["OPERATION"].replace("/plan","/fit"),"scope":definition["scope"],"price":{"scheme":"exact","asset":"USDC","network":"eip155:8453","amount":"50000","decimal":"0.05"}}
def wire_hash(data):
    return hashlib.sha256(json.dumps(data,ensure_ascii=False,separators=(",",":")).encode()).hexdigest()
offer_nonce="0x"+wire_hash(["bni-payment-v1",job,scope,digest,a,terms,expires,expected_receiver])
quote={"terms":terms,"id":job,"policy":"bni-fit-1","expiresAt":expires,"scopeSha256":scope,"authorizationNonce":offer_nonce,"resultSha256":digest}
origin={"purchaseTerms":terms,"id":job,"policy":quote["policy"],"scopeSha256":scope,"originAuthorization":"verified","buyerAuthorizationCommitment":wire_hash([a,offer_nonce]),"resultSha256":digest,"result":result,"sourceSha256":"11"*32,"release":"synthetic"}
purchase={"payer":a,"offer":offer,"quote":quote,"settlement":{"success":True,"network":"eip155:8453","transaction":t},"origin":origin,"recovery":{"id":job,"result":result,"resultSha256":digest},"machineRevision":"00000000-0000-4000-8000-000000000000"}
origin["releaseRevision"]=purchase["machineRevision"]
purchase["recovery"]["releaseRevision"]=purchase["machineRevision"]
used["topics"][2]=offer_nonce;log["topics"][2]="0x"+expected_receiver.lower()[2:].rjust(64,"0");log["data"]=hex(50000)
proof=m["verify_offer"](purchase,rpc,expected_receiver)
assert proof["blockNumber"]==2 and proof["transferLogIndex"]=="0x1" and proof["authorizationCommitment"]==origin["buyerAuthorizationCommitment"]
for section,key,value in [("origin","releaseRevision","10000000-0000-4000-8000-000000000000"),("quote","expiresAt",expires+1000),("quote","scopeSha256","23"*32),("recovery","result",{"wrong":True}),("settlement","transaction","0x"+"66"*32)]:
    copy=deepcopy(purchase);copy[section][key]=value
    try:m["verify_offer"](copy,rpc,expected_receiver)
    except ValueError:pass
    else:raise AssertionError("Altered "+section+"."+key+" accepted")
with tempfile.TemporaryDirectory() as d:
    dest=m["journal_proof"](d,proof);original=dest.read_bytes()
    assert dest.stat().st_mode & 0o777 == 0o400
    try:m["journal_proof"](d,{**proof,"scopeSha256":"changed"})
    except FileExistsError:pass
    else:raise AssertionError("Existing settlement was replaced")
    assert dest.read_bytes()==original
    os.chmod(d,0o755)
    try:m["journal_proof"](d,proof)
    except ValueError:pass
    else:raise AssertionError("Unsafe directory accepted")
print("Offer quote, source, payer, exact amount, finalized transaction, free recovery and exclusive receipt creation checked with synthetic data.")
