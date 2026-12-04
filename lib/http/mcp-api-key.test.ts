import { withMcpAuth } from "mcp-handler";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import { verifyMcpApiKey } from "./mcp-api-key";

const KEYS = ["MCP_API_KEY", "PUZZLE_IMPORT_API_KEY"] as const;

function request(authorization?: string): Request {
  return new Request("https://example.test/http/mcp", {
    method: "POST",
    headers: authorization === undefined ? {} : { authorization },
  });
}

/** The route's wrapping, around a stand-in for the MCP handler. */
const handler = withMcpAuth(async () => new Response("reached", { status: 200 }), verifyMcpApiKey, {
  required: true,
});

describe("MCP API key", () => {
  const original = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));

  beforeEach(() => {
    process.env.MCP_API_KEY = "mcp-secret";
    process.env.PUZZLE_IMPORT_API_KEY = "import-secret";
  });

  afterEach(() => {
    for (const key of KEYS) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  });

  it("verifyMcpApiKey returns auth info only for MCP_API_KEY", () => {
    assert.equal(verifyMcpApiKey(request(), "mcp-secret")?.token, "mcp-secret");
    assert.equal(verifyMcpApiKey(request(), "wrong"), undefined);
    assert.equal(verifyMcpApiKey(request(), undefined), undefined);
    assert.equal(verifyMcpApiKey(request(), "import-secret"), undefined);
  });

  it("passes a request with the right Bearer token to the MCP handler", async () => {
    const res = await handler(request("Bearer mcp-secret"));
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "reached");
  });

  it("answers 401 without a token", async () => {
    const res = await handler(request());
    assert.equal(res.status, 401);
    assert.match(res.headers.get("www-authenticate") ?? "", /^Bearer /);
  });

  it("answers 401 for a wrong token, a non-Bearer header or the admin import key", async () => {
    for (const authorization of ["Bearer wrong", "mcp-secret", "Basic mcp-secret", "Bearer import-secret"]) {
      assert.equal((await handler(request(authorization))).status, 401, authorization);
    }
  });

  it("answers 401 for every token when MCP_API_KEY is not set", async () => {
    delete process.env.MCP_API_KEY;
    assert.equal((await handler(request("Bearer mcp-secret"))).status, 401);
    assert.equal((await handler(request("Bearer "))).status, 401);

    process.env.MCP_API_KEY = "";
    assert.equal((await handler(request("Bearer "))).status, 401);
  });
});
