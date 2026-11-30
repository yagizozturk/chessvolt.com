import {
  errorResponse,
  readJsonBody,
  requireAuth,
  successResponse,
  withErrorHandler,
} from "@/api-client/route-handler";
import { type DeleteAccountErrorCode, deleteAccount } from "@/features/auth/services/delete-account.service";

const ERROR_STATUS: Record<DeleteAccountErrorCode, number> = {
  admin_account: 403,
  apple_reauth_required: 400,
  unavailable: 503,
  failed: 500,
};

// Apple authorization code'ları ~64 karakter; sınır sadece kötü niyetli büyük gövdeler için.
const MAX_APPLE_AUTHORIZATION_CODE_LENGTH = 1000;

// ================================================================================================
// DELETE /http/account
// Giriş yapmış kullanıcının hesabını ve tüm verisini kalıcı olarak siler. Geri alınamaz.
// Admin hesapları silinmez (403). Sonrasında istemci kendi oturumunu kapatmalı (token'lar artık geçersiz).
// Sign in with Apple bağlı hesaplarda body'de taze bir { appleAuthorizationCode } gerekir; yoksa 400
// code: "apple_reauth_required". Web body göndermez; Apple'sız hesaplarda davranış değişmedi.
// ================================================================================================
async function handleDELETE(req: Request) {
  const auth = await requireAuth();
  const body = await readJsonBody(req);
  const appleAuthorizationCode = body.appleAuthorizationCode;

  if (appleAuthorizationCode != null && typeof appleAuthorizationCode !== "string") {
    return errorResponse("appleAuthorizationCode must be a string", 400);
  }
  if (
    typeof appleAuthorizationCode === "string" &&
    appleAuthorizationCode.length > MAX_APPLE_AUTHORIZATION_CODE_LENGTH
  ) {
    return errorResponse(
      `appleAuthorizationCode must be ${MAX_APPLE_AUTHORIZATION_CODE_LENGTH} characters or fewer`,
      400,
    );
  }

  const result = await deleteAccount(auth.supabase, auth.user, { appleAuthorizationCode });

  if (!result.ok) return errorResponse(result.error, ERROR_STATUS[result.code], result.code);

  return successResponse({ deleted: true });
}

export const DELETE = withErrorHandler(handleDELETE);
