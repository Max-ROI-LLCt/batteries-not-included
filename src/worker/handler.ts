import { catalogLinks, machineBase } from "./public-navigation";
import { evidenceExample, publicDocuments, machineDocument, serviceInventory, serviceLinks } from "./machine-entry";
// Request handling, kept free of `cloudflare:workers` imports so it can be unit-tested in Node
// with a fake storage binding and exercised for real under `wrangler dev` (scripts/smoke-local.mjs).
import pkg from "../../package.json";
import { BOARD_ORIGIN, PUBLIC_ORIGIN } from "../site";
import { START_QR, QR_LINE } from "./start-qr";
import { renderLanding, renderMachinePage, renderLlmsTxt, renderPrivacy, validPublicNumber } from "./landing";
import { demoAssets, demoScriptHashes } from "./household-demo-assets";
import { APP_JS } from "./assets";
import { checkIsPublic } from "../luxor/access";
import type { PublicTurn } from "./mirror";

export const SERVICE = "batteries-not-included";
export const VERSION: string = pkg.version;

export interface StorageProbe {
  health(): Promise<{ schemaVersion: number }>;
  recentTurns?(n?: number): Promise<PublicTurn[]>;
  publicStats?(): Promise<{ replies: number; medianReplyMs: number | null; p95ReplyMs: number | null }>;
}

/** The slice of the Worker environment this handler needs. */
export interface AppEnv {
  MACHINE_DOCUMENTS?: Fetcher;
  BRAND_ASSETS?: Fetcher;
  AGGREGATE: { getByName(name: string): StorageProbe };
  /** Public config (not a secret). Absent until a real line is assigned. */
  LINQ_PHONE_NUMBER?: string;
  /** "1" once texting is genuinely open. Until then the number/START button stay hidden. */
  PUBLIC_LAUNCH?: string;
  TELEMETRY_ENABLED?: string;
  CHECK_MODE?: string;
  BOARD_ENABLED?: string;
  CHECK_EXECUTOR_URL?: string;
  CHECK_EXEC_SECRET?: string;
  CHECK_AWS_KEY_ID?: string;
  CHECK_AWS_SECRET?: string;
  LUXOR_API_KEY?: string;
}

/** The number is shown publicly ONLY after an explicit launch flag, never merely because it exists. */
export function publicNumber(env: Pick<AppEnv, "LINQ_PHONE_NUMBER" | "PUBLIC_LAUNCH">): string | null {
  return env.PUBLIC_LAUNCH === "1" ? validPublicNumber(env.LINQ_PHONE_NUMBER) : null;
}

/** Name of the single aggregate storage object. */
export const AGGREGATE_NAME = "aggregate";
const HEALTH_TIMEOUT_MS = 2000;

const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), interest-cohort=()",
  "strict-transport-security": "max-age=31536000",
};

/**
 * The Kingan Logic zone injects a first-party WebMCP bridge at /.webmcp/bridge.js. We allow exactly that
 * path (as tooloffer does) so the injected CSP stays well-formed; every other script, including the
 * zone's optional analytics beacon, remains blocked.
 */
import { contactCardPng } from "./brand";
import { MS_ORIGIN, MS_SCRIPT_URL } from "./landing";
const publicFrameAncestors = `frame-ancestors 'self' ${MS_ORIGIN}`;
function htmlCsp(origin: string, eventPreview = false): string {
  return [
    "default-src 'none'",
    `script-src 'self' ${origin}/.webmcp/bridge.js ${MS_SCRIPT_URL}`,
    `connect-src 'self' ${MS_ORIGIN}`, // the competition's visit counter posts a beacon here (see /privacy)
    "style-src 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "base-uri 'none'",
    "form-action 'none'",
    eventPreview ? publicFrameAncestors : "frame-ancestors 'none'",
  ].join("; ");
}

function text(body: string, contentType: string, cache: string): Response {
  return new Response(body, {
    status: 200,
    headers: {
      "content-type": contentType,
      "cache-control": cache,
      "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
      ...SECURITY_HEADERS,
    },
  });
}

function json(body: unknown, status: number, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
      ...SECURITY_HEADERS,
      ...extra,
    },
  });
}

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** True only if the storage object answers a real read. Never throws; never logs error text. */
export async function storageOk(env: AppEnv): Promise<boolean> {
  try {
    const r = await withTimeout(env.AGGREGATE.getByName(AGGREGATE_NAME).health(), HEALTH_TIMEOUT_MS);
    if (!Number.isInteger(r.schemaVersion) || r.schemaVersion < 1) throw new Error("bad schema");
    return true;
  } catch {
    // Deliberately no error text in the log line: it may contain internals.
    console.error("health: storage check failed");
    return false;
  }
}

