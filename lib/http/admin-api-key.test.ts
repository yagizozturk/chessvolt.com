import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import { isAdminApiKeyAuthorized } from "./admin-api-key";

function request(authorization?: string): Request {
  return new Request("https://example.test/http/admin/puzzles", {
    method: "POST",
    headers: authorization === undefined ? {} : { authorization },
  });
}

describe("isAdminApiKeyAuthorized", () => {
  const original = process.env.PUZZLE_IMPORT_API_KEY;

  beforeEach(() => {
    process.env.PUZZLE_IMPORT_API_KEY = "secret-key";
  });

  afterEach(() => {
    if (original === undefined) delete process.env.PUZZLE_IMPORT_API_KEY;
    else process.env.PUZZLE_IMPORT_API_KEY = original;
  });

  it("accepts the configured key as a Bearer token", () => {
    assert.equal(isAdminApiKeyAuthorized(request("Bearer secret-key")), true);
    assert.equal(isAdminApiKeyAuthorized(request("bearer  secret-key ")), true);
  });

  it("refuses a wrong, missing or non-Bearer key", () => {
    assert.equal(isAdminApiKeyAuthorized(request("Bearer wrong")), false);
    assert.equal(isAdminApiKeyAuthorized(request()), false);
    assert.equal(isAdminApiKeyAuthorized(request("secret-key")), false);
  });

  it("refuses everything when the key is not configured", () => {
    delete process.env.PUZZLE_IMPORT_API_KEY;
    assert.equal(isAdminApiKeyAuthorized(request("Bearer ")), false);
    assert.equal(isAdminApiKeyAuthorized(request("Bearer secret-key")), false);
  });
});
