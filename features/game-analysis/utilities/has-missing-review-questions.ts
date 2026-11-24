import type { GameAnalysisWithMistakes } from "@/features/game-analysis/types/game-analysis-with-mistakes";
import { getReviewQuestionQuality } from "@/features/game-analysis/utilities/get-review-question-quality";

/**
 * True when the analysis has the player's mistakes but none of them was saved as a question, as a failed save can
 * leave it. Such a game would read as "no mistakes", so it is offered for analysis again.
 */
export function hasMissingReviewQuestions(
  analysis: Pick<GameAnalysisWithMistakes, "criticalMoments" | "questions">,
  playerColor: "w" | "b" | null,
): boolean {
  if (!playerColor || analysis.questions.length > 0) return false;
  return analysis.criticalMoments.some((moment) => getReviewQuestionQuality(moment, playerColor) !== null);
}
