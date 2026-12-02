import type { EmailOtpType } from "@supabase/supabase-js";
import { type NextRequest, NextResponse } from "next/server";

import { safeNextPath } from "@/features/auth/services/auth-email-hook.service";
import { POST_LOGIN_URL } from "@/features/onboarding/constants/onboarding-routes";
import * as profileRepo from "@/features/profile/repository/profile.repository";
import { createClient } from "@/lib/supabase/server";

const OTP_TYPES: readonly EmailOtpType[] = ["email", "recovery", "invite", "email_change", "signup", "magiclink"];

function isEmailOtpType(value: string | null): value is EmailOtpType {
  return value !== null && (OTP_TYPES as readonly string[]).includes(value);
}

// ======================================================================
// Links in auth emails (sent by POST /http/auth/send-email) land here:
// /auth/confirm?token_hash=…&type=email|recovery|invite|email_change&next=/path
// verifyOtp checks the token and sets the session cookies, then the user goes to `next`.
// Google OAuth still uses /auth/callback.
// ======================================================================
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type");
  const next = safeNextPath(searchParams.get("next")) ?? POST_LOGIN_URL;

  if (!tokenHash || !isEmailOtpType(type)) {
    return NextResponse.redirect(
      new URL(`/login?error=${encodeURIComponent("Invalid confirmation link")}`, request.url),
    );
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });

  if (error) {
    console.error("Error verifying email link:", error.message);
    return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(error.message)}`, request.url));
  }

  if (data.user) {
    // Same as /auth/callback: make sure the user has a PROFILES row.
    await profileRepo.ensureProfileExists(supabase, data.user);
  }

  return NextResponse.redirect(new URL(next, request.url));
}
