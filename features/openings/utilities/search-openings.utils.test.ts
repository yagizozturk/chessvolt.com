import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Opening } from "@/features/openings/types/opening";

import { foldSearchText, searchOpenings } from "./search-openings.utils";

function opening(name: string, slug: string | null = null, type: string | null = null): Opening {
  return {
    id: name,
    name,
    slug,
    description: null,
    type,
    displayFen: "",
    coverImageUrl: null,
    coverImageColor: null,
    createdAt: "",
  };
}

const OPENINGS = [
  opening("İtalyan Oyunu", "italyan-oyunu", "white"),
  opening("Sicilian Defense", "sicilian-defense", "black"),
  opening("Şah Hint Savunması", null, "black"),
  opening("Ruy Lopez", "ruy-lopez", "white"),
];

describe("foldSearchText", () => {
  it("folds Turkish letters, accents, case and separators", () => {
    assert.equal(foldSearchText("İTALYAN"), "italyan");
    assert.equal(foldSearchText("ıtalyan"), "italyan");
    assert.equal(foldSearchText("Şah Hint Savunması"), "sah hint savunmasi");
    assert.equal(foldSearchText("Réti  Opening"), "reti opening");
    assert.equal(foldSearchText("ruy-lopez_main"), "ruy lopez main");
  });
});

describe("searchOpenings", () => {
  it("returns everything up to the limit for a blank query", () => {
    assert.equal(searchOpenings(OPENINGS, undefined, 50).length, 4);
    assert.equal(searchOpenings(OPENINGS, "  ", 2).length, 2);
  });

  it("matches name, slug and type without regard to case or Turkish characters", () => {
    const names = (query: string) => searchOpenings(OPENINGS, query, 50).map((o) => o.name);

    assert.deepEqual(names("italyan"), ["İtalyan Oyunu"]);
    assert.deepEqual(names("SAVUNMASI"), ["Şah Hint Savunması"]);
    assert.deepEqual(names("sah hint"), ["Şah Hint Savunması"]);
    assert.deepEqual(names("ruy lopez"), ["Ruy Lopez"]);
    assert.deepEqual(names("sicilian-def"), ["Sicilian Defense"]);
    assert.deepEqual(names("black"), ["Sicilian Defense", "Şah Hint Savunması"]);
    assert.deepEqual(names("caro"), []);
  });
});
