import { MAX_ANALYZED_GAME_IDS, MAX_GAME_ID_LENGTH } from "@/features/game-analysis/constants/analysis-limits";

export type ParseGameIdsResult = { ok: true; gameIds: string[] } | { ok: false; error: string };

/**
 * Parses a comma-separated `gameIds` query value: trimmed, empty items and duplicates dropped, order kept.
 * Chess.com uuids and Lichess ids never contain commas.
 */
export function parseGameIdsQuery(value: string | null): ParseGameIdsResult {
  const gameIds = [
    ...new Set(
      (value ?? "")
        .split(",")
        .map((gameId) => gameId.trim())
        .filter(Boolean),
    ),
  ];

  if (gameIds.length === 0) return { ok: false, error: "gameIds is required" };
  if (gameIds.length > MAX_ANALYZED_GAME_IDS) {
    return { ok: false, error: `gameIds must contain ${MAX_ANALYZED_GAME_IDS} ids or fewer` };
  }
  if (gameIds.some((gameId) => gameId.length > MAX_GAME_ID_LENGTH)) {
    return { ok: false, error: `Each game id must be ${MAX_GAME_ID_LENGTH} characters or fewer` };
  }

  return { ok: true, gameIds };
}
