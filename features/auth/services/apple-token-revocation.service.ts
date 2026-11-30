/**
 * Sign in with Apple token revocation
 *
 * App Store Review Guideline 5.1.1(v): when an account that uses Sign in with Apple is deleted, the app has to revoke
 * the user's Apple tokens with Apple's REST API. Supabase does not keep the Apple refresh token, so the mobile app
 * re-authorizes with Apple right before deleting and sends a fresh authorization code. This service exchanges that
 * code for tokens and revokes them. Nothing is stored.
 *
 * https://developer.apple.com/documentation/sign_in_with_apple/revoke_tokens
 */
import { type KeyObject, createPrivateKey, sign } from "node:crypto";

const APPLE_ISSUER = "https://appleid.apple.com";
export const APPLE_TOKEN_URL = `${APPLE_ISSUER}/auth/token`;
export const APPLE_REVOKE_URL = `${APPLE_ISSUER}/auth/revoke`;

// Apple accepts up to 6 months; the secret is only used for the two requests below.
const CLIENT_SECRET_TTL_SECONDS = 5 * 60;
const APPLE_REQUEST_TIMEOUT_MS = 10_000;

export type AppleConfig = {
  /** Team ID of the Apple Developer account (10 characters). */
  teamId: string;
  /** Key ID of the Sign in with Apple key. */
  keyId: string;
  /** Contents of the downloaded .p8 file. */
  privateKey: string;
  /** The app's bundle id for the native flow (`com.chessvolt.app`). */
  clientId: string;
};

export type AppleRevocationResult =
  | { ok: true; revokedTokenType: "refresh_token" | "access_token" }
  | { ok: false; reason: string };

type AppleTokenResponse = {
  access_token?: string;
  refresh_token?: string;
  error?: string;
  error_description?: string;
};

/** Reads the server-only APPLE_* variables. Returns null when any of them is missing. */
export function getAppleConfig(env: Record<string, string | undefined> = process.env): AppleConfig | null {
  const teamId = env.APPLE_TEAM_ID?.trim();
  const keyId = env.APPLE_KEY_ID?.trim();
  const privateKey = env.APPLE_PRIVATE_KEY?.trim();
  const clientId = env.APPLE_CLIENT_ID?.trim();

  if (!teamId || !keyId || !privateKey || !clientId) return null;
  return { teamId, keyId, privateKey, clientId };
}

// ================================================================================================
// .p8 içeriği Vercel'e çok satırlı, "\n" kaçışlı tek satır ya da başlıksız base64 olarak girilmiş olabilir.
// ================================================================================================
function toPrivateKey(privateKey: string): KeyObject {
  let pem = privateKey.replace(/\\n/g, "\n").trim();
  if (!pem.includes("-----BEGIN")) {
    pem = `-----BEGIN PRIVATE KEY-----\n${pem.replace(/\s+/g, "")}\n-----END PRIVATE KEY-----`;
  }

  const key = createPrivateKey(pem);
  if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1") {
    throw new Error("APPLE_PRIVATE_KEY is not a P-256 key; use the .p8 file of a Sign in with Apple key");
  }
  return key;
}

function base64UrlJson(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

/** The ES256 client_secret JWT Apple's token and revoke endpoints require. */
export function createAppleClientSecret(config: AppleConfig, nowSeconds = Math.floor(Date.now() / 1000)): string {
  const header = { alg: "ES256", kid: config.keyId };
  const payload = {
    iss: config.teamId,
    iat: nowSeconds,
    exp: nowSeconds + CLIENT_SECRET_TTL_SECONDS,
    aud: APPLE_ISSUER,
    sub: config.clientId,
  };

  const signingInput = `${base64UrlJson(header)}.${base64UrlJson(payload)}`;
  // JWT'de ES256 imzası DER değil, r||s (64 byte) biçimindedir.
  const signature = sign("sha256", Buffer.from(signingInput), {
    key: toPrivateKey(config.privateKey),
    dsaEncoding: "ieee-p1363",
  });

  return `${signingInput}.${signature.toString("base64url")}`;
}

async function postForm(url: string, fields: Record<string, string>): Promise<Response> {
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
    signal: AbortSignal.timeout(APPLE_REQUEST_TIMEOUT_MS),
  });
}

async function describeAppleError(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as AppleTokenResponse | null;
  return `HTTP ${response.status}${body?.error ? ` ${body.error}` : ""}`;
}

/**
 * Exchanges a fresh authorization code for the user's tokens and revokes them: the refresh token, or the access token
 * when Apple returns no refresh token. Never throws; the caller decides what a failure means.
 */
export async function revokeAppleTokens(
  authorizationCode: string,
  config: AppleConfig | null = getAppleConfig(),
): Promise<AppleRevocationResult> {
  if (!config) return { ok: false, reason: "Sign in with Apple is not configured on the server (APPLE_* variables)" };

  try {
    const clientSecret = createAppleClientSecret(config);

    const tokenResponse = await postForm(APPLE_TOKEN_URL, {
      client_id: config.clientId,
      client_secret: clientSecret,
      code: authorizationCode,
      grant_type: "authorization_code",
    });
    if (!tokenResponse.ok) {
      return { ok: false, reason: `Apple token exchange failed: ${await describeAppleError(tokenResponse)}` };
    }

    const tokens = (await tokenResponse.json()) as AppleTokenResponse;
    const [token, tokenType] = tokens.refresh_token
      ? [tokens.refresh_token, "refresh_token" as const]
      : [tokens.access_token, "access_token" as const];
    if (!token) return { ok: false, reason: "Apple token exchange returned no token" };

    const revokeResponse = await postForm(APPLE_REVOKE_URL, {
      client_id: config.clientId,
      client_secret: clientSecret,
      token,
      token_type_hint: tokenType,
    });
    if (!revokeResponse.ok) {
      return { ok: false, reason: `Apple token revocation failed: ${await describeAppleError(revokeResponse)}` };
    }

    return { ok: true, revokedTokenType: tokenType };
  } catch (error) {
    return { ok: false, reason: `Apple token revocation failed: ${error instanceof Error ? error.message : error}` };
  }
}
