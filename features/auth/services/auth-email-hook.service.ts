import { createHash } from "node:crypto";

import { POST_LOGIN_URL } from "@/features/onboarding/constants/onboarding-routes";
import type { sendInlineEmail, sendPasswordReset, sendSignupConfirmation } from "@/lib/email";

// ================================================================================================
// Supabase "Send Email Hook": Supabase Auth calls POST /http/auth/send-email instead of sending
// auth emails itself, and we send them through Resend. Payload reference:
// https://supabase.com/docs/guides/auth/auth-hooks/send-email-hook
// ================================================================================================

export const DEFAULT_SITE_URL = "https://chessvolt.com";
export const UPDATE_PASSWORD_PATH = "/update-password";

/**
 * How long the links stay valid. Must match Supabase → Authentication → Sign In / Providers → Email →
 * "Email OTP Expiration" (default 3600 seconds). Change both together.
 */
export const AUTH_LINK_EXPIRES_IN = "1 hour";

// Supabase's auth hook times out after ~5 seconds: one retry (1s backoff) still fits, three would not.
export const HOOK_SEND_MAX_RETRIES = 1;

export type SendEmailHookPayload = {
  user: {
    id: string;
    email: string;
    newEmail: string | null;
    name: string | null;
  };
  emailData: {
    actionType: string;
    token: string;
    tokenHash: string;
    tokenNew: string;
    tokenHashNew: string;
    redirectTo: string;
  };
};

export type AuthEmailSenders = {
  sendSignupConfirmation: typeof sendSignupConfirmation;
  sendPasswordReset: typeof sendPasswordReset;
  sendInlineEmail: typeof sendInlineEmail;
};

export type AuthEmailHookResult = { sent: number } | { sent: 0; skipped: "unsupported_action_type" };

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Returns null when the body is not a send-email hook payload (missing user id, email or action type). */
export function parseSendEmailHookPayload(body: unknown): SendEmailHookPayload | null {
  const root = asRecord(body);
  const user = asRecord(root?.user);
  const emailData = asRecord(root?.email_data);
  if (!user || !emailData) return null;

  const id = asString(user.id);
  const email = asString(user.email);
  const actionType = asString(emailData.email_action_type);
  if (!id || !email || !actionType) return null;

  const metadata = asRecord(user.user_metadata);
  const name = asString(metadata?.full_name) || asString(metadata?.name);

  return {
    user: { id, email, newEmail: asString(user.new_email) || null, name: name || null },
    emailData: {
      actionType,
      token: asString(emailData.token),
      tokenHash: asString(emailData.token_hash),
      tokenNew: asString(emailData.token_new),
      tokenHashNew: asString(emailData.token_hash_new),
      redirectTo: asString(emailData.redirect_to),
    },
  };
}

/** A same-site path only ("/dashboard"), never "//evil.com" or an absolute URL: prevents open redirects. */
export function safeNextPath(value: string | null | undefined): string | null {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return null;
  return value;
}

/** Hashed so the idempotency key never carries a usable token. */
export function tokenIdFor(tokenHashOrToken: string): string {
  return createHash("sha256").update(tokenHashOrToken).digest("hex");
}

// verifyOtp type on /auth/confirm for each hook action type. `email` replaces the deprecated signup/magiclink types.
const VERIFY_TYPES: Record<string, string> = {
  signup: "email",
  magiclink: "email",
  email: "email",
  recovery: "recovery",
  invite: "invite",
  email_change: "email_change",
};

// Type for Supabase's own /auth/v1/verify endpoint (used for redirects the website cannot serve).
const SUPABASE_VERIFY_TYPES: Record<string, string> = {
  signup: "signup",
  magiclink: "magiclink",
  email: "magiclink",
  recovery: "recovery",
  invite: "invite",
  email_change: "email_change",
};

/**
 * The link to put in an auth email.
 *
 * - `redirect_to` is an http(s) URL (the website): `<its origin>/auth/confirm?token_hash&type&next`. Supabase has
 *   already checked it against the allowed Redirect URLs, so its origin is trusted; it keeps localhost and preview
 *   deployments working. `next` comes from its `next` param (the forms send `/auth/callback?next=…`) or its path.
 * - `redirect_to` is empty: the same link on `siteUrl` (PUBLIC_SITE_URL, else https://chessvolt.com).
 * - anything else (an app deep link): Supabase's own /auth/v1/verify, which redirects there as before the hook.
 */
