"""Package reviewed edition facts for the Python-only hosted runtime."""
import hashlib
import json
from pathlib import Path
from pprint import pformat


def render():
    editions = json.loads((Path(__file__).resolve().parents[1] / "editions.json").read_text())
    records = {}
    for edition in editions:
        evidence = json.dumps(edition["evidence"], ensure_ascii=False, sort_keys=True, separators=(",", ":"))
        records[edition["model"]] = {
            "aliases": [edition["name"], *edition["aliases"]],
            "cells": [(r["type"], r["count"], r["included"]) for r in edition["batteries"]],
            "tools": [r["name"] for r in edition["tools"]],
            "urls": edition["urls"],
            "evidence_digest": hashlib.sha256(evidence.encode()).hexdigest(),
        }
    return "# Generated from machine/editions.json by build_edition_facts.py.\nEDITIONS = " + pformat(records, width=96) + "\n"


if __name__ == "__main__":
    Path(__file__).with_name("edition_facts.py").write_text(render())
