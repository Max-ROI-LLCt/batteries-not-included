// Validates and normalizes a Shelled-built board page before it becomes src/board/ui.ts. This does NOT generate a UI: it only
// refuses pages that would break the board's privacy rules and rewrites a valid one into the two files the Worker serves
// (/board HTML and /board.js), because the board CSP allows only same-origin script, inline style, same-origin connect and data: images.
export interface ImportInput { html: string; readLocal: (relPath: string) => string | null }
export interface ImportOk { ok: true; html: string; js: string; notes: string[] }
export interface ImportFail { ok: false; problems: string[] }
export const LIMITS = { html: 200_000, js: 300_000, css: 100_000 } as const;

const EXTERNAL = /^\s*(?:[a-z][a-z0-9+.-]*:)?\/\//i;
const SCHEMES = /^\s*(?:https?|ftp|ws|wss|blob|javascript|file):/i;
const BANNED_JS: Array<[RegExp, string]> = [
  [/\beval\s*\(/, "eval()"], [/\bnew\s+Function\b|\bFunction\s*\(/, "Function constructor"], [/document\s*\.\s*write/, "document.write"],
  [/\bimportScripts\b/, "importScripts"], [/\bimport\s*\(/, "dynamic import()"], [/\bWebSocket\b/, "WebSocket"], [/\bEventSource\b/, "EventSource"],
  [/\bsendBeacon\b/, "navigator.sendBeacon"], [/\blocalStorage\b|\bsessionStorage\b|\bindexedDB\b/, "browser storage (board data stays on the server)"],
  [/\bXMLHttpRequest\b/, "XMLHttpRequest (use fetch against /api/board)"], [/document\s*\.\s*cookie/, "document.cookie (the session cookie is HttpOnly)"],
  [/\bgtag\b|\bga\s*\(|\bdataLayer\b|\bfbq\b|\bmixpanel\b|\bposthog\b|\bplausible\b/i, "analytics"],
];

export function importBoard(input: ImportInput): ImportOk | ImportFail {
  const problems: string[] = [];
  const notes: string[] = [];
  let html = input.html;
  if (html.length > LIMITS.html) return { ok: false, problems: [`HTML is ${html.length} bytes (limit ${LIMITS.html})`] };

  const local = (ref: string, what: string): string | null => {
    if (EXTERNAL.test(ref) || SCHEMES.test(ref)) { problems.push(`${what} points outside the app: ${ref.slice(0, 80)}`); return null; }
    if (ref.startsWith("/") || ref.split("/").includes("..") || ref.includes("\\")) { problems.push(`${what} must be a relative path inside the bundle: ${ref.slice(0, 80)}`); return null; }
    const body = input.readLocal(ref);
    if (body === null) { problems.push(`${what} not found in the bundle: ${ref.slice(0, 80)}`); return null; }
    return body;
  };

  if (/<(iframe|object|embed|base|frame|frameset|applet)\b/i.test(html)) problems.push("iframe/object/embed/base elements are not allowed");
  if (/<meta[^>]+http-equiv\s*=\s*["']?refresh/i.test(html)) problems.push("meta refresh is not allowed");
  if (/<form\b[^>]*\baction\s*=/i.test(html)) problems.push("form action is not allowed (the board CSP has form-action 'none'; use fetch)");
  if (/\son[a-z]+\s*=\s*["']/i.test(html)) problems.push("inline event handler attributes (onclick=…) are blocked by the board CSP; attach handlers in script");

  // scripts -> one /board.js, in document order
  const js: string[] = [];
  html = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, (_m, attrs: string, body: string) => {
    const type = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1]?.toLowerCase();
    if (type && type !== "text/javascript" && type !== "application/javascript") { problems.push(`script type "${type}" is not supported (plain classic scripts only)`); return ""; }
    const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1];
    if (src) { const b = local(src, "script src"); if (b !== null) js.push(b); }
    else if (body.trim()) js.push(body);
    return "";
  });
  const bundle = js.join("\n;\n");
  if (bundle.length > LIMITS.js) problems.push(`script is ${bundle.length} bytes (limit ${LIMITS.js})`);
  for (const [re, label] of BANNED_JS) if (re.test(bundle)) problems.push(`script uses ${label}`);
  const urls = bundle.match(/["'`](?:https?:)?\/\/[^"'`\s]{2,}/g) ?? [];
  for (const u of urls) problems.push(`script contains an external URL: ${u.slice(0, 80)}`);
  const fetches = [...bundle.matchAll(/\bfetch\s*\(\s*([^,)]*)/g)].map((m) => (m[1] ?? "").trim());
  if (!/\/api\/board\b/.test(bundle)) problems.push("script never references /api/board, so it is not reading the real board state");
  for (const f of fetches) {
    if (/^["'`]\/api\/board(?:\/action|\/signout)?["'`]?/.test(f)) continue;
    notes.push(`fetch target could not be verified statically: ${f.slice(0, 60)} (must resolve to /api/board, /api/board/action or /api/board/signout)`);
  }
  if (bundle.length === 0) problems.push("page has no script, so it cannot read or save board state");

  // stylesheets -> inline <style>
  html = html.replace(/<link\b([^>]*)>/gi, (m, attrs: string) => {
    const rel = /\brel\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1]?.toLowerCase();
    const href = /\bhref\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1] ?? "";
    if (rel === "stylesheet") { const b = local(href, "stylesheet"); if (b === null) return ""; if (b.length > LIMITS.css) problems.push(`stylesheet ${href} is ${b.length} bytes`); return `<style>${b}</style>`; }
    if (/^data:image\//i.test(href) && (rel === "icon" || rel === "apple-touch-icon")) return m;
    problems.push(`<link rel=${rel ?? "?"}> to ${href.slice(0, 60)} is not allowed (preload/preconnect/fonts leave the origin)`);
    return "";
  });

  const css = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)].map((m) => m[1] ?? "").join("\n");
  if (/@import\b/i.test(css)) problems.push("CSS @import is not allowed");
  for (const m of css.matchAll(/url\(\s*["']?([^)"']*)/gi)) if (!/^data:/i.test(m[1] ?? "")) problems.push(`CSS url() must be a data: URI: ${(m[1] ?? "").slice(0, 60)}`);

  // remaining resource attributes
  for (const m of html.matchAll(/<(\w+)\b[^>]*?\s(src|srcset|href|poster|data|action|formaction)\s*=\s*["']([^"']*)["']/gi)) {
    const [, tag, attr, val] = m;
    if (/^data:image\//i.test(val ?? "") && tag!.toLowerCase() === "img") continue;
    if (attr!.toLowerCase() === "href" && (val ?? "").startsWith("#")) continue;
    problems.push(`<${tag} ${attr}="${(val ?? "").slice(0, 60)}"> must not load or link anything (images only as data: URIs); links to a gift's source page are added in script from the API`);
  }
  if (!/<meta[^>]+name\s*=\s*["']viewport["']/i.test(html)) notes.push("no viewport meta: the page may not be mobile-first");
  if (/<img\b[^>]*>/i.test(html) && /<img\b(?![^>]*\balt\s*=)[^>]*>/i.test(html)) notes.push("an <img> has no alt text");

  if (problems.length > 0) return { ok: false, problems: [...new Set(problems)] };
  html = /<\/body\s*>/i.test(html) ? html.replace(/<\/body\s*>/i, `<script src="/board.js" defer></script></body>`) : `${html}<script src="/board.js" defer></script>`;
  return { ok: true, html, js: bundle, notes };
}

export function renderUiModule(html: string, js: string, meta: { source: string; builtAt: string }): string {
  return `// GENERATED by scripts/board-import.mjs from a Shelled-built page. Source: ${meta.source.replace(/[^\w ./:@-]/g, "")}. Imported ${meta.builtAt}.\n// Validated against the board privacy rules (no external requests, no storage, no analytics). Do not hand-edit; re-import instead.\nexport const BOARD_HTML: string | null = ${JSON.stringify(html)};\nexport const BOARD_JS: string | null = ${JSON.stringify(js)};\n`;
}
