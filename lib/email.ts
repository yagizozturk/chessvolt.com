// lib/email.ts
// Server-side only. Never import this from a Client Component:
// the Resend API key must stay on the server (the API also rejects browser/CORS calls).
//
// Install:  npm install resend
// Env:      RESEND_API_KEY=re_...   (the sending-only key, restricted to chessvolt.com)
import { Resend } from "resend";

// Created on first send, not at import: the constructor throws without RESEND_API_KEY,
// which would break `next build` wherever the key is not set.
let resend: Resend | null = null;

function getResend(): Resend {
  resend ??= new Resend(process.env.RESEND_API_KEY);
  return resend;
}

const FROM = "ChessVolt <hello@chessvolt.com>";

// Template aliases as published in Resend (Dashboard → Templates).
const TEMPLATES = {
  signupConfirm: "signup-confirm", // vars: USER_NAME (optional), CONFIRM_URL (required)
  passwordReset: "password-reset", // vars: USER_NAME (optional), RESET_URL (required), EXPIRES_IN (optional, default "1 hour")
} as const;

// Error names that are safe to retry: rate limits, server errors and network failures.
// Everything else (validation, auth, unverified domain, idempotency conflict) needs a fix, not a retry.
const RETRYABLE = new Set<string>([
  "rate_limit_exceeded",
  "api_error",
  "internal_server_error",
  "application_error", // SDK's name for a network/fetch failure
  "concurrent_idempotent_requests",
]);

type SendParams = Parameters<Resend["emails"]["send"]>[0];

async function sendWithRetry(params: SendParams, idempotencyKey: string, maxRetries = 3) {
  for (let attempt = 0; ; attempt++) {
    // The SDK does NOT throw on API errors: it returns { data, error }.
    const { data, error } = await getResend().emails.send(params, { idempotencyKey });

    if (!error) return data!.id;

    const status = (error as { statusCode?: number | null }).statusCode ?? undefined;
    const retryable = RETRYABLE.has(error.name) || status === 429 || (status !== undefined && status >= 500);

    if (!retryable || attempt >= maxRetries) {
      throw new Error(`Resend send failed (${error.name}): ${error.message}`);
    }

    // Exponential backoff: 1s, 2s, 4s. Resend's default limit is 10 requests/second,
    // so a 1s+ wait covers its retry-after window. The same idempotency key is reused,
    // so a retry can never produce a second email.
    await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
  }
}

/**
 * Send the signup confirmation email.
 * @param tokenId  ID of the confirmation token you generated. Makes each "resend confirmation"
 *                 request its own email, while retries of the same request stay deduplicated.
 * @param maxRetries  Lower it where the caller has a deadline (Supabase's auth hook times out after ~5s).
 */
export async function sendSignupConfirmation(opts: {
  to: string;
  userId: string;
  tokenId: string;
  confirmUrl: string;
  name?: string;
  maxRetries?: number;
}) {
  return sendWithRetry(
    {
      from: FROM,
      to: [opts.to],
      template: {
        id: TEMPLATES.signupConfirm,
        variables: {
          CONFIRM_URL: opts.confirmUrl,
          ...(opts.name ? { USER_NAME: opts.name } : {}),
        },
      },
    } as SendParams,
    `signup-confirm/${opts.userId}/${opts.tokenId}`,
    opts.maxRetries,
  );
}

/**
 * Send the password reset email.
 * @param tokenId  ID of the reset token you generated (one email per reset request).
 * @param maxRetries  Lower it where the caller has a deadline (Supabase's auth hook times out after ~5s).
 */
export async function sendPasswordReset(opts: {
  to: string;
  userId: string;
  tokenId: string;
  resetUrl: string;
  name?: string;
  expiresIn?: string; // e.g. "1 hour", "30 minutes"
  maxRetries?: number;
}) {
  return sendWithRetry(
    {
      from: FROM,
      to: [opts.to],
      template: {
        id: TEMPLATES.passwordReset,
        variables: {
          RESET_URL: opts.resetUrl,
          ...(opts.name ? { USER_NAME: opts.name } : {}),
          ...(opts.expiresIn ? { EXPIRES_IN: opts.expiresIn } : {}),
        },
      },
    } as SendParams,
    `password-reset/${opts.userId}/${opts.tokenId}`,
    opts.maxRetries,
  );
}

/**
 * Send a plain email with inline HTML and text (no Resend template).
 * Used for the auth emails that have no published template (magic link, invite, email change, reauthentication).
 * @param idempotencyKey  Unique per email: retries of the same key never send twice.
 */
export async function sendInlineEmail(opts: {
  to: string;
  subject: string;
  html: string;
  text: string;
  idempotencyKey: string;
  maxRetries?: number;
}) {
  return sendWithRetry(
    { from: FROM, to: [opts.to], subject: opts.subject, html: opts.html, text: opts.text },
    opts.idempotencyKey,
    opts.maxRetries,
  );
}
