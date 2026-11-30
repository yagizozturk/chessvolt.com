import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { getGamePlatform } from "./get-game-platform";

const CHESSCOM_ID = "1f0a2c3e-4b5d-11ef-8a7b-6cfe544c0428";
const LICHESS_ID = "q7ZvsdUF";
const MOVES = "\n\n1. e4 e5 *";

describe("getGamePlatform", () => {
  it("reads the platform from the PGN's Site tag", () => {
    assert.equal(getGamePlatform(CHESSCOM_ID, `[Event "Live Chess"]\n[Site "Chess.com"]${MOVES}`), "chesscom");
    assert.equal(
      getGamePlatform(LICHESS_ID, `[Event "Rated blitz game"]\n[Site "https://lichess.org/${LICHESS_ID}"]${MOVES}`),
      "lichess",
    );
  });

  it("trusts the Site tag over the shape of the id", () => {
    assert.equal(getGamePlatform("abcdefgh", `[Site "Chess.com"]${MOVES}`), "chesscom");
    assert.equal(getGamePlatform(CHESSCOM_ID, `[Site "https://lichess.org/abcdefgh"]${MOVES}`), "lichess");
  });

  it("falls back to the id: a uuid is Chess.com, 8 letters and digits are Lichess", () => {
    assert.equal(getGamePlatform(CHESSCOM_ID, `[White "Me"]${MOVES}`), "chesscom");
    assert.equal(getGamePlatform(LICHESS_ID, `[Site "?"]${MOVES}`), "lichess");
  });

  it('keeps "chesscom" when nothing tells', () => {
    assert.equal(getGamePlatform("example-game-1", `[White "Me"]${MOVES}`), "chesscom");
  });
});
