"""Offline independent verification of both public deliveries, evidence claims and the wallet-free inspector."""
import hashlib,json,re
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit
root=Path(__file__).parent/"public"/"evidence"
def load(name):
    return json.loads((root/name).read_bytes())
def verify(value,message):
    if not value:raise ValueError(message)
manifest=load("manifest.json")["files"]
verify(set(manifest)=={f.relative_to(root).as_posix() for f in root.rglob("*") if f.is_file() and f!=root/"manifest.json"},"Asset inventory differs")
for name,digest in manifest.items():
    verify((re.fullmatch(r"[a-z][a-z0-9.-]*",name) or re.fullmatch(r"qualifications/(fit|manual|cart|resolve|catalog)-0x[0-9a-f]{64}\.json",name)) and not (root/name).is_symlink() and hashlib.sha256((root/name).read_bytes()).hexdigest()==digest,name)
# A certificate can reference only a matching, reviewed public receipt. Block private fields.
for offer,cert in json.loads((root.parent.parent/"qualification-index.json").read_bytes()).items():
    path="qualifications/"+offer+"-"+cert["transaction"]+".json"
    verify(manifest.get(path)==cert["proofSha256"] and path in manifest,"Unpublished certificate")
    record=load(path)
    shared=("verifiedAt","policy","operation","amount","asset","network","transaction","transferLogIndex",
            "resultSha256","freeRecoverySha256","finality","sourceSha256","releaseRevision")
    verify(set(record)==set(shared)|{"offer","blockNumber","chainId"} and record["offer"]==offer and
           type(record["blockNumber"]) is int and record["blockNumber"]>0 and record["chainId"]==8453 and
           all(record[key]==cert[key] for key in shared),"Release or evidence mismatch")
for name in ("commercial-local.json","commercial-local-revision.json"):
    r=load(name);result=r["result"]
    wire=json.dumps(result,separators=(",",":"),ensure_ascii=False).encode()
    verify(hashlib.sha256(wire).hexdigest()==r["resultSha256"],name+" result hash")
    cells=[(i["item"],i["needed"],i["owned"],i["toBuy"]) for i in result["plan"]["shopping"] if not i["estimated"]]
    verify(cells==[("AA",4,1,3),("AAA",5,2,3)] and len(result["plan"]["shopping"])==2,name+" arithmetic")
    verify(any(x["name"]=="phillips screwdriver" and not x["owned"] for x in result["plan"]["tools"]),name+" tool")
    verify(r["settlement"] is None and r["adoption"] is False,name+" evidence category")
    verify(set(r["input"]["products"])=={s["model"] for s in result["evidence"]},name+" edition mismatch")
    for g in result["evidence"]:
        for source in g["sources"]:
            verify(source["url"].startswith("https://") and re.fullmatch(r"[a-f0-9]{64}",source["sha256"]) and len(source["quote"])>15,"Source reference")
class Links(HTMLParser):
    def handle_starttag(self,tag,attrs):
        values=dict(attrs)
        if tag=="a" and values.get("href"):
            target=values["href"]
            if not target.startswith(("#","/")) and not urlsplit(target).scheme:verify(target in manifest or target=="manifest.json","Broken local link "+target)
Links().feed((root/"index.html").read_text())
viewer=(root/"investigations.html").read_text()
Links().feed(viewer)
verify((root/"investigations-source.txt").read_bytes()==(root/"investigations.html").read_bytes(),"Viewer download differs")
verify("PDF page 3 · printed page 1" in viewer and "Recorded Luxor session" in viewer and "<script" not in viewer and "TERMINATED" in viewer,"Unexpected investigation evidence")
from html import unescape
for record in [load("luxor-hosted.json"),load("luxor-hosted.json")["delegatedNative"]]:
    verify(record["sdkSession"] not in viewer and record["confirmedChargeUsd"] in viewer,"Redaction or provider charge changed")
verify(load("luxor-hosted.json")["delegatedNative"]["passage"] in unescape(viewer),"Quoted native evidence drift")
verify(all(isinstance(row,list) and len(row)==3 and all(isinstance(v,str) for v in row) for row in load("capabilities.json")["chronology"]),"Chronology row shape changed")
for claim in load("capabilities.json")["claims"]:
    if "receipt" in claim:verify(claim["receipt"] in manifest,claim["claim"])
luxor=load("luxor-hosted.json")
verify(luxor["state"]=="TERMINATED" and luxor["costStatus"]=="FINAL" and luxor["confirmedChargeUsd"]=="0.000037","Luxor finality")
combined=luxor["delegatedNative"]
verify(combined["state"]=="TERMINATED" and combined["costStatus"]=="FINAL" and 0<float(combined["confirmedChargeUsd"])<=0.05,"Delegated session billing")
verify(combined["bytes"]>32*1024**2 and combined["pdfPage"]==3 and "ruler" in combined["passage"],"Streamed native readiness evidence")
verify(load("native-local.json")["hostedSessions"]==0,"Simulated executor label")
verify(all(c["passed"] for browser in load("shelled-browser.json")["browsers"] for c in browser["checks"]),"Live Shelled acceptance")
signed = load("fetch-signed-free.json")
verify(signed["action"] == "delegate" and signed["paymentAttempted"] is False and signed["externalCustomerUse"] is False, "Signed delegation category")
verify(signed["scope"]["inventory"] == {"AA": 1, "AAA": 2} and signed["result"]["batteriesToBuy"] == {"AA": 3, "AAA": 3}, "Signed shopping scope and quantities")
verify(signed["recovery"] == {"sameSignerRecovered": True, "exactRetryReturnedOriginalJob": True, "otherSignerHttp": 404}, "Signed job recovery and isolation")
verify(bool(re.fullmatch(r"[a-f0-9]{64}", signed["result"]["resultSha256"])) and signed["sourceCheck"]["matchesReviewedPassages"], "Signed delivery digest and evidence")
previous = load("proof-index.json")["priorToSignedDelegation"]
verify(hashlib.sha256((root / previous["local"]).read_bytes()).hexdigest() == previous["sha256"], "Prior dated manifest")
print(f"Verified {len(manifest)} public artifacts, both delivery digests, household arithmetic, local evidence links and sponsor receipt boundaries.")
