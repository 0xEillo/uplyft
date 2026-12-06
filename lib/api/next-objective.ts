import { supabase } from '@/lib/supabase'
import { callSupabaseFunction } from '@/lib/supabase-functions-client'

/**
 * Gym Bot's "next session" objective for the home screen: one target
 * (exercise, weight, reps) on the user's main lift. Planned server side by
 * the `workout-coach` function after every saved workout, or on demand here
 * when there is no current one.
 */

export type NextObjective = {
  id: string
  exercise_id: string | null
  exercise_name: string
  weight: number
  unit: 'kg' | 'lb'
  reps: number
  kind: 'reps' | 'weight' | 'hold'
  status: 'active' | 'hit' | 'missed' | 'replaced'
  based_on_workout_id: string | null
  created_at: string
}

const COLUMNS =
  'id, exercise_id, exercise_name, weight, unit, reps, kind, status, based_on_workout_id, created_at'

type Listener = () => void
const listeners = new Set<Listener>()

/** Tells the home screen to refetch the objective. */
export function publishNextObjectiveUpdate(): void {
  listeners.forEach((listener) => listener())
}

export function subscribeNextObjectiveUpdates(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export async function fetchActiveObjective(
  userId: string,
): Promise<NextObjective | null> {
  const { data, error } = await supabase
    .from('next_session_objectives')
    .select(COLUMNS)
    .eq('user_id', userId)
    .eq('status', 'active')
    .maybeSingle()
  if (error) throw error
  return (data as NextObjective | null) ?? null
}

/** Asks Gym Bot to plan one now. Null when there isn't enough history yet. */
export async function planObjective(
  weightUnit: 'kg' | 'lb',
): Promise<NextObjective | null> {
  const {
    data: { session },
  } = await supabase.auth.getSession()
  if (!session?.access_token) return null
  const response = await callSupabaseFunction(
    'workout-coach',
    'POST',
    { action: 'plan', weightUnit },
    undefined,
    session.access_token,
  )
  if (!response.ok) return null
  const payload = await response.json().catch(() => null)
  return (payload?.objective as NextObjective | null) ?? null
}

/**
 * After a workout saves, Gym Bot settles the old objective and plans the next
 * one in the background. Poll for it for a minute so the card updates without
 * a refresh.
 */
export function watchForNextObjective(userId: string, workoutId: string): () => void {
  let cancelled = false
  let attempts = 0
  let timer: ReturnType<typeof setTimeout> | null = null

  const check = async () => {
    if (cancelled) return
    attempts += 1
    try {
      const objective = await fetchActiveObjective(userId)
      if (objective?.based_on_workout_id === workoutId) {
        publishNextObjectiveUpdate()
        return
      }
    } catch {
      // Keep trying until the attempts run out.
    }
    if (attempts < 15) timer = setTimeout(check, 4000)
    else publishNextObjectiveUpdate()
  }

  timer = setTimeout(check, 5000)
  return () => {
    cancelled = true
    if (timer) clearTimeout(timer)
  }
}
