"""Render the public, recorded research journey from the already-published sponsor receipt."""
from html import escape
import json
from pathlib import Path
from urllib.parse import urlsplit

root = Path(__file__).parent / "public" / "evidence"
receipt = json.loads((root / "luxor-hosted.json").read_text())
native = receipt["delegatedNative"]

def value(record, key):
    return escape(str(record[key]))

def source_link(url, label):
    if urlsplit(url).scheme != "https":
        raise ValueError("Unexpected public source scheme")
    return f'<a href="{escape(url, quote=True)}">{escape(label)}</a>'

def charge(record):
    return "$" + value(record, "confirmedChargeUsd") if record.get("costStatus") == "FINAL" else "Unconfirmed"

def execution(record, elapsed):
    return (
        '<dl><dt>Execution</dt><dd>Recorded Luxor session</dd>'
        f'<dt>Reader time</dt><dd>{record[elapsed] / 1000:.3f} seconds</dd>'
        f'<dt>Session state</dt><dd>{value(record,"state")}</dd>'
        f'<dt>Final provider charge</dt><dd>{charge(record)}</dd></dl>'
    )

html = f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>What the manual added · Batteries Not Included</title><link rel="stylesheet" href="/evidence/inspector.css"></head>
<body><main><header><a href="/evidence/">Batteries Not Included · Evidence</a><nav aria-label="Main"><a href="/">Human</a><a href="/capabilities/machines">Machine</a><a href="/try/">Try the demo</a><a href="/privacy">Privacy</a></nav></header>
<h1>What the manual added</h1>
<p class="intro">A family preparing the Mega Cyborg Hand needs tools the first lookup missed. Follow the finding from the manufacturer’s instructions to the original requester.</p>
<article><h2>Mega Cyborg Hand</h2><p>{value(native,"ordinary")}</p>
<p>The isolated reader inspected the {native["bytes"]:,}-byte, {native["pdfPages"]}-page manual.</p>
<blockquote>{value(native,"passage")}</blockquote><p>PDF page {value(native,"pdfPage")} · printed page {value(native,"printedPage")} · {source_link(native["publisherPage"],"Manufacturer’s product and manual page")}</p>
<h3>What changed for the household</h3><p>{value(native,"outcome")}</p>
<details><summary>Check the execution and document</summary>{execution(native,"readerElapsedMs")}<p>Document SHA-256<br><code>{value(native,"sha256")}</code></p>
<p>{value(native,"transport")}</p></details></article>
<article><h2>Botley and its remote</h2><p>A separate hosted reading checked two component counts and their total. Whether the batteries came in the box remained open in that document.</p>
<details><summary>Inspect the earlier reading</summary>{execution(receipt,"elapsedMs")}<p>{source_link(receipt["source"],"Botley activity guide")} · <code>{value(receipt,"sha256")}</code></p></details></article>
<p><a href="/evidence/luxor-hosted.json">Download the recorded evidence</a> · <a href="/evidence/manifest.json">Verify file hashes</a></p></main></body></html>"""
(root / "investigations.html").write_text(html + "\n")
