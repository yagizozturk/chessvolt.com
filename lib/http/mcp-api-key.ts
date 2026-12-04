import type { AuthInfo } from "@modelcontextprotocol/server";

import { secretMatches } from "@/lib/http/admin-api-key";

/**
 * Token check for the MCP endpoint (`/http/mcp`), passed to `withMcpAuth` from `mcp-handler`.
 * The connector authenticates with `Authorization: Bearer <MCP_API_KEY>`; this is a separate key from
 * `PUZZLE_IMPORT_API_KEY` so either can be rotated on its own. Returning `undefined` makes `withMcpAuth`
 * (with `required: true`) answer 401.
 */
export function verifyMcpApiKey(_req: Request, bearerToken?: string): AuthInfo | undefined {
  if (!secretMatches(bearerToken, process.env.MCP_API_KEY)) return undefined;

  return { token: bearerToken!, clientId: "chessvolt-mcp-api-key", scopes: [] };
}
