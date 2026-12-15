"""Bounded public-PDF reader for a disposable, credential-free native session."""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import re
import resource
import subprocess
import tempfile
import time
import urllib.request

import pypdfium2 as pdfium

MAX_BYTES = 96 * 1024 * 1024
# Each retained block is contiguous within one physical page.
CUES = {
    "extra": r"^(?:you will (?:also )?need|additional (?:materials|items) required|tools (?:required|needed))\s*:",
    "box": r"^(?:what.s in the box|package contents|included (?:items|accessories)|supplied (?:items|accessories)|included in the package)\s*[:：]?$",
    "power": r"^(?:power supply|power source|battery type|batteries required|battery requirements|power options|installing (?:the )?batteries)\b",
    "prepare": r"^(?:before (?:first|initial) use|first.time setup|getting ready|getting started|initial setup|how to start|first.use instructions)\b",
    "charging": r"^(?:charging (?:the|your) battery|charging method|charging time|charging the unit)\b",
    "setup": r"^(?:get ready|how to set up|set.up|setup)\s*[!:：]?$",
}
# A complete required-app sentence carries its own scope. Saving a whole design
# column around it can splice unrelated gameplay text into the first-use evidence.
REQUIRED_APP = re.compile(r"\b(?:this|the) (?:game|device|product|system) requires (?:the |an? )?[\w®™ -]{1,65} app (?:to (?:play|operate|set up)|for (?:setup|operation))\.", re.I)
# Keep an explicit requirement together with its immediate demo/first-use qualifier.
# A complete sentence boundary prevents cutting off optional power or a conditional clause.
CELL_REQUIREMENT = re.compile(
    r"(?:^|(?<=[.!?])\s+|[•●]\s*)(?P<quote>(?:(?:the )?(?:robot|remote(?: programmer)?|"
    r"controller|camera|sensor|transmitter|receiver) )?requires? (?:[1-9]\d?|one|two|three|four|five|six) "
    r"[\"“]?(?:AAAA|AAA|AA|C|D|9V)[\"”]?(?: \((?:LR|R)\d{1,2}\))? (?:alkaline )?batteries "
    r"\((?:included|not included)\)(?: for operation)?\."
    r"(?:\s+(?:Batteries included|Included batteries|Replace (?:the )?demo batteries)"
    r" [^.!?•]{1,150}\.)?)", re.I)
PATTERNS = [(facet, re.compile(pattern,re.I)) for facet,pattern in CUES.items()]

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args):
        return None

def source_file(url, dest):
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
    req=urllib.request.Request(url,headers={"User-Agent":"BNI public manual reader"})
    with opener.open(req,timeout=6) as resp, dest.open("xb") as out:
        total=0
        while chunk:=resp.read(65536):
            total+=len(chunk)
            if total>MAX_BYTES: raise ValueError("document_too_large")
            out.write(chunk)

def ocr(page, tmp, deadline):
    width,height=page.get_size()
    if not (0<width<5000 and 0<height<5000):return ""
    scale=min(3, math.sqrt(3_000_000/(width*height)))
    bitmap=page.render(scale=scale,grayscale=True)
    try:
        bitmap.to_pil().save(tmp/"page.png")
    finally:
        bitmap.close()
    seconds=min(6,deadline-time.monotonic())
    if seconds<0.3:return ""
    try:
        result=subprocess.run(["tesseract",str(tmp/"page.png"),"stdout","-l","eng","--psm","3"],
                              timeout=seconds,capture_output=True,check=True)
        return result.stdout[:60000].decode("utf8",errors="replace")
    except (OSError,subprocess.SubprocessError):
        return ""

