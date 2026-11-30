import type { SupabaseClient } from "@supabase/supabase-js";

import * as gameAnalysisRepo from "@/features/game-analysis/repository/game-analysis.repository";
import type { CreateGameAnalysisData } from "@/features/game-analysis/types/create-game-analysis-data";
import type { GameAnalysis } from "@/features/game-analysis/types/game-analysis";
import type { GameAnalysisSource } from "@/features/game-analysis/types/game-analysis-source";

export async function getGameAnalysis(
  supabase: SupabaseClient,
  userId: string,
  source: GameAnalysisSource,
  gameId: string,
): Promise<GameAnalysis | null> {
  return gameAnalysisRepo.findByUserSourceAndGameId(supabase, userId, source, gameId);
}

export async function hasGameAnalysis(
  supabase: SupabaseClient,
  userId: string,
  source: GameAnalysisSource,
  gameId: string,
): Promise<boolean> {
  return gameAnalysisRepo.existsByUserSourceAndGameId(supabase, userId, source, gameId);
}

// ================================================================================================
// Her oyun id'si için analizi var mı: { [gameId]: boolean }. Oyun listesi tek istekle işaretlenir.
// ================================================================================================
export async function getAnalyzedGames(
  supabase: SupabaseClient,
  userId: string,
  source: GameAnalysisSource,
  gameIds: string[],
): Promise<Record<string, boolean>> {
  const analyzed = await gameAnalysisRepo.findAnalyzedGameIds(supabase, userId, source, gameIds);
  return Object.fromEntries(gameIds.map((gameId) => [gameId, analyzed.has(gameId)]));
}

// ================================================================================================
// Oyun analizini DB'ye kaydetmek için repo ile konuşur.
// ================================================================================================
export async function saveGameAnalysis(
  supabase: SupabaseClient,
  data: CreateGameAnalysisData,
): Promise<GameAnalysis | null> {
  return gameAnalysisRepo.upsert(supabase, data);
}

export async function deleteGameAnalysis(supabase: SupabaseClient, id: string): Promise<boolean> {
  return gameAnalysisRepo.remove(supabase, id);
}
