import { createHmac, timingSafeEqual } from "node:crypto";

// Supabase auth hooks are signed with the Standard Webhooks scheme (https://www.standardwebhooks.com):
//   signature = base64(HMAC-SHA256(secret, `${webhook-id}.${webhook-timestamp}.${rawBody}`))
// sent as `webhook-signature: v1,<signature>`; there can be several space-separated entries while a secret rotates.

/** Requests older or newer than this are refused, so a captured request cannot be replayed later. */
export const WEBHOOK_TOLERANCE_SECONDS = 5 * 60;

export type WebhookVerificationFailure =
  | "missing_secret"
  | "missing_headers"
  | "invalid_timestamp"
  | "timestamp_out_of_range"
  | "invalid_signature";

export type WebhookVerificationResult = { ok: true } | { ok: false; reason: WebhookVerificationFailure };

/**
 * The Supabase dashboard shows the secret as `v1,whsec_<base64>`. The HMAC key is the decoded base64 part.
 * Returns null when nothing usable remains.
 */
export function decodeWebhookSecret(secret: string): Buffer | null {
  const base64 = secret
    .trim()
    .replace(/^v1,/, "")
    .replace(/^whsec_/, "");
  if (!base64) return null;

  const key = Buffer.from(base64, "base64");
  return key.length > 0 ? key : null;
}

export function signWebhookPayload(key: Buffer, id: string, timestamp: string, rawBody: string): string {
  return createHmac("sha256", key).update(`${id}.${timestamp}.${rawBody}`).digest("base64");
}

function signaturesMatch(expected: string, candidate: string): boolean {
  const a = Buffer.from(expected);
  const b = Buffer.from(candidate);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Verify a Standard Webhooks request. `rawBody` must be the body exactly as received (`await req.text()`):
 * re-serialized JSON would not match the signature.
 */
export function verifyStandardWebhook(opts: {
  secret: string | undefined;
  headers: Headers;
  rawBody: string;
  nowSeconds?: number;
}): WebhookVerificationResult {
  const key = opts.secret ? decodeWebhookSecret(opts.secret) : null;
  if (!key) return { ok: false, reason: "missing_secret" };

  const id = opts.headers.get("webhook-id");
  const timestamp = opts.headers.get("webhook-timestamp");
  const signatureHeader = opts.headers.get("webhook-signature");
  if (!id || !timestamp || !signatureHeader) return { ok: false, reason: "missing_headers" };

  if (!/^\d+$/.test(timestamp)) return { ok: false, reason: "invalid_timestamp" };
  const now = opts.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(timestamp)) > WEBHOOK_TOLERANCE_SECONDS) {
    return { ok: false, reason: "timestamp_out_of_range" };
  }

  const expected = signWebhookPayload(key, id, timestamp, opts.rawBody);
  const matched = signatureHeader
    .split(" ")
    .filter(Boolean)
    .some((entry) => {
      const [version, signature] = entry.split(",", 2);
      return version === "v1" && signature !== undefined && signaturesMatch(expected, signature);
    });

  return matched ? { ok: true } : { ok: false, reason: "invalid_signature" };
}
