import { getDocumentProxy } from "unpdf";
import { manualSections, type ManualSection } from "./manual-sections";

// Only pass bytes from the bounded fetcher. No remote URL, attachments, rendered images or scripts.
export async function manualText(bytes: Uint8Array, deadline: number, sections?: ManualSection[]): Promise<string> {
  if (new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") return "";
  const pdf = await getDocumentProxy(bytes, { useSystemFonts: false, useWasm: false, useWorkerFetch: false, maxImageSize: 0 });
  try {
    const pages: string[] = [];
    let chars = 0;
    for (let i = 1; i <= Math.min(32, pdf.numPages) && Date.now() < deadline && chars < 180_000; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      if(sections && sections.length<16) {
        const runs=content.items.filter(item=>"str" in item);
        sections.push(...manualSections(runs,i).slice(0,16-sections.length));
      }
      const line = content.items.map(item => "str" in item ? item.str : "").join(" ").slice(0, 180_000 - chars);
      pages.push(line);
      chars += line.length;
      page.cleanup();
    }
    return pages.join("\n\n");
  } finally {
    await pdf.loadingTask.destroy();
  }
}
