"use client";

import Lottie from "lottie-react";
import { ChevronLeft, Eye } from "lucide-react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";

import VoltBoard, { type VoltBoardHandle } from "@/components/boards/volt-board/volt-board";
import type { VoltScoreResult } from "@/components/calculator/volt-calculator/volt.types";
import { SolveSuccessDialog } from "@/components/solve-success-dialog/solve-success-dialog";
import { Button } from "@/components/ui/button";
import { Confetti } from "@/components/ui/confetti";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { VoltCoach } from "@/components/volt-coach/volt-coach";
import { MISTAKE_VOLT_SCORING } from "@/features/game-analysis-mistakes/constants/game-analysis-mistake-volt-scoring.constants";
import type { GameAnalysisMistake } from "@/features/game-analysis-mistakes/types/game-analysis-mistake";
import { requestGameAnalysis, requestGameAnalysisInsert } from "@/features/game-analysis/api/analyze-game";
import { BoardPlayerName } from "@/features/game-analysis/components/board-player-name";
import { GameAnalysisMistakeStepper } from "@/features/game-analysis/components/game-analysis-mistake-stepper";
import { GameAnalysisStatus } from "@/features/game-analysis/components/game-analysis-status";
import { SAVED_ANALYSIS_STATUS } from "@/features/game-analysis/constants/game-analysis-status.constants";
import type { CriticalMoment } from "@/features/game-analysis/types/critical-moment";
import type { GameAnalysisWithMistakes } from "@/features/game-analysis/types/game-analysis-with-mistakes";
import type { PlatformGame } from "@/features/game-analysis/types/platform-game";
import { analyzePgnWithStockfish } from "@/features/game-analysis/utilities/analyze-pgn-with-stockfish";
import {
  type GameAnalysisFrom,
  getGameAnalysisBackNavigation,
} from "@/features/game-analysis/utilities/game-analysis-back-navigation";
import { getMistakesByPly } from "@/features/game-analysis/utilities/get-mistakes-by-ply";
import { getRatingLabel } from "@/features/game-analysis/utilities/get-rating-label";
import { hasMissingReviewQuestions } from "@/features/game-analysis/utilities/has-missing-review-questions";
import { MAX_HINT_COUNT } from "@/features/move-sequence/hooks/use-move-sequence-controller";
import { FavoriteButton } from "@/features/user-favorites/components/favorite-button";
import { useSequenceAttempt } from "@/features/user-sequence-attempt/hooks/use-sequence-attempt";
import type { MoveSequenceCompleteDialogStats } from "@/features/user-sequence-attempt/types/sequence-complete-dialog-stats";
import {
  type AttemptPayload,
  createAttemptPayload,
  createSequenceCompleteStats,
} from "@/features/user-sequence-attempt/utilities/create-attempt-payload";
import { updateCorrectStreak } from "@/features/user-sequence-attempt/utilities/update-correct-streak";
import { useIsMobile } from "@/hooks/use-mobile";
import { getPlayerColorFromPgn } from "@/lib/chess/getPlayerColorFromPgn";
import { getTurnLabel } from "@/lib/chess/getTurnLabel";
import { CORRECT_MOVE_HIGHLIGHT_CLEAR_DELAY_MS } from "@/lib/shared/constants/chess";
import type { Move } from "@/lib/shared/types/move";
import type { MoveAttemptPayload } from "@/lib/shared/types/move-attempt-payload";
import animationData from "@/public/images/animations/animation-rocjet-launch.json";

// Diğer iyi hamle success dialog açılmadan önce bu süre kadar board'da kalır.
const ALTERNATIVE_REVEAL_DURATION_MS = 2500;

// Oyuncunun hataları analizde var ama soruları kaydedilmemişse "No mistakes" yerine gösterilir.
const MISSING_QUESTIONS_MESSAGE = "This game's mistakes were not saved. Analyze it again.";

// Oyuncu iki iyi hamleden birini bulunca gösterilecek diğeri.
type AlternativeReveal = { foundSan: string; uci: string; san: string };

