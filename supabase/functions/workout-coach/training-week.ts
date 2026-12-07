// deno-lint-ignore-file no-explicit-any
/**
 * Recent training, summarised by muscle group. Shared by the daily tip and the
 * recommended next workout so both see the same picture as the app's
 * "Last 7 days" card (secondary muscles count half, same name mapping).
 */
import type { SupabaseClient } from '../_shared/supabase.ts'
import type { SessionRow } from './objective.ts'

export const LOOKBACK_DAYS = 84
const DAY_MS = 86_400_000

/** The body-chart groups the app shows. */
export const MUSCLE_GROUPS = [
  'Chest',
  'Back',
  'Shoulders',
  'Biceps',
  'Triceps',
  'Forearms',
  'Traps',
  'Core',
  'Lower Back',
  'Quads',
  'Hamstrings',
  'Glutes',
  'Calves',
  'Adductors',
] as const

/** Mirrors lib/muscle-normalize.ts in the app. */
const MUSCLE_ALIASES: Record<string, string> = {
  biceps: 'Biceps',
  triceps: 'Triceps',
  forearms: 'Forearms',
  glutes: 'Glutes',
  hamstrings: 'Hamstrings',
  calves: 'Calves',
  core: 'Core',
  abs: 'Core',
  back: 'Back',
  chest: 'Chest',
  quadriceps: 'Quads',
  quads: 'Quads',
  shoulders: 'Shoulders',
  deltoids: 'Shoulders',
  'rear deltoids': 'Shoulders',
  'front deltoids': 'Shoulders',
  trapezius: 'Traps',
  traps: 'Traps',
  'levator scapulae': 'Traps',
  'lower back': 'Lower Back',
  'erector spinae': 'Lower Back',
  lats: 'Back',
  rhomboids: 'Back',
  'upper back': 'Back',
  adductors: 'Adductors',
}

export function normalizeMuscle(muscle: string | null | undefined): string | null {
  if (!muscle) return null
  return MUSCLE_ALIASES[muscle.trim().toLowerCase()] ?? muscle.trim()
}

export type TrainingSessionRow = SessionRow & {
  workout_exercises: (SessionRow['workout_exercises'][number] & {
    exercises:
      | {
          id: string
          name: string
          muscle_group: string | null
          secondary_muscles: string[] | null
        }
      | null
  })[]
}

export type TrainingSummary = {
  /** Oldest first. */
  sessions: TrainingSessionRow[]
  workoutsLast7: number
  setsLast7: number
  /** Working sets per muscle group over the last 7 days (secondaries count half). */
  muscleSetsLast7: Record<string, number>
  /** Days since each group was last trained; null = not in the lookback. */
  daysSinceMuscle: Record<string, number | null>
  daysSinceLastWorkout: number | null
  lastWorkoutId: string | null
}

export async function loadTrainingSessions(
  service: SupabaseClient,
  userId: string,
): Promise<TrainingSessionRow[]> {
  const since = new Date(Date.now() - LOOKBACK_DAYS * DAY_MS).toISOString()
  const { data, error } = await (service as any)
    .from('workout_sessions')
    .select(
      'id, date, raw_text, workout_exercises(exercise_id, exercises(id, name, muscle_group, secondary_muscles), sets(reps, weight, is_warmup))',
    )
    .eq('user_id', userId)
    .eq('is_processing', false)
    .gte('date', since)
    .order('date', { ascending: true })
    .limit(150)
  if (error) throw error
  return (data ?? []) as TrainingSessionRow[]
}

export function summariseTraining(
  sessions: TrainingSessionRow[],
  now = Date.now(),
): TrainingSummary {
  const weekAgo = now - 7 * DAY_MS
  const muscleSetsLast7: Record<string, number> = {}
  const lastTrained: Record<string, number> = {}
  let workoutsLast7 = 0
  let setsLast7 = 0

  for (const session of sessions) {
    const at = Date.parse(session.date)
    const inWeek = at >= weekAgo
    if (inWeek) workoutsLast7 += 1

    for (const we of session.workout_exercises ?? []) {
      const sets = (we.sets ?? []).filter((s) => !s.is_warmup)
      if (sets.length === 0) continue
      const primary = normalizeMuscle(we.exercises?.muscle_group)
      const secondaries = (we.exercises?.secondary_muscles ?? [])
        .map(normalizeMuscle)
        .filter((m): m is string => !!m && m !== primary)

      for (const muscle of [primary, ...secondaries]) {
        if (muscle) lastTrained[muscle] = Math.max(lastTrained[muscle] ?? 0, at)
      }
      if (!inWeek) continue
      setsLast7 += sets.length
      if (primary) muscleSetsLast7[primary] = (muscleSetsLast7[primary] ?? 0) + sets.length
      for (const muscle of new Set(secondaries)) {
        muscleSetsLast7[muscle] = (muscleSetsLast7[muscle] ?? 0) + sets.length * 0.5
      }
    }
  }

  const daysSinceMuscle: Record<string, number | null> = {}
  for (const group of MUSCLE_GROUPS) {
    daysSinceMuscle[group] = lastTrained[group]
      ? Math.max(0, Math.floor((now - lastTrained[group]) / DAY_MS))
      : null
  }

  const last = sessions[sessions.length - 1]
  return {
    sessions,
    workoutsLast7,
    setsLast7,
    muscleSetsLast7,
    daysSinceMuscle,
    daysSinceLastWorkout: last
      ? Math.max(0, Math.floor((now - Date.parse(last.date)) / DAY_MS))
      : null,
    lastWorkoutId: last?.id ?? null,
  }
}

/** Compact text block for prompts. */
export function trainingSummaryToPrompt(summary: TrainingSummary): string {
  const sets = Object.entries(summary.muscleSetsLast7)
    .sort((a, b) => b[1] - a[1])
    .map(([group, n]) => `${group} ${Math.round(n)}`)
  const untouched = Object.entries(summary.daysSinceMuscle)
    .filter(([, days]) => days === null || days >= 7)
    .map(([group, days]) => (days === null ? `${group} (not in 12 weeks)` : `${group} (${days}d)`))
  return [
    `Workouts in the last 7 days: ${summary.workoutsLast7}, working sets: ${summary.setsLast7}`,
    `Days since last workout: ${summary.daysSinceLastWorkout ?? 'never'}`,
    `Working sets per muscle, last 7 days: ${sets.join(', ') || 'none'}`,
    `Not trained for 7+ days: ${untouched.join(', ') || 'none'}`,
  ].join('\n')
}
