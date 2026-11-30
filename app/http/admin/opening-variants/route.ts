import {
  type CreateOpeningVariantErrorCode,
  createOpeningVariantFromPgn,
  parseCreateOpeningVariantBody,
} from "@/features/openings/services/create-opening-variant.service";
import { isAdminApiKeyAuthorized } from "@/lib/http/admin-api-key";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

const STATUS_BY_ERROR_CODE: Record<CreateOpeningVariantErrorCode, number> = {
  missing_opening_id: 400,
  missing_pgn: 400,
  invalid_pgn: 400,
  invalid_goals: 400,
  opening_not_found: 404,
  create_failed: 500,
};

export async function POST(req: Request) {
  if (!isAdminApiKeyAuthorized(req)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }

  const parsed = parseCreateOpeningVariantBody(body);
  if (!parsed.ok) {
    return Response.json({ error: parsed.error }, { status: 400 });
  }

  const result = await createOpeningVariantFromPgn(createAdminClient(), parsed.input);
  if (!result.ok) {
    return Response.json({ error: result.error }, { status: STATUS_BY_ERROR_CODE[result.code] ?? 500 });
  }

  return Response.json({ variantId: result.variantId }, { status: 201 });
}
