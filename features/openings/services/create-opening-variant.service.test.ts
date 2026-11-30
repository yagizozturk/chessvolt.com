import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { SupabaseClient } from "@supabase/supabase-js";

import { createOpeningVariantFromPgn, parseCreateOpeningVariantBody } from "./create-opening-variant.service";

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

describe("parseCreateOpeningVariantBody", () => {
  it("fills defaults for the optional fields", () => {
    assert.deepEqual(parseCreateOpeningVariantBody({ openingId: OPENING_ID, pgn: "1. e4 e5" }), {
      ok: true,
      input: {
        openingId: OPENING_ID,
        pgn: "1. e4 e5",
        title: null,
        description: null,
        initialPly: 0,
        displayPly: 0,
        sortKey: null,
        initialFen: null,
        displayFen: null,
        goals: undefined,
      },
    });
  });

  it("keeps the given fields and trims strings", () => {
    const goals = { mainIdea: "Control the centre", plys: [] };
    const parsed = parseCreateOpeningVariantBody({
      openingId: OPENING_ID,
      pgn: "1. e4 e5 2. Nf3",
      title: "  Main line ",
      description: "",
      initialPly: 2,
      displayPly: 3,
      sortKey: 7,
      goals,
    });

    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(parsed.input.title, "Main line");
    assert.equal(parsed.input.description, null);
    assert.equal(parsed.input.initialPly, 2);
    assert.equal(parsed.input.displayPly, 3);
    assert.equal(parsed.input.sortKey, 7);
    assert.equal(parsed.input.goals, goals);
  });

  it("refuses a body that is not an object", () => {
    for (const body of [null, [], "x", 1]) {
      assert.deepEqual(parseCreateOpeningVariantBody(body), {
        ok: false,
        error: "Request body must be a JSON object.",
      });
    }
  });

  it("requires openingId and pgn", () => {
    assert.deepEqual(parseCreateOpeningVariantBody({ pgn: "1. e4" }), { ok: false, error: "openingId is required." });
    assert.deepEqual(parseCreateOpeningVariantBody({ openingId: OPENING_ID }), {
      ok: false,
      error: "PGN is required.",
    });
  });

  it("refuses wrongly typed optional fields", () => {
    const base = { openingId: OPENING_ID, pgn: "1. e4" };
    assert.deepEqual(parseCreateOpeningVariantBody({ ...base, title: 5 }), {
      ok: false,
      error: "title must be a string or null.",
    });
    for (const value of [-1, 1.5, "2"]) {
      assert.deepEqual(parseCreateOpeningVariantBody({ ...base, initialPly: value }), {
        ok: false,
        error: "initialPly must be a non-negative integer.",
      });
    }
    assert.deepEqual(parseCreateOpeningVariantBody({ ...base, sortKey: "3" }), {
      ok: false,
      error: "sortKey must be a non-negative integer.",
    });
  });
});

describe("createOpeningVariantFromPgn", () => {
  it("refuses a blank openingId or pgn", async () => {
    const blankOpening = await createOpeningVariantFromPgn(noDatabase, { openingId: " ", pgn: "1. e4" });
    assert.equal(blankOpening.ok === false && blankOpening.code, "missing_opening_id");

    const blankPgn = await createOpeningVariantFromPgn(noDatabase, { openingId: OPENING_ID, pgn: "  " });
    assert.equal(blankPgn.ok === false && blankPgn.code, "missing_pgn");
  });

  it("refuses a PGN with no moves after initialPly", async () => {
    const illegal = await createOpeningVariantFromPgn(noDatabase, { openingId: OPENING_ID, pgn: "1. e5 e4" });
    assert.equal(illegal.ok === false && illegal.code, "invalid_pgn");

    const tooShort = await createOpeningVariantFromPgn(noDatabase, {
      openingId: OPENING_ID,
      pgn: "1. e4 e5",
      initialPly: 2,
    });
    assert.equal(tooShort.ok === false && tooShort.code, "invalid_pgn");
  });

  it("refuses goals that are not an overlay object", async () => {
    for (const goals of ["{not json", [], { plys: "x" }]) {
      const result = await createOpeningVariantFromPgn(noDatabase, {
        openingId: OPENING_ID,
        pgn: "1. e4 e5",
        goals,
      });
      assert.equal(result.ok === false && result.code, "invalid_goals", JSON.stringify(goals));
    }
  });
});
