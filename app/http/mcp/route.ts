import { createMcpHandler, withMcpAuth } from "mcp-handler";

import { registerOpeningMcpTools } from "@/features/openings/mcp/opening-mcp-tools";
import { verifyMcpApiKey } from "@/lib/http/mcp-api-key";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

/**
 * MCP server for a Claude custom connector (docs/admin-api.md#mcp-server). Stateless Streamable HTTP;
 * mcp-handler 2.x has no SSE transport, so no Redis is needed. Every request needs
 * `Authorization: Bearer <MCP_API_KEY>`.
 */
const mcpHandler = createMcpHandler(
  (server) => {
    registerOpeningMcpTools(server, createAdminClient);
  },
  { serverInfo: { name: "chessvolt", version: "1.0.0" } },
);

const handler = withMcpAuth(mcpHandler, verifyMcpApiKey, { required: true });

export { handler as DELETE, handler as GET, handler as POST };
