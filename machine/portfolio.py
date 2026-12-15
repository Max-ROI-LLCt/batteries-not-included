"""Build a wallet-free inspector from the reviewed, public allowlist of evidence files."""
import hashlib, html, json, runpy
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
def row(c):
    link=f" <a href='{e(c['receipt'])}'>Receipt</a>" if c.get("receipt") else ""
    return f"<tr><th scope='row'>{e(c['claim'])}</th><td>{e(c['category'])}</td><td>{e(c['outcome'])}{link}</td></tr>"
matrix="".join(row(c) for c in claims["claims"])
history="".join(f"<li><strong>{e(version)}</strong> · {e(date)} · {e(note)}</li>" for date,version,note in claims["chronology"])
rubric="".join(f"<li><strong>{e(k['criterion'])} ({k['weight']}%).</strong> {e(k['evidence'])}</li>" for k in claims["judging"])
walkthrough="<p><a href='inspector-walkthrough.webm'>Watch the recorded local walkthrough</a> · <a href='walkthrough.json'>Timestamps and scope</a></p>" if (root/"inspector-walkthrough.webm").exists() else ""
doc="""<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Readiness evidence · Batteries Not Included</title><link rel="stylesheet" href="/evidence/inspector.css"><main><header><a href="/">Batteries Not Included</a><span>Kingan Logic</span></header><h1>What does this household need?</h1><p class="intro">Two gifts. One battery drawer. Inspect the shopping decision, the source passages and what was actually tested.</p><nav><a href="/try/">Open the live household demo ↗</a> <a href="#receipts">Inspect receipts ↓</a></nav><article><p class="category">Local machine purchase simulation · December 14, 2026</p><h2>Camera and coding robot</h2><p>The camera takes four AA batteries. The robot and its programmer take five AAA between them. The household starts with one AA and two AAA.</p><table><thead><tr><th>Supply</th><th>Needs</th><th>Owns</th><th>Buy</th></tr></thead><tbody>"""+items+"""</tbody></table><p>Have a Phillips screwdriver ready for the robot. An adult installs the batteries. The camera can use its internal memory.</p>"""+sources+"""</article><section id="receipts"><h2>What the receipts establish</h2><table><thead><tr><th>Capability</th><th>Evidence</th><th>Outcome</th></tr></thead><tbody>"""+matrix+"""</tbody></table><p><a download href="commercial-local.json">Download the local execution</a> · <a download href="commercial-local-revision.json">Scoped grant and recovery checks</a> · <a download href="capabilities.json">Capability and release record</a> · <a download href="manifest.json">SHA-256 manifest</a> · <a download href="inspector-source.txt">Original inspector HTML</a></p>"""+walkthrough+"""</section><section><h2>Use the live machine service</h2><p>Look up an edition, inspect its source passages or check whether it qualifies for a plan. Start a free delegated job with products and known inventory. A customer can open a short-lived text link to review and share one answer. Commercial checkout is closed.</p><p><a href="/readiness/llms.txt">Machine instructions</a> · <a href="/readiness/openapi.json">REST contract</a> · <a href="/readiness/.well-known/mcp-server.json">Registry manifest</a> · <a download href="machine-live.json">SDK and unsigned gateway evidence</a></p></section><section><h2>Release history</h2><ol>"""+history+"""</ol></section><section><h2>Competition evidence</h2><ul>"""+rubric+"""</ul></section><footer>Recorded local execution uses a test signing key. The hosted BNI agent and public machine service are live. Commercial checkout is closed.</footer></main></html>"""
payment=purchase["payment"]
purchase_section=f"""<article id="purchase"><p class="category">Production purchase · December 14, 2026</p>
<h2>A buyer paid one cent to find out what to buy</h2>
<p>The camera and robot needed three more AA batteries, three more AAA batteries and access to a Phillips screwdriver. A separately operated buyer paid 0.01 USDC on Base for the household’s plan. General checkout is closed.</p>
<p>The seller recovered the original order and matched its authorization to the token transfer. After checkout closed, the buyer retrieved the same plan over the free result endpoint and checked it against the original quote.</p>
<p><a href="{e(payment['explorer'])}">Finalized Base transaction</a> · <a href="commercial-purchase.json" download>Download the original result and verification record</a></p>
<details><summary>Verify this purchase independently</summary><p>Download the record and <a href="verify-settlement.py" download>Python verifier</a>. Check their SHA-256 values against the <a href="manifest.json">manifest</a>. With Python 3.11 or later, run this from the download directory.</p>
<pre><code>python3 verify-settlement.py commercial-purchase.json --base-rpc https://base-rpc.publicnode.com --expected-receiver {e(payment['recipient'])}</code></pre>
<p>The verifier checks the quoted and delivered result, the authorization nonce and finalized USDC transfer. The recovery time and HTTP status come from the buyer’s attestation. The project owner attests that the buyer used personal funds.</p></details></article>"""
doc=doc.replace('<article><p class="category">Local machine purchase simulation',purchase_section+'<article><p class="category">Local machine purchase simulation',1)
runpy.run_path(str(Path(__file__).with_name("investigation-view.py")))
doc=doc.replace('<article', '<p><a href="/evidence/investigations">What the manufacturer manual added · two recorded Luxor investigations</a></p><article',1)
(root/"index.html").write_text(doc+"\n")
(root/"investigations-source.txt").write_bytes((root/"investigations.html").read_bytes())
(root/"inspector-source.txt").write_bytes((root/"index.html").read_bytes())
files=["investigations.html","investigations-source.txt","machine-live.json","inspector-source.txt","commercial-local.json","commercial-local-revision.json","capabilities.json","consumer-release.json","linq-field.json","shelled-browser.json","luxor-hosted.json","native-local.json","research-outcomes.json","fetch-local.json","inspector.css","index.html"]
files.extend(["commercial-purchase.json","consumer-item-evidence.json"])
for script in (root.parents[1]/"verify-settlement.py",root.parents[1]/"buyer"/"export-delivery.py"):
    (root/script.name).write_bytes(script.read_bytes())
    files.append(script.name)
if walkthrough:files+=["inspector-walkthrough.webm","walkthrough.json"]
(root/"manifest.json").write_text(json.dumps({"algorithm":"sha256","downloadPaths":{"index.html":"inspector-source.txt","investigations.html":"investigations-source.txt"},"deliveryNote":"The edge may insert scripts in the rendered HTML. The plain-text download preserves its exact original bytes.","files":{f:sha(root/f) for f in files}},indent=2)+"\n")
