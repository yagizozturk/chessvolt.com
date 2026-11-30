import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseGameIdsQuery } from "./parse-game-ids-query";

describe("parseGameIdsQuery", () => {
  it("splits, trims and drops empty items and duplicates, keeping the order", () => {
    assert.deepEqual(parseGameIdsQuery(" b , a,,b, c ,"), { ok: true, gameIds: ["b", "a", "c"] });
  });

  it("requires at least one id", () => {
    for (const value of [null, "", " , ,"]) {
      assert.deepEqual(parseGameIdsQuery(value), { ok: false, error: "gameIds is required" });
    }
  });

  it("accepts 50 ids and refuses 51", () => {
    const ids = (count: number) => Array.from({ length: count }, (_, index) => `game${index}`).join(",");

    assert.equal(parseGameIdsQuery(ids(50)).ok, true);
    assert.deepEqual(parseGameIdsQuery(ids(51)), { ok: false, error: "gameIds must contain 50 ids or fewer" });
  });

  it("refuses an id longer than 100 characters", () => {
    assert.deepEqual(parseGameIdsQuery(`ok,${"x".repeat(101)}`), {
      ok: false,
      error: "Each game id must be 100 characters or fewer",
    });
  });
});