def read(file,tmp,text_only=False):
    size=file.stat().st_size
    if not 0<size<=MAX_BYTES:raise ValueError("document_size")
    with file.open("rb") as stream:
        if stream.read(5)!=b"%PDF-":raise ValueError("not_pdf")
        stream.seek(0)
        hasher=hashlib.sha256()
        for chunk in iter(lambda:stream.read(262144),b""):hasher.update(chunk)
        digest=hasher.hexdigest()
    deadline=time.monotonic()+24
    doc=pdfium.PdfDocument(file)
    try:
        pages=len(doc)
        if not 1<=pages<=800:raise ValueError("page_count")
        selected={}
        cover=""
        cover_method="text"
        scanned=0
        power_passages = {}
        visited=[]
        first=set(range(min(32,pages)))
        # Specifications are often in the final pages of a long manual.
        for idx in sorted(first|set(range(max(0,pages-6),pages))):
            if time.monotonic()>deadline:break
            page=doc[idx]
            try:
                textpage=page.get_textpage()
                try:
                    text=textpage.get_text_bounded()[:65000]
                finally:
                    textpage.close()
                method="text"
                if not text_only and len(text.strip())<32 and scanned<3 and idx<5:
                    scanned+=1
                    text=ocr(page,tmp,deadline)
                    method="ocr"
                visited.append(idx+1)
                lines=[" ".join(l.split()) for l in text.splitlines() if l.strip()]
                if idx==0:
                    cover="\n".join(lines)[:2500]
                    cover_method=method
                page_text = " ".join(lines)
                if method == "text":
                    for requirement in CELL_REQUIREMENT.finditer(page_text):
                        quote = requirement.group("quote")
                        if len(power_passages) < 9:
                            power_passages.setdefault(quote, dict(facet="power", page=idx+1, method=method, text=quote))
                app = REQUIRED_APP.search(page_text)
                if app and (method == "text" or "setup" not in selected):
                    selected["setup"] = ((method == "text", True, True), dict(facet="setup", page=idx+1, method=method, text=app.group()))
                for j,line in enumerate(lines):
                    if len(line)>240 or re.search(r"\.{3,}|…{2,}",line):continue
                    for facet,pattern in PATTERNS:
                        if not pattern.search(line):continue
                        block=[line]
                        for following in lines[j+1:j+11]:
                            if len("\n".join(block))+len(following)>820 or re.search(r"\.{3,}|…{2,}",following):break
                            if any(p.search(following) for _,p in PATTERNS):break
                            block.append(following)
                        if len(block)<2:continue
                        passage="\n".join(block)
                        weight=bool(re.search(r"battery|batteries|adapter|cable|included|screwdriver|USB|install",passage,re.I))
                        score=(method=="text",weight,len(block)>=3)
                        if facet not in selected or score>selected[facet][0]:
                            selected[facet]=(score,dict(facet=facet,page=idx+1,method=method,text=passage))
            finally:
                page.close()
        passages = [p for _, p in selected.values()]
        # Retain all explicit component declarations together or withhold the group.
        # Dropping the last of several component counts can understate first-use needs.
        if power_passages and len(power_passages) + len(passages) <= 8:
            passages.extend(power_passages.values())
        return dict(sha256=digest,bytes=size,pageCount=pages,cover=cover,coverMethod=cover_method,
                    visited=visited,ocrPages=scanned,passages=passages)
    finally:
        doc.close()

if __name__=="__main__":
    p=argparse.ArgumentParser()
    group=p.add_mutually_exclusive_group(required=True)
    group.add_argument("--local-file",type=Path)
    group.add_argument("--public-url")
    p.add_argument("--text-only",action="store_true")
    args=p.parse_args()
    resource.setrlimit(resource.RLIMIT_AS,(1152*1024**2,1152*1024**2))
    resource.setrlimit(resource.RLIMIT_FSIZE,(MAX_BYTES,MAX_BYTES))
    resource.setrlimit(resource.RLIMIT_CPU,(32,34))
    os.environ["OMP_THREAD_LIMIT"]="1"
    with tempfile.TemporaryDirectory() as directory:
        tmp=Path(directory)
        file=args.local_file
        if args.public_url:
            if not args.public_url.startswith("https://"):raise ValueError("public_url")
            file=tmp/"source.pdf"
            source_file(args.public_url,file)
        value=read(file,tmp,args.text_only)
        print(json.dumps(value,ensure_ascii=False,separators=(",",":")))
