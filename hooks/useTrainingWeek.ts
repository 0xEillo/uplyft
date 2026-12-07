import { useCallback, useState } from 'react'

import { database } from '@/lib/database'
import { normalizeMuscleGroup } from '@/lib/muscle-normalize'

const DAY_MS = 24 * 60 * 60 * 1000

export interface WeekDay {
  date: Date
  isToday: boolean
  isFuture: boolean
  hasWorkout: boolean
}

export interface Last7DaysSummary {
  workouts: number
  sets: number
  volumeKg: number
  /** Working sets per muscle group ("Chest", "Quads"…). Secondary muscles count half. */
  muscleSets: Record<string, number>
  /** Most recent workout in the window, if any. */
  lastWorkoutAt: Date | null
}

export interface TrainingWeek {
  /** Monday → Sunday of the current week. */
  weekDays: WeekDay[]
  last7: Last7DaysSummary
  isLoading: boolean
  refresh: () => Promise<void>
}

type SessionRow = {
  id: string
  created_at: string
  date: string | null
  workout_exercises?: {
    exercise?: {
      muscle_group?: string | null
      secondary_muscles?: string[] | null
    } | null
    sets?: { reps?: number | null; weight?: number | null }[] | null
  }[]
}

const EMPTY_SUMMARY: Last7DaysSummary = {
  workouts: 0,
  sets: 0,
  volumeKg: 0,
  muscleSets: {},
  lastWorkoutAt: null,
}

export function startOfDay(date: Date) {
  const d = new Date(date)
  d.setHours(0, 0, 0, 0)
  return d
}

/** Monday of the week containing `date`, at local midnight. */
export function startOfIsoWeek(date: Date) {
  const d = startOfDay(date)
  const offset = (d.getDay() + 6) % 7 // Mon = 0 … Sun = 6
  d.setDate(d.getDate() - offset)
  return d
}

function buildWeekDays(workoutDays: Set<number>, now: Date): WeekDay[] {
  const monday = startOfIsoWeek(now)
  const today = startOfDay(now).getTime()
  return Array.from({ length: 7 }, (_, i) => {
    const date = new Date(monday)
    date.setDate(monday.getDate() + i)
    const t = date.getTime()
    return {
      date,
      isToday: t === today,
      isFuture: t > today,
      hasWorkout: workoutDays.has(t),
    }
  })
}

/**
 * Everything the Today (profile) screen needs about recent training, from one
 * query: which days this week had a workout, and what the last 7 days hit.
 */
export function useTrainingWeek(userId: string | undefined): TrainingWeek {
  const [weekDays, setWeekDays] = useState<WeekDay[]>(() =>
    buildWeekDays(new Set(), new Date()),
  )
  const [last7, setLast7] = useState<Last7DaysSummary>(EMPTY_SUMMARY)
  const [isLoading, setIsLoading] = useState(true)

  const refresh = useCallback(async () => {
    if (!userId) return
    const now = new Date()
    const sevenDaysAgo = startOfDay(new Date(now.getTime() - 6 * DAY_MS))
    const monday = startOfIsoWeek(now)
    const from = sevenDaysAgo < monday ? sevenDaysAgo : monday

    try {
      const { data, error } = await database.workoutSessions.getWithMuscleGroups(
        userId,
        from,
      )
      if (error) throw error

      const sessions = (data ?? []) as unknown as SessionRow[]
      const workoutDays = new Set<number>()
      const summary: Last7DaysSummary = {
        workouts: 0,
        sets: 0,
        volumeKg: 0,
        muscleSets: {},
        lastWorkoutAt: null,
      }

      for (const session of sessions) {
        const at = new Date(session.date || session.created_at)
        workoutDays.add(startOfDay(at).getTime())
        if (at < sevenDaysAgo) continue

        summary.workouts += 1
        if (!summary.lastWorkoutAt || at > summary.lastWorkoutAt) {
          summary.lastWorkoutAt = at
        }

        for (const we of session.workout_exercises ?? []) {
          const sets = we.sets ?? []
          summary.sets += sets.length
          for (const s of sets) {
            summary.volumeKg += (s.weight ?? 0) * (s.reps ?? 0)
          }

          const primary = normalizeMuscleGroup(we.exercise?.muscle_group)
          if (primary) {
            summary.muscleSets[primary] =
              (summary.muscleSets[primary] ?? 0) + sets.length
          }
          for (const raw of we.exercise?.secondary_muscles ?? []) {
            const secondary = normalizeMuscleGroup(raw)
            if (!secondary || secondary === primary) continue
            summary.muscleSets[secondary] =
              (summary.muscleSets[secondary] ?? 0) + sets.length * 0.5
          }
        }
      }

      setWeekDays(buildWeekDays(workoutDays, now))
      setLast7(summary)
    } catch (error) {
      console.error('[useTrainingWeek] Failed to load training week:', error)
    } finally {
      setIsLoading(false)
    }
  }, [userId])

  return { weekDays, last7, isLoading, refresh }
}
