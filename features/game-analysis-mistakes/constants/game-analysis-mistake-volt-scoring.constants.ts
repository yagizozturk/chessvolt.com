import type { SequenceVoltScoring } from "@/components/calculator/volt-calculator/get-sequence-volt-score";
import { DEFAULT_PUZZLE_RATING } from "@/features/puzzle/constants/puzzle-rating.constants";

// Hata sekansları tek hamle; kendi rating'leri olmadığından puzzle varsayılan rating'iyle puanlanır (volt-tracker.service).
export const MISTAKE_VOLT_SCORING: SequenceVoltScoring = { totalMoveCount: 1, rating: DEFAULT_PUZZLE_RATING };
