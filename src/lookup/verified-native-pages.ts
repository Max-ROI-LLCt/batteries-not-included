// Second reading of the publisher's bytes. A matching response digest binds transport,
// while this check binds each proposed passage to its actual physical PDF page.
import { getDocumentProxy } from "unpdf";
import type { NativeReading } from "../luxor/native";
import { fetchDocument } from "./page";

const maxBytes = 6_000_000;
const normalize = (text: string) => text.normalize("NFKC").replace(/\s+/gu, " ").trim();
const contains = (source: string, quote: string) => {
  const value = normalize(quote);
  const page = normalize(source);
  if (value.length < 6) return false;
  let offset = page.indexOf(value);
  while (offset >= 0) {
    const before = page[offset - 1] ?? "";
    const after = page[offset + value.length] ?? "";
    const joinsWord = (left: string, right: string) => /[\p{L}\p{N}]/u.test(left) && /[\p{L}\p{N}]/u.test(right);
    if (!joinsWord(before, value[0]!) && !joinsWord(value[value.length - 1]!, after)) return true;
    offset = page.indexOf(value, offset + 1);
  }
  return false;
};

export async function verifyNativePages(url: string, proposed: NativeReading, fetcher: typeof fetch = fetch): Promise<NativeReading | undefined> {
  if (proposed.bytes > maxBytes || proposed.coverMethod !== "text" || !proposed.passages.length) return;
  // The caller already checked the public publisher nomination. Do not follow an
  // additional redirect while resolving the evidence independently.
  const source = await fetchDocument(url, { maxBytes, timeoutMs: 3500, maxRedirects: 0 }, fetcher);
  if (!source.ok || source.contentType !== "application/pdf" || source.sha256 !== proposed.sha256 ||
      source.bytes.byteLength !== proposed.bytes || new TextDecoder().decode(source.bytes.subarray(0, 5)) !== "%PDF-") return;
  const witness = await readPhysicalPages(source.bytes, proposed, 3500);
  return witness && matchPhysicalPages(proposed, witness);
}

export interface PageWitness {
  sha256: string;
  bytes: number;
  pageCount: number;
  cover: string;
  pages: Array<{page:number;excerpts:string[]}>;
}

export function matchPhysicalPages(proposed: NativeReading, witness: PageWitness): NativeReading | undefined {
  if (witness.sha256 !== proposed.sha256 || witness.bytes !== proposed.bytes || witness.pageCount !== proposed.pageCount ||
      !Array.isArray(witness.pages) || witness.pages.length > 9) return;
  if (typeof witness.cover !== "string" || witness.cover.length > 2500) return;
  const pages = new Map<number,string[]>();
  for (const row of witness.pages) {
    if (!row || !Number.isInteger(row.page) || row.page < 1 || row.page > proposed.pageCount ||
        pages.has(row.page) || !Array.isArray(row.excerpts) || row.excerpts.length > 8 ||
        !row.excerpts.every(text => typeof text === "string" && text.length <= 1800)) return;
    pages.set(row.page,row.excerpts);
  }
  const cover = normalize(witness.cover);
  if (cover.length < 6 || proposed.coverMethod !== "text") return;
  const passages = proposed.passages.filter(p => p.method === "text" && pages.get(p.page)?.some(excerpt => contains(excerpt, p.text)));
  if (passages.length) return {...proposed,cover,passages};
}

/** Read the selected physical pages with PDF.js, independently of the VM's PDFium parser. */
export async function readPhysicalPages(bytes: Uint8Array, proposed: NativeReading, timeMs:number): Promise<PageWitness|undefined> {
  const size = bytes.byteLength;
  const deadline = Date.now() + timeMs;
  try {
    const doc = await getDocumentProxy(bytes, {useSystemFonts:false,useWasm:false,useWorkerFetch:false,maxImageSize:0});
    try {
      if (doc.numPages !== proposed.pageCount) return;
      const pages = new Map<number, string>();
      const expected = [1, ...proposed.passages.filter(p => p.method === "text").map(p => p.page)];
      for (const number of new Set(expected)) {
        if (Date.now() >= deadline || number < 1 || number > doc.numPages) return;
        const page = await doc.getPage(number);
        try {
          const text = await page.getTextContent();
          if (text.items.length > 12000) return;
          pages.set(number, text.items.map(item => "str" in item ? item.str : "").join(" ").slice(0, 100000));
        } finally { page.cleanup(); }
      }
      const cover = normalize(pages.get(1) ?? "").slice(0,2500);
      return {sha256:proposed.sha256, bytes:size, pageCount:doc.numPages, cover,
        pages:Array.from(pages, ([page,raw])=>{
          const text = normalize(raw);
          const excerpts:string[]=[];
          for (const p of proposed.passages.filter(p=>p.page===page && p.method==="text")) {
            const quote = normalize(p.text);
            const at = text.indexOf(quote);
            if (at>=0) excerpts.push(text.slice(Math.max(0,at-32),at+quote.length+32));
          }
          return {page,excerpts};
        })};
    } finally { await doc.loadingTask.destroy(); }
  } catch { return; }
}