/** The public feed and aggregate stats. null if storage can't answer (the page then renders without it). */
export async function publicFeed(env: AppEnv): Promise<{ turns: PublicTurn[]; stats: { replies: number; medianReplyMs: number | null; p95ReplyMs: number | null } } | null> {
  try {
    const agg = env.AGGREGATE.getByName(AGGREGATE_NAME);
    if (!agg.recentTurns || !agg.publicStats) return null;
    const [turns, stats] = await withTimeout(Promise.all([agg.recentTurns(5), agg.publicStats()]), HEALTH_TIMEOUT_MS);
    return { turns, stats };
  } catch {
    console.error("feed: storage read failed");
    return null;
  }
}

/** 200 only if the Worker is up AND the storage object answers a real read; otherwise 503. No details leak. */
export async function health(env: AppEnv): Promise<Response> {
  if (await storageOk(env)) {
    return json({ ok: true, service: SERVICE, version: VERSION, storage: "ok" }, 200);
  }
  return json({ ok: false, service: SERVICE, version: VERSION, storage: "unavailable" }, 503, {
    "retry-after": "30",
  });
}

export async function handleRequest(request: Request, env: AppEnv): Promise<Response> {
  const url = new URL(request.url);
  const method = request.method;

  if (method !== "GET" && method !== "HEAD") {
    return json({ error: "method_not_allowed" }, 405, { allow: "GET, HEAD" });
  }
  // Keep the public site's scripts off the host that holds the private board cookie.
  if (url.origin === BOARD_ORIGIN && (url.pathname === "/" || url.pathname === "/privacy" || url.pathname === "/try" || url.pathname.startsWith("/try/"))) {
    return new Response(null, { status: 303, headers: {
      location: PUBLIC_ORIGIN + url.pathname + "#", "cache-control": "no-store", "referrer-policy": "no-referrer",
    } });
  }

  let res: Response;
  if (url.pathname === "/") {
    const feed = await publicFeed(env);
    const html = renderLanding({
      phone: publicNumber(env),
      version: VERSION,
      storageOk: await storageOk(env),
      turns: feed?.turns ?? [],
      stats: feed?.stats ?? null,
      checkPublic: checkIsPublic(env as unknown as Record<string, string | undefined>),
      boardPublic: env.BOARD_ENABLED === "1",
    });
    res = new Response(html, {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "public, max-age=30",
        link: catalogLinks,
        "content-security-policy": htmlCsp(url.origin, true),
        ...SECURITY_HEADERS,
      },
    });
    res.headers.delete("x-frame-options");
  } else if (url.pathname === "/.well-known/api-catalog") {
    res = text(JSON.stringify(serviceLinks), "application/linkset+json; charset=utf-8", "public, max-age=60");
  } else if (Object.hasOwn(publicDocuments, url.pathname) || url.pathname === "/version") {
    try {
      const origin = await machineDocument(publicDocuments[url.pathname] ?? "/version", env.MACHINE_DOCUMENTS);
      if (!origin.ok || !origin.headers.get("content-type")?.includes("application/json")) throw Error();
      const data = await origin.json<Record<string, unknown>>();
      res = json(url.pathname === "/version" ? { consumerVersion: VERSION, machine: data } : data, 200);
    } catch { res = json({ error: "machine_discovery_unavailable" }, 503); }
  } else if (["/capabilities/machines", "/capabilities/machines.json", "/capabilities/machines.txt", "/capabilities"].includes(url.pathname)) {
    const inventory = await serviceInventory(env.MACHINE_DOCUMENTS).catch(() => null);
    if (url.pathname === "/capabilities/machines") {
      res = text(renderMachinePage(inventory, evidenceExample), "text/html; charset=utf-8", "no-store");
      res.headers.set("content-security-policy", htmlCsp(url.origin));
      res.headers.set("link", catalogLinks);
    } else if (!inventory) res = json({ error: "machine_discovery_unavailable" }, 503);
    else if (url.pathname.endsWith(".txt")) res = text([inventory.scope, ...inventory.services.map(s => s.id + " " + s.url + ("amountAtomic" in s ? " "+s.price+" USDC "+(s.checkoutEnabled ? "open" : "closed") : " free")), "Coverage: " + JSON.stringify(inventory.coverage), "MCP: " + inventory.mcp.url + " (" + inventory.mcp.tools.join(", ") + ")", "Agent: " + inventory.fetch.address, "Current terms: " + inventory.terms, "Current availability: " + machineBase + "/pricing", "Instructions: " + inventory.documentation].join("\n"), "text/plain; charset=utf-8", "no-store");
    else res = json(inventory, 200);
  } else if (url.pathname === "/try") {
    res = new Response(null, { status: 308, headers: { location: "/try/", ...SECURITY_HEADERS } });
  } else if (url.pathname.startsWith("/try/")) {
    const name = url.pathname.slice(5) || "index.html";
    if (!Object.hasOwn(demoAssets, name)) return json({ error: "not_found" }, 404);
    const type = name === "index.html" ? "text/html" : name === "demo.css" ? "text/css" : "text/javascript";
    res = text(demoAssets[name]!, type + "; charset=utf-8", "public, max-age=0, must-revalidate");
    const document = name === "index.html";
    const ancestors = document ? publicFrameAncestors : "frame-ancestors 'none'";
    res.headers.set("content-security-policy", "default-src 'none'; script-src " + demoScriptHashes +
      "; style-src 'self'; base-uri 'none'; form-action 'none'; " + ancestors + "; connect-src 'none'");
    if (document) res.headers.delete("x-frame-options");
  } else if (url.pathname === "/privacy") {
    res = new Response(renderPrivacy({ telemetryOn: env.TELEMETRY_ENABLED === "1", version: VERSION, checkOn: checkIsPublic(env as unknown as Record<string, string | undefined>), boardOn: env.BOARD_ENABLED === "1" }), {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'", ...SECURITY_HEADERS },
    });
  } else if (url.pathname === "/season.js" || /^\/brand\/bni-(?:(?:icon|favicon)\.png|(?:december|everyday|avatar|banner)\.webp)$/.test(url.pathname)) {
    if (!env.BRAND_ASSETS) return json({error:"artwork_unavailable"},503);
    const asset=await env.BRAND_ASSETS.fetch(new Request(url.origin+url.pathname,{method}));
    const headers=new Headers(asset.headers);
    headers.set("cache-control","public, max-age=0, must-revalidate");
    headers.set("x-content-type-options","nosniff");
    res=new Response(asset.body,{status:asset.status,headers});
  } else if (url.pathname === "/brand/contact-card.png") {
    res = contactCardPng();
  } else if (url.pathname === "/start-qr.svg" && publicNumber(env) === QR_LINE) {
    res = text(START_QR, "image/svg+xml; charset=utf-8", "no-store");
  } else if (url.pathname === "/app.js") {
    res = text(APP_JS, "text/javascript; charset=utf-8", "public, max-age=300");
  } else if (url.pathname === "/api/turns") {
    const feed = await publicFeed(env);
    res = feed
      ? new Response(JSON.stringify({
          turns: feed.turns,
          limit: 5,
          live: feed.turns.length > 0,
          stats: { replies: feed.stats.replies, median_reply_ms: feed.stats.medianReplyMs, p95_reply_ms: feed.stats.p95ReplyMs },
          note: feed.turns.length ? "Genuine, generic activity lines. Never message text, gift names, photos or numbers." : "No live conversations yet. This only ever shows real activity.",
          privacy: "/privacy",
        }), { status: 200, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=5", "content-security-policy": "default-src 'none'; frame-ancestors 'none'", ...SECURITY_HEADERS } })
      : json({ error: "unavailable" }, 503, { "retry-after": "10" });
  } else if (url.pathname === "/llms-full.txt") {
    try {
      const full = await machineDocument("/llms.txt", env.MACHINE_DOCUMENTS);
      if (!full.ok || !full.headers.get("content-type")?.startsWith("text/plain")) throw Error();
      res = text(await full.text(), "text/plain; charset=utf-8", "no-cache");
    } catch { res = json({ error: "machine_discovery_unavailable" }, 503); }
  } else if (url.pathname === "/llms.txt") {
    res = text(
      renderLlmsTxt({ phone: publicNumber(env), version: VERSION }),
      "text/plain; charset=utf-8",
      "public, max-age=300",
    );
  } else if (url.pathname === "/robots.txt") {
    res = text("User-agent: *\nAllow: /\n", "text/plain; charset=utf-8", "public, max-age=3600");
  } else if (url.pathname === "/api/health" || url.pathname === "/health") {
    res = await health(env);
  } else {
    res = json({ error: "not_found" }, 404);
  }
  // HEAD gets the same status and headers with no body.
  return method === "HEAD" ? new Response(null, { status: res.status, headers: res.headers }) : res;
}
