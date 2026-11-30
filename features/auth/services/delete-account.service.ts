/**
 * Delete Account Service
 *
 * Kullanıcının auth hesabını kalıcı olarak siler. Kullanıcıya ait satırlar (profil, favoriler,
 * analizler, attempt'ler...) auth.users üzerindeki ON DELETE CASCADE foreign key'leriyle silinir.
 * Service role client'ı SADECE bu auth.admin çağrısı için kullanılır.
 *
 * Admin hesapları silinmez: blog yazıları ve yönetim yetkisi bu hesaplara bağlı.
 *
 * Sign in with Apple bağlı hesaplarda önce Apple token'ları iptal edilir (App Store 5.1.1(v)). Bunun için istemci
 * Apple ile yeniden yetkilendirip taze bir authorization code gönderir. İptal başarısız olsa da hesap silinir;
 * hata loglanır ve Sentry'ye gider, kullanıcı hesabını silemez durumda kalmaz.
 */
import * as Sentry from "@sentry/nextjs";
import type { SupabaseClient, User } from "@supabase/supabase-js";

import { revokeAppleTokens } from "@/features/auth/services/apple-token-revocation.service";
import { getProfileRole } from "@/features/profile/repository/profile.repository";
import { createAdminClient, isAdminClientConfigured } from "@/lib/supabase/admin";

export type DeleteAccountErrorCode = "admin_account" | "apple_reauth_required" | "unavailable" | "failed";

export type DeleteAccountResult = { ok: true } | { ok: false; code: DeleteAccountErrorCode; error: string };

export type DeleteAccountOptions = {
  /** Fresh Sign in with Apple authorization code; required when the account has an Apple identity. */
  appleAuthorizationCode?: string | null;
};

export function hasAppleIdentity(user: User): boolean {
  if (user.identities?.some((identity) => identity.provider === "apple")) return true;
  const providers: unknown = user.app_metadata?.providers;
  return Array.isArray(providers) && providers.includes("apple");
}

export async function deleteAccount(
  supabase: SupabaseClient,
  user: User,
  options: DeleteAccountOptions = {},
): Promise<DeleteAccountResult> {
  if (!isAdminClientConfigured()) {
    console.error("delete-account.service.deleteAccount error: Supabase admin client is not configured");
    return { ok: false, code: "unavailable", error: "Account deletion is not available right now." };
  }

  // Rol okunamazsa getProfileRole hata fırlatır ve hesap silinmez.
  // Admin kontrolü Apple iptalinden önce: silinmeyecek bir hesabın Apple token'ları iptal edilmez.
  if ((await getProfileRole(supabase, user.id)) === "admin") {
    return {
      ok: false,
      code: "admin_account",
      error: "Admin accounts cannot be deleted. Remove the admin role from this account first.",
    };
  }

  if (hasAppleIdentity(user)) {
    const authorizationCode = options.appleAuthorizationCode?.trim();
    if (!authorizationCode) {
      return {
        ok: false,
        code: "apple_reauth_required",
        error: "Your account uses Sign in with Apple. Delete it from the ChessVolt iOS app.",
      };
    }

    const revocation = await revokeAppleTokens(authorizationCode);
    if (!revocation.ok) {
      console.error("delete-account.service.deleteAccount Apple revocation error:", {
        userId: user.id,
        reason: revocation.reason,
      });
      Sentry.captureMessage(`Sign in with Apple token revocation failed: ${revocation.reason}`, {
        level: "error",
        tags: { feature: "delete-account" },
        extra: { userId: user.id },
      });
    }
  }

  const { error } = await createAdminClient().auth.admin.deleteUser(user.id);

  if (error) {
    // Genelde bir foreign key silmeyi engelliyor demektir (ör. RESTRICT olan blog_posts.author_id).
    console.error("delete-account.service.deleteAccount error:", {
      message: error.message,
      status: error.status,
      code: error.code,
    });
    return { ok: false, code: "failed", error: "Could not delete your account. Please try again." };
  }

  return { ok: true };
}
