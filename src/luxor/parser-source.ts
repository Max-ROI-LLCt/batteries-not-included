// The document parser that runs INSIDE the Luxor VM. Plain Python 3 standard library (+ pypdf if the VM could install it).
// It is a deterministic, rule-based extractor: no model, no network, no execution of document content. It reads one file and
// prints one JSON line. The Worker never trusts it blindly: it re-checks every quote against its own copy of the document and
// against the document hash (see check.ts). Kept as a string so it ships with the Worker and is hashed into the provenance.
export const PARSER_VERSION = "bni-doc-parser/4";

export const PARSER_PY = String.raw`# bni-doc-parser/4
import sys, os, re, json, hashlib, html as htmllib
from html.parser import HTMLParser

MAX_TEXT = 2_000_000
NUM_WORDS = {"one":1,"two":2,"three":3,"four":4,"five":5,"six":6,"seven":7,"eight":8,"nine":9,"ten":10,"eleven":11,"twelve":12}
TYPE = r"(AAAA|AAA|AA|C|D|9\s?V|LR\d{1,3}|CR\d{3,4}[A-Z]?|CR\d{2}\d{2})"
NUM = r"(\d{1,2}|" + "|".join(NUM_WORDS) + r")"
PAT = re.compile(r"(?<![A-Za-z0-9])" + NUM + r"\s*(?:x|pcs|pc|pieces)?\s*(?:size\s+)?(?:1[.,]5\s*v\s*)?(?:alkaline\s+|lithium\s+)?[“\"‘']?" + TYPE + r"[”\"’']?(?![A-Za-z0-9])\s*(?:size\s+)?(?:alkaline\s+|lithium\s+)?(?:batteries|battery|cells?)?", re.I)
PAT_REV = re.compile(r"(?<![A-Za-z0-9])" + TYPE + r"\s*(?:batteries|battery|cells?)\s*(?:x|\(|:)?\s*" + NUM + r"(?![A-Za-z0-9])", re.I)
BATT = re.compile(r"batter(?:y|ies)|\bcells?\b", re.I)
NOT_INCL = re.compile(r"not\s+included|sold\s+separately|not\s+supplied|not\s+provided|excluded|you\s+will\s+need|need\s+to\s+(?:buy|purchase|supply)|extra\s+batter|additional\s+batter", re.I)
INCL = re.compile(r"\b(?:included|includes|come[s]?\s+with|supplied|provided|pre-?installed|in\s+the\s+box)\b", re.I)

class TextOut(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts, self.skip, self.ld = [], 0, False
    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style", "noscript", "template", "svg"):
            self.ld = tag == "script" and any(k == "type" and v and "ld+json" in v for k, v in attrs)
            self.skip += 1
        elif tag in ("p", "br", "li", "tr", "div", "h1", "h2", "h3", "td"):
            self.parts.append(" ")
    def handle_endtag(self, tag):
        if tag in ("script", "style", "noscript", "template", "svg") and self.skip: self.skip -= 1; self.ld = False
    def handle_data(self, data):
        if self.skip == 0 or self.ld: self.parts.append(data)

def norm(s):
    s = htmllib.unescape(s).replace("\u00d7", "x").replace("\u00a0", " ").replace("\u2013", "-").replace("\u2014", "-")
    return re.sub(r"\s+", " ", s).strip()

def pdf_text(path, extra):
    if extra and os.path.isdir(extra): sys.path.insert(0, extra)
    try:
        import pypdf
        r = pypdf.PdfReader(path)
        return " ".join((p.extract_text() or "") for p in r.pages[:80]), "pypdf"
    except Exception:
        pass
    try:
        import subprocess
        out = subprocess.run(["pdftotext", "-layout", "-l", "80", path, "-"], capture_output=True, timeout=15)
        if out.returncode == 0 and out.stdout.strip(): return out.stdout.decode("utf-8", "replace"), "pdftotext"
    except Exception:
        pass
    import zlib
    data = open(path, "rb").read(); chunks = []
    for m in re.finditer(rb"stream\r?\n(.*?)\r?\nendstream", data, re.S):
        raw = m.group(1)
        try: raw = zlib.decompress(raw)
        except Exception: pass
        for t in re.finditer(rb"\((.*?)(?<!\\)\)\s*T[jJ]|\[(.*?)\]\s*TJ", raw, re.S):
            seg = t.group(1) if t.group(1) is not None else b"".join(re.findall(rb"\((.*?)(?<!\\)\)", t.group(2) or b"", re.S))
            chunks.append(seg.decode("latin-1", "replace").replace("\\(", "(").replace("\\)", ")"))
    return " ".join(chunks), "pdf-stdlib-fallback"

def sentence_window(text, a, b):
    s = max(text.rfind(". ", 0, a), text.rfind(" | ", 0, a), text.rfind("; ", 0, a)); s = 0 if s < 0 else s + 2
    ends = [i for i in (text.find(". ", b), text.find(" | ", b), text.find("; ", b)) if i >= 0]
    e = min(ends) + 1 if ends else len(text)
    if e - s > 220: s, e = max(0, a - 80), min(len(text), b + 120)
    return s, e

def pdf_statement(text, a, b):
    # Manual layout columns and unrelated accessories frequently share one extracted line.
    # Keep the component/requirement immediately preceding the count and its explicit inclusion clause.
    before = text[max(0, a - 80):a]
    subject = re.search(r"(?:(?:[A-Z][a-z]+(?: [A-Z][a-z]+)? )?(?:[Rr]equires?|[Uu]ses|[Nn]eeds|[Tt]akes)|[Bb]atteries|[Ii]nstall|[Ii]nsert)\s*:?\s*(?:\(\d+\)\s*)?$", before)
    start = a - len(subject.group()) if subject else a
    tail = re.match(r"(?:\s*\([a-z0-9./-]{2,24}\))?(?:\s+(?:batteries|battery|cells?))?(?:[, ()-]+(?:are |is )?(?:not (?:included|supplied|provided)|included|sold separately|pre-installed)\b\)?)?", text[b:b+100], re.I)
    return text[start:b + len(tail.group())].strip()

def findings(text, pdf=False):
    seen, out = set(), []
    def add(n, t, a, b):
        s, e = sentence_window(text, a, b)
        quote = pdf_statement(text, a, b) if pdf else text[s:e].strip()
        ctx = text[max(0, a - 60):min(len(text), b + 80)]
        if not BATT.search(text[max(0, s - 0):e]) and not BATT.search(ctx): return
        count = NUM_WORDS.get(n.lower()) if not n.isdigit() else int(n)
        t = re.sub(r"\s+", "", t).upper()
        if NOT_INCL.search(quote): inc = "no"
        elif INCL.search(quote): inc = "yes"
        else: inc = "unknown"
        key = (t, count, inc)
        if key in seen or count is None or count < 1 or count > 24: return
        seen.add(key); out.append({"type": t, "count": count, "included": inc, "quote": quote[:300], "at": s})
    for m in PAT.finditer(text): add(m.group(1), m.group(2), m.start(), m.end())
    for m in PAT_REV.finditer(text): add(m.group(2), m.group(1), m.start(), m.end())
    return out[:12]

def signal(text, rx):
    m = re.search(rx, text, re.I)
    if not m: return None
    s, e = sentence_window(text, m.start(), m.end()); return text[s:e].strip()[:300]

def main():
    path = sys.argv[1]; extra = sys.argv[2] if len(sys.argv) > 2 else ""
    raw = open(path, "rb").read(12_000_000)
    sha = hashlib.sha256(raw).hexdigest()
    if raw[:5] == b"%PDF-":
        kind = "pdf"; text, engine = pdf_text(path, extra)
    elif re.search(rb"<\s*(html|body|div|p|title)\b", raw[:4096], re.I):
        kind = "html"; p = TextOut(); p.feed(raw.decode("utf-8", "replace")); text, engine = " ".join(p.parts), "html.parser"
    else:
        kind = "text"; text, engine = raw.decode("utf-8", "replace"), "plain"
    text = norm(text)
    truncated = len(text) > MAX_TEXT
    text = text[:MAX_TEXT]
    print(json.dumps({"v": 1, "parser": "bni-doc-parser/4", "sha256": sha, "bytes": len(raw), "kind": kind, "engine": engine, "chars": len(text), "truncated": truncated,
        "findings": findings(text, kind == "pdf"),
        "signals": {"power": signal(text, r"(?:power (?:it|your board|the device) (?:from|via|with) USB|USB[- ]?[ABC]®? port, used to power and program|USB connector for power and)"), "data": signal(text, r"(?:USB data cable|standard data/sync cable|data.transfer cable)"), "charge": signal(text, r"must\s+be\s+charged|charge\s+(?:the|your)\s+(?:toy|robot|device|unit|battery|batteries)\b|(?:includes?|with)\s+(?:a\s+)?usb\s+(?:charging\s+)?cable|built-in\s+rechargeable|rechargeable\s+battery\s+(?:pack\s+)?(?:is\s+)?(?:included|built)"), "assembly": signal(text, r"assembly\s+required|adult\s+assembly|some\s+assembly|requires\s+assembly"), "setup": signal(text, r"download\s+the\s+(?:free\s+)?app|app\s+required|create\s+an?\s+account")}},
        ensure_ascii=True))

main()
`;
