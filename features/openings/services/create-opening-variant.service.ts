import type { SupabaseClient } from "@supabase/supabase-js";

import {
  createOpeningVariant,
  getMaxSortKeyByOpeningId,
  getOpeningById,
} from "@/features/openings/services/openings.service";
import { getFenFromPgnAtPly } from "@/lib/chess/getFenFromPgnAtPly";
import { getUciMovesFromPgnAfterPly } from "@/lib/chess/getUciMovesFromPgnAfterPly";
import { buildMoveGoalsFromPgnComments, normalizeLichessPgnComments } from "@/lib/chess/parse-pgn-visual-comments";
import {
  mergeGoalsWithOverlay,
  parseGoalsOverlay,
  parseGoalsOverlayJson,
} from "@/lib/move-sequence-goals/merge-goals-overlay";

const DEFAULT_START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

export type CreateOpeningVariantFromPgnInput = {
  openingId: string;
  /** Annotated PGN; Lichess-style comments are normalized and turned into goals. */
  pgn: string;
  title?: string | null;
  description?: string | null;
  initialPly?: number;
  displayPly?: number;
  /** Omitted or null → one after the opening's current highest sort key. */
  sortKey?: number | null;
  initialFen?: string | null;
  displayFen?: string | null;
  /** Goals overlay (prose + strategy per ply) as an object or a JSON string. */
  goals?: unknown;
};

export type CreateOpeningVariantErrorCode =
  | "missing_opening_id"
  | "missing_pgn"
  | "invalid_pgn"
  | "invalid_goals"
  | "opening_not_found"
  | "create_failed";

export type CreateOpeningVariantResult =
  | { ok: true; variantId: string; openingId: string }
  | { ok: false; error: string; code: CreateOpeningVariantErrorCode };

export type ParseCreateOpeningVariantBodyResult =
  | { ok: true; input: CreateOpeningVariantFromPgnInput }
  | { ok: false; error: string };

function isOptionalString(value: unknown): boolean {
  return value === undefined || value === null || typeof value === "string";
}

function isOptionalNonNegativeInteger(value: unknown): boolean {
  return value === undefined || value === null || (Number.isInteger(value) && (value as number) >= 0);
}

function optionalString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

export function parseCreateOpeningVariantBody(body: unknown): ParseCreateOpeningVariantBodyResult {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, error: "Request body must be a JSON object." };
  }
  const raw = body as Record<string, unknown>;

  if (typeof raw.openingId !== "string") {
    return { ok: false, error: "openingId is required." };
  }
  if (typeof raw.pgn !== "string") {
    return { ok: false, error: "PGN is required." };
  }
  for (const key of ["title", "description", "initialFen", "displayFen"] as const) {
    if (!isOptionalString(raw[key])) {
      return { ok: false, error: `${key} must be a string or null.` };
    }
  }
  for (const key of ["initialPly", "displayPly", "sortKey"] as const) {
    if (!isOptionalNonNegativeInteger(raw[key])) {
      return { ok: false, error: `${key} must be a non-negative integer.` };
    }
  }

  return {
    ok: true,
    input: {
      openingId: raw.openingId,
      pgn: raw.pgn,
      title: optionalString(raw.title),
      description: optionalString(raw.description),
      initialPly: (raw.initialPly as number | null | undefined) ?? 0,
      displayPly: (raw.displayPly as number | null | undefined) ?? 0,
      sortKey: (raw.sortKey as number | null | undefined) ?? null,
      initialFen: optionalString(raw.initialFen),
      displayFen: optionalString(raw.displayFen),
      goals: raw.goals,
    },
  };
}

function parseGoalsInput(goals: unknown) {
  if (goals === undefined || goals === null) return { overlay: null, error: null };
  if (typeof goals === "string") return parseGoalsOverlayJson(goals);
  return parseGoalsOverlay(goals);
}

export async function createOpeningVariantFromPgn(
  supabase: SupabaseClient,
  input: CreateOpeningVariantFromPgnInput,
): Promise<CreateOpeningVariantResult> {
  const openingId = input.openingId.trim();
  if (!openingId) {
    return { ok: false, error: "openingId is required.", code: "missing_opening_id" };
  }

  const rawPgn = input.pgn.trim();
  if (!rawPgn) {
    return { ok: false, error: "PGN is required.", code: "missing_pgn" };
  }

  const initialPly = input.initialPly ?? 0;
  const displayPly = input.displayPly ?? 0;
  const pgn = normalizeLichessPgnComments(rawPgn);
  const moves = getUciMovesFromPgnAfterPly(pgn, initialPly);
  if (!moves) {
    return { ok: false, error: "PGN could not be parsed or has no moves after initialPly.", code: "invalid_pgn" };
  }

  const initialFen = input.initialFen?.trim() || getFenFromPgnAtPly(pgn, initialPly) || DEFAULT_START_FEN;
  const displayFen = input.displayFen?.trim() || getFenFromPgnAtPly(pgn, displayPly) || null;

  const { overlay, error: goalsError } = parseGoalsInput(input.goals);
  if (goalsError) {
    return { ok: false, error: goalsError, code: "invalid_goals" };
  }
  const goals = mergeGoalsWithOverlay(
    buildMoveGoalsFromPgnComments(pgn, initialFen, moves, initialPly),
    overlay,
  );

  // Checked before anything is written, so a bad id does not leave a move sequence behind.
  const opening = await getOpeningById(supabase, openingId);
  if (!opening) {
    return { ok: false, error: "Opening not found.", code: "opening_not_found" };
  }

  const sortKey = input.sortKey ?? (await getMaxSortKeyByOpeningId(supabase, openingId)) + 1;

  const variant = await createOpeningVariant(supabase, {
    openingId,
    sortKey,
    title: input.title?.trim() || null,
    description: input.description?.trim() || null,
    initialPly,
    moves,
    pgn,
    initialFen,
    displayFen,
    goals,
  });
  if (!variant) {
    return { ok: false, error: "Could not create the opening variant.", code: "create_failed" };
  }

  return { ok: true, variantId: variant.id, openingId: variant.openingId };
}
