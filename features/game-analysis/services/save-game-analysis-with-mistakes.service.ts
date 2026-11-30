import type { SupabaseClient } from "@supabase/supabase-js";

import type { GameAnalysisMistake } from "@/features/game-analysis-mistakes/types/game-analysis-mistake";
import { toGameAnalysisWithMistakes } from "@/features/game-analysis/mapper/game-analysis.mapper";
import { getFavoritedMistakeIds } from "@/features/game-analysis/services/get-favorited-mistake-ids.service";
import {
  deleteGameAnalysis,
  hasGameAnalysis,
  saveGameAnalysis,
} from "@/features/game-analysis/services/save-game-analysis.service";
import { saveReviewQuestions } from "@/features/game-analysis/services/save-review-questions.service";
import type { GameAnalysisResponseData } from "@/features/game-analysis/types/game-analysis-response-data";
import type { GameAnalysisSource } from "@/features/game-analysis/types/game-analysis-source";
import type { GameAnalysisWithMistakes } from "@/features/game-analysis/types/game-analysis-with-mistakes";

/**
 * Saves an on-device analysis and the player's review questions together. If the questions fail, an analysis created
 * by this call is deleted again: kept without them, the game would read as "no mistakes" and never be offered for
 * analysis again. An analysis that existed before is kept, with the questions it already had.
 */
export async function saveGameAnalysisWithMistakes(input: {
  supabase: SupabaseClient;
  userId: string;
  username: string;
  pgn: string;
  /** Key of the analysis row; every analysis is stored as "chesscom", Lichess games included. */
  source: GameAnalysisSource;
  /** The platform the game was played on, saved on each mistake (getGamePlatform). */
  platform: GameAnalysisSource;
  gameId: string;
  analysis: GameAnalysisResponseData;
}): Promise<GameAnalysisWithMistakes> {
  const { supabase, userId, source, gameId, analysis } = input;

  const existed = await hasGameAnalysis(supabase, userId, source, gameId);
  const saved = await saveGameAnalysis(supabase, { userId, gameId, source, data: analysis });
  if (!saved) throw new Error("Failed to save game analysis");

  let questions: GameAnalysisMistake[];
  try {
    questions = await saveReviewQuestions({
      supabase,
      userId,
      username: input.username,
      pgn: input.pgn,
      source: input.platform,
      gameId,
      gameAnalysisId: saved.id,
      moments: analysis.criticalMoments,
    });
  } catch (error) {
    if (!existed) await deleteGameAnalysis(supabase, saved.id);
    throw error;
  }

  return toGameAnalysisWithMistakes(
    analysis.moveCount,
    analysis.criticalMoments,
    questions,
    await getFavoritedMistakeIds(supabase, userId, questions),
  );
}
