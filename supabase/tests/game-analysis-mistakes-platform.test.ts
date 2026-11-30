/**
 * 20261130120000_game_analysis_mistakes_lichess_source.sql: mistakes of Lichess games, saved as "chesscom" before,
 * get source "lichess". Chess.com rows and other ids are left alone.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";

import { type TestDatabase, applyMigrations, createEmptyDatabase } from "./helpers/test-database";

const MIGRATION = "20261130120000_game_analysis_mistakes_lichess_source.sql";
const userId = randomUUID();
const GAME_IDS = {
  chesscom: "1f0a2c3e-4b5d-11ef-8a7b-6cfe544c0428",
  lichess: "q7ZvsdUF",
  other: "example-game-1",
};

let db: TestDatabase;

async function sourceOf(gameId: string): Promise<string> {
  const [row] = await db.query<{ source: string }>(
    "select source from public.game_analysis_mistakes where game_id = $1",
    [gameId],
  );
  return row.source;
}

before(async () => {
  db = await createEmptyDatabase();
  await applyMigrations(db, { before: MIGRATION });

  await db.query("insert into auth.users (id) values ($1)", [userId]);
  for (const gameId of Object.values(GAME_IDS)) {
    await db.query(
      "insert into public.game_analysis_mistakes (user_id, game_id, source, title, ply, quality) " +
        "values ($1, $2, 'chesscom', 'Played Nf3', 2, 'mistake')",
      [userId, gameId],
    );
  }

  await applyMigrations(db, { from: MIGRATION, shim: false });
});

after(async () => {
  await db?.close();
});

describe(MIGRATION, () => {
  it("marks mistakes of 8-character Lichess game ids as lichess", async () => {
    assert.equal(await sourceOf(GAME_IDS.lichess), "lichess");
  });

  it("leaves Chess.com uuids and other ids as chesscom", async () => {
    assert.equal(await sourceOf(GAME_IDS.chesscom), "chesscom");
    assert.equal(await sourceOf(GAME_IDS.other), "chesscom");
  });

  it("can run again", async () => {
    await applyMigrations(db, { from: MIGRATION, shim: false });
    assert.equal(await sourceOf(GAME_IDS.lichess), "lichess");
  });
});
