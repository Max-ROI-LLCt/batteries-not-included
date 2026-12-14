// Keep only the public catalog path of a recognized product page. Remove trackers, affiliate tags and fragments.
export function retailerListing(input: string): { url: string; name: string; sku: string } | null {
  let u: URL;
  try { u = new URL(input); } catch { return null; }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
  const host = u.hostname.replace(/^www\./, "");
  const formats: Record<string, RegExp> = {
    "amazon.com": /^\/(?:([\w-]+)\/)?(?:dp|gp\/product)\/([A-Z0-9]{10})(?:\/ref=[^/]*)?\/?$/i,
    "target.com": /^\/p\/(?:([\w-]+)\/)?-\/(A-\d+)\/?$/i,
    "walmart.com": /^\/ip\/(?:([\w-]+)\/)?(\d+)\/?$/i,
    "bestbuy.com": /^\/site\/([\w-]+)\/(\d+)\.p\/?$/i,
    "ikea.com": /^\/[a-z]{2}\/[a-z]{2}\/p\/([\w-]+)-(s?\d{8})\/?$/i,
  };
  if (!Object.hasOwn(formats, host)) return null;
  const match = formats[host]!.exec(u.pathname);
  if (!match) return null;
  const sku = match[2]!;
  u.search = ""; u.hash = "";
  if (host === "amazon.com") u.pathname = "/dp/" + sku.toUpperCase();
  return { url: u.href, name: match[1]?.replace(/-/g, " ").slice(0, 80) || host.split(".")[0] + " item " + sku, sku };
}
