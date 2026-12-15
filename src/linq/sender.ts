import LinqAPIV3, { APIError } from "@linqapp/sdk";

export type SendOutcome =
  | { ok: true; messageId?: string }
  /** optout = Linq error 2024 (recipient said STOP): honour it, never retry. */
  | { ok: false; kind: "optout" | "permanent" | "retryable"; status: number | null; code: number | null };

export interface Sender {
  send(chatId: string, text: string, idempotencyKey: string, overrideOptout: boolean): Promise<SendOutcome>;
  typing(chatId: string): Promise<void>;
  deleteAttachment(attachmentId: string): Promise<void>;
  /** iMessage "Name and Photo Sharing": pushes the line's configured contact card into the chat. Best effort, never throws. */
  shareContactCard(chatId: string): Promise<"shared" | "no_card" | "failed">;
}

export function classifyError(e: unknown): Extract<SendOutcome, { ok: false }> {
  if (e instanceof APIError) {
    const status = typeof e.status === "number" ? e.status : null;
    const code = typeof e.code === "number" ? e.code : null;
    if (status === 403 && code === 2024) return { ok: false, kind: "optout", status, code };
    // No status = connection error/timeout: the send may or may not have happened; the stable
    // idempotency key makes a retry safe.
    if (status === null || status === 408 || status === 409 || status === 429 || status >= 500) {
      return { ok: false, kind: "retryable", status, code };
    }
    return { ok: false, kind: "permanent", status, code };
  }
  return { ok: false, kind: "retryable", status: null, code: null };
}

export interface LinqClientConfig {
  apiKey: string;
  /** Local tests only (LOCAL_TEST_MODE=1). Production always uses the SDK default. */
  baseURL?: string;
}

export function createSender(cfg: LinqClientConfig): Sender {
  const client = new LinqAPIV3({
    apiKey: cfg.apiKey,
    webhookSecret: null,
    maxRetries: 0, // we own retries (bounded, with stable idempotency keys)
    timeout: 8000,
    ...(cfg.baseURL ? { baseURL: cfg.baseURL } : {}),
  });
  return {
    async send(chatId, text, idempotencyKey, overrideOptout) {
      try {
        const sent = await client.chats.messages.send(chatId, {
          message: { parts: [{ type: "text", value: text }], idempotency_key: idempotencyKey },
          ...(overrideOptout ? { override_optout: true } : {}),
        });
        return { ok: true, ...(sent?.chat_id === chatId && sent.message?.id ? {messageId:sent.message.id} : {}) };
      } catch (e) {
        return classifyError(e);
      }
    },
    async typing(chatId) {
      try { await client.chats.typing.start(chatId, { timeout: 2000 }); } catch { /* best effort */ }
    },
    async shareContactCard(chatId) {
      try { await client.chats.shareContactCard(chatId, { timeout: 4000 }); return "shared"; }
      catch (e) { return e instanceof APIError && e.code === 2012 ? "no_card" : "failed"; }
    },
    async deleteAttachment(attachmentId) {
      try { await client.attachments.delete(attachmentId, { timeout: 4000 }); } catch { /* best effort */ }
    },
  };
}

export function createLinqClient(cfg: LinqClientConfig): LinqAPIV3 {
  return new LinqAPIV3({ apiKey: cfg.apiKey, webhookSecret: null, maxRetries: 0, timeout: 10000, ...(cfg.baseURL ? { baseURL: cfg.baseURL } : {}) });
}
