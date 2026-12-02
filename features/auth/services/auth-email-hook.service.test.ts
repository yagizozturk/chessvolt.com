import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  AUTH_LINK_EXPIRES_IN,
  type AuthEmailSenders,
  HOOK_SEND_MAX_RETRIES,
  buildAuthActionLink,
  handleSendEmailHook,
  parseSendEmailHookPayload,
  renderInlineEmail,
  safeNextPath,
  tokenIdFor,
} from "./auth-email-hook.service";

const SITE = "https://chessvolt.com";
const SUPABASE = "https://project.supabase.co";
const ENV = { siteUrl: SITE, supabaseUrl: SUPABASE };

function rawPayload(actionType: string, overrides: { user?: object; email_data?: object } = {}) {
  return {
    user: {
      id: "user-1",
      email: "player@chessvolt.com",
      user_metadata: { full_name: "Magnus" },
      ...overrides.user,
    },
    email_data: {
      token: "123456",
      token_hash: "pkce_hash-for-token",
      token_new: "",
      token_hash_new: "",
      redirect_to: `${SITE}/auth/callback?next=/dashboard`,
      email_action_type: actionType,
      site_url: `${SUPABASE}/auth/v1`,
      ...overrides.email_data,
    },
  };
}

function payload(actionType: string, overrides: { user?: object; email_data?: object } = {}) {
  const parsed = parseSendEmailHookPayload(rawPayload(actionType, overrides));
  assert.ok(parsed);
  return parsed;
}

type Call = { fn: keyof AuthEmailSenders; opts: Record<string, unknown> };

function fakeSenders(fail = false) {
  const calls: Call[] = [];
  const record = (fn: keyof AuthEmailSenders) => async (opts: Record<string, unknown>) => {
    calls.push({ fn, opts });
    if (fail) throw new Error("Resend send failed (validation_error): nope");
    return "email-id";
  };
  const senders = {
    sendSignupConfirmation: record("sendSignupConfirmation"),
    sendPasswordReset: record("sendPasswordReset"),
    sendInlineEmail: record("sendInlineEmail"),
  } as unknown as AuthEmailSenders;
  return { senders, calls };
}

function confirmLink(params: Record<string, string>, origin = SITE): string {
  const url = new URL("/auth/confirm", origin);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return url.toString();
}

describe("parseSendEmailHookPayload", () => {
  it("reads the user, the display name and the email data", () => {
    const parsed = parseSendEmailHookPayload(
      rawPayload("email_change", { user: { new_email: "new@chessvolt.com" }, email_data: { token_hash_new: "h2" } }),
    );
    assert.deepEqual(parsed, {
      user: { id: "user-1", email: "player@chessvolt.com", newEmail: "new@chessvolt.com", name: "Magnus" },
      emailData: {
        actionType: "email_change",
        token: "123456",
        tokenHash: "pkce_hash-for-token",
        tokenNew: "",
        tokenHashNew: "h2",
        redirectTo: `${SITE}/auth/callback?next=/dashboard`,
      },
    });
  });

  it("falls back to metadata.name and to no name", () => {
    assert.equal(payload("signup", { user: { user_metadata: { name: "Judit" } } }).user.name, "Judit");
    assert.equal(payload("signup", { user: { user_metadata: {} } }).user.name, null);
  });

  it("refuses bodies without a user id, email or action type", () => {
    assert.equal(parseSendEmailHookPayload(null), null);
    assert.equal(parseSendEmailHookPayload({}), null);
    assert.equal(parseSendEmailHookPayload(rawPayload("signup", { user: { id: "" } })), null);
    assert.equal(parseSendEmailHookPayload(rawPayload("signup", { user: { email: undefined } })), null);
    assert.equal(parseSendEmailHookPayload(rawPayload("")), null);
  });
});

describe("safeNextPath", () => {
  it("keeps same-site paths and drops everything else", () => {
    assert.equal(safeNextPath("/update-password"), "/update-password");
    assert.equal(safeNextPath("/puzzles?x=1"), "/puzzles?x=1");
    assert.equal(safeNextPath("//evil.com"), null);
    assert.equal(safeNextPath("/\\evil.com"), null);
    assert.equal(safeNextPath("https://evil.com"), null);
    assert.equal(safeNextPath(""), null);
    assert.equal(safeNextPath(null), null);
  });
});

