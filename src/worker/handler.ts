// Request handling, kept free of `cloudflare:workers` imports so it can be unit-tested in Node
// with a fake storage binding and exercised for real under `wrangler dev` (scripts/smoke-local.mjs).
import pkg from "../../package.json";
import { renderLanding, renderLlmsTxt, validPublicNumber } from "./landing";

export const SERVICE = "batteries-not-included";
export const VERSION: string = pkg.version;

export interface StorageProbe {
  health(): Promise<{ schemaVersion: number }>;
}

/** The slice of the Worker environment this handler needs. */
export interface AppEnv {
  AGGREGATE: { getByName(name: string): StorageProbe };
  /** Public config (not a secret). Absent until a real line is assigned. */
  LINQ_PHONE_NUMBER?: string;
  /** "1" once texting is genuinely open. Until then the number/START button stay hidden. */
  PUBLIC_LAUNCH?: string;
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
function htmlCsp(origin: string): string {
  return [
    "default-src 'none'",
    `script-src ${origin}/.webmcp/bridge.js`,
    "connect-src 'self'",
    "style-src 'unsafe-inline'",
    "img-src data:",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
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

  let res: Response;
  if (url.pathname === "/") {
    const html = renderLanding({
      phone: publicNumber(env),
      version: VERSION,
      storageOk: await storageOk(env),
    });
    res = new Response(html, {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "public, max-age=30",
        "content-security-policy": htmlCsp(url.origin),
        ...SECURITY_HEADERS,
      },
    });
  } else if (url.pathname === "/llms.txt") {
    res = text(
      renderLlmsTxt({ phone: publicNumber(env), version: VERSION }),
      "text/plain; charset=utf-8",
      "public, max-age=300",
    );
  } else if (url.pathname === "/robots.txt") {
    res = text("User-agent: *\nAllow: /\n", "text/plain; charset=utf-8", "public, max-age=3600");
  } else if (url.pathname === "/api/health") {
    res = await health(env);
  } else {
    res = json({ error: "not_found" }, 404);
  }
  // HEAD gets the same status and headers with no body.
  return method === "HEAD" ? new Response(null, { status: res.status, headers: res.headers }) : res;
}
