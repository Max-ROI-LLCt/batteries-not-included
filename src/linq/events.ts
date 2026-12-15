// Strict allowlist parsing of a Linq `message.received` webhook (version 2026-02-03).
// Anything unexpected is ignored (HTTP 200, no work) rather than guessed at.

export interface InboundMedia { id: string; url: string; mimeType: string; sizeBytes: number | null }

export interface InboundMessage {
  eventId: string;
  replyTo?: string;
  linqChatId: string;
  /** Normalised sender handle. Used only to derive the chat identity; never stored or logged. */
  sender: string;
  text: string | null;
  media: InboundMedia | null;
  /** Set by the webhook when the sender is the owner's own number. Never derived from message content. */
  fromOwner?: boolean;
}

export type ParseOutcome = { ok: true; message: InboundMessage } | { ok: false; ignore: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max = 500): string | null => (typeof v === "string" && v.length > 0 && v.length <= max ? v : null);

export function normalizeHandle(h: string): string {
  const t = h.trim();
  return t.includes("@") ? t.toLowerCase() : t.replace(/[^\d+]/g, "");
}

export const MAX_TEXT = 2000;

export function parseInbound(json: unknown, ourLine: string): ParseOutcome {
  if (!isObj(json)) return { ok: false, ignore: "not_object" };
  if (json["event_type"] !== "message.received") return { ok: false, ignore: "event_type" };
  if (json["webhook_version"] !== "2026-02-03") return { ok: false, ignore: "webhook_version" };
  const eventId = str(json["event_id"], 200);
  const data = json["data"];
  if (!eventId || !isObj(data)) return { ok: false, ignore: "shape" };

  if (data["direction"] !== "inbound") return { ok: false, ignore: "direction" };
  const chat = data["chat"];
  const sender = data["sender_handle"];
  if (!isObj(chat) || !isObj(sender)) return { ok: false, ignore: "shape" };
  if (chat["is_group"] !== false) return { ok: false, ignore: "group_or_unknown" };
  if (sender["is_me"] !== false) return { ok: false, ignore: "own_message" };

  const owner = chat["owner_handle"];
  const line = isObj(owner) ? str(owner["handle"], 100) : null;
  if (!line || normalizeHandle(line) !== normalizeHandle(ourLine)) return { ok: false, ignore: "other_line" };

  const chatId = str(chat["id"], 200);
  const handle = str(sender["handle"], 200);
  if (!chatId || !handle) return { ok: false, ignore: "shape" };

  const parts = data["parts"];
  if (!Array.isArray(parts) || parts.length === 0 || parts.length > 20) return { ok: false, ignore: "parts" };

  const texts: string[] = [];
  let media: InboundMedia | null = null;
  for (const p of parts) {
    if (!isObj(p)) continue;
    if (p["type"] === "text") {
      const t = typeof p["value"] === "string" ? p["value"] : "";
      if (t) texts.push(t.slice(0, MAX_TEXT));
    } else if (p["type"] === "media" && media === null) {
      const url = str(p["url"], 2000);
      const id = str(p["id"], 200);
      const mime = str(p["mime_type"], 100);
      if (url && id && mime) {
        media = { id, url, mimeType: mime.toLowerCase(), sizeBytes: typeof p["size_bytes"] === "number" ? (p["size_bytes"] as number) : null };
      }
    }
  }
  const text = texts.length ? texts.join("\n").slice(0, MAX_TEXT) : null;
  if (!text && !media) return { ok: false, ignore: "no_content" };
  const ref = data["reply_to"];
  const replyTo = isObj(ref) && (ref["part_index"] === 0 || ref["part_index"] === undefined) && str(ref["message_id"],200);
  if (media && ref && data["reconciled_at"]) return {ok:false,ignore:"historical_photo_reply"};
  return {ok:true,message:{eventId,linqChatId:chatId,sender:normalizeHandle(handle),text,media,
    ...(ref && media ? { replyTo: replyTo || "unknown-thread" } : {})}};

}
