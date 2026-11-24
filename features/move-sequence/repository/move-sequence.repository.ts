import type { SupabaseClient } from "@supabase/supabase-js";

import { DEFAULT_INITIAL_FEN, toMoveSequence } from "@/features/move-sequence/mapper/move-sequence.mapper";
import type {
  CreateMoveSequenceInput,
  MoveSequence,
  UpdateMoveSequenceInput,
} from "@/features/move-sequence/types/move-sequence";

export async function create(supabase: SupabaseClient, input: CreateMoveSequenceInput): Promise<MoveSequence | null> {
  const { data, error } = await supabase
    .from("move_sequences")
    .insert({
      ...(input.userId ? { user_id: input.userId } : {}),
      initial_fen: input.initialFen ?? DEFAULT_INITIAL_FEN,
      moves: input.moves,
      pgn: input.pgn ?? null,
      display_fen: input.displayFen ?? null,
      goals: input.goals ?? null,
    })
    .select()
    .single();

  if (error) {
    console.error("move-sequence.repository.create error:", error);
    return null;
  }

  return toMoveSequence(data);
}

export async function findByIds(supabase: SupabaseClient, ids: string[]): Promise<MoveSequence[]> {
  if (ids.length === 0) return [];

  const { data, error } = await supabase.from("move_sequences").select("*").in("id", ids);

  if (error) {
    console.error("move-sequence.repository.findByIds error:", error);
    return [];
  }

  return (data ?? []).map((row) => toMoveSequence(row));
}

export async function createMany(supabase: SupabaseClient, inputs: CreateMoveSequenceInput[]): Promise<MoveSequence[]> {
  if (inputs.length === 0) return [];

  const { data, error } = await supabase
    .from("move_sequences")
    .insert(
      inputs.map((input) => ({
        ...(input.id ? { id: input.id } : {}),
        ...(input.userId ? { user_id: input.userId } : {}),
        initial_fen: input.initialFen ?? DEFAULT_INITIAL_FEN,
        moves: input.moves,
        pgn: input.pgn ?? null,
        display_fen: input.displayFen ?? null,
        goals: input.goals ?? null,
      })),
    )
    .select();

  if (error || !data) {
    console.error("move-sequence.repository.createMany error:", error);
    return [];
  }

  return data.map((row) => toMoveSequence(row));
}

export async function removeMany(supabase: SupabaseClient, ids: string[]): Promise<boolean> {
  if (ids.length === 0) return true;

  const { error } = await supabase.from("move_sequences").delete().in("id", ids);

  if (error) {
    console.error("move-sequence.repository.removeMany error:", error);
    return false;
  }

  return true;
}

export async function update(
  supabase: SupabaseClient,
  id: string,
  input: UpdateMoveSequenceInput,
): Promise<MoveSequence | null> {
  const updates: Record<string, unknown> = {};
  if (input.initialFen !== undefined) updates.initial_fen = input.initialFen;
  if (input.moves !== undefined) updates.moves = input.moves;
  if (input.pgn !== undefined) updates.pgn = input.pgn;
  if (input.displayFen !== undefined) updates.display_fen = input.displayFen;
  if (input.goals !== undefined) updates.goals = input.goals;

  const { data, error } = await supabase.from("move_sequences").update(updates).eq("id", id).select().single();

  if (error) {
    console.error("move-sequence.repository.update error:", error);
    return null;
  }

  return toMoveSequence(data);
}
