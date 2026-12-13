// AWS Signature Version 4 with WebCrypto only (runs in workerd, Node and tests). Just enough for the Lambda function URL
// (AWS_IAM auth): one signed request with host, content-type, x-amz-date (and x-amz-security-token when a session token is used).
export interface AwsCreds { accessKeyId: string; secretAccessKey: string; sessionToken?: string }
export interface SignInput { method: string; url: string; headers: Record<string, string>; body: string; region: string; service: string; creds: AwsCreds; now: Date }

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const sha256Hex = async (s: string) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
async function hmac(key: ArrayBuffer | Uint8Array, data: string): Promise<ArrayBuffer> {
  const k = await crypto.subtle.importKey("raw", key as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", k, enc.encode(data));
}
const rfc3986 = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** Region from a Lambda function URL host (`<id>.lambda-url.<region>.on.aws`), else null. */
export function regionOfFunctionUrl(host: string): string | null {
  return /^[a-z0-9]+\.lambda-url\.([a-z0-9-]+)\.on\.aws$/.exec(host)?.[1] ?? null;
}

/** Returns the headers to send: the given ones plus x-amz-date, (x-amz-security-token) and authorization. `host` is derived from the URL. */
export async function signV4(i: SignInput): Promise<Record<string, string>> {
  const u = new URL(i.url);
  const amzDate = i.now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const date = amzDate.slice(0, 8);
  const h: Record<string, string> = {};
  for (const [k, v] of Object.entries(i.headers)) h[k.toLowerCase()] = v.trim().replace(/\s+/g, " ");
  h["host"] = u.host;
  h["x-amz-date"] = amzDate;
  if (i.creds.sessionToken) h["x-amz-security-token"] = i.creds.sessionToken;
  const names = Object.keys(h).sort();
  const canonicalHeaders = names.map((n) => `${n}:${h[n]}\n`).join("");
  const signedHeaders = names.join(";");
  const path = u.pathname.split("/").map((seg) => rfc3986(decodeURIComponent(seg))).join("/") || "/";
  const query = [...u.searchParams.entries()].map(([k, v]) => [rfc3986(k), rfc3986(v)] as const).sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("&");
  const canonical = [i.method.toUpperCase(), path, query, canonicalHeaders, signedHeaders, await sha256Hex(i.body)].join("\n");
  const scope = `${date}/${i.region}/${i.service}/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, await sha256Hex(canonical)].join("\n");
  const kDate = await hmac(enc.encode(`AWS4${i.creds.secretAccessKey}`), date);
  const kRegion = await hmac(kDate, i.region);
  const kService = await hmac(kRegion, i.service);
  const kSigning = await hmac(kService, "aws4_request");
  const signature = hex(await hmac(kSigning, toSign));
  const out: Record<string, string> = { ...h, authorization: `AWS4-HMAC-SHA256 Credential=${i.creds.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}` };
  delete out["host"]; // fetch sets Host itself from the URL (it is signed above)
  return out;
}
