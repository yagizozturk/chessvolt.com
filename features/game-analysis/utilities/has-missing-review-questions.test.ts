import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { GameAnalysisMistake } from "@/features/game-analysis-mistakes/types/game-analysis-mistake";
import { getMovesFromPgn } from "@/lib/chess/getMovesFromPgn";

import type { CriticalMoment } from "../types/critical-moment";
import { hasMissingReviewQuestions } from "./has-missing-review-questions";

const PGN = '[White "Me"]\n[Black "Opponent"]\n[Result "1-0"]\n\n1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0';
const moves = getMovesFromPgn(PGN)!;

function moment(ply: number, overrides: Partial<CriticalMoment> = {}): CriticalMoment {
  const move = moves[ply];
  return {
    ply,
    fen: move.fenBefore,
    playedUci: move.playedUci,
    playedSan: move.playedSan,
    bestUci: "g1f3",
    bestSan: "Nf3",
    beforeCp: 30,
    afterCp: -200,
    deltaCp: -230,
    quality: "mistake",
    mate: null,
    turn: move.turn,
    ...overrides,
  };
}

const question: GameAnalysisMistake = {
  id: "question-1",
  userId: "user-1",
  gameAnalysisId: "analysis-1",
  moveSequenceId: "sequence-1",
  gameId: "game-1",
  source: "chesscom",
  title: "Played Bc4",
  ply: 2,
  quality: "mistake",
  createdAt: "2026-11-24T12:00:00.000Z",
  updatedAt: "2026-11-24T12:00:00.000Z",
};

describe("hasMissingReviewQuestions", () => {
  // White's 2. Bc4 is the player's mistake.
  const playerMistake = moment(2);

  it("is true when the player's mistakes have no saved questions", () => {
    assert.equal(hasMissingReviewQuestions({ criticalMoments: [playerMistake], questions: [] }, "w"), true);
  });

  it("is false once the questions are saved", () => {
    assert.equal(hasMissingReviewQuestions({ criticalMoments: [playerMistake], questions: [question] }, "w"), false);
  });

  it("is false when only the opponent made mistakes", () => {
    const opponentMistake = moment(5, { bestUci: "g7g6", bestSan: "g6", quality: "blunder" });

    assert.equal(hasMissingReviewQuestions({ criticalMoments: [opponentMistake], questions: [] }, "w"), false);
  });

  it("is false when the engine had no better move to ask for", () => {
    const withoutBestMove = moment(2, { bestUci: "", bestSan: "" });

    assert.equal(hasMissingReviewQuestions({ criticalMoments: [withoutBestMove], questions: [] }, "w"), false);
  });

  it("is false when the player's color is unknown", () => {
    assert.equal(hasMissingReviewQuestions({ criticalMoments: [playerMistake], questions: [] }, null), false);
  });
});
