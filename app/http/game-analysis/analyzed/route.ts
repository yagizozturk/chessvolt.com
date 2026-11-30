import { errorResponse, requireAuth, successResponse, withErrorHandler } from "@/api-client/route-handler";
import { getAnalyzedGames } from "@/features/game-analysis/services/save-game-analysis.service";
import { parseGameIdsQuery } from "@/features/game-analysis/utilities/parse-game-ids-query";

// Diğer game-analysis route'larıyla aynı: analizler platformdan bağımsız bu kaynakla kaydediliyor.
const SOURCE = "chesscom" as const;

// ================================================================================================
// GET /http/game-analysis/analyzed?gameIds=a,b,c
// Oyun listesinin "analiz edildi" işaretleri için: istenen her oyun id'si için { [gameId]: boolean }.
// Sadece oturumdaki kullanıcının analizlerine bakar (RLS + user_id). En fazla 50 id.
// ================================================================================================
async function handleGET(req: Request) {
  const auth = await requireAuth();
  const parsed = parseGameIdsQuery(new URL(req.url).searchParams.get("gameIds"));

  if (!parsed.ok) return errorResponse(parsed.error, 400);

  return successResponse(await getAnalyzedGames(auth.supabase, auth.user.id, SOURCE, parsed.gameIds));
}

export const GET = withErrorHandler(handleGET);
