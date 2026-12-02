import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { decodeWebhookSecret, signWebhookPayload, verifyStandardWebhook } from "./standard-webhook";

// Prefix added at runtime so secret scanners don't flag the public test keys below.
const WHSEC = "whsec_";

// Reference vector from the Standard Webhooks specification.
const SPEC_SECRET = `${WHSEC}MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw`;
const SPEC_ID = "msg_p5jXN8AQM9LWM0D4loKWxJek";
const SPEC_TIMESTAMP = "1614265330";
const SPEC_BODY = '{"test": 2432232314}';
const SPEC_SIGNATURE = "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=";

// The same key in the format the Supabase dashboard shows it.
const SUPABASE_SECRET = `v1,${SPEC_SECRET}`;

function headers(signature: string, overrides: Record<string, string | undefined> = {}): Headers {
  const values: Record<string, string | undefined> = {
    "webhook-id": SPEC_ID,
    "webhook-timestamp": SPEC_TIMESTAMP,
    "webhook-signature": signature,
    ...overrides,
  };
  const result = new Headers();
  for (const [name, value] of Object.entries(values)) if (value !== undefined) result.set(name, value);
  return result;
}

function verify(
  signature: string,
  opts: { secret?: string; body?: string; now?: number; overrides?: Record<string, string | undefined> } = {},
) {
  return verifyStandardWebhook({
    secret: "secret" in opts ? opts.secret : SUPABASE_SECRET,
    headers: headers(signature, opts.overrides),
    rawBody: opts.body ?? SPEC_BODY,
    nowSeconds: opts.now ?? Number(SPEC_TIMESTAMP),
  });
}

describe("decodeWebhookSecret", () => {
  it("strips the v1,whsec_ prefix and base64-decodes the rest", () => {
    const expected = Buffer.from("MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw", "base64");
    assert.deepEqual(decodeWebhookSecret(SUPABASE_SECRET), expected);
    assert.deepEqual(decodeWebhookSecret(SPEC_SECRET), expected);
    assert.deepEqual(decodeWebhookSecret(` ${SUPABASE_SECRET}\n`), expected);
  });

  it("returns null when nothing is left to decode", () => {
    assert.equal(decodeWebhookSecret("v1,whsec_"), null);
    assert.equal(decodeWebhookSecret(""), null);
  });
});

describe("signWebhookPayload", () => {
  it("signs `${id}.${timestamp}.${rawBody}` like the specification", () => {
    const key = decodeWebhookSecret(SUPABASE_SECRET)!;
    assert.equal(`v1,${signWebhookPayload(key, SPEC_ID, SPEC_TIMESTAMP, SPEC_BODY)}`, SPEC_SIGNATURE);
  });
});

describe("verifyStandardWebhook", () => {
  it("accepts the specification's reference signature", () => {
    assert.deepEqual(verify(SPEC_SIGNATURE), { ok: true });
  });

  it("accepts a match among several space-separated signatures", () => {
    const other = "v1,Zm9vYmFyYmF6cXV4Zm9vYmFyYmF6cXV4Zm9vYmFyYmE=";
    assert.deepEqual(verify(`${other} ${SPEC_SIGNATURE}`), { ok: true });
    assert.deepEqual(verify(`${SPEC_SIGNATURE} ${other}`), { ok: true });
    assert.deepEqual(verify(`v1a,abc  ${SPEC_SIGNATURE}`), { ok: true });
  });

  it("verifies the raw body byte for byte", () => {
    // Same JSON, different whitespace: a re-serialized body must not pass.
    assert.deepEqual(verify(SPEC_SIGNATURE, { body: '{"test":2432232314}' }), {
      ok: false,
      reason: "invalid_signature",
    });
  });

  it("refuses a signature that is wrong, of another version or signed for another id", () => {
    assert.deepEqual(verify("v1,Zm9vYmFyYmF6cXV4Zm9vYmFyYmF6cXV4Zm9vYmFyYmE="), {
      ok: false,
      reason: "invalid_signature",
    });
    assert.deepEqual(verify(SPEC_SIGNATURE.replace("v1,", "v2,")), { ok: false, reason: "invalid_signature" });
    assert.deepEqual(verify(SPEC_SIGNATURE, { overrides: { "webhook-id": "msg_other" } }), {
      ok: false,
      reason: "invalid_signature",
    });
  });

  it("refuses a request signed with another secret", () => {
    assert.deepEqual(verify(SPEC_SIGNATURE, { secret: `v1,${WHSEC}c2VjcmV0LWtleS1mb3ItdGVzdHM=` }), {
      ok: false,
      reason: "invalid_signature",
    });
  });

  it("refuses every request when the secret is not configured", () => {
    assert.deepEqual(verify(SPEC_SIGNATURE, { secret: undefined }), { ok: false, reason: "missing_secret" });
    assert.deepEqual(verify(SPEC_SIGNATURE, { secret: "" }), { ok: false, reason: "missing_secret" });
  });

  it("refuses a request with a missing header", () => {
    for (const name of ["webhook-id", "webhook-timestamp", "webhook-signature"]) {
      assert.deepEqual(verify(SPEC_SIGNATURE, { overrides: { [name]: undefined } }), {
        ok: false,
        reason: "missing_headers",
      });
    }
  });

  it("refuses a timestamp outside the five-minute window or not a number", () => {
    const signedAt = Number(SPEC_TIMESTAMP);
    assert.deepEqual(verify(SPEC_SIGNATURE, { now: signedAt + 300 }), { ok: true });
    assert.deepEqual(verify(SPEC_SIGNATURE, { now: signedAt - 300 }), { ok: true });
    assert.deepEqual(verify(SPEC_SIGNATURE, { now: signedAt + 301 }), {
      ok: false,
      reason: "timestamp_out_of_range",
    });
    assert.deepEqual(verify(SPEC_SIGNATURE, { now: signedAt - 301 }), {
      ok: false,
      reason: "timestamp_out_of_range",
    });
    assert.deepEqual(verify(SPEC_SIGNATURE, { overrides: { "webhook-timestamp": "16142653.30" } }), {
      ok: false,
      reason: "invalid_timestamp",
    });
  });
});
