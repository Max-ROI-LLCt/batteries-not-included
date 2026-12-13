import { Webhook } from "standardwebhooks";

/**
 * Verify a Linq webhook (Standard Webhooks) over the EXACT raw body. Fails closed: returns false on any
 * problem, including a missing/malformed secret, bad signature, or a timestamp outside the library's
 * tolerance window (5 minutes). Headers must be passed as a plain object: the library reads them by
 * property access and silently rejects a `Headers` instance.
 */
export function verifyWebhook(rawBody: string, headers: Headers, secret: string | undefined): boolean {
  if (!secret || !secret.startsWith("whsec_")) return false;
  try {
    new Webhook(secret).verify(rawBody, Object.fromEntries(headers));
    return true;
  } catch {
    return false;
  }
}