describe("buildAuthActionLink", () => {
  const base = { tokenHash: "pkce_abc", siteUrl: SITE, supabaseUrl: SUPABASE };

  it("links signup to /auth/confirm on the redirect origin with the callback's next", () => {
    assert.equal(
      buildAuthActionLink({ ...base, actionType: "signup", redirectTo: `${SITE}/auth/callback?next=/dashboard` }),
      confirmLink({ token_hash: "pkce_abc", type: "email", next: "/dashboard" }),
    );
  });

  it("keeps the redirect origin, so localhost and previews link to themselves", () => {
    assert.equal(
      buildAuthActionLink({
        ...base,
        actionType: "recovery",
        redirectTo: "http://localhost:3000/auth/callback?next=/update-password",
      }),
      confirmLink({ token_hash: "pkce_abc", type: "recovery", next: "/update-password" }, "http://localhost:3000"),
    );
  });

  it("uses the redirect path as next when it is not the callback", () => {
    assert.equal(
      buildAuthActionLink({ ...base, actionType: "magiclink", redirectTo: `${SITE}/puzzles?tab=daily` }),
      confirmLink({ token_hash: "pkce_abc", type: "email", next: "/puzzles?tab=daily" }),
    );
  });

  it("defaults next by type when the redirect has none", () => {
    assert.equal(
      buildAuthActionLink({ ...base, actionType: "recovery", redirectTo: SITE }),
      confirmLink({ token_hash: "pkce_abc", type: "recovery", next: "/update-password" }),
    );
    assert.equal(
      buildAuthActionLink({ ...base, actionType: "signup", redirectTo: `${SITE}/auth/callback?next=//evil.com` }),
      confirmLink({ token_hash: "pkce_abc", type: "email", next: "/dashboard" }),
    );
  });

  it("uses the site URL when there is no redirect", () => {
    assert.equal(
      buildAuthActionLink({ ...base, actionType: "invite", redirectTo: "" }),
      confirmLink({ token_hash: "pkce_abc", type: "invite", next: "/dashboard" }),
    );
  });

  it("sends app deep links through Supabase's own verify endpoint", () => {
    const link = new URL(
      buildAuthActionLink({ ...base, actionType: "signup", redirectTo: "chessvolt://auth/callback" }),
    );
    assert.equal(link.origin + link.pathname, `${SUPABASE}/auth/v1/verify`);
    assert.equal(link.searchParams.get("token"), "pkce_abc");
    assert.equal(link.searchParams.get("type"), "signup");
    assert.equal(link.searchParams.get("redirect_to"), "chessvolt://auth/callback");
  });

  it("throws for a type that has no link", () => {
    assert.throws(() => buildAuthActionLink({ ...base, actionType: "reauthentication", redirectTo: SITE }));
  });
});

describe("renderInlineEmail", () => {
  it("escapes HTML in every value and keeps the plain text readable", () => {
    const email = renderInlineEmail({
      subject: "Hi <b>",
      intro: `From a@b.com to "x"<script>`,
      action: { kind: "link", label: "Go", url: "https://chessvolt.com/auth/confirm?a=1&b=2" },
      footer: "Bye",
    });
    assert.ok(!email.html.includes("<script>"));
    assert.ok(email.html.includes("&lt;script&gt;"));
    assert.ok(email.html.includes('href="https://chessvolt.com/auth/confirm?a=1&amp;b=2"'));
    assert.ok(email.text.includes("Go: https://chessvolt.com/auth/confirm?a=1&b=2"));
  });
});

