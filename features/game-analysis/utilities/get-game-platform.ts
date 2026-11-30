import type { GameAnalysisSource } from "@/features/game-analysis/types/game-analysis-source";

const PGN_SITE_TAG = /^\s*\[Site\s+"([^"]*)"\s*\]/im;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Lichess oyun id'leri 8 karakter: https://lichess.org/{id}
const LICHESS_GAME_ID = /^[A-Za-z0-9]{8}$/;

/**
 * The platform a game was played on. The PGN's Site tag decides ("Chess.com" or "https://lichess.org/{id}"); without
 * it, the game id's shape does (Chess.com uuid or 8-character Lichess id). Anything else stays "chesscom", the value
 * every row had before platforms were told apart.
 */
export function getGamePlatform(gameId: string, pgn: string): GameAnalysisSource {
  const site = pgn.match(PGN_SITE_TAG)?.[1].toLowerCase() ?? "";
  if (site.includes("lichess.org")) return "lichess";
  if (site.includes("chess.com")) return "chesscom";

  if (UUID.test(gameId)) return "chesscom";
  if (LICHESS_GAME_ID.test(gameId)) return "lichess";
  return "chesscom";
}
