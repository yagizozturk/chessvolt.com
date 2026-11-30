-- =============================================================================
-- Give Lichess game mistakes their real platform.
--
-- Until 2026-11-30 every game_analysis_mistakes row was saved with
-- source = 'chesscom', Lichess games included, so the web Volt Tracker card
-- labelled Lichess mistakes "chess.com". The code now saves the real platform.
--
-- The rows only keep the game id, and the two platforms' ids never look alike:
-- Chess.com game uuids have 36 characters, Lichess game ids are 8 letters and
-- digits. game_analyses.source stays 'chesscom' on purpose: it is part of that
-- table's unique key and every read uses it.
--
-- Idempotent and independent of the code deploy; safe to run again.
-- =============================================================================
do $$
declare
  updated integer;
begin
  update public.game_analysis_mistakes
  set source = 'lichess'
  where source = 'chesscom'
    and game_id ~ '^[A-Za-z0-9]{8}$';

  get diagnostics updated = row_count;
  raise notice 'marked % game mistakes as lichess', updated;
end
$$;
