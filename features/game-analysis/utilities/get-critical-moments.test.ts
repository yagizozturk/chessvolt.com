import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { getMovesFromPgn } from "@/lib/chess/getMovesFromPgn";
import { getTerminalScore, mateToWhiteCp } from "@/lib/engine/engine-score";

import { type ScoredPosition, getCriticalMoments } from "./get-critical-moments";

// Reported on 2026-11-24: White, a queen and a knight up, played 42. gxh4?? and was mated by 42...Rd1#.
const PGN = [
  '[SetUp "1"]',
  '[FEN "6Q1/2b5/3r3k/1p6/1Pp1p1pp/4P1P1/4NPP1/6K1 w - - 0 42"]',
  '[WhiteElo "1352"]',
  '[BlackElo "1406"]',
  '[Result "0-1"]',
  "",
  "42. gxh4 Rd1# 0-1",
].join("\n");
const moves = getMovesFromPgn(PGN)!;

describe("getCriticalMoments", () => {
  it("marks a move from a winning position into mate in one as a blunder", () => {
    // The web's engine (Stockfish 19 lite) at depth 20: +7.95 with 42. Qf8+, and mate in one after 42. gxh4.
    const scores: ScoredPosition[] = [
      { whiteCp: 795, mate: null, bestUci: "g8f8", bestSan: "Qf8+" },
      { whiteCp: mateToWhiteCp(-1), mate: -1, bestUci: "d6d1", bestSan: "Rd1#" },
      { ...getTerminalScore(moves[1].fenAfter)!, bestUci: null, bestSan: null },
    ];

    const moments = getCriticalMoments(moves, scores, { w: 1352, b: 1406 });

    assert.deepEqual(
      moments.map(({ ply, playedSan, quality, bestSan }) => ({ ply, playedSan, quality, bestSan })),
      [{ ply: 0, playedSan: "gxh4", quality: "blunder", bestSan: "Qf8+" }],
    );
  });
});
