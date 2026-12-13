import { describe, expect, it } from "vitest";
import { normalizeHandle, parseInbound } from "../../src/linq/events";

// Synthetic payloads shaped like the documented 2026-02-03 message.received event. Not captured traffic.
const LINE = "+14152946420";
const SENDER = "+447700900123"; // Ofcom drama range: never a real subscriber
const ev = (over: Record<string, unknown> = {}, data: Record<string, unknown> = {}) => ({
  event_type: "message.received",
  webhook_version: "2026-02-03",
  event_id: "evt_1",
  data: {
    direction: "inbound",
    chat: { id: "chat_1", is_group: false, owner_handle: { handle: LINE } },
    sender_handle: { handle: SENDER, is_me: false },
    parts: [{ type: "text", value: "START" }],
    ...data,
  },
  ...over,
});

describe("parseInbound", () => {
  it("accepts a direct text message and normalises the sender", () => {
    const r = parseInbound(ev(), LINE);
    expect(r).toMatchObject({ ok: true, message: { eventId: "evt_1", linqChatId: "chat_1", sender: SENDER, text: "START", media: null } });
  });

  it("accepts a media message", () => {
    const r = parseInbound(ev({}, { parts: [{ type: "media", id: "att_1", url: "https://cdn.linqapp.com/x", mime_type: "IMAGE/JPEG", size_bytes: 1234 }] }), LINE);
    expect(r).toMatchObject({ ok: true, message: { text: null, media: { id: "att_1", mimeType: "image/jpeg", sizeBytes: 1234 } } });
  });

  it.each([
    ["wrong event type", ev({ event_type: "message.sent" }), "event_type"],
    ["wrong webhook version", ev({ webhook_version: "2025-01-01" }), "webhook_version"],
    ["outbound", ev({}, { direction: "outbound" }), "direction"],
    ["group chat", ev({}, { chat: { id: "c", is_group: true, owner_handle: { handle: LINE } } }), "group_or_unknown"],
    ["missing is_group", ev({}, { chat: { id: "c", owner_handle: { handle: LINE } } }), "group_or_unknown"],
    ["own message", ev({}, { sender_handle: { handle: SENDER, is_me: true } }), "own_message"],
    ["another line", ev({}, { chat: { id: "c", is_group: false, owner_handle: { handle: "+14155550100" } } }), "other_line"],
    ["no content", ev({}, { parts: [{ type: "text", value: "" }] }), "no_content"],
    ["empty parts", ev({}, { parts: [] }), "parts"],
    ["missing event id", ev({ event_id: undefined }), "shape"],
  ])("ignores %s", (_n, payload, reason) => {
    expect(parseInbound(payload, LINE)).toEqual({ ok: false, ignore: reason });
  });

  it("ignores non-objects", () => {
    for (const v of [null, "x", 5, [], undefined]) expect(parseInbound(v, LINE).ok).toBe(false);
  });

  it("caps text length", () => {
    const r = parseInbound(ev({}, { parts: [{ type: "text", value: "a".repeat(5000) }] }), LINE);
    expect(r.ok && r.message.text?.length).toBe(2000);
  });

  it("keeps only the first media part and ignores media without a url", () => {
    const r = parseInbound(
      ev({}, { parts: [{ type: "media", id: "a", mime_type: "image/png" }, { type: "media", id: "b", url: "https://cdn.linqapp.com/b", mime_type: "image/png" }, { type: "media", id: "c", url: "https://cdn.linqapp.com/c", mime_type: "image/png" }] }),
      LINE,
    );
    expect(r.ok && r.message.media?.id).toBe("b");
  });
});

describe("normalizeHandle", () => {
  it("strips formatting from phone numbers and lowercases emails", () => {
    expect(normalizeHandle(" +44 (7700) 900-123 ")).toBe("+447700900123");
    expect(normalizeHandle("Parent@Example.COM")).toBe("parent@example.com");
  });
});
