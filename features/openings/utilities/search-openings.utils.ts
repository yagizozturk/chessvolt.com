import type { Opening } from "@/features/openings/types/opening";

/**
 * Folds text for a forgiving, case-insensitive match: Turkish dotted/dotless i (İ, I, ı) all become "i",
 * other diacritics are dropped (ş→s, ç→c, ğ→g, ö→o, ü→u, é→e), and hyphens or underscores count as spaces
 * so "ruy-lopez" matches "Ruy Lopez".
 */
export function foldSearchText(text: string): string {
  return text
    .replace(/[İIı]/g, "i")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Openings whose name, slug or type contains `query` (folded); all openings when `query` is blank. */
export function searchOpenings(openings: Opening[], query: string | undefined, limit: number): Opening[] {
  const needle = foldSearchText(query ?? "");
  const matches = needle
    ? openings.filter((opening) =>
        [opening.name, opening.slug, opening.type].some((field) => field && foldSearchText(field).includes(needle)),
      )
    : openings;
  return matches.slice(0, limit);
}
