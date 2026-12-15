// Only edition-bound public publisher material goes in this named edge cache.
// The household keeps a URL. Client-supplied passages never enter this store.
import { checkPageUrl } from "./page";
import type { ResearchDocument } from "./lookup";

export interface PassageCache {
  read(name: string, model: string | null, url: string): Promise<ResearchDocument | undefined>;
  write(name: string, model: string | null, document: ResearchDocument): Promise<void>;
}
const day = 86_400_000;
function sourceUrl(raw: string): boolean {
  const u = checkPageUrl(raw, {});
  return !!u && !u.search && !u.hash && u.href.length <= 500;
}
async function digest(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
}
export function publisherPassageCache(storage: Pick<CacheStorage,"open"> | undefined = typeof caches==="undefined" ? undefined : caches, now = Date.now): PassageCache | undefined {
  if (!storage) return;
  const key = async (name: string, model: string | null, url: string) => {
    const hash = await digest(JSON.stringify([name.trim().toLowerCase(),model?.trim().toLowerCase() ?? null,url]));
    return "https://batteries.kinganlogic.com/_public-passages/" + hash;
  };
  return {
    async read(name, model, url) {
      if (!sourceUrl(url)) return;
      try {
        const cache = await storage.open("bni-edition-passages-v1");
        const response = await cache.match(await key(name,model,url));
        if (!response) return;
        const saved = await response.json<{at:number;sha256:string;document:ResearchDocument}>();
        const age = now() - saved.at;
        if (!Number.isFinite(age) || age < 0 || age >= day || saved.document.url !== url ||
            await digest(JSON.stringify(saved.document)) !== saved.sha256) return;
        return saved.document;
      } catch { return; }
    },
    async write(name, model, d) {
      if (!d.editionBound || !d.editionName || !d.readerText || d.referenceMarket ||
          !d.publisherSource || !sourceUrl(d.url)) return;
      try {
        const document:ResearchDocument = {url:d.url,editionBound:true,editionName:d.editionName,publisherSource:d.publisherSource,
          text:d.text,readerText:d.readerText,specifications:d.specifications,packed:d.packed};
        const content = JSON.stringify(document);
        if (content.length > 80000) return;
        const cache = await storage.open("bni-edition-passages-v1");
        await cache.put(await key(name,model,d.url),Response.json({at:now(),sha256:await digest(content),document},
          {headers:{"cache-control":"public, max-age=86400"}}));
      } catch { /* Discovery and the verified household answer remain available. */ }
    }
  };
}
