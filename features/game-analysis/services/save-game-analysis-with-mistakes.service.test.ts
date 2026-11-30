import { createClient } from "@supabase/supabase-js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { type TestContext, after, before, describe, it } from "node:test";

import { getMovesFromPgn } from "@/lib/chess/getMovesFromPgn";

import type { CriticalMoment } from "../types/critical-moment";
import { saveGameAnalysisWithMistakes } from "./save-game-analysis-with-mistakes.service";

type Row = Record<string, unknown>;
type PostgrestError = { code: string; details: string | null; hint: string | null; message: string };

const SUPABASE_URL = "http://supabase.test";
const USER_ID = "3d1f0a52-6c1e-4b8e-9a77-2f5c1e0b9a10";
const GAME_ID = "game-1";

// What production answered on 2026-11-24: the code wrote move_sequences.user_id before that column's migration ran.
const MISSING_USER_ID_COLUMN: PostgrestError = {
  code: "PGRST204",
  details: null,
  hint: null,
  message: "Could not find the 'user_id' column of 'move_sequences' in the schema cache",
};

const QUALITY_CHECK_VIOLATION: PostgrestError = {
  code: "23514",
  details: null,
  hint: null,
  message:
    'new row for relation "game_analysis_mistakes" violates check constraint "game_analysis_mistakes_quality_check"',
};

const PGN = '[White "Me"]\n[Black "Opponent"]\n[Result "1-0"]\n\n1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0';
const moves = getMovesFromPgn(PGN)!;

function moment(ply: number, bestUci: string, quality: CriticalMoment["quality"]): CriticalMoment {
  const move = moves[ply];
  return {
    ply,
    fen: move.fenBefore,
    playedUci: move.playedUci,
    playedSan: move.playedSan,
    bestUci,
    bestSan: bestUci,
    beforeCp: 30,
    afterCp: -200,
    deltaCp: -230,
    quality,
    mate: null,
    turn: move.turn,
  };
}

// The player's (White's) 2. Bc4 and 3. Qh5, and the opponent's 3...Nf6.
const analysis = {
  moveCount: moves.length,
  depth: 20,
  criticalMoments: [moment(2, "g1f3", "mistake"), moment(4, "b1c3", "miss"), moment(5, "g7g6", "blunder")],
};

const now = () => new Date().toISOString();

function analysisRow() {
  return {
    id: randomUUID(),
    user_id: USER_ID,
    game_id: GAME_ID,
    source: "chesscom",
    data: analysis,
    created_at: now(),
    updated_at: now(),
  };
}

function sequenceRow(bestUci: string) {
  return {
    id: randomUUID(),
    user_id: USER_ID,
    initial_fen: moves[2].fenBefore,
    moves: bestUci,
    pgn: null,
    display_fen: moves[2].fenBefore,
    goals: null,
    created_at: now(),
    updated_at: now(),
  };
}

function questionRow(ply: number, gameAnalysisId: string, moveSequenceId: string) {
  return {
    id: randomUUID(),
    user_id: USER_ID,
    game_analysis_id: gameAnalysisId,
    move_sequence_id: moveSequenceId,
    game_id: GAME_ID,
    source: "chesscom",
    title: `Played ${moves[ply].playedSan}`,
    ply,
    quality: "mistake",
    created_at: now(),
    updated_at: now(),
  };
}

// ================================================================================================
// Just enough PostgREST for these services: eq and in filters, insert, upsert on on_conflict, delete.
// Both the user's client and the service role client (createAdminClient) send their requests here.
// ================================================================================================
const QUERY_OPTIONS = new Set(["select", "order", "on_conflict", "columns", "limit"]);

