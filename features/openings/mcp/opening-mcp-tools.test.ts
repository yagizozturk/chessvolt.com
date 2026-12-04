import type { SupabaseClient } from "@supabase/supabase-js";
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  LIST_OPENINGS_LIMIT,
  createOpeningVariantInputSchema,
  listOpeningsInputSchema,
  runCreateOpeningVariant,
  runListOpenings,
} from "./opening-mcp-tools";

/** Any database call fails the test: these cases must be refused before anything is read or written. */
const noDatabase = new Proxy(
  {},
  {
    get() {
      throw new Error("The database must not be touched.");
    },
  },
) as SupabaseClient;

const OPENING_ID = "8b0e4f2a-8f37-4d1c-9a3e-0c6f0d1f2a3b";

function parse(input: unknown) {
  return createOpeningVariantInputSchema.safeParse(input);
}

function text(result: { content: unknown }): string {
  return (result.content as { type: string; text: string }[])[0]!.text;
}

describe("createOpeningVariantInputSchema", () => {
  it("accepts the documented body", () => {
    const result = parse({
      openingId: OPENING_ID,
      pgn: "1. e4 e5 2. Nf3 { [%cal Gf3e5] Attack e5 } Nc6 3. Bb5",
      title: "Ruy Lopez",
      description: null,
      initialPly: 2,
      displayPly: 5,
      sortKey: 0,
      initialFen: null,
      displayFen: null,
      goals: { mainIdea: "Pressure the knight that defends e5", plys: [{ ply: 1, move: "g1f3", strategy: "…" }] },
    });
    assert.equal(result.success, true);
  });

  it("requires openingId and pgn", () => {
    assert.equal(parse({ pgn: "1. e4" }).success, false);
    assert.equal(parse({ openingId: OPENING_ID }).success, false);
    assert.equal(parse({ openingId: OPENING_ID, pgn: "1. e4" }).success, true);
  });

  it("requires openingId to be a uuid and pgn to be a string", () => {
    assert.equal(parse({ openingId: "ruy-lopez", pgn: "1. e4" }).success, false);
    assert.equal(parse({ openingId: 42, pgn: "1. e4" }).success, false);
    assert.equal(parse({ openingId: OPENING_ID, pgn: ["1. e4"] }).success, false);
  });

  it("takes non-negative integers or null for the ply and sort fields", () => {
    for (const key of ["initialPly", "displayPly", "sortKey"]) {
      assert.equal(parse({ openingId: OPENING_ID, pgn: "1. e4", [key]: null }).success, true, key);
      assert.equal(parse({ openingId: OPENING_ID, pgn: "1. e4", [key]: -1 }).success, false, key);
      assert.equal(parse({ openingId: OPENING_ID, pgn: "1. e4", [key]: 1.5 }).success, false, key);
      assert.equal(parse({ openingId: OPENING_ID, pgn: "1. e4", [key]: "2" }).success, false, key);
    }
  });

  it("takes a string or null for the text fields", () => {
    for (const key of ["title", "description", "initialFen", "displayFen"]) {
      assert.equal(parse({ openingId: OPENING_ID, pgn: "1. e4", [key]: null }).success, true, key);
      assert.equal(parse({ openingId: OPENING_ID, pgn: "1. e4", [key]: 7 }).success, false, key);
    }
  });

  it("takes goals only as an overlay object", () => {
    assert.equal(parse({ openingId: OPENING_ID, pgn: "1. e4", goals: { plys: [] } }).success, true);
    assert.equal(parse({ openingId: OPENING_ID, pgn: "1. e4", goals: [] }).success, false);
    assert.equal(parse({ openingId: OPENING_ID, pgn: "1. e4", goals: { plys: "none" } }).success, false);
  });
});

describe("listOpeningsInputSchema", () => {
  it("takes an optional string query", () => {
    assert.equal(listOpeningsInputSchema.safeParse({}).success, true);
    assert.equal(listOpeningsInputSchema.safeParse({ query: "sicil" }).success, true);
    assert.equal(listOpeningsInputSchema.safeParse({ query: 3 }).success, false);
  });
});

describe("runCreateOpeningVariant", () => {
  it("returns the admin API's error message as a tool error", async () => {
    const blankPgn = await runCreateOpeningVariant(noDatabase, { openingId: OPENING_ID, pgn: "   " });
    assert.equal(blankPgn.isError, true);
    assert.equal(text(blankPgn), "PGN is required.");

    const noMoves = await runCreateOpeningVariant(noDatabase, { openingId: OPENING_ID, pgn: "1. e4", initialPly: 1 });
    assert.equal(noMoves.isError, true);
    assert.equal(text(noMoves), "PGN could not be parsed or has no moves after initialPly.");
  });
});

describe("runListOpenings", () => {
  function fakeSupabase(rows: { id: string; name: string; slug: string | null; type: string | null }[]) {
    return {
      from(table: string) {
        assert.equal(table, "openings");
        return { select: () => ({ order: async () => ({ data: rows, error: null }) }) };
      },
    } as unknown as SupabaseClient;
  }

  it("returns id, name, slug and type of the matching openings", async () => {
    const supabase = fakeSupabase([
      { id: "1", name: "İtalyan Oyunu", slug: "italyan-oyunu", type: "white" },
      { id: "2", name: "Sicilian Defense", slug: "sicilian-defense", type: "black" },
    ]);

    const result = await runListOpenings(supabase, "ITALYAN");
    assert.equal(result.isError, undefined);
    assert.deepEqual(JSON.parse(text(result)), [
      { id: "1", name: "İtalyan Oyunu", slug: "italyan-oyunu", type: "white" },
    ]);
  });

  it(`returns at most ${LIST_OPENINGS_LIMIT} openings`, async () => {
    const rows = Array.from({ length: 60 }, (_, i) => ({
      id: String(i),
      name: `Opening ${i}`,
      slug: null,
      type: null,
    }));
    const result = await runListOpenings(fakeSupabase(rows), undefined);
    assert.equal(JSON.parse(text(result)).length, LIST_OPENINGS_LIMIT);
  });
});
