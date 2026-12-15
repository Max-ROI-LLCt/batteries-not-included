// Public manufacturer document paths only. Never forward shopper messages, photos, credentials or query strings.
const libraries: Record<string,RegExp> = {
  "instructions.hasbro.com": /^\/api\/download\/[a-z0-9_-]+\.pdf$/i,
  "service.mattel.com": /^\/instruction_sheets\/[a-z0-9_.-]+\.pdf$/i,
};
export function manufacturerManual(raw: unknown): URL | undefined {
  if (typeof raw !== "string" || raw.length > 600) return;
  try {
    const url=new URL(raw);
    if (url.protocol==="https:" && !url.username && !url.password && !url.search && !url.hash && !url.port &&
        url.href===raw && libraries[url.hostname]?.test(url.pathname)) return url;
  } catch { /* Invalid request. */ }
}

export const manualByteEndpoint="https://batteries.kinganlogic.com/internal/public-manual-bytes";
export const manualByteLimit=12*1024*1024;
export const manualByteScope=(url:string)=>"BNI public manufacturer document bytes\n"+url;