export function buildAuthActionLink(opts: {
  actionType: string;
  tokenHash: string;
  redirectTo: string;
  siteUrl: string;
  supabaseUrl: string | undefined;
}): string {
  const verifyType = VERIFY_TYPES[opts.actionType];
  if (!verifyType) throw new Error(`No link for auth email type "${opts.actionType}"`);

  let redirect: URL | null = null;
  try {
    redirect = opts.redirectTo ? new URL(opts.redirectTo) : null;
  } catch {
    redirect = null;
  }

  const isWebRedirect = redirect !== null && (redirect.protocol === "https:" || redirect.protocol === "http:");

  if (opts.redirectTo && !isWebRedirect && opts.supabaseUrl) {
    const verify = new URL("/auth/v1/verify", opts.supabaseUrl);
    verify.searchParams.set("token", opts.tokenHash);
    verify.searchParams.set("type", SUPABASE_VERIFY_TYPES[opts.actionType]!);
    verify.searchParams.set("redirect_to", opts.redirectTo);
    return verify.toString();
  }

  const base = isWebRedirect ? redirect!.origin : new URL(opts.siteUrl).origin;
  const nextFromRedirect = !isWebRedirect
    ? null
    : redirect!.pathname === "/auth/callback"
      ? safeNextPath(redirect!.searchParams.get("next"))
      : redirect!.pathname !== "/"
        ? safeNextPath(redirect!.pathname + redirect!.search)
        : null;
  const next = nextFromRedirect ?? (opts.actionType === "recovery" ? UPDATE_PASSWORD_PATH : POST_LOGIN_URL);

  const link = new URL("/auth/confirm", base);
  link.searchParams.set("token_hash", opts.tokenHash);
  link.searchParams.set("type", verifyType);
  link.searchParams.set("next", next);
  return link.toString();
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export type InlineEmailContent = { subject: string; html: string; text: string };

/** A minimal email: a heading, a short explanation, and a button (link) or a code. */
export function renderInlineEmail(opts: {
  subject: string;
  intro: string;
  action: { kind: "link"; label: string; url: string } | { kind: "code"; code: string };
  footer: string;
}): InlineEmailContent {
  const actionHtml =
    opts.action.kind === "link"
      ? `<p style="margin:24px 0"><a href="${escapeHtml(opts.action.url)}" style="display:inline-block;padding:12px 20px;border-radius:8px;background:#4E22CE;color:#ffffff;text-decoration:none;font-weight:600">${escapeHtml(opts.action.label)}</a></p>
<p style="font-size:13px;color:#555">Or copy this link into your browser:<br><a href="${escapeHtml(opts.action.url)}" style="color:#4E22CE;word-break:break-all">${escapeHtml(opts.action.url)}</a></p>`
      : `<p style="margin:24px 0;font-size:28px;font-weight:700;letter-spacing:6px">${escapeHtml(opts.action.code)}</p>`;

  const html = `<!DOCTYPE html>
<html><body style="margin:0;padding:24px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#111;line-height:1.5">
<div style="max-width:480px;margin:0 auto">
<h1 style="font-size:20px;margin:0 0 16px">${escapeHtml(opts.subject)}</h1>
<p style="margin:0">${escapeHtml(opts.intro)}</p>
${actionHtml}
<p style="font-size:13px;color:#555">${escapeHtml(opts.footer)}</p>
<p style="font-size:13px;color:#555">ChessVolt</p>
</div>
</body></html>`;

  const actionText =
    opts.action.kind === "link" ? `${opts.action.label}: ${opts.action.url}` : `Your code: ${opts.action.code}`;
  const text = `${opts.subject}\n\n${opts.intro}\n\n${actionText}\n\n${opts.footer}\n\nChessVolt`;

  return { subject: opts.subject, html, text };
}

const IGNORE_FOOTER = "If you didn't request this, you can ignore this email.";

/**
 * Send the email(s) for one hook call. Throws when a send fails; the route logs it and still answers 200 so a
 * delivery problem never fails the sign-up or reset request itself.
 */
export async function handleSendEmailHook(
  payload: SendEmailHookPayload,
  senders: AuthEmailSenders,
  env: { siteUrl: string; supabaseUrl: string | undefined },
): Promise<AuthEmailHookResult> {
  const { user, emailData } = payload;
  const { actionType } = emailData;
  const maxRetries = HOOK_SEND_MAX_RETRIES;
  const name = user.name ?? undefined;

  const linkFor = (tokenHash: string) =>
    buildAuthActionLink({
      actionType,
      tokenHash,
      redirectTo: emailData.redirectTo,
      siteUrl: env.siteUrl,
      supabaseUrl: env.supabaseUrl,
    });
  const keyFor = (tokenHashOrToken: string, suffix = "") =>
    `${actionType}/${user.id}/${tokenIdFor(tokenHashOrToken)}${suffix}`;

  switch (actionType) {
    case "signup": {
      await senders.sendSignupConfirmation({
        to: user.email,
        userId: user.id,
        tokenId: tokenIdFor(emailData.tokenHash),
        confirmUrl: linkFor(emailData.tokenHash),
        name,
        maxRetries,
      });
      return { sent: 1 };
    }

    case "recovery": {
      await senders.sendPasswordReset({
        to: user.email,
        userId: user.id,
        tokenId: tokenIdFor(emailData.tokenHash),
        resetUrl: linkFor(emailData.tokenHash),
        name,
        expiresIn: AUTH_LINK_EXPIRES_IN,
        maxRetries,
      });
      return { sent: 1 };
    }

    case "magiclink":
    case "email": {
      const content = renderInlineEmail({
        subject: "Your ChessVolt sign-in link",
        intro: `Use the button below to sign in to ChessVolt. The link expires in ${AUTH_LINK_EXPIRES_IN} and can be used once.`,
        action: { kind: "link", label: "Sign in", url: linkFor(emailData.tokenHash) },
        footer: IGNORE_FOOTER,
      });
      await senders.sendInlineEmail({
        to: user.email,
        ...content,
        idempotencyKey: keyFor(emailData.tokenHash),
        maxRetries,
      });
      return { sent: 1 };
    }

    case "invite": {
      const content = renderInlineEmail({
        subject: "You're invited to ChessVolt",
        intro: `You've been invited to create a ChessVolt account. Accept the invitation to get started. The link expires in ${AUTH_LINK_EXPIRES_IN}.`,
        action: { kind: "link", label: "Accept invitation", url: linkFor(emailData.tokenHash) },
        footer: "If you weren't expecting this invitation, you can ignore this email.",
      });
      await senders.sendInlineEmail({
        to: user.email,
        ...content,
        idempotencyKey: keyFor(emailData.tokenHash),
        maxRetries,
      });
      return { sent: 1 };
    }

    case "email_change": {
      // Supabase names these the other way round, for backwards compatibility: token_hash belongs to the NEW
      // address, token_hash_new to the CURRENT one. token_hash_new is only set when "Secure email change" is on,
      // and then both addresses have to confirm. The copy is the same for both, so it reads right either way.
      const newEmail = user.newEmail;
      if (!newEmail) throw new Error("email_change hook call without user.new_email");

      const describe = `Please confirm the change of your ChessVolt email address from ${user.email} to ${newEmail}. The link expires in ${AUTH_LINK_EXPIRES_IN}.`;
      const recipients: { to: string; tokenHash: string; suffix: string }[] = [
        { to: newEmail, tokenHash: emailData.tokenHash, suffix: "/new" },
      ];
      if (emailData.tokenHashNew) {
        recipients.push({ to: user.email, tokenHash: emailData.tokenHashNew, suffix: "/current" });
      }

      await Promise.all(
        recipients.map(({ to, tokenHash, suffix }) => {
          const content = renderInlineEmail({
            subject: "Confirm your new ChessVolt email address",
            intro: describe,
            action: { kind: "link", label: "Confirm email change", url: linkFor(tokenHash) },
            footer: "If you didn't ask for this change, ignore this email and your address stays the same.",
          });
          return senders.sendInlineEmail({ to, ...content, idempotencyKey: keyFor(tokenHash, suffix), maxRetries });
        }),
      );
      return { sent: recipients.length };
    }

    case "reauthentication": {
      // No link: the app asks for this code (supabase.auth.reauthenticate → updateUser({ password, nonce })).
      const content = renderInlineEmail({
        subject: "Your ChessVolt verification code",
        intro: `Enter this code in ChessVolt to confirm it's you. It expires in ${AUTH_LINK_EXPIRES_IN}.`,
        action: { kind: "code", code: emailData.token },
        footer: IGNORE_FOOTER,
      });
      await senders.sendInlineEmail({
        to: user.email,
        ...content,
        idempotencyKey: keyFor(emailData.tokenHash || emailData.token),
        maxRetries,
      });
      return { sent: 1 };
    }

    default:
      return { sent: 0, skipped: "unsupported_action_type" };
  }
}
