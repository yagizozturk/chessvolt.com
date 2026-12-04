import { createHash, timingSafeEqual } from "node:crypto";

function sha256(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

/**
 * Compares a presented secret with the configured one in constant time (both are hashed first, so their
 * lengths do not leak either). An unset or empty `expected` refuses everything.
 */
export function secretMatches(provided: string | undefined, expected: string | undefined): boolean {
  if (!expected || provided === undefined) return false;
  return timingSafeEqual(sha256(provided.trim()), sha256(expected));
}

/**
 * Admin import endpoints (`/http/admin/*`) are called by scripts, not by signed-in users.
 * They authenticate with `Authorization: Bearer <PUZZLE_IMPORT_API_KEY>`.
 */
export function isAdminApiKeyAuthorized(req: Request): boolean {
  const header = req.headers.get("authorization") ?? "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;

  return secretMatches(match[1], process.env.PUZZLE_IMPORT_API_KEY);
}