function matchesFilter(value: unknown, filter: string): boolean {
  if (filter.startsWith("eq.")) return String(value) === filter.slice("eq.".length);
  if (filter.startsWith("in.(")) {
    const items = filter.slice("in.(".length, -1).split(",");
    return items.map((item) => item.replace(/^"(.*)"$/, "$1")).includes(String(value));
  }
  throw new Error(`The fake PostgREST does not support the filter ${filter}`);
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function createFakePostgrest(seed: Record<string, Row[]>, rejectWrites: Record<string, PostgrestError>) {
  const tables = new Map(Object.entries(seed).map(([table, rows]) => [table, [...rows]]));
  const rows = (table: string) => tables.get(table) ?? [];

  async function fetch(input: string | URL | Request, init: RequestInit = {}): Promise<Response> {
    const url = new URL(input instanceof Request ? input.url : input);
    const table = url.pathname.replace("/rest/v1/", "");
    const method = init.method ?? "GET";
    const filters = [...url.searchParams].filter(([name]) => !QUERY_OPTIONS.has(name));
    const matches = (row: Row) => filters.every(([column, filter]) => matchesFilter(row[column], filter));

    if (method === "GET") return json(200, rows(table).filter(matches));

    if (method === "DELETE") {
      tables.set(
        table,
        rows(table).filter((row) => !matches(row)),
      );
      return new Response(null, { status: 204 });
    }

    const rejection = rejectWrites[table];
    if (rejection) return json(400, rejection);

    const conflictColumns = url.searchParams.get("on_conflict")?.split(",") ?? [];
    const written = [JSON.parse(String(init.body))].flat().map((values: Row) => {
      const existing = conflictColumns.length
        ? rows(table).find((row) => conflictColumns.every((column) => row[column] === values[column]))
        : undefined;
      if (existing) return Object.assign(existing, values, { updated_at: now() });

      const row = { id: randomUUID(), created_at: now(), updated_at: now(), ...values };
      tables.set(table, [...rows(table), row]);
      return row;
    });

    const single = new Headers(init.headers).get("Accept") === "application/vnd.pgrst.object+json";
    return json(201, single ? written[0] : written);
  }

  return { fetch, rows };
}

function useFakePostgrest(
  t: TestContext,
  options: { seed?: Record<string, Row[]>; rejectWrites?: Record<string, PostgrestError> } = {},
) {
  const db = createFakePostgrest(options.seed ?? {}, options.rejectWrites ?? {});
  t.mock.method(globalThis, "fetch", db.fetch);
  // The repositories log the errors these tests cause on purpose.
  if (options.rejectWrites) t.mock.method(console, "error", () => undefined);
  return db;
}

function save(username = "Me", platform: "chesscom" | "lichess" = "chesscom") {
  const supabase = createClient(SUPABASE_URL, "anon-key", {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  return saveGameAnalysisWithMistakes({
    supabase,
    userId: USER_ID,
    username,
    pgn: PGN,
    source: "chesscom",
    platform,
    gameId: GAME_ID,
    analysis,
  });
}

function setEnv(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

describe("saveGameAnalysisWithMistakes", () => {
  const env = {
    url: process.env.NEXT_PUBLIC_SUPABASE_URL,
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };

  before(() => {
    setEnv("NEXT_PUBLIC_SUPABASE_URL", SUPABASE_URL);
    setEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-key");
  });

  after(() => {
    setEnv("NEXT_PUBLIC_SUPABASE_URL", env.url);
    setEnv("SUPABASE_SERVICE_ROLE_KEY", env.serviceRoleKey);
  });

  it("saves a question with its own move sequence for each of the player's mistakes", async (t) => {
    const db = useFakePostgrest(t);

    const saved = await save();

    assert.deepEqual(
      saved.questions.map((question) => [question.ply, question.quality]),
      [
        [2, "mistake"],
        [4, "mistake"],
      ],
    );
    assert.deepEqual(
      db.rows("move_sequences").map((row) => [row.user_id, row.moves]),
      [
        [USER_ID, "g1f3"],
        [USER_ID, "b1c3"],
      ],
    );
    assert.deepEqual(
      saved.questions.map((question) => question.moveSequenceId),
      db.rows("move_sequences").map((row) => row.id),
    );
  });

  it("fails instead of reporting no mistakes when the move sequences cannot be saved", async (t) => {
    const db = useFakePostgrest(t, { rejectWrites: { move_sequences: MISSING_USER_ID_COLUMN } });

    await assert.rejects(save(), { message: "Failed to save the review questions" });

    assert.deepEqual(db.rows("game_analysis_mistakes"), []);
    // A new analysis is not kept without its questions, so the game can be analyzed again.
    assert.deepEqual(db.rows("game_analyses"), []);
  });

  it("keeps an analysis saved before when the new questions fail", async (t) => {
    const earlier = analysisRow();
    const db = useFakePostgrest(t, {
      seed: { game_analyses: [earlier] },
      rejectWrites: { move_sequences: MISSING_USER_ID_COLUMN },
    });

    await assert.rejects(save(), { message: "Failed to save the review questions" });

    assert.deepEqual(
      db.rows("game_analyses").map((row) => row.id),
      [earlier.id],
    );
  });

  it("removes only the move sequences it created when the questions cannot be saved", async (t) => {
    // 2. Bc4 has a question and a sequence from an earlier analysis; 3. Qh5 gets a new sequence.
    const earlier = analysisRow();
    const earlierSequence = sequenceRow("g1f3");
    const db = useFakePostgrest(t, {
      seed: {
        game_analyses: [earlier],
        move_sequences: [earlierSequence],
        game_analysis_mistakes: [questionRow(2, earlier.id, earlierSequence.id)],
      },
      rejectWrites: { game_analysis_mistakes: QUALITY_CHECK_VIOLATION },
    });

    await assert.rejects(save(), { message: "Failed to save the review questions" });

    assert.deepEqual(
      db.rows("move_sequences").map((row) => row.id),
      [earlierSequence.id],
    );
    assert.equal(db.rows("game_analysis_mistakes").length, 1);
  });

  it("saves the game's platform on the mistakes and keeps the analysis under its chesscom key", async (t) => {
    const db = useFakePostgrest(t);

    const saved = await save("Me", "lichess");

    assert.deepEqual(
      saved.questions.map((question) => question.source),
      ["lichess", "lichess"],
    );
    assert.deepEqual(
      db.rows("game_analyses").map((row) => row.source),
      ["chesscom"],
    );
  });

  it("saves the analysis without questions when no username is sent", async (t) => {
    const db = useFakePostgrest(t);

    const saved = await save("");

    assert.deepEqual(saved.questions, []);
    assert.equal(db.rows("game_analyses").length, 1);
    assert.deepEqual(db.rows("move_sequences"), []);
  });
});
