# ChessVolt admin import API

Endpoints for import scripts that add content without the admin panel. They are not part of the mobile API
(`docs/mobile-api.md`) and are not called by signed-in users.

Last updated: 2026-12-02.

## Basics

| Item     | Value                                                                                               |
| -------- | --------------------------------------------------------------------------------------------------- |
| Base URL | `https://www.chessvolt.com` in production; `http://localhost:3000` against `next dev`               |
| Auth     | `Authorization: Bearer <PUZZLE_IMPORT_API_KEY>`; one key for every `/http/admin/*` endpoint         |
| Writes   | With the Supabase service role, so RLS does not apply; content is owned by no user                  |
| Errors   | `{ "error": "<message>" }`; `401` for a missing or wrong key, also when the key is not configured  |

The key check lives in `lib/http/admin-api-key.ts`.

---

## `POST /http/admin/opening-variants`

Creates one opening variant (and its move sequence) from an annotated PGN. It does the same work as the admin
form at `/admin/openings/variants/new`; both use `features/openings/services/create-opening-variant.service.ts`.

### Body

| Field         | Type             | Required | Notes                                                                                     |
| ------------- | ---------------- | -------- | ----------------------------------------------------------------------------------------- |
| `openingId`   | string (uuid)    | yes      | The opening in `openings` that the variant belongs to                                     |
| `pgn`         | string           | yes      | Annotated PGN; Lichess comments (`[%cal]`, `[%csl]`, text) become goals per ply            |
| `title`       | string \| null   | no       |                                                                                           |
| `description` | string \| null   | no       |                                                                                           |
| `initialPly`  | integer ≥ 0      | no       | Default `0`. Moves before this ply are setup; the user plays from here                    |
| `displayPly`  | integer ≥ 0      | no       | Default `0`. Position shown on cards                                                      |
| `sortKey`     | integer ≥ 0      | no       | Default: the opening's highest `sort_key` + 1                                             |
| `initialFen`  | string \| null   | no       | Overrides the FEN computed at `initialPly`                                                |
| `displayFen`  | string \| null   | no       | Overrides the FEN computed at `displayPly`                                                |
| `goals`       | object           | no       | Overlay `{ mainIdea?, plys: [{ ply, move?, title?, strategy?, takeaway?, checkpointMessage? }] }`; fills prose and strategy on the goals built from the PGN, matched by `ply`, then by `move` |

```json
{
  "openingId": "8b0e4f2a-8f37-4d1c-9a3e-0c6f0d1f2a3b",
  "pgn": "1. e4 e5 2. Nf3 { [%cal Gf3e5] Attack e5 } Nc6 3. Bb5",
  "title": "Ruy Lopez",
  "goals": { "mainIdea": "Pressure the knight that defends e5", "plys": [] }
}
```

### Responses

| Status | Body                     | When                                                                        |
| ------ | ------------------------ | --------------------------------------------------------------------------- |
| `201`  | `{ "variantId": "…" }`   | Created                                                                     |
| `400`  | `{ "error": "…" }`       | Body is not a JSON object, a field has the wrong type, `openingId` or `pgn` is blank, the PGN has no legal moves after `initialPly`, or `goals` is not an overlay object |
| `404`  | `{ "error": "…" }`       | No opening with `openingId`; nothing is written                             |
| `500`  | `{ "error": "…" }`       | The insert failed                                                           |

```bash
curl -X POST https://www.chessvolt.com/http/admin/opening-variants \
  -H "Authorization: Bearer $PUZZLE_IMPORT_API_KEY" \
  -H "Content-Type: application/json" \
  -d @variant.json
```

---

## `POST /http/admin/puzzles`

Creates one puzzle from a PGN and a ply selection. Shares `features/puzzle/services/create-puzzle-from-ply.service.ts`
with the admin form at `/admin/puzzles/new/pgn-ply`.

Body: `pgn` (required), `initialPly`, `displayPly`, `endPly` (integers), `title` (required), `rating`, `popularity`,
`themes` (theme slugs), `studyId`, `goals`, `isActive` (default `true`).

