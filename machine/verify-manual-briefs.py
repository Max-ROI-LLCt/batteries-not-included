"""Verify each cited physical PDF page and document digest against independently held files.

Usage: python verify-manual-briefs.py DIRECTORY_WITH_PUBLIC_PDFS
Requires pypdf; only local files are read. Page 1 is the first PDF page.
"""
import hashlib
import json
import sys
from pathlib import Path

from pypdf import PdfReader

def verify(directory):
    rows = json.loads(Path(__file__).with_name("manual-briefs.json").read_text())
    sources = {}
    for path in directory.glob("*.pdf"):
        if path.stat().st_size <= 32 * 1024 * 1024:
            with path.open("rb") as stream:
                sources[hashlib.file_digest(stream, "sha256").hexdigest()] = path
    models, documents = set(), set()
    checked = 0
    for row in rows:
        model, digest = row["model"], row["sha256"]
        if model in models or digest in documents:
            raise ValueError(f"{model}: reused model or document")
        models.add(model)
        documents.add(digest)
        reader = PdfReader(sources[digest])
        if len(reader.pages) != row["pages"] or not 1 <= row["pages"] <= 30:
            raise ValueError(f"{model}: page bounds")
        pages = {}
        for citation in [*row["evidence"].values(), *row["setup"]]:
            number = citation["page"]
            if not 1 <= number <= row["pages"]:
                raise ValueError(f"{model}: invalid PDF page")
            if number not in pages:
                pages[number] = " ".join(reader.pages[number - 1].extract_text().split())
            if not citation["quote"] or citation["quote"] not in pages[number]:
                raise ValueError(f"{model}: unmatched quote on PDF page {number}")
            checked += 1
    print(f"{len(rows)} distinct editions, {len(documents)} verified PDF digests, {checked} checked passage references")

if __name__ == "__main__":
    verify(Path(sys.argv[1]))
