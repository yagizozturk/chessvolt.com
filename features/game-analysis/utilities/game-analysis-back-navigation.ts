// ==================================================================
// Oyun analizi sayfasına nereden gelindiği (?from=). Geri butonu ve
// son dialog kullanıcıyı geldiği sayfaya döndürür.
// ==================================================================
export type GameAnalysisFrom = "favorites";

export function parseGameAnalysisFrom(from?: string | null): GameAnalysisFrom | undefined {
  if (from === "favorites") return "favorites";
  return undefined;
}

export function getGameAnalysisBackNavigation(from?: GameAnalysisFrom | null): { path: string; label: string } {
  if (from === "favorites") return { path: "/volt-tracker", label: "Back to Volt Tracker" };
  return { path: "/game-analysis", label: "Back to analysis" };
}