function getCoachMessage(moment: CriticalMoment | null, playedMove: string, reveal: AlternativeReveal | null) {
  if (reveal) return `You found ${reveal.foundSan}. ${reveal.san} was also a good move here.`;
  if (!moment) return "Analyze this game to find the moves you missed.";
  if (!playedMove) return "Solve the original game position on the board.";

  const task = moment.alternativeUci
    ? "There are 2 good moves here, find one of them."
    : "Find the best move to play here.";
  return `You played ${playedMove} in the game. ${task}`;
}

type GameAnalysisControllerProps = {
  gameId: string;
  game?: PlatformGame;
  username?: string;
  initialMistakeId?: string | null;
  /** Gelinen sayfa; geri butonu ve son dialog oraya döner. Yoksa oyun listesine döner. */
  from?: GameAnalysisFrom;
};

export default function GameAnalysisController({
  gameId,
  game,
  username = "",
  initialMistakeId,
  from,
}: GameAnalysisControllerProps) {
  const { path: backPath, label: backLabel } = getGameAnalysisBackNavigation(from);
  const router = useRouter();
  const boardRef = useRef<VoltBoardHandle>(null);
  const isMobile = useIsMobile();
  const [isPending, startTransition] = useTransition();
  const solvedRef = useRef(false);
  const [boardKey, setBoardKey] = useState(0);
  const [analysis, setAnalysis] = useState<GameAnalysisWithMistakes | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [analysisEngine, setAnalysisEngine] = useState<"local" | null>(null);
  const [analysisProgress, setAnalysisProgress] = useState<{ completed: number; total: number } | null>(null);
  const [status, setStatus] = useState<string | null>(SAVED_ANALYSIS_STATUS);
  const localAbortRef = useRef<AbortController | null>(null);

  // ================================================================================================
  // Timer ve score tracking için refler.
  // ================================================================================================
  const startedAtRef = useRef<number | null>(null);
  const correctMoveCountRef = useRef(0);
  const wrongMoveCountRef = useRef(0);
  const totalHintCountRef = useRef(0);
  const currentCorrectStreakRef = useRef(0);
  const maxCorrectStreakRef = useRef(0);
  const [hintCount, setHintCount] = useState(0);
  const [solved, setSolved] = useState(false);
  const [successOpen, setSuccessOpen] = useState(false);
  const [completionStats, setCompletionStats] = useState<MoveSequenceCompleteDialogStats | null>(null);
  const [completionVoltScore, setCompletionVoltScore] = useState<VoltScoreResult | null>(null);
  const [isVoltScoreShowing, setIsVoltScoreShowing] = useState(false);
  const [nextMistakeId, setNextMistakeId] = useState<string | null>(null);
  const [alternativeReveal, setAlternativeReveal] = useState<AlternativeReveal | null>(null);
  const successDialogTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Hataları ply ye göre gruplar. Analiz yokken boş kalır.
  const mistakesByPly = useMemo(() => (analysis ? getMistakesByPly(analysis) : []), [analysis]);

  // Ply ye göre gruplanmış hataları döndürür. Sadece hatalar döner.
  const mistakes = useMemo(() => mistakesByPly.map((item) => item.mistake), [mistakesByPly]);

  // Ply ye göre hamleleri döndürür. San formatında. Koç bu durumda ne oynadığını söyler. Played Nf3 gibi.
  const userMoveByPlyWithSan = useMemo(() => {
    if (!analysis) return {};
    return Object.fromEntries(analysis.criticalMoments.map((moment) => [moment.ply, moment.playedSan]));
  }, [analysis]);

  // Miss sadece analiz JSON'unda tutulur, DB'de mistake olarak kayıtlıdır. Etiket buradan okunur.
  const qualityByPly = useMemo(() => {
    if (!analysis) return {};
    return Object.fromEntries(analysis.criticalMoments.map((moment) => [moment.ply, moment.quality]));
  }, [analysis]);

  // Aktif hangi pozisyonla başlanacağına karar verir. Analiz gelince applyAnalysis set eder.
  const [activeMistakeId, setActiveMistakeId] = useState<string | null>(null);

  // Hangi pozisyonlar çözüldü bilgisini tutar.
  const [completedMistakeIds, setCompletedMistakeIds] = useState<Set<string>>(() => new Set());

  // Hangi pozisyonlar hatalar favorilere eklendi bilgisini tutar.
  const [favoritedMistakeIds, setFavoritedMistakeIds] = useState<Set<string>>(() => new Set());

  // ==========================================================================================
  // Mevcutta analiz yapılmışsa Saved game analysisi çeker.
  // ==========================================================================================
  useEffect(() => {
    let cancelled = false; // Eğer sayfada sonuç gelmeden sayfadan çıkarsa oyuncu(unmount) bu durumda request devam etmez. setAnalysis kısmına boş yere girmez.

    async function getSavedGameAnalysis() {
      setIsLoading(true);
      setStatus(SAVED_ANALYSIS_STATUS);
      let redirecting = false;
      try {
        const response = await requestGameAnalysis(gameId); // api dosyasına gönderir isteği. Oradan http ye gidecek.
        if (cancelled) return;
        if (response.success && response.data) {
          applyAnalysis(response.data);
          return;
        }
        // Refresh drops the in-memory Chess.com game. With no saved row there is no PGN or FEN, so leave the dead page.
        if (!game) {
          redirecting = true;
          router.replace(backPath);
        }
      } catch (error) {
        if (!cancelled) console.error(error);
      } finally {
        if (!cancelled && !redirecting) {
          setIsLoading(false);
          setStatus(null);
        }
      }
    }

    void getSavedGameAnalysis(); // React bu metodu useEffect içinde olduğundan kaydeder. React sayfadaki ID params ı değişmedikçe bu metodu loop gibi tekrar tekrar çağırmaz.
    return () => {
      cancelled = true; // Burası cleanup artık. Browser kapanırsa devam etmesin diye.
    };
  }, [backPath, game, gameId, router]);

  // ================================================================================================
  // Stockfish analizini iptal etmek için sayfadan çıkıldığında.
  // ================================================================================================
  useEffect(() => {
    return () => {
      localAbortRef.current?.abort();
    };
  }, []);

  // ================================================================================================
  // Stockfish analizini lokalde oyuncunun makinasında yapmak için.
  // ================================================================================================
  async function analyzeWithStockfish() {
    if (!game || analysisEngine) return;

    const controller = new AbortController(); // Stockfish analizini iptal etmek için. Eğer sayfadan erken çkılırsa
    localAbortRef.current = controller;
    setAnalysisEngine("local");
    setAnalysisProgress({ completed: 0, total: 0 });
    setStatus("Evaluating via Stockfish. Large games can take a while...");

    try {
      // analyzePgnWithStockfish: Stockfish analiz sonucu. Her iki oyuncu içinde criticalMoments datasını içerir.
      const localAnalysis = await analyzePgnWithStockfish(game.pgn, {
        signal: controller.signal, // controller setlenir
        playerColor: getPlayerColorFromPgn(game.pgn, username), // Alternatif hamle aramasını sadece oyuncunun hatalarında yapar.
        onProgress: (completed, total) => {
          if (!controller.signal.aborted) setAnalysisProgress({ completed, total });
        },
      });

      if (controller.signal.aborted) return; // Eğer iptal edilirse return eder. Etmezse devam eder.

      setStatus("Saving analysis results…");

      const response = await requestGameAnalysisInsert(game.pgn, game.uuid, localAnalysis, username);
      if (!response.success || !response.data) {
        setStatus("Local analysis failed");
        return;
      }

      applyAnalysis(response.data);
      setStatus(null);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof Error) {
        setStatus(error.message || "Local analysis failed");
        return;
      }
      const message =
        error && typeof error === "object" && "error" in error ? String(error.error) : "Local analysis failed";
      setStatus(message);
    } finally {
      if (localAbortRef.current === controller) localAbortRef.current = null;
      setAnalysisProgress(null);
      if (!controller.signal.aborted) setAnalysisEngine(null);
    }
  }

  // ================================================================================================
  // Analiz gelince aktif hatayı ve favorileri kurar. Review state ilk renderda oluşmaz.
  // ================================================================================================
  function applyAnalysis(next: GameAnalysisWithMistakes) {
    const nextMistakes = getMistakesByPly(next).map((item) => item.mistake);
    const nextMistakeId =
      initialMistakeId && nextMistakes.some((mistake) => mistake.id === initialMistakeId)
        ? initialMistakeId
        : (nextMistakes[0]?.id ?? null);

    setAnalysis(next);
    setFavoritedMistakeIds(new Set(next.favoritedMistakeIds));
    setCompletedMistakeIds(new Set());
    setActiveMistakeId(nextMistakeId);
    resetMistakeAttempt();
    setBoardKey((key) => key + 1);
  }

  // ================================================================================================
  // Her hata ayrı bir deneme sayılır. Stats ve dialog state'i sıfırlanır.
  // ================================================================================================
  function resetMistakeAttempt() {
    clearSuccessDialogTimeout();
    solvedRef.current = false;
    setSolved(false);
    setHintCount(0);
    setSuccessOpen(false);
    setCompletionStats(null);
    setCompletionVoltScore(null);
    setIsVoltScoreShowing(false);
    setNextMistakeId(null);
    setAlternativeReveal(null);
    startedAtRef.current = Date.now();
    correctMoveCountRef.current = 0;
    wrongMoveCountRef.current = 0;
    totalHintCountRef.current = 0;
    currentCorrectStreakRef.current = 0;
    maxCorrectStreakRef.current = 0;
  }

  function clearSuccessDialogTimeout() {
    if (successDialogTimeoutRef.current) {
      clearTimeout(successDialogTimeoutRef.current);
      successDialogTimeoutRef.current = null;
    }
  }

  // Seçili hatanın tam çifti: kayıtlı hata ve ona karşılık gelen kritik an.
  const activeMistake = mistakesByPly.find((item) => item.mistake.id === activeMistakeId) ?? null;
  const playerColor = game ? getPlayerColorFromPgn(game.pgn, username) : null;
  // Yarım kalmış bir kayıt (hatalar var, sorular yok) tekrar analiz edilebilir; oyun "No mistakes" görünmez.
  const questionsMissing = analysis !== null && hasMissingReviewQuestions(analysis, playerColor);
  const youAreBlack = playerColor === "b" || (playerColor === null && mistakesByPly[0]?.moment.turn === "b");
  const bottomPlayer = youAreBlack ? game?.black : game?.white; // Alt oyuncu.
  const topPlayer = youAreBlack ? game?.white : game?.black; // Üst oyuncu.
  const playSessionId = activeMistake ? `${activeMistake.mistake.id}:${boardKey}` : "game-analysis"; // Board'a bağlı olan ID.
  const playedMove = activeMistake ? (userMoveByPlyWithSan[activeMistake.mistake.ply]?.trim() ?? "") : ""; // Koç bu durumda ne oynadığını söyler. Played Nf3 gibi.
  const coachTitle = activeMistake ? getTurnLabel(activeMistake.moment.fen) : "Game review"; // Koç başlığı.
  const coachMessage = getCoachMessage(activeMistake?.moment ?? null, playedMove, alternativeReveal); // Koç mesajı.
  const coachTtsKey = alternativeReveal ? `${playSessionId}:alternative` : playSessionId; // Diğer hamle gösterilince koç yeniden konuşur.
  const boardFen = activeMistake?.moment.fen ?? game?.fen ?? null;
  const progressValue = mistakes.length > 0 ? Math.round((completedMistakeIds.size / mistakes.length) * 100) : 0;
  const isActiveMistakeFavorited = activeMistake ? favoritedMistakeIds.has(activeMistake.mistake.id) : false; // Seçili hatanın favori mi değil mi bilgisini tutar. Button için

  // ================================================================================================
  // Her hata çözümü, mobildeki gibi hatanın move sequence'ine bir attempt olarak kaydedilir (Volt skoru bundan
  // hesaplanır). Attempt ilk hamlede başlar; boardKey her yeni hata/tekrar için yeni attempt demektir.
  // Sequence'i olmayan eski hatalarda kayıt yapılmaz. Oyun hataları rating'i değiştirmez.
  // ================================================================================================
  const { updateAttemptResults, recordEvent } = useSequenceAttempt(
    activeMistake?.mistake.moveSequenceId ?? null,
    boardKey,
  );

  function getAttemptPayload(): AttemptPayload {
    return createAttemptPayload(
      correctMoveCountRef.current,
      wrongMoveCountRef.current,
      totalHintCountRef.current,
      maxCorrectStreakRef.current,
      startedAtRef.current == null ? null : Date.now() - startedAtRef.current,
    );
  }

  // Timer ve bekleyen dialog timeout'u için kullanılır.
  useEffect(() => {
    startedAtRef.current = Date.now();
    return () => clearSuccessDialogTimeout();
  }, []);

  // Geri butonu için kullanılır.
  function handleBack() {
    startTransition(() => {
      router.push(backPath);
    });
  }

  // ================================================================================================
  // Stepper bu metodu tetikler, handler.
  // ================================================================================================
  function handleSelectMistake(mistake: GameAnalysisMistake) {
    selectMistakeToPlay(mistake.id);
  }

  // ================================================================================================
  // Seçili hatayı oynatmak için kullanılır. Aktif mistakeId yi değiştirir.
  // ================================================================================================
  function selectMistakeToPlay(mistakeId: string) {
    resetMistakeAttempt();
    setActiveMistakeId(mistakeId);
    setBoardKey((key) => key + 1);
  }

  // ================================================================================================
  // Favori butonu için kullanılır. Handler. Favorite button u kullanır.
  // ================================================================================================
  function handleMistakeFavoritedChange(mistakeId: string, favorited: boolean) {
    setFavoritedMistakeIds((current) => {
      const next = new Set(current);
      if (favorited) next.add(mistakeId);
      else next.delete(mistakeId);
      return next;
    });
  }

  // ================================================================================================
  // Board'a hamle yapıldığında kullanılır. Handler. Doğru mu yanlış mı hamle kontrolü.
  // ================================================================================================
  function handleCheckMove(move: MoveAttemptPayload) {
    if (!activeMistake || solvedRef.current) return false;

    // En iyi hamle veya ona yakın puanlı alternatif, ikisi de doğru sayılır.
    const { bestUci, alternativeUci } = activeMistake.moment;
    if (move.uci === bestUci || (alternativeUci != null && move.uci === alternativeUci)) {
      correctMoveCountRef.current += 1;
      updateCorrectStreak(currentCorrectStreakRef, maxCorrectStreakRef);
      void recordEvent({ eventType: "move", moveUci: move.uci, expectedUci: bestUci, isCorrect: true });
      return true;
    }

    wrongMoveCountRef.current += 1;
    currentCorrectStreakRef.current = 0;
    void recordEvent({ eventType: "move", moveUci: move.uci, expectedUci: bestUci, isCorrect: false });
    // Yanlış hamle attempt'i bitirmez; sayaçlar ara kayıt olarak yazılır (puzzle'daki gibi).
    void updateAttemptResults("started", getAttemptPayload());
    return false;
  }

  // ================================================================================================
  // Başarılı hamlede tetiklenir.
  // ================================================================================================
  function handleSuccess(move: Move) {
    if (!activeMistake || solvedRef.current) return;

    solvedRef.current = true;
    setSolved(true);

    const nextCompleted = new Set(completedMistakeIds);
    nextCompleted.add(activeMistake.mistake.id);
    setCompletedMistakeIds(nextCompleted);

    const activeIndex = mistakesByPly.indexOf(activeMistake);
    const later = mistakesByPly.slice(activeIndex + 1);
    const earlier = mistakesByPly.slice(0, activeIndex);
    const remaining = [...later, ...earlier].filter((item) => !nextCompleted.has(item.mistake.id));

    const attemptPayload = getAttemptPayload();
    const isFavorited = favoritedMistakeIds.has(activeMistake.mistake.id);
    setNextMistakeId(remaining[0]?.mistake.id ?? null);
    setCompletionStats(createSequenceCompleteStats(attemptPayload));
    setCompletionVoltScore(null);
    setIsVoltScoreShowing(isFavorited);
    void saveCompletedAttempt(attemptPayload, isFavorited);

    // İki iyi hamleden biri bulunduysa diğeri dialog'dan önce gösterilir.
    const { bestUci, bestSan, alternativeUci, alternativeSan } = activeMistake.moment;
    const foundAlternative = move.uci === alternativeUci;
    const reveal: AlternativeReveal | null =
      alternativeUci && alternativeSan
        ? foundAlternative
          ? { foundSan: alternativeSan, uci: bestUci, san: bestSan }
          : { foundSan: bestSan, uci: alternativeUci, san: alternativeSan }
        : null;

    // Dialog, karedeki doğru hamle animasyonu bitince açılır. Alternatif varsa önce o gösterilir.
    clearSuccessDialogTimeout();
    successDialogTimeoutRef.current = setTimeout(() => {
      successDialogTimeoutRef.current = null;
      if (!reveal) {
        setSuccessOpen(true);
        return;
      }

      setAlternativeReveal(reveal);
      successDialogTimeoutRef.current = setTimeout(() => {
        successDialogTimeoutRef.current = null;
        setSuccessOpen(true);
      }, ALTERNATIVE_REVEAL_DURATION_MS);
    }, CORRECT_MOVE_HIGHLIGHT_CLEAR_DELAY_MS);
  }

  // ================================================================================================
  // Çözülen hata attempt olarak kaydedilir. Volt Tracker'daki hatalar için yeni Volt skoru dialog'da gösterilir.
  // ================================================================================================
  async function saveCompletedAttempt(attemptPayload: AttemptPayload, isFavorited: boolean) {
    await recordEvent({ eventType: "complete" });

    const voltScoreResult = await updateAttemptResults("completed", {
      ...attemptPayload,
      ...(isFavorited ? { voltScore: MISTAKE_VOLT_SCORING } : {}),
    });

    setCompletionVoltScore(voltScoreResult);
    setIsVoltScoreShowing(false);
  }

  // ================================================================================================
  // Dialog'daki next mistake butonu.
  // ================================================================================================
  function handleNextMistake() {
    if (nextMistakeId) selectMistakeToPlay(nextMistakeId);
  }

  // ================================================================================================
  // Hint butonu için kullanılır. Handler.
  // ================================================================================================
  function handleHint() {
    if (!activeMistake || solved || hintCount >= MAX_HINT_COUNT) return;
    const nextHintCount = hintCount + 1;
    setHintCount(nextHintCount);
    totalHintCountRef.current += 1;
    boardRef.current?.showHint(nextHintCount);
    void recordEvent({
      eventType: "hint",
      hintLevel: nextHintCount as 1 | 2,
      expectedUci: activeMistake.moment.bestUci,
    });
  }

  return (
    <div className="page-container md:flex md:h-[calc(100svh-3rem)] md:min-h-0 md:flex-col">
      {/* ====== Dialog ====== */}
      <SolveSuccessDialog
        open={successOpen}
        onOpenChange={setSuccessOpen}
        title={nextMistakeId ? "Mistake solved!" : "Game review complete!"}
        destinationPath={nextMistakeId ? null : backPath}
        buttonLabel={nextMistakeId ? "Next mistake" : backLabel}
        onContinue={nextMistakeId ? handleNextMistake : undefined}
        stats={completionStats}
        voltScore={completionVoltScore}
        isVoltScoreShowing={isVoltScoreShowing}
      />

      {successOpen ? (
        <Confetti aria-hidden className="pointer-events-none fixed inset-0 z-[60] size-full max-h-none max-w-none" />
      ) : null}

      <div className="page-container-controller-layout md:min-h-0 md:flex-1">
        <div className="relative flex w-full min-w-0 shrink-0 flex-col gap-2 self-start md:flex-[3]">
          <div className="relative aspect-square w-full">
            {/* ====== Board ====== */}
            {boardFen ? (
              <VoltBoard
                ref={boardRef}
                key={boardKey}
                sourceId={playSessionId}
                initialFen={boardFen}
                viewOnly={!activeMistake}
                coordinates={!isMobile}
                playerOrientation={youAreBlack ? "black" : "white"}
                drawHintMove={activeMistake?.moment.bestUci}
                playedMoveArrow={activeMistake?.moment.playedUci}
                playedMoveQuality={activeMistake?.moment.quality}
                revealMove={alternativeReveal?.uci}
                onCheckMove={handleCheckMove}
                onSuccessMovePlayed={handleSuccess}
                onNextMoveRequest={() => undefined}
              />
            ) : null}
          </div>

          {/* ====== Player Names ====== */}
          <BoardPlayerName
            name={topPlayer?.username ?? null}
            elo={getRatingLabel(topPlayer?.rating)}
            color={youAreBlack ? "white" : "black"}
            className="absolute top-[-30px] right-0"
          />
          <BoardPlayerName
            name={bottomPlayer?.username ?? null}
            elo={getRatingLabel(bottomPlayer?.rating)}
            color={youAreBlack ? "black" : "white"}
            className="absolute bottom-[-40px] left-0"
          />
        </div>

        <div className="bg-card relative flex min-h-0 min-w-0 flex-col gap-4 overflow-hidden rounded-xl p-4 md:h-full md:flex-[2]">
          <div className="flex shrink-0 justify-between">
            {/* ====== Back Button ====== */}
            <div>
              <Button variant="voltIcon" onClick={handleBack} disabled={isPending} aria-label="Back">
                {isPending ? <Spinner className="size-5" /> : <ChevronLeft className="size-5" />}
              </Button>
            </div>
            <div className="flex items-center gap-2 text-xl font-bold">
              <Image
                src="/images/icons/icon-blunder-double.png"
                alt=""
                aria-hidden
                width={30}
                height={30}
                className="size-7 shrink-0"
              />
              Review Your Game
            </div>
            <div className="flex items-center gap-2">
              {/* ====== Favorite Button ====== */}
              {activeMistake ? (
                <FavoriteButton
                  gameAnalysisMistakeId={activeMistake.mistake.id}
                  isFavorited={isActiveMistakeFavorited}
                  onFavoritedChange={(favorited) => handleMistakeFavoritedChange(activeMistake.mistake.id, favorited)}
                />
              ) : (
                <div className="size-9" />
              )}
            </div>
          </div>

          {/* ====== Coach ====== */}
          <div className="card-border-bottom-shadow shrink-0 p-4">
            <VoltCoach title={coachTitle} message={coachMessage} ttsKey={coachTtsKey} />
          </div>

          {/* ====== Progress Bar ====== */}
          {analysisProgress ? (
            <Progress
              value={
                analysisProgress.total > 0 ? Math.round((analysisProgress.completed / analysisProgress.total) * 100) : 0
              }
              className="h-4 w-full shrink-0"
              aria-label={`Stockfish analysis progress ${analysisProgress.completed} of ${analysisProgress.total}`}
            />
          ) : mistakes.length > 0 ? (
            <div className="flex shrink-0 items-center">
              <Progress
                value={progressValue}
                className="h-4 flex-1 rounded-r-none"
                aria-label="Solved mistakes progress"
              />
              <div className="ml-auto flex size-10 items-center justify-center rounded-2xl bg-red-400">
                <Lottie animationData={animationData} loop={true} autoplay={true} className="size-15" />
              </div>
            </div>
          ) : null}

          {/* ====== Game Analysis Status ====== */}
          <GameAnalysisStatus message={status} pending={isLoading || analysisEngine !== null} />

          {/* ====== Stepper ====== */}
          {analysis || analysisEngine ? (
            <div className="max-h-[50vh] min-h-0 overflow-y-auto overscroll-y-contain md:max-h-none md:flex-1">
              <GameAnalysisMistakeStepper
                mistakes={mistakes}
                originalMoveByPly={userMoveByPlyWithSan}
                qualityByPly={qualityByPly}
                activeMistakeId={activeMistake?.mistake.id ?? null}
                completedMistakeIds={completedMistakeIds}
                isLoading={analysisEngine !== null}
                error={questionsMissing && analysisEngine === null ? MISSING_QUESTIONS_MESSAGE : null}
                hasResult={analysis !== null}
                onSelectMistake={handleSelectMistake}
              />
            </div>
          ) : null}

          {/* ====== Analyze Button ====== */}
          {!isLoading && (!analysis || questionsMissing) ? (
            <div className="mt-auto flex shrink-0 flex-col gap-2">
              <Button
                type="button"
                variant="volt"
                disabled={analysisEngine !== null || !game}
                onClick={() => void analyzeWithStockfish()}
              >
                {analysisEngine === "local" ? <Spinner data-icon="inline-start" /> : null}
                {analysisEngine === "local" ? "Analyzing Game…" : analysis ? "Analyze Again" : "Analyze Game"}
              </Button>
            </div>
          ) : null}

          {/* ====== Hint Button ====== */}
          {activeMistake && !solved ? (
            <div className="mt-auto flex shrink-0 gap-2">
              <Button
                type="button"
                variant="voltGreen"
                onClick={handleHint}
                disabled={hintCount >= MAX_HINT_COUNT}
                className="min-w-0 flex-1"
              >
                <Eye data-icon="inline-start" />
                Hint
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
