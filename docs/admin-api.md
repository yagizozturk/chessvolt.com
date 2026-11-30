# ChessVolt admin import API

Endpoints for import scripts that add content without the admin panel. They are not part of the mobile API
(`docs/mobile-api.md`) and are not called by signed-in users.

Last updated: 2026-11-30.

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
