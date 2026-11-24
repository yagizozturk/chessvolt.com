import type { SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";

import {
  getGameAnalysisMistakesByGameId,
  upsertGameAnalysisMistakes,
} from "@/features/game-analysis-mistakes/services/game-analysis-mistake.service";
import type {
  GameAnalysisMistake,
  GameAnalysisMistakePayload,
  GameAnalysisMistakeQuality,
} from "@/features/game-analysis-mistakes/types/game-analysis-mistake";
import type { CriticalMoment } from "@/features/game-analysis/types/critical-moment";
import type { GameAnalysisSource } from "@/features/game-analysis/types/game-analysis-source";
import { createMoveSequences, deleteMoveSequences } from "@/features/move-sequence/services/move-sequence.service";
import type { CreateMoveSequenceInput } from "@/features/move-sequence/types/move-sequence";
import { getPlayerColorFromPgn } from "@/lib/chess/getPlayerColorFromPgn";
import { createAdminClient } from "@/lib/supabase/admin";

const SAVE_REVIEW_QUESTIONS_ERROR = "Failed to save the review questions";

// The DB check constraint only allows mistake | blunder; the miss label lives in the analysis JSON.
function toQuestionQuality(quality: CriticalMoment["quality"]): GameAnalysisMistakeQuality | null {
  if (quality === "blunder") return "blunder";
  if (quality === "mistake" || quality === "miss") return "mistake";
  return null;
}

/**
 * Turns the player's own critical moments into review questions, each with a move sequence to practise.
 * Saves all of them or throws: a partial or empty result would make the game read as "no mistakes".
 */
export async function saveReviewQuestions(input: {
  supabase: SupabaseClient;
  userId: string;
  username: string;
  pgn: string;
  source: GameAnalysisSource;
  gameId: string;
  gameAnalysisId: string;
  moments: CriticalMoment[];
}): Promise<GameAnalysisMistake[]> {
  const userColor = getPlayerColorFromPgn(input.pgn, input.username);
  if (!userColor) return [];

  // ================================================================================================
  // Varmı bu kaıt kontrolü. Flatmap ile boş datalar temizlenir.
  // ================================================================================================
  const existing = await getGameAnalysisMistakesByGameId(input.supabase, input.userId, input.gameId);
  const sequenceIdByPly = new Map(
    existing.flatMap((question) => (question.moveSequenceId ? [[question.ply, question.moveSequenceId] as const] : [])),
  );

  const mistakesToSave: GameAnalysisMistakePayload[] = [];
  const sequencesToCreate: CreateMoveSequenceInput[] = []; // Her bir hatadaki hamle için moveSequence üretiriz ünkü volt-score larını takip etmek için. moveSequenceId si ile attempt yazıcaz.

  // ================================================================================================
  // moveSequence ve mistakes datası arraylere eklenir.
  // ================================================================================================
  for (const moment of input.moments) {
    const bestUci = moment.bestUci.trim();
    const quality = toQuestionQuality(moment.quality);
    if (moment.turn !== userColor || !bestUci || !quality) continue;

    let moveSequenceId = sequenceIdByPly.get(moment.ply);
    if (!moveSequenceId) {
      moveSequenceId = randomUUID();
      sequencesToCreate.push({
        id: moveSequenceId,
        // Service role ile yazılır: sahip, istekteki veriden değil oturumdaki kullanıcıdan (route'un auth.user.id'si) gelir.
        userId: input.userId,
        initialFen: moment.fen,
        displayFen: moment.fen,
        moves: bestUci,
      });
    }

    mistakesToSave.push({
      userId: input.userId,
      gameAnalysisId: input.gameAnalysisId,
      moveSequenceId,
      gameId: input.gameId,
      source: input.source,
      title: moment.playedSan ? `Played ${moment.playedSan}` : "Original game move",
      ply: moment.ply,
      quality,
    });
  }

  if (mistakesToSave.length === 0) return [];

  // ================================================================================================
  // moveSequence ve mistakes datası için servis çalıştırılır. Repository'ler hatayı loglayıp boş döner;
  // eksik sonuç burada hataya çevrilir.
  // ================================================================================================
  const admin = createAdminClient();

  // Tek insert: sequence'lerin ya hepsi oluşur ya hiçbiri.
  const created = await createMoveSequences(admin, sequencesToCreate);
  if (created.length !== sequencesToCreate.length) throw new Error(SAVE_REVIEW_QUESTIONS_ERROR);

  const saved = await upsertGameAnalysisMistakes(input.supabase, mistakesToSave);
  if (saved.length !== mistakesToSave.length) {
    // Yeni sequence'lere bağlı bir hata yok; boşta kalmasınlar diye silinirler.
    await deleteMoveSequences(
      admin,
      created.map((sequence) => sequence.id),
    );
    throw new Error(SAVE_REVIEW_QUESTIONS_ERROR);
  }

  // Eklenen kayıtlar geri döndürülür.
  return saved.sort((a, b) => a.ply - b.ply);
}
