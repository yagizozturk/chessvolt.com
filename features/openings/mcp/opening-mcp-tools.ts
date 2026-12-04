/**
 * MCP tools for writing opening content from a Claude chat (served at `/http/mcp`, see docs/admin-api.md).
 * `create_opening_variant` runs the same validation and service as `POST /http/admin/opening-variants`.
 */
import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import {
  createOpeningVariantFromPgn,
  parseCreateOpeningVariantBody,
} from "@/features/openings/services/create-opening-variant.service";
import { getAllOpenings } from "@/features/openings/services/openings.service";
import { searchOpenings } from "@/features/openings/utilities/search-openings.utils";

export const LIST_OPENINGS_LIMIT = 50;

export const listOpeningsInputSchema = z.object({
  query: z
    .string()
    .optional()
    .describe(
      'Optional search text, matched against the opening name, slug and type; case and accents are ignored (e.g. "sicil", "ruy lopez", "italian"). Leave out to list openings alphabetically.',
    ),
});

const nonNegativeInteger = z.number().int().min(0);

const goalsOverlaySchema = z.object({
  mainIdea: z.string().optional().describe("One or two sentences: the overall plan of the variant."),
  plys: z
    .array(
      z.object({
        ply: z
          .number()
          .describe(
            "Goal ply of the player's move: 1 for the player's first move after initialPly, 3 for the second, 5 for the third, and so on.",
          ),
        move: z
          .string()
          .optional()
          .describe('The player\'s move in UCI (e.g. "g1f3"); used to match when no goal has this ply.'),
        title: z.string().optional(),
        strategy: z.string().optional().describe("Replaces the strategy text taken from the PGN comment."),
        takeaway: z.string().optional(),
        checkpointMessage: z.string().optional(),
      }),
    )
    .describe("Per-move prose. Use [] when only mainIdea is given."),
});

/** Mirrors the body of `POST /http/admin/opening-variants` (docs/admin-api.md). */
export const createOpeningVariantInputSchema = z.object({
  openingId: z
    .guid()
    .describe("id of the parent opening in the openings table. Get it from list_openings; never guess it."),
  pgn: z
    .string()
    .describe(
      "Annotated PGN of the line. Lichess comments become the variant's goals: text in { } becomes the strategy for that move, [%cal Gg1f3] arrows and [%csl Rd4] square highlights become its board visuals. The side with more comments is the side the user plays.",
    ),
  title: z.string().nullable().optional().describe('Variant title, e.g. "Main line with 4...Nf6".'),
  description: z.string().nullable().optional(),
  initialPly: nonNegativeInteger
    .nullable()
    .optional()
    .describe(
      "Default 0. Number of half-moves played automatically as setup before the user takes over: 0 = the user plays from move 1; 4 = 1.e4 e5 2.Nf3 Nc6 are set up and the user plays from move 3. The PGN must have moves after this ply.",
    ),
  displayPly: nonNegativeInteger
    .nullable()
    .optional()
    .describe(
      "Default 0. Half-move whose position is shown on the variant's card (0 = starting position). Usually the position that characterises the line.",
    ),
  sortKey: nonNegativeInteger
    .nullable()
    .optional()
    .describe("Order within the opening. Leave out to append after the opening's existing variants."),
  initialFen: z.string().nullable().optional().describe("Rarely needed: overrides the FEN computed at initialPly."),
  displayFen: z.string().nullable().optional().describe("Rarely needed: overrides the FEN computed at displayPly."),
  goals: goalsOverlaySchema
    .nullable()
    .optional()
    .describe(
      "Optional prose layered on the goals built from the PGN comments. Moves, arrows and highlights always come from the PGN.",
    ),
});

export type CreateOpeningVariantToolInput = z.infer<typeof createOpeningVariantInputSchema>;

function textResult(value: unknown, isError = false): CallToolResult {
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return isError ? { content: [{ type: "text", text }], isError: true } : { content: [{ type: "text", text }] };
}

export async function runListOpenings(supabase: SupabaseClient, query: string | undefined): Promise<CallToolResult> {
  const openings = searchOpenings(await getAllOpenings(supabase), query, LIST_OPENINGS_LIMIT);
  return textResult(openings.map(({ id, name, slug, type }) => ({ id, name, slug, type })));
}

/** Same steps as the admin route: `parseCreateOpeningVariantBody`, then `createOpeningVariantFromPgn`. */
export async function runCreateOpeningVariant(
  supabase: SupabaseClient,
  args: CreateOpeningVariantToolInput,
): Promise<CallToolResult> {
  const parsed = parseCreateOpeningVariantBody(args);
  if (!parsed.ok) return textResult(parsed.error, true);

  const result = await createOpeningVariantFromPgn(supabase, parsed.input);
  if (!result.ok) return textResult(result.error, true);

  return textResult({ variantId: result.variantId });
}

const LIST_OPENINGS_DESCRIPTION = `List ChessVolt openings (the parents of opening variants), at most ${LIST_OPENINGS_LIMIT}, as JSON objects with id, name, slug and type. Read-only.

Call this before create_opening_variant to find the openingId. If several openings match, ask the user which one they mean instead of picking one.`;

const CREATE_OPENING_VARIANT_DESCRIPTION = `Create one opening variant in ChessVolt from an annotated PGN. This writes to the LIVE production database immediately and the variant becomes visible to users; there is no draft or undo here. Confirm the opening, title and line with the user before calling, and call once per variant (a retry after success creates a duplicate).

Steps:
1. Find openingId with list_openings.
2. Send the PGN of the line. Lichess-style comments turn into goals per move: the text in { } becomes the strategy shown for that move, [%cal ...] becomes arrows and [%csl ...] becomes highlighted squares. Comments from a Lichess study export can be passed as they are.
3. initialPly = how many half-moves are played automatically before the user starts; displayPly = which half-move's position is shown on the card. Both default to 0.

Returns {"variantId": "..."} on success. On failure returns the same error message as the admin API (for example "Opening not found." or "PGN could not be parsed or has no moves after initialPly."); fix the input and retry.`;

export function registerOpeningMcpTools(server: McpServer, getSupabase: () => SupabaseClient): void {
  server.registerTool(
    "list_openings",
    {
      title: "List openings",
      description: LIST_OPENINGS_DESCRIPTION,
      inputSchema: listOpeningsInputSchema,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ query }) => runListOpenings(getSupabase(), query),
  );

  server.registerTool(
    "create_opening_variant",
    {
      title: "Create opening variant",
      description: CREATE_OPENING_VARIANT_DESCRIPTION,
      inputSchema: createOpeningVariantInputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => runCreateOpeningVariant(getSupabase(), args),
  );
}
