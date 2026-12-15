"""Build a wallet-free inspector from the reviewed, public allowlist of evidence files."""
import hashlib, html, json, re, runpy
from pathlib import Path
root=Path(__file__).parent/"public"/"evidence"
def read(file):return json.loads((root/file).read_text())
def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()
def e(value):return html.escape(str(value),quote=True)
r=read("commercial-local.json")
purchase=read("commercial-purchase.json")
claims=read("capabilities.json")
items="".join(f"<tr><th scope='row'>{e(x['item'])} batteries</th><td>{x['needed']}</td><td>{x['owned']}</td><td><strong>{x['toBuy']}</strong></td></tr>" for x in r["result"]["plan"]["shopping"])
sources="".join(f"<details><summary>{e(g['model'])} · {len(g['sources'])} source passages</summary>"+ "".join("<p><q>"+e(s["quote"])+"</q><br><a href='"+e(s["url"])+"'>"+e(s["role"])+(f", PDF page {s['page']}" if s["page"] else "")+"</a></p>" for s in g["sources"])+"</details>" for g in r["result"]["evidence"])
# Publish product findings first. Historical release and commercial records remain downloadable.
archive="archive-manifest-61f7ba912dc58903.json"
public_ref="https://raw.githubusercontent.com/Max-ROI-LLCt/batteries-not-included/f95714e279fb983cc543be3d5a5474a587e4cc32/machine/public/evidence/"
old=(root/archive).read_bytes()
assert hashlib.sha256(old).hexdigest().startswith("61f7ba912dc58903")
payment=purchase["payment"]
proof_index={"historicalManifest":{"local":archive,"sha256":hashlib.sha256(old).hexdigest(),"archiveBase":public_ref},"proofs":[{"service":"plan","contract":purchase["operation"],"policy":purchase["quote"]["policy"],"network":payment["network"],"asset":payment["token"],"amountAtomic":payment["atomicAmount"],"transaction":payment["transaction"],"verifiedAt":purchase["sellerReconciliation"]["verifiedAtUtc"],"resultSha256":purchase["sellerReconciliation"]["immutableResultSha256"],"recovery":{"http":purchase["buyerRecovery"]["httpStatus"],"at":purchase["buyerRecovery"]["retrievedAtUtc"]},"record":"commercial-purchase.json","availability":"https://batteries.kinganlogic.com/readiness/pricing"}]}
previous_manifest="archive-manifest-f6259d0fe31887fc.json"
proof_index["previousReleaseManifest"]={"local":previous_manifest,"sha256":sha(root/previous_manifest),"archiveBase":"https://raw.githubusercontent.com/Max-ROI-LLCt/batteries-not-included/aa531395708224cece85876d2ec8f3e61e746755/machine/public/evidence/"}
signed_release_archive="archive-manifest-9efa63ab0193ce87.json"
proof_index["priorToSignedDelegation"]={"local":signed_release_archive,"sha256":sha(root/signed_release_archive),"archiveBase":"https://raw.githubusercontent.com/Max-ROI-LLCt/batteries-not-included/082d5f6512f719564bc2766061d28d935487984a/machine/public/evidence/"}
(root/"proof-index.json").write_text(json.dumps(proof_index,indent=2)+"\n")
runpy.run_path(str(Path(__file__).with_name("investigation-view.py")))
doc=f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Readiness evidence · Batteries Not Included</title><link rel="stylesheet" href="/evidence/inspector.css"></head><body><main><header><a href="/">Batteries Not Included <small>by Kingan Logic</small></a><nav aria-label="Main"><a href="/">Human</a><a href="/capabilities/machines">Machine</a><a href="/try/">Try the demo</a><a href="/privacy">Privacy</a></nav></header>
<h1>What does the box leave out?</h1><p class="intro">Botley 2.0 needs five AAA batteries. Three go in the robot. Two more go in its remote. Have a Phillips screwdriver ready for installation.</p>
<article><h2>Two products, one drawer</h2><p>The KidiZoom camera (80-548900) needs four AA. With one AA and two AAA available, the shopping list for the camera and Botley (LER2938) contains three of each size. These are the model numbers and illustrative inventory used in the free service example.</p><table><thead><tr><th>Item</th><th>Required</th><th>Owned</th><th>To buy</th></tr></thead><tbody>{items}</tbody></table>{sources}</article>
<article><h2>What independent research added</h2><p>The Mega Cyborg Hand instructions identify tools the first lookup missed. Inspect the passage, its PDF and printed page numbers, and the recorded Luxor execution.</p><a href="/evidence/investigations">See the manufacturer finding</a></article>
<article><h2>After you install the batteries</h2><p>Two gifts need four AA each. With six in the drawer, installing four in one gift leaves two in the drawer and two to buy for the other gift. <a href="household-installed-batteries.json">Inspect the household test and release readback</a>.</p></article>
<article><h2>Give a shopping agent the list</h2><p>With one AA and two AAA in the drawer, a shopping agent asked for the camera and Botley together. It got three AA and three AAA to buy. Its original signer could retrieve the plan. A second signer could not open it.</p><a href="fetch-signed-free.json">Inspect the free job and reproduce the check</a></article>
<article id="receipts"><h2>Verify a result</h2><p><a href="manifest.json">Download the SHA-256 manifest</a> · <a href="free-job.mjs" download>Run the free job example</a> · <a href="capabilities.json">Dated release evidence and sponsor credits</a> · <a href="proof-index.json">Commercial verification records</a></p><p><a href="{public_ref}manifest.json">Earlier manifest and its original release files</a> · <a href="{archive}">Exact archived manifest bytes</a></p></article></main></body></html>"""
walkthrough=(root/"inspector-walkthrough.webm").exists()
(root/"index.html").write_text(doc+"\n")
(root/"investigations-source.txt").write_bytes((root/"investigations.html").read_bytes())
(root/"inspector-source.txt").write_bytes((root/"index.html").read_bytes())
files=["investigations.html","investigations-source.txt","machine-live.json","inspector-source.txt","commercial-local.json","commercial-local-revision.json","capabilities.json","consumer-release.json","linq-field.json","shelled-browser.json","luxor-hosted.json","native-local.json","research-outcomes.json","fetch-local.json","inspector.css","index.html"]
files.extend(["commercial-purchase.json","consumer-item-evidence.json",archive,previous_manifest,signed_release_archive,"fetch-signed-free.json","proof-index.json","household-installed-batteries.json"])
for script in (root.parents[1]/"verify-settlement.py",root.parents[1]/"buyer"/"export-delivery.py",root.parents[1]/"buyer"/"free-job.mjs"):
    (root/script.name).write_bytes(script.read_bytes())
    files.append(script.name)
if walkthrough:files+=["inspector-walkthrough.webm","walkthrough.json"]
# Preserve prior reviewed qualifications in later manifests, including after an offer closes.
old_files=read("manifest.json")["files"]
for name,digest in old_files.items():
    if name.startswith("qualifications/"):
        assert sha(root/name)==digest, "Historical qualification changed"
        files.append(name)
for offer,cert in json.loads((root.parent.parent/"qualification-index.json").read_text()).items():
    assert offer in {"fit","manual","cart","resolve","catalog"}
    assert re.fullmatch(r"0x[a-f0-9]{64}",cert["transaction"])
    name="qualifications/"+offer+"-"+cert["transaction"]+".json"
    assert sha(root/name)==cert["proofSha256"]
    if name not in files:files.append(name)
(root/"manifest.json").write_text(json.dumps({"algorithm":"sha256","downloadPaths":{"index.html":"inspector-source.txt","investigations.html":"investigations-source.txt"},"deliveryNote":"The edge may insert scripts in the rendered HTML. The plain-text download preserves its exact original bytes.","files":{f:sha(root/f) for f in files}},indent=2)+"\n")
