import { useWeightUnits } from '@/hooks/useWeightUnits'
import {
  fetchActiveRecommendedWorkout,
  planRecommendedWorkout,
  subscribeRecommendedWorkoutUpdates,
  type RecommendedWorkout,
} from '@/lib/api/gym-bot-today'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useCallback, useEffect, useRef, useState } from 'react'

const cacheKey = (userId: string) => `@recommended_workout:${userId}`

/**
 * Gym Bot's recommended next workout. Starts from the last one seen (no
 * flicker on launch), refetches on `refresh()` and when an update is
 * published, and asks Gym Bot to plan one when there's no plan yet (e.g. they
 * trained before this feature shipped). With no workouts at all the server
 * answers without planning, and the card shows its empty state.
 */
export function useRecommendedWorkout(userId: string | null | undefined) {
  const { weightUnit } = useWeightUnits()
  const [workout, setWorkout] = useState<RecommendedWorkout | null>(null)
  const [isLoaded, setIsLoaded] = useState(false)
  const askedToPlan = useRef(false)

  const save = useCallback(
    (next: RecommendedWorkout | null) => {
      setWorkout(next)
      if (!userId) return
      const key = cacheKey(userId)
      ;(next
        ? AsyncStorage.setItem(key, JSON.stringify(next))
        : AsyncStorage.removeItem(key)
      ).catch(() => {})
    },
    [userId],
  )

  useEffect(() => {
    setWorkout(null)
    setIsLoaded(false)
    askedToPlan.current = false
    if (!userId) return
    let cancelled = false
    AsyncStorage.getItem(cacheKey(userId))
      .then((raw) => {
        if (cancelled || !raw) return
        setWorkout(JSON.parse(raw) as RecommendedWorkout)
        setIsLoaded(true)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [userId])

  const refresh = useCallback(async () => {
    if (!userId) return
    try {
      const active = await fetchActiveRecommendedWorkout(userId)
      if (active) {
        save(active)
      } else if (!askedToPlan.current) {
        // Once per session; after that, plans arrive via the post-workout trigger.
        askedToPlan.current = true
        save(await planRecommendedWorkout(weightUnit))
      } else {
        save(null)
      }
    } catch (error) {
      console.warn('[recommended-workout] Failed to load', error)
    } finally {
      setIsLoaded(true)
    }
  }, [userId, weightUnit, save])

  useEffect(
    () => subscribeRecommendedWorkoutUpdates(() => void refresh()),
    [refresh],
  )

  return { workout, isLoaded, refresh }
}
