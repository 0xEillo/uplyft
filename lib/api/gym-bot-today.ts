import { supabase } from '@/lib/supabase'
import { callSupabaseFunction } from '@/lib/supabase-functions-client'

/**
 * Gym Bot's content on the Today (profile) tab, written server side by the
 * `workout-coach` edge function:
 *
 *   - the recommended next workout, planned after every saved workout
 *   - today's tip, written each morning by a scheduled job, or on demand here
 *     when there isn't one yet
 */

export type RecommendedExercise = {
  exercise_id: string
  name: string
  sets: number
  reps_min: number
  reps_max: number
  /** In the workout's `unit`. Null for bodyweight or never-logged lifts. */
  target_weight: number | null
  target_reps: number | null
}

export type RecommendedWorkout = {
  id: string
  title: string
  focus: string[]
  estimated_minutes: number
  exercises: RecommendedExercise[]
  unit: 'kg' | 'lb'
  reason: string | null
  status: 'active' | 'completed' | 'replaced'
  based_on_workout_id: string | null
  created_at: string
}

export type DailyTip = {
  id: string
  tip_date: string
  title: string
  body: string
  created_at: string
}

const WORKOUT_COLUMNS =
  'id, title, focus, estimated_minutes, exercises, unit, reason, status, based_on_workout_id, created_at'
const TIP_COLUMNS = 'id, tip_date, title, body, created_at'

type Listener = () => void
const listeners = new Set<Listener>()

/** Tells the Today tab to refetch the recommended workout. */
export function publishRecommendedWorkoutUpdate(): void {
  listeners.forEach((listener) => listener())
}

export function subscribeRecommendedWorkoutUpdates(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export async function fetchActiveRecommendedWorkout(
  userId: string,
): Promise<RecommendedWorkout | null> {
  const { data, error } = await supabase
    .from('recommended_workouts')
    .select(WORKOUT_COLUMNS)
    .eq('user_id', userId)
    .eq('status', 'active')
    .maybeSingle()
  if (error) throw error
  return (data as RecommendedWorkout | null) ?? null
}

async function callCoach(body: Record<string, unknown>) {
  const {
    data: { session },
  } = await supabase.auth.getSession()
  if (!session?.access_token) return null
  const response = await callSupabaseFunction(
    'workout-coach',
    'POST',
    body,
    undefined,
    session.access_token,
  )
  if (!response.ok) return null
  return (await response.json().catch(() => null)) as Record<string, unknown> | null
}

/** Asks Gym Bot to plan one now. Null when there's nothing to base it on. */
export async function planRecommendedWorkout(
  weightUnit: 'kg' | 'lb',
): Promise<RecommendedWorkout | null> {
  const payload = await callCoach({ action: 'plan_workout', weightUnit })
  return (payload?.workout as RecommendedWorkout | null) ?? null
}

/**
 * After a workout saves, Gym Bot plans the next one in the background. Poll
 * for it for a minute so the card updates without a refresh.
 */
export function watchForRecommendedWorkout(userId: string, workoutId: string): () => void {
  let cancelled = false
  let attempts = 0
  let timer: ReturnType<typeof setTimeout> | null = null

  const check = async () => {
    if (cancelled) return
    attempts += 1
    try {
      const workout = await fetchActiveRecommendedWorkout(userId)
      if (workout?.based_on_workout_id === workoutId) {
        publishRecommendedWorkoutUpdate()
        return
      }
    } catch {
      // Keep trying until the attempts run out.
    }
    if (attempts < 15) timer = setTimeout(check, 5000)
    else publishRecommendedWorkoutUpdate()
  }

  // Planned after the coach review and the objective, so give it a head start.
  timer = setTimeout(check, 8000)
  return () => {
    cancelled = true
    if (timer) clearTimeout(timer)
  }
}

export async function fetchTip(userId: string, localDate: string): Promise<DailyTip | null> {
  const { data, error } = await supabase
    .from('gym_bot_daily_tips')
    .select(TIP_COLUMNS)
    .eq('user_id', userId)
    .eq('tip_date', localDate)
    .maybeSingle()
  if (error) throw error
  return (data as DailyTip | null) ?? null
}

/** Has Gym Bot write today's tip now (the morning job hasn't reached us). */
export async function requestTip(localDate: string): Promise<DailyTip | null> {
  let timezone: string | undefined
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
  } catch {
    timezone = undefined
  }
  const payload = await callCoach({ action: 'tip', today: localDate, timezone })
  return (payload?.tip as DailyTip | null) ?? null
}

/** YYYY-MM-DD in the device's local time. */
export function localDateKey(date: Date = new Date()): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}