Responses: `201 { "puzzleId": "…" }`; `400` for invalid input; `422` when the puzzle was saved but could not be linked
to `studyId`; `500` when the insert or theme sync failed.

---

## MCP server

`/http/mcp` is an MCP server, so you can add opening variants to ChessVolt from a Claude chat by adding it as a custom
connector. It is separate from the `/http/admin/*` endpoints and has its own key.

| Item      | Value                                                                                                   |
| --------- | ------------------------------------------------------------------------------------------------------- |
| URL       | `https://www.chessvolt.com/http/mcp`; `http://localhost:3000/http/mcp` against `next dev`               |
| Transport | Streamable HTTP, stateless. No SSE and no Redis. Serves MCP `2026-07-28` and falls back for 2025-era clients |
| Auth      | `Authorization: Bearer <MCP_API_KEY>` on every request; `401` with a `WWW-Authenticate` challenge otherwise, also when `MCP_API_KEY` is not set. `PUZZLE_IMPORT_API_KEY` is not accepted |
| Writes    | Live database, with the Supabase service role, like the admin endpoints                                |

Code: `app/http/mcp/route.ts` (built with `mcp-handler` 2.x), tools in `features/openings/mcp/opening-mcp-tools.ts`,
key check in `lib/http/mcp-api-key.ts`.

### Tools

| Tool                     | Input                                    | Result                                                                                       |
| ------------------------ | ---------------------------------------- | -------------------------------------------------------------------------------------------- |
| `list_openings`          | `query?` (string)                        | Up to 50 openings as `{ id, name, slug, type }`. `query` matches name, slug or type; case, Turkish letters (İ/ı/ş/ç/ğ/ö/ü) and other accents are ignored. Read-only |
| `create_opening_variant` | The body of `POST /http/admin/opening-variants` | `{ "variantId": "…" }`; on failure the admin endpoint's error message, as a tool error (`isError: true`) |

`create_opening_variant` runs the same validation (`parseCreateOpeningVariantBody`) and service
(`createOpeningVariantFromPgn`) as the admin endpoint. Its input schema also requires `openingId` to have the uuid
format, and `goals` to be an object (the admin endpoint also takes a JSON string).

### Generate the key

```bash
openssl rand -hex 32
```

Put it in Vercel as `MCP_API_KEY` (Production, plus Preview if you want to try a preview deployment) and redeploy.
For local testing, put it in `.env.local`.

### Add it to Claude

Claude can send a fixed `Authorization` header only from the **Request headers** section of the connector dialog.
That section is in beta for a limited set of organizations. If your dialog does not show it, Claude cannot use this
key; the server would need OAuth instead.

1. Open Customize → Connectors (`https://claude.ai/customize/connectors`), click **+ Add**, then **Add custom connector**.
   On Team or Enterprise, an Owner does this in Organization settings → Connectors → **Add** → **Custom**.
2. Name: `ChessVolt`. URL: `https://www.chessvolt.com/http/mcp`. Click **Continue**.
3. **Authentication**: **No sign-in**.
4. **Request headers** (under **Advanced** if everything is on one screen): header `authorization`, value
   `Bearer <MCP_API_KEY>`. Claude sends the value as typed, so include `Bearer `. Mark it **Required**.
5. Click **Add**. In a chat, enable it from **+** → **Connectors**.

The header cannot be edited later. To rotate the key, change `MCP_API_KEY` in Vercel, redeploy, then remove and add
the connector again.

### Test with MCP Inspector

```bash
npx @modelcontextprotocol/inspector
```

In the Inspector, choose transport **Streamable HTTP**, URL `http://localhost:3000/http/mcp`, and add the header
`Authorization: Bearer <MCP_API_KEY>`. **List Tools** should show both tools. Without the header, or with a wrong key,
the connection fails with `401`.

Or with curl:

```bash
curl -X POST http://localhost:3000/http/mcp \
  -H "Authorization: Bearer $MCP_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "MCP-Protocol-Version: 2025-06-18" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_openings","arguments":{"query":"sicil"}}}'
```

`create_opening_variant` writes to whatever database `.env.local` points at, so do not call it from the Inspector
against production unless you mean to add the variant.
