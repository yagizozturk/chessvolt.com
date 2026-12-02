"use client";

import { useParams, useSearchParams } from "next/navigation";

import GameAnalysisController from "@/features/game-analysis/components/game-analysis-controller";
import { usePlatformGames } from "@/features/game-analysis/hooks/use-platform-games";
import { parseGameAnalysisFrom } from "@/features/game-analysis/utilities/game-analysis-back-navigation";

export default function GameAnalysisGamePage() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const initialMistakeId = searchParams.get("mistakeId");
  const from = parseGameAnalysisFrom(searchParams.get("from"));
  const { findGame, chessComUsername, lichessUsername } = usePlatformGames();
  const game = findGame(params.id);
  const username = game?.source === "lichess" ? lichessUsername : chessComUsername;

  return (
    <GameAnalysisController
      gameId={params.id}
      game={game}
      username={username}
      initialMistakeId={initialMistakeId}
      from={from}
    />
  );
}
