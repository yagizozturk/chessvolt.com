import type { SupabaseClient } from "@supabase/supabase-js";
import { Calendar, CircleX, Globe } from "lucide-react";
import Link from "next/link";

import DisplayBoard from "@/components/boards/display-board/display-board";
import { getVoltScoresBySequenceId } from "@/components/calculator/volt-calculator/build-volt-scores-by-sequence-id";
import { isValidVoltScore } from "@/components/calculator/volt-calculator/is-valid-volt-score";
import { VoltCalculator } from "@/components/calculator/volt-calculator/volt-calculator";
import { EmptyDataMessage } from "@/components/empty-data-message/empty-data-message";
import { Badge } from "@/components/ui/badge";
import { TooltipProvider } from "@/components/ui/tooltip";
import { GAME_ANALYSIS_MISTAKE_DESCRIPTION_TEMPLATES } from "@/features/game-analysis-mistakes/constants/game-analysis-mistake-description.constants";
import { MISTAKE_VOLT_SCORING } from "@/features/game-analysis-mistakes/constants/game-analysis-mistake-volt-scoring.constants";
import type { GameAnalysisMistake } from "@/features/game-analysis-mistakes/types/game-analysis-mistake";
import type { GameAnalysisSource } from "@/features/game-analysis/types/game-analysis-source";
import type { UserFavoriteWithDetails } from "@/features/user-favorites/types/user-favorite";
import * as attemptService from "@/features/user-sequence-attempt/services/user-sequence-attempt.service";

function getSourcePlatform(source: string): GameAnalysisSource | null {
  const normalizedSource = source.toLowerCase();
  if (normalizedSource.includes("lichess")) return "lichess";
  if (normalizedSource.includes("chess-com") || normalizedSource.includes("chesscom")) return "chesscom";
  return null;
}

function buildGameReviewUrl(question: GameAnalysisMistake) {
  const params = new URLSearchParams({
    source: getSourcePlatform(question.source) ?? question.source,
    mistakeId: question.id,
    from: "favorites",
  });
  return `/game-analysis/${encodeURIComponent(question.gameId)}?${params.toString()}`;
}

function qualityLabel(quality: GameAnalysisMistake["quality"]) {
  return quality === "blunder" ? "Blunder" : "Mistake";
}

function formatDate(dateStr: string) {
  try {
    return new Date(dateStr).toLocaleDateString("en-US", {
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  } catch {
    return dateStr;
  }
}

function sourceLabel(source: string) {
  const platform = getSourcePlatform(source);
  if (platform === "lichess") return "lichess";
  if (platform === "chesscom") return "chess.com";
  return source;
}

function getGameAnalysisMistakeDescription(seed: string) {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return GAME_ANALYSIS_MISTAKE_DESCRIPTION_TEMPLATES[hash % GAME_ANALYSIS_MISTAKE_DESCRIPTION_TEMPLATES.length];
}

export async function UserFavoriteGameAnalysisMistakes({
  favorites,
  userId,
  supabase,
  emptyMessage = "You haven't added any game review questions to Volt Tracker yet.",
  showEmptyMessage = true,
}: {
  favorites: UserFavoriteWithDetails[];
  userId: string;
  supabase: SupabaseClient;
  emptyMessage?: string;
  showEmptyMessage?: boolean;
}) {
  const gameAnalysisMistakeFavorites = favorites.filter(
    (
      favorite,
    ): favorite is UserFavoriteWithDetails & {
      gameAnalysisMistake: NonNullable<UserFavoriteWithDetails["gameAnalysisMistake"]>;
    } => favorite.gameAnalysisMistake != null,
  );

  // ================================================================================================
  // Volt skoru hatanın move sequence'ine kaydedilen attempt'lerden hesaplanır (game-analysis-controller).
  // ================================================================================================
  const mistakeSequenceIds = [
    ...new Set(gameAnalysisMistakeFavorites.flatMap((favorite) => favorite.gameAnalysisMistake.moveSequenceId ?? [])),
  ];

  const mistakeAttempts =
    mistakeSequenceIds.length > 0
      ? await attemptService.getAttemptsByUserAndSequenceIds(supabase, userId, mistakeSequenceIds)
      : [];

  const voltScoresBySequenceId = getVoltScoresBySequenceId(
    mistakeAttempts,
    mistakeSequenceIds.map((sequenceId) => ({ sequenceId, ...MISTAKE_VOLT_SCORING })),
  );

  if (gameAnalysisMistakeFavorites.length === 0) {
    if (!showEmptyMessage) return null;
    return (
      <div>
        <h2 className="mb-3 text-lg font-bold">Game reviews</h2>
        <EmptyDataMessage message={emptyMessage} />
      </div>
    );
  }

  return (
    <div>
      <h2 className="mb-3 text-lg font-bold">Chess.com / Lichess Mistakes</h2>
      <TooltipProvider>
        <div className="page-container-grid-data-layout">
          {gameAnalysisMistakeFavorites.map((favorite) => {
            const { gameAnalysisMistake } = favorite;
            const href = buildGameReviewUrl(gameAnalysisMistake);
            const voltScore = gameAnalysisMistake.moveSequenceId
              ? voltScoresBySequenceId[gameAnalysisMistake.moveSequenceId]
              : null;

            return (
              <Link
                key={favorite.id}
                href={href}
                className="bg-card border-b-card-shadow text-foreground relative flex flex-col rounded-lg border-b-[6px] no-underline"
              >
                <div className="relative flex flex-col items-stretch gap-6 p-6 md:flex-row">
                  <div className="aspect-square w-full shrink-0 self-start md:w-[240px]">
                    <DisplayBoard
                      sourceId={gameAnalysisMistake.id}
                      initialFen={favorite.positionFen ?? undefined}
                      coordinates={false}
                    />
                  </div>
                  <div className="relative flex min-w-0 flex-1 flex-col gap-2">
                    {/* Volt Score */}
                    {isValidVoltScore(voltScore) ? (
                      <div className="absolute right-[-10px] bottom-[-10px] z-10">
                        <VoltCalculator result={voltScore} batteryWidth={110} className="w-fit" />
                      </div>
                    ) : null}
                    <span className="text-xl font-bold">{gameAnalysisMistake.title}</span>
                    <p className="text-muted-foreground hidden text-base md:block">
                      {getGameAnalysisMistakeDescription(gameAnalysisMistake.id)}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="secondary" className="w-fit rounded-xl px-2 py-3">
                        <CircleX className="text-red-500" />
                        <span>{qualityLabel(gameAnalysisMistake.quality)}</span>
                      </Badge>
                      <Badge variant="secondary" className="w-fit rounded-xl px-2 py-3">
                        <Calendar className="text-primary" />
                        <span>{formatDate(gameAnalysisMistake.createdAt)}</span>
                      </Badge>
                      <Badge variant="secondary" className="w-fit rounded-xl px-2 py-3">
                        <Globe className="text-emerald-500" />
                        <span>{sourceLabel(gameAnalysisMistake.source)}</span>
                      </Badge>
                    </div>
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      </TooltipProvider>
    </div>
  );
}
