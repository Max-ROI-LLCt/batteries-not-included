// The second parser runs outside the memory-constrained Worker. The Worker independently
// checks the publisher byte stream, cover, physical page and quoted words before use.
import type { NativeReading } from "../luxor/native";
import { checkPageUrl } from "./page";
import { matchPhysicalPages, type PageWitness } from "./verified-native-pages";

export const inlineBytes = 6_000_000;
export const largeBytes = 48 * 1024 * 1024;

export async function verifyLargePages(url:string, proposed:NativeReading, witness:PageWitness|undefined,
  fetcher:typeof fetch=fetch):Promise<NativeReading|undefined> {
  if (!witness || proposed.bytes <= inlineBytes || proposed.bytes > largeBytes || !checkPageUrl(url,{})) return;
  const confirmed = matchPhysicalPages(proposed,witness);
  if (!confirmed || typeof crypto.DigestStream !== "function") return;
  const signal = AbortSignal.timeout(8000);
  try {
    const response = await fetcher(url,{redirect:"manual",signal,headers:{accept:"application/pdf","accept-encoding":"identity"}});
    const length = response.headers.get("content-length");
    if (response.status !== 200 || !response.body || response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/pdf" ||
        (length !== null && Number(length) !== proposed.bytes)) {
      await response.body?.cancel(); return;
    }
    const hash = new crypto.DigestStream("SHA-256");
    let size = 0;
    const magic = new Uint8Array(5);
    const limits = new TransformStream<Uint8Array,Uint8Array>({transform(chunk,controller) {
      if (size < 5) magic.set(chunk.subarray(0,5-size),size);
      size += chunk.byteLength;
      if (size > proposed.bytes) throw Error("document size changed");
      controller.enqueue(chunk);
    }});
    const [digest] = await Promise.all([hash.digest,response.body.pipeThrough(limits).pipeTo(hash,{signal})]);
    const hex = Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("");
    if (size === proposed.bytes && new TextDecoder().decode(magic) === "%PDF-" && hex === proposed.sha256) return confirmed;
  } catch { return; }
}
