import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { type TestContext, describe, it } from "node:test";

import {
  APPLE_REVOKE_URL,
  APPLE_TOKEN_URL,
  type AppleConfig,
  createAppleClientSecret,
  getAppleConfig,
  revokeAppleTokens,
} from "./apple-token-revocation.service";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const PRIVATE_KEY_PEM = privateKey.export({ type: "pkcs8", format: "pem" }).toString();

const config: AppleConfig = {
  teamId: "TEAM123456",
  keyId: "KEY1234567",
  privateKey: PRIVATE_KEY_PEM,
  clientId: "com.chessvolt.app",
};

type AppleCall = { url: string; fields: Record<string, string> };

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

// Apple's two endpoints; anything else fails the test.
function useFakeApple(
  t: TestContext,
  responses: { token?: () => Response | Promise<Response>; revoke?: () => Response | Promise<Response> } = {},
) {
  const calls: AppleCall[] = [];

  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push({ url, fields: Object.fromEntries(new URLSearchParams(String(init.body))) });

    if (url === APPLE_TOKEN_URL) {
      return (responses.token ?? (() => json(200, { access_token: "access-1", refresh_token: "refresh-1" })))();
    }
    if (url === APPLE_REVOKE_URL) return (responses.revoke ?? (() => new Response(null, { status: 200 })))();
    throw new Error(`Unexpected request to ${url}`);
  });

  return calls;
}

function decodeJwt(jwt: string) {
  const [header, payload, signature] = jwt.split(".");
  return {
    header: JSON.parse(Buffer.from(header, "base64url").toString()),
    payload: JSON.parse(Buffer.from(payload, "base64url").toString()),
    signingInput: `${header}.${payload}`,
    signature: Buffer.from(signature, "base64url"),
  };
}

describe("getAppleConfig", () => {
  it("reads the four APPLE_* variables", () => {
    assert.deepEqual(
      getAppleConfig({
        APPLE_TEAM_ID: " TEAM123456 ",
        APPLE_KEY_ID: "KEY1234567",
        APPLE_PRIVATE_KEY: PRIVATE_KEY_PEM,
        APPLE_CLIENT_ID: "com.chessvolt.app",
      }),
      { ...config, privateKey: PRIVATE_KEY_PEM.trim() },
    );
  });

  it("is null when one of them is missing", () => {
    assert.equal(
      getAppleConfig({
        APPLE_TEAM_ID: "TEAM123456",
        APPLE_KEY_ID: "KEY1234567",
        APPLE_CLIENT_ID: "x",
      }),
      null,
    );
  });
});

describe("createAppleClientSecret", () => {
  it("is an ES256 JWT with the claims Apple requires, signed with the .p8 key", () => {
    const jwt = decodeJwt(createAppleClientSecret(config, 1_700_000_000));

    assert.deepEqual(jwt.header, { alg: "ES256", kid: "KEY1234567" });
    assert.deepEqual(jwt.payload, {
      iss: "TEAM123456",
      iat: 1_700_000_000,
      exp: 1_700_000_300,
      aud: "https://appleid.apple.com",
      sub: "com.chessvolt.app",
    });
    assert.equal(jwt.signature.length, 64, "JWT ES256 signatures are r||s, not DER");
    assert.ok(
      verify("sha256", Buffer.from(jwt.signingInput), { key: publicKey, dsaEncoding: "ieee-p1363" }, jwt.signature),
    );
  });

  it('accepts the key as one line with "\\n" escapes, or as bare base64', () => {
    const escaped = PRIVATE_KEY_PEM.replace(/\n/g, "\\n");
    const bare = PRIVATE_KEY_PEM.replace(/-----[A-Z ]+-----/g, "").replace(/\s+/g, "");

    for (const key of [escaped, bare]) {
      const jwt = decodeJwt(createAppleClientSecret({ ...config, privateKey: key }));
      assert.ok(
        verify("sha256", Buffer.from(jwt.signingInput), { key: publicKey, dsaEncoding: "ieee-p1363" }, jwt.signature),
      );
    }
  });

  it("refuses a key that is not P-256", () => {
    const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 })
      .privateKey.export({ type: "pkcs8", format: "pem" })
      .toString();
    assert.throws(() => createAppleClientSecret({ ...config, privateKey: rsa }), /not a P-256 key/);
  });
});

describe("revokeAppleTokens", () => {
  it("exchanges the authorization code, then revokes the refresh token", async (t) => {
    const calls = useFakeApple(t);

    assert.deepEqual(await revokeAppleTokens("auth-code-1", config), { ok: true, revokedTokenType: "refresh_token" });

    assert.deepEqual(
      calls.map((call) => call.url),
      [APPLE_TOKEN_URL, APPLE_REVOKE_URL],
    );
    const [token, revoke] = calls;
    assert.equal(token.fields.client_id, "com.chessvolt.app");
    assert.equal(token.fields.code, "auth-code-1");
    assert.equal(token.fields.grant_type, "authorization_code");
    assert.equal(decodeJwt(token.fields.client_secret).payload.sub, "com.chessvolt.app");
    assert.equal(revoke.fields.client_id, "com.chessvolt.app");
    assert.equal(revoke.fields.client_secret, token.fields.client_secret);
    assert.equal(revoke.fields.token, "refresh-1");
    assert.equal(revoke.fields.token_type_hint, "refresh_token");
  });

  it("revokes the access token when Apple returns no refresh token", async (t) => {
    const calls = useFakeApple(t, { token: () => json(200, { access_token: "access-1" }) });

    assert.deepEqual(await revokeAppleTokens("auth-code-1", config), { ok: true, revokedTokenType: "access_token" });
    assert.equal(calls[1].fields.token, "access-1");
    assert.equal(calls[1].fields.token_type_hint, "access_token");
  });

  it("fails without revoking when the code is rejected", async (t) => {
    const calls = useFakeApple(t, { token: () => json(400, { error: "invalid_grant" }) });

    const result = await revokeAppleTokens("expired-code", config);

    assert.equal(result.ok, false);
    assert.match(!result.ok ? result.reason : "", /token exchange failed: HTTP 400 invalid_grant/);
    assert.equal(calls.length, 1);
  });

  it("fails when Apple returns no token", async (t) => {
    useFakeApple(t, { token: () => json(200, {}) });

    assert.deepEqual(await revokeAppleTokens("auth-code-1", config), {
      ok: false,
      reason: "Apple token exchange returned no token",
    });
  });

  it("fails when the revocation is rejected", async (t) => {
    useFakeApple(t, { revoke: () => json(400, { error: "invalid_client" }) });

    const result = await revokeAppleTokens("auth-code-1", config);
    assert.match(!result.ok ? result.reason : "", /revocation failed: HTTP 400 invalid_client/);
  });

  it("fails instead of throwing when Apple cannot be reached", async (t) => {
    useFakeApple(t, {
      token: () => {
        throw new TypeError("fetch failed");
      },
    });

    const result = await revokeAppleTokens("auth-code-1", config);
    assert.match(!result.ok ? result.reason : "", /fetch failed/);
  });

  it("fails without calling Apple when the server is not configured", async (t) => {
    const calls = useFakeApple(t);

    const result = await revokeAppleTokens("auth-code-1", null);

    assert.match(!result.ok ? result.reason : "", /not configured/);
    assert.equal(calls.length, 0);
  });
});