describe("handleSendEmailHook", () => {
  it("sends the signup template with the confirm link, name and hashed token id", async () => {
    const { senders, calls } = fakeSenders();
    assert.deepEqual(await handleSendEmailHook(payload("signup"), senders, ENV), { sent: 1 });
    assert.deepEqual(calls, [
      {
        fn: "sendSignupConfirmation",
        opts: {
          to: "player@chessvolt.com",
          userId: "user-1",
          tokenId: tokenIdFor("pkce_hash-for-token"),
          confirmUrl: confirmLink({ token_hash: "pkce_hash-for-token", type: "email", next: "/dashboard" }),
          name: "Magnus",
          maxRetries: HOOK_SEND_MAX_RETRIES,
        },
      },
    ]);
    assert.ok(!(calls[0]!.opts.tokenId as string).includes("pkce_hash-for-token"));
  });

  it("sends the reset template with the update-password link and expiry", async () => {
    const { senders, calls } = fakeSenders();
    await handleSendEmailHook(
      payload("recovery", { email_data: { redirect_to: `${SITE}/auth/callback?next=/update-password` } }),
      senders,
      ENV,
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.fn, "sendPasswordReset");
    assert.equal(
      calls[0]!.opts.resetUrl,
      confirmLink({ token_hash: "pkce_hash-for-token", type: "recovery", next: "/update-password" }),
    );
    assert.equal(calls[0]!.opts.expiresIn, AUTH_LINK_EXPIRES_IN);
  });

  it("sends a different token id for a new request and the same one for a retry", async () => {
    const { senders, calls } = fakeSenders();
    await handleSendEmailHook(payload("signup"), senders, ENV);
    await handleSendEmailHook(payload("signup"), senders, ENV);
    await handleSendEmailHook(payload("signup", { email_data: { token_hash: "pkce_second" } }), senders, ENV);
    assert.equal(calls[0]!.opts.tokenId, calls[1]!.opts.tokenId);
    assert.notEqual(calls[0]!.opts.tokenId, calls[2]!.opts.tokenId);
  });

  it("sends inline html+text emails for magic links and invites", async () => {
    for (const actionType of ["magiclink", "invite"]) {
      const { senders, calls } = fakeSenders();
      assert.deepEqual(await handleSendEmailHook(payload(actionType), senders, ENV), { sent: 1 });
      assert.equal(calls.length, 1);
      const opts = calls[0]!.opts;
      assert.equal(calls[0]!.fn, "sendInlineEmail");
      assert.equal(opts.to, "player@chessvolt.com");
      assert.ok(typeof opts.subject === "string" && opts.subject.length > 0);
      assert.ok((opts.html as string).includes("/auth/confirm?token_hash=pkce_hash-for-token"));
      assert.ok((opts.text as string).includes("/auth/confirm?token_hash=pkce_hash-for-token"));
      assert.equal(opts.idempotencyKey, `${actionType}/user-1/${tokenIdFor("pkce_hash-for-token")}`);
      assert.equal(opts.maxRetries, HOOK_SEND_MAX_RETRIES);
      assert.ok(!("template" in opts));
    }
  });

  it("email_change without secure change: one email to the new address with token_hash", async () => {
    const { senders, calls } = fakeSenders();
    const result = await handleSendEmailHook(
      payload("email_change", { user: { new_email: "new@chessvolt.com" } }),
      senders,
      ENV,
    );
    assert.deepEqual(result, { sent: 1 });
    assert.equal(calls[0]!.opts.to, "new@chessvolt.com");
    assert.ok((calls[0]!.opts.text as string).includes("token_hash=pkce_hash-for-token&type=email_change"));
  });

  it("email_change with secure change: token_hash to the new address, token_hash_new to the current one", async () => {
    const { senders, calls } = fakeSenders();
    const result = await handleSendEmailHook(
      payload("email_change", {
        user: { new_email: "new@chessvolt.com" },
        email_data: { token_hash: "hash_for_new", token_hash_new: "hash_for_current", token_new: "654321" },
      }),
      senders,
      ENV,
    );
    assert.deepEqual(result, { sent: 2 });
    const byRecipient = Object.fromEntries(calls.map((c) => [c.opts.to as string, c.opts]));
    assert.ok((byRecipient["new@chessvolt.com"]!.text as string).includes("token_hash=hash_for_new&"));
    assert.ok((byRecipient["player@chessvolt.com"]!.text as string).includes("token_hash=hash_for_current&"));
    assert.notEqual(
      byRecipient["new@chessvolt.com"]!.idempotencyKey,
      byRecipient["player@chessvolt.com"]!.idempotencyKey,
    );
  });

  it("email_change without new_email throws instead of guessing a recipient", async () => {
    const { senders } = fakeSenders();
    await assert.rejects(handleSendEmailHook(payload("email_change"), senders, ENV));
  });

  it("reauthentication sends the code, not a link", async () => {
    const { senders, calls } = fakeSenders();
    await handleSendEmailHook(payload("reauthentication"), senders, ENV);
    assert.equal(calls.length, 1);
    assert.ok((calls[0]!.opts.text as string).includes("Your code: 123456"));
    assert.ok(!(calls[0]!.opts.html as string).includes("/auth/confirm"));
  });

  it("skips unknown types without sending", async () => {
    const { senders, calls } = fakeSenders();
    assert.deepEqual(await handleSendEmailHook(payload("password_changed_notification"), senders, ENV), {
      sent: 0,
      skipped: "unsupported_action_type",
    });
    assert.equal(calls.length, 0);
  });

  it("lets a send failure reach the caller", async () => {
    const { senders } = fakeSenders(true);
    await assert.rejects(handleSendEmailHook(payload("signup"), senders, ENV), /Resend send failed/);
  });
});
