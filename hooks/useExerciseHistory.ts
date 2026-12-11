import { useCallback } from 'react'

import { useAuth } from '@/contexts/auth-context'
import { useWeightUnits } from '@/hooks/useWeightUnits'
import {
    ExerciseHistoricalBests,
    ExerciseLastPerformance,
    getHistoricalBestsForExercise,
    getLastPerformanceForExercise,
    getSetPerformance,
    peekLastPerformanceForExercise,
    SetPerformance,
} from '@/lib/services/exerciseHistoryService'
import { formatWeightInputValue } from '@/lib/utils/weight-input-format'
import type { StructuredExerciseDraft, StructuredSetDraft } from '@/lib/utils/workout-draft'

/**
 * Hook for managing exercise history data.
 * Provides utilities to fetch last performance data and create exercises with history.
 */
export function useExerciseHistory() {
  const { user } = useAuth()
  const { convertToPreferred } = useWeightUnits()

  /**
   * Convert a SetPerformance from the history service to display format.
   * Handles weight unit conversion and formatting.
   */
  const formatSetHistoryForDisplay = useCallback(
    (historySet: SetPerformance | null): { weight: string | null; reps: string | null } => {
      if (!historySet) {
        return { weight: null, reps: null }
      }

      const weightInPreferredUnit = historySet.weight
        ? convertToPreferred(historySet.weight)
        : null

      return {
        weight: formatWeightInputValue(weightInPreferredUnit),
        reps: historySet.reps?.toString() ?? null,
      }
    },
    [convertToPreferred],
  )

  /**
   * Create an empty set with optional target rep range.
   */
  const createEmptySet = useCallback(
    (
      targetRepsMin: number | null = null,
      targetRepsMax: number | null = null,
      targetRestSeconds: number | null = null,
    ): StructuredSetDraft => ({
      weight: '',
      reps: '',
      lastWorkoutWeight: null,
      lastWorkoutReps: null,
      targetRepsMin,
      targetRepsMax,
      targetRestSeconds,
    }),
    [],
  )

  /**
   * Create a StructuredExerciseDraft with last performance data.
   *
   * Fetches the user's most recent workout for this exercise and populates
   * placeholder values with their previous weight/reps for each set.
   *
   * Standard workout tracker approach:
   * - Match by set number (Set 1 history → Set 1 placeholder)
   * - Show empty placeholders for sets beyond previous workout
   */
  const createExerciseWithHistory = useCallback(
    async (
      exerciseName: string,
      numberOfSets = 1,
      targetRepsMin: number | null = null,
      targetRepsMax: number | null = null,
    ): Promise<StructuredExerciseDraft> => {
      // Create base exercise with empty sets
      const baseExercise: StructuredExerciseDraft = {
        id: `manual-${Date.now()}-${Math.random().toString(36).substring(2, 11)}`,
        name: exerciseName,
        sets: Array.from({ length: numberOfSets }, () =>
          createEmptySet(targetRepsMin, targetRepsMax),
        ),
      }

      // Early return if user not authenticated
      if (!user?.id) {
        return baseExercise
      }

      try {
        const lastPerformance = await getLastPerformanceForExercise(
          user.id,
          exerciseName,
        )

        if (!lastPerformance?.sets?.length) {
          return baseExercise
        }

        // Enrich each set with history data
        const enrichedSets = baseExercise.sets.map((set, index) => {
          const setNumber = index + 1
          const historySet = lastPerformance.sets.find(
            (s) => s.setNumber === setNumber,
          )
          const formatted = formatSetHistoryForDisplay(historySet ?? null)

          return {
            ...set,
            lastWorkoutWeight: formatted.weight,
            lastWorkoutReps: formatted.reps,
          }
        })

        return { ...baseExercise, sets: enrichedSets }
      } catch (error) {
        console.error('[createExerciseWithHistory] Error:', error)
        return baseExercise
      }
    },
    [user?.id, createEmptySet, formatSetHistoryForDisplay],
  )

  /**
   * Fill "last workout" placeholders on sets that don't have them yet.
   * Returns the same object when nothing changed.
   */
  const applyLastPerformance = useCallback(
    (
      exercise: StructuredExerciseDraft,
      lastPerformance: ExerciseLastPerformance | null | undefined,
    ): StructuredExerciseDraft => {
      if (!lastPerformance?.sets?.length) return exercise

      let changed = false
      const sets = exercise.sets.map((set, index) => {
        if (set.lastWorkoutWeight != null || set.lastWorkoutReps != null) {
          return set
        }
        const historySet = lastPerformance.sets.find(
          (s) => s.setNumber === index + 1,
        )
        if (!historySet) return set

        const formatted = formatSetHistoryForDisplay(historySet)
        if (!formatted.weight && !formatted.reps) return set

        changed = true
        return {
          ...set,
          lastWorkoutWeight: formatted.weight,
          lastWorkoutReps: formatted.reps,
        }
      })

      return changed ? { ...exercise, sets } : exercise
    },
    [formatSetHistoryForDisplay],
  )

  /**
   * Synchronous version of createExerciseWithHistory: returns a draft right
   * away so the UI never waits on the network. Uses cached history when it is
   * already available (e.g. prefetched by the exercise picker); otherwise
   * `needsHistory` is true and callers should patch it in via
   * `loadLastPerformance` + `applyLastPerformance`.
   */
  const createExerciseDraft = useCallback(
    (
      exerciseName: string,
      numberOfSets = 1,
      targetRepsMin: number | null = null,
      targetRepsMax: number | null = null,
    ): { exercise: StructuredExerciseDraft; needsHistory: boolean } => {
      const baseExercise: StructuredExerciseDraft = {
        id: `manual-${Date.now()}-${Math.random().toString(36).substring(2, 11)}`,
        name: exerciseName,
        sets: Array.from({ length: numberOfSets }, () =>
          createEmptySet(targetRepsMin, targetRepsMax),
        ),
      }

      if (!user?.id) {
        return { exercise: baseExercise, needsHistory: false }
      }

      const cached = peekLastPerformanceForExercise(user.id, exerciseName)
      if (cached === undefined) {
        return { exercise: baseExercise, needsHistory: true }
      }

      return {
        exercise: applyLastPerformance(baseExercise, cached),
        needsHistory: false,
      }
    },
    [user?.id, createEmptySet, applyLastPerformance],
  )

  const loadLastPerformance = useCallback(
    async (exerciseName: string): Promise<ExerciseLastPerformance | null> => {
      if (!user?.id) return null
      return getLastPerformanceForExercise(user.id, exerciseName)
    },
    [user?.id],
  )

  /**
   * Fetch and format history for a specific set number.
   *
   * Used by StructuredWorkoutInput when the user adds new sets via the + button.
   * Returns weight/reps in display format (user's preferred units, stringified).
   */
  const fetchSetHistory = useCallback(
    async (
      exerciseName: string,
      setNumber: number,
    ): Promise<{ weight: string | null; reps: string | null } | null> => {
      if (!user?.id) return null

      try {
        const historySet = await getSetPerformance(user.id, exerciseName, setNumber)
        const formatted = formatSetHistoryForDisplay(historySet)

        // Return null if no data to avoid creating empty placeholders
        if (!formatted.weight && !formatted.reps) {
          return null
        }

        return formatted
      } catch (error) {
        console.error('[fetchSetHistory] Error:', error)
        return null
      }
    },
    [user?.id, formatSetHistoryForDisplay],
  )

  /**
   * Cache-only version of fetchSetHistory: `undefined` when the exercise's
   * history hasn't been loaded yet, otherwise the same result, synchronously.
   */
  const peekSetHistory = useCallback(
    (
      exerciseName: string,
      setNumber: number,
    ): { weight: string | null; reps: string | null } | null | undefined => {
      if (!user?.id) return null
      const cached = peekLastPerformanceForExercise(user.id, exerciseName)
      if (cached === undefined) return undefined
      const historySet =
        cached?.sets.find((s) => s.setNumber === setNumber) ?? null
      const formatted = formatSetHistoryForDisplay(historySet)
      if (!formatted.weight && !formatted.reps) return null
      return formatted
    },
    [user?.id, formatSetHistoryForDisplay],
  )

  /**
   * Fetch the user's all-time historical bests for an exercise (best 1RM,
   * heaviest weight, best set volume). Used in live workout entry to award
   * a PR trophy the instant a completed set beats an all-time record.
   *
   * Weights are returned in kg; UI converts at render time as needed.
   */
  const fetchExerciseHistoricalBests = useCallback(
    async (exerciseName: string): Promise<ExerciseHistoricalBests | null> => {
      if (!user?.id) return null
      try {
        return await getHistoricalBestsForExercise(user.id, exerciseName)
      } catch (error) {
        console.error('[fetchExerciseHistoricalBests] Error:', error)
        return null
      }
    },
    [user?.id],
  )

  return {
    createExerciseWithHistory,
    createExerciseDraft,
    applyLastPerformance,
    loadLastPerformance,
    createEmptySet,
    fetchSetHistory,
    peekSetHistory,
    fetchExerciseHistoricalBests,
    formatSetHistoryForDisplay,
  }
}
