import { createHash, timingSafeEqual } from "node:crypto";

function sha256(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

/**
 * Admin import endpoints (`/http/admin/*`) are called by scripts, not by signed-in users.
 * They authenticate with `Authorization: Bearer <PUZZLE_IMPORT_API_KEY>`.
 */
export function isAdminApiKeyAuthorized(req: Request): boolean {
  const expected = process.env.PUZZLE_IMPORT_API_KEY;
  if (!expected) return false;

  const header = req.headers.get("authorization") ?? "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;

  return timingSafeEqual(sha256(match[1]!.trim()), sha256(expected));
}
