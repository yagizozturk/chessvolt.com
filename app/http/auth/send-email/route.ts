import * as Sentry from "@sentry/nextjs";
import { NextResponse } from "next/server";

import {
  DEFAULT_SITE_URL,
  handleSendEmailHook,
  parseSendEmailHookPayload,
} from "@/features/auth/services/auth-email-hook.service";
import { sendInlineEmail, sendPasswordReset, sendSignupConfirmation } from "@/lib/email";
import { verifyStandardWebhook } from "@/lib/http/standard-webhook";

// Supabase answers sign-up and reset requests with this hook's error, so errors are returned only for requests
// that are not Supabase's (bad signature, bad body). See docs/auth-emails.md.
function hookError(message: string, status: number) {
  return NextResponse.json({ error: { http_code: status, message } }, { status });
}

// ================================================================================================
// POST /http/auth/send-email
// Supabase Auth "Send Email Hook": Supabase calls this instead of sending auth emails itself, and we send them
// through Resend (lib/email.ts). Signed with Standard Webhooks (SEND_EMAIL_HOOK_SECRET).
// A Resend failure is logged and still answered with 200: the sign-up / reset request must not fail because of
// email delivery, and a reset for an unknown address must look the same as one for a known address.
// ================================================================================================
export async function POST(req: Request) {
  // Raw body: the signature covers the exact bytes Supabase sent.
  const rawBody = await req.text();

  const verification = verifyStandardWebhook({
    secret: process.env.SEND_EMAIL_HOOK_SECRET,
    headers: req.headers,
    rawBody,
  });
  if (!verification.ok) {
    if (verification.reason === "missing_secret") {
      console.error("Send email hook: SEND_EMAIL_HOOK_SECRET is not set");
      return hookError("Email hook is not configured", 500);
    }
    console.warn(`Send email hook: refused request (${verification.reason})`);
    return hookError("Invalid signature", 401);
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return hookError("Invalid JSON body", 400);
  }

  const payload = parseSendEmailHookPayload(body);
  if (!payload) return hookError("Invalid send email hook payload", 400);

  const { actionType } = payload.emailData;
  try {
    const result = await handleSendEmailHook(
      payload,
      { sendSignupConfirmation, sendPasswordReset, sendInlineEmail },
      {
        siteUrl: process.env.PUBLIC_SITE_URL || DEFAULT_SITE_URL,
        supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
      },
    );
    if ("skipped" in result) {
      console.warn(`Send email hook: no email for action type "${actionType}"`);
    }
  } catch (error) {
    // Never log the payload: it holds the user's email and a live token.
    console.error(`Send email hook: sending the "${actionType}" email failed for user ${payload.user.id}:`, error);
    Sentry.captureException(error, { tags: { area: "auth-email", action_type: actionType } });
  }

  return NextResponse.json({});
}
