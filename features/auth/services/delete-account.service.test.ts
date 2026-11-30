import { type User, createClient } from "@supabase/supabase-js";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { type TestContext, after, before, describe, it } from "node:test";

import { APPLE_REVOKE_URL, APPLE_TOKEN_URL } from "./apple-token-revocation.service";
import { deleteAccount, hasAppleIdentity } from "./delete-account.service";

const SUPABASE_URL = "http://supabase.test";
const USER_ID = "8c0f3a8e-2d4b-4f6a-9b1e-7a5c3d2e1f00";

const ENV = {
  NEXT_PUBLIC_SUPABASE_URL: SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
  APPLE_TEAM_ID: "TEAM123456",
  APPLE_KEY_ID: "KEY1234567",
  APPLE_PRIVATE_KEY: generateKeyPairSync("ec", { namedCurve: "P-256" })
    .privateKey.export({ type: "pkcs8", format: "pem" })
    .toString(),
  APPLE_CLIENT_ID: "com.chessvolt.app",
};

function setEnv(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function user(providers: string[]): User {
  return {
    id: USER_ID,
    aud: "authenticated",
    created_at: new Date().toISOString(),
    app_metadata: { provider: providers[0], providers },
    user_metadata: {},
    identities: providers.map((provider) => ({
      id: `${provider}-sub`,
      identity_id: `${provider}-identity`,
      user_id: USER_ID,
      provider,
      identity_data: {},
      created_at: new Date().toISOString(),
      last_sign_in_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })),
  };
}

// The profile read, the auth admin delete and Apple's two endpoints, in the order they were called.
function useFakeBackends(t: TestContext, options: { role?: "user" | "admin"; revoke?: () => Response } = {}) {
  const calls: string[] = [];

  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const method = init.method ?? "GET";

    if (url.href === APPLE_TOKEN_URL) {
      calls.push("apple:token");
      return json(200, { access_token: "access-1", refresh_token: "refresh-1" });
    }
    if (url.href === APPLE_REVOKE_URL) {
      calls.push("apple:revoke");
      return options.revoke?.() ?? new Response(null, { status: 200 });
    }
    if (url.pathname === "/rest/v1/profiles" && method === "GET") {
      calls.push("profiles:role");
      return json(200, [{ role: options.role ?? "user" }]);
    }
    if (url.pathname === `/auth/v1/admin/users/${USER_ID}` && method === "DELETE") {
      calls.push("auth:delete");
      return json(200, { id: USER_ID });
    }
    throw new Error(`Unexpected request: ${method} ${url.href}`);
  });

  return calls;
}

const supabase = createClient(SUPABASE_URL, "anon-key", { auth: { persistSession: false, autoRefreshToken: false } });

describe("deleteAccount", () => {
  const previousEnv = Object.fromEntries(Object.keys(ENV).map((name) => [name, process.env[name]]));

  before(() => {
    for (const [name, value] of Object.entries(ENV)) setEnv(name, value);
  });

  after(() => {
    for (const [name, value] of Object.entries(previousEnv)) setEnv(name, value);
  });

  it("deletes an account without Apple and never calls Apple", async (t) => {
    const calls = useFakeBackends(t);

    assert.deepEqual(await deleteAccount(supabase, user(["google"]), { appleAuthorizationCode: "ignored" }), {
      ok: true,
    });
    assert.deepEqual(calls, ["profiles:role", "auth:delete"]);
  });

  it("asks for Apple re-authorization when an Apple account sends no code", async (t) => {
    const calls = useFakeBackends(t);

    for (const appleAuthorizationCode of [undefined, null, "  "]) {
      const result = await deleteAccount(supabase, user(["apple"]), { appleAuthorizationCode });
      assert.equal(result.ok, false);
      assert.equal(!result.ok && result.code, "apple_reauth_required");
    }
    assert.ok(!calls.includes("auth:delete"));
    assert.ok(!calls.some((call) => call.startsWith("apple:")));
  });

  it("revokes the Apple tokens before deleting", async (t) => {
    const calls = useFakeBackends(t);

    assert.deepEqual(await deleteAccount(supabase, user(["google", "apple"]), { appleAuthorizationCode: "code-1" }), {
      ok: true,
    });
    assert.deepEqual(calls, ["profiles:role", "apple:token", "apple:revoke", "auth:delete"]);
  });

  it("still deletes the account when the revocation fails, and logs it", async (t) => {
    const calls = useFakeBackends(t, { revoke: () => json(400, { error: "invalid_client" }) });
    const errors = t.mock.method(console, "error", () => undefined);

    assert.deepEqual(await deleteAccount(supabase, user(["apple"]), { appleAuthorizationCode: "code-1" }), {
      ok: true,
    });
    assert.deepEqual(calls, ["profiles:role", "apple:token", "apple:revoke", "auth:delete"]);
    assert.match(JSON.stringify(errors.mock.calls[0].arguments), /invalid_client/);
  });

  it("still deletes the account when Apple is not configured on the server", async (t) => {
    const calls = useFakeBackends(t);
    t.mock.method(console, "error", () => undefined);
    setEnv("APPLE_PRIVATE_KEY", undefined);
    t.after(() => setEnv("APPLE_PRIVATE_KEY", ENV.APPLE_PRIVATE_KEY));

    assert.deepEqual(await deleteAccount(supabase, user(["apple"]), { appleAuthorizationCode: "code-1" }), {
      ok: true,
    });
    assert.deepEqual(calls, ["profiles:role", "auth:delete"]);
  });

  it("refuses an admin account before touching its Apple tokens", async (t) => {
    const calls = useFakeBackends(t, { role: "admin" });

    const result = await deleteAccount(supabase, user(["apple"]), { appleAuthorizationCode: "code-1" });

    assert.equal(!result.ok && result.code, "admin_account");
    assert.deepEqual(calls, ["profiles:role"]);
  });
});

describe("hasAppleIdentity", () => {
  it("finds Apple in the identities or, without them, in app_metadata.providers", () => {
    assert.equal(hasAppleIdentity(user(["email"])), false);
    assert.equal(hasAppleIdentity(user(["email", "apple"])), true);
    assert.equal(hasAppleIdentity({ ...user(["apple"]), identities: undefined }), true);
  });
});
