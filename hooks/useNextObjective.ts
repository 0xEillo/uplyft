import { useWeightUnits } from '@/hooks/useWeightUnits'
import {
  fetchActiveObjective,
  planObjective,
  subscribeNextObjectiveUpdates,
  type NextObjective,
} from '@/lib/api/next-objective'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useCallback, useEffect, useRef, useState } from 'react'

/** Below this many workouts Gym Bot has nothing to base a target on. */
const MIN_WORKOUTS = 3
const cacheKey = (userId: string) => `@next_objective:${userId}`

/**
 * The user's current "next session" objective. Starts from the last one seen
 * (so the home card doesn't flicker on launch), refetches when the workout
 * count changes or an update is published, and asks Gym Bot to plan one when
 * there is none yet.
 */
export function useNextObjective(
  userId: string | null | undefined,
  workoutCount: number | null,
) {
  const { weightUnit } = useWeightUnits()
  const [objective, setObjective] = useState<NextObjective | null>(null)
  const [isLoaded, setIsLoaded] = useState(false)
  const plannedForCount = useRef<number | null>(null)

  const save = useCallback(
    (next: NextObjective | null) => {
      setObjective(next)
      if (!userId) return
      const key = cacheKey(userId)
      ;(next
        ? AsyncStorage.setItem(key, JSON.stringify(next))
        : AsyncStorage.removeItem(key)
      ).catch(() => {})
    },
    [userId],
  )

  // Last seen objective, for an instant first paint.
  useEffect(() => {
    setObjective(null)
    setIsLoaded(false)
    if (!userId) return
    let cancelled = false
    AsyncStorage.getItem(cacheKey(userId))
      .then((raw) => {
        if (!cancelled && raw) setObjective(JSON.parse(raw) as NextObjective)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [userId])

  const refresh = useCallback(async () => {
    if (!userId) return
    try {
      const active = await fetchActiveObjective(userId)
      if (active) {
        save(active)
        return
      }
      // None yet: plan one, at most once per workout count.
      if (
        workoutCount !== null &&
        workoutCount >= MIN_WORKOUTS &&
        plannedForCount.current !== workoutCount
      ) {
        plannedForCount.current = workoutCount
        save(await planObjective(weightUnit))
      } else {
        save(null)
      }
    } catch (error) {
      console.warn('[next-objective] Failed to load', error)
    } finally {
      setIsLoaded(true)
    }
  }, [userId, workoutCount, weightUnit, save])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => subscribeNextObjectiveUpdates(() => void refresh()), [refresh])

  return { objective, isLoaded }
}
