import { RepBotAvatar } from '@/components/rep-bot-avatar'
import {
  TODAY_CARD_PADDING,
  TODAY_CARD_RADIUS,
  TODAY_GUTTER,
  TodayCard,
} from '@/components/Today/today-card'
import { useThemedColors } from '@/hooks/useThemedColors'
import { useWeightUnits } from '@/hooks/useWeightUnits'
import type {
  RecommendedExercise,
  RecommendedWorkout,
} from '@/lib/api/gym-bot-today'
import { haptic } from '@/lib/haptics'
import { Ionicons } from '@expo/vector-icons'
import { LinearGradient } from 'expo-linear-gradient'
import React, { memo, useMemo } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'

/** Gym Bot's sphere gradient, slate end. */
const GRADIENT = ['#8E9BA8', '#6A7886', '#4E5B68'] as const
const KG_PER_LB = 0.45359237

/** "4 × 6–8" (or "3 × 10" for a fixed target). */
function setsLabel(exercise: RecommendedExercise) {
  const reps =
    exercise.reps_min === exercise.reps_max
      ? `${exercise.reps_min}`
      : `${exercise.reps_min}–${exercise.reps_max}`
  return `${exercise.sets} × ${reps}`
}

/**
 * Target weight in the user's current unit. Plans are made in the unit they
 * log in; if they've switched since, convert and round to a loadable weight.
 */
function weightLabel(
  exercise: RecommendedExercise,
  planUnit: 'kg' | 'lb',
  unit: 'kg' | 'lb',
) {
  if (exercise.target_weight == null) return null
  let weight = exercise.target_weight
  if (planUnit !== unit) {
    const converted = unit === 'kg' ? weight * KG_PER_LB : weight / KG_PER_LB
    const step = unit === 'kg' ? 2.5 : 5
    weight = Math.max(step, Math.round(converted / step) * step)
  }
  return `${Number.isInteger(weight) ? weight : weight.toFixed(1)} ${unit}`
}

/**
 * The session Gym Bot planned after your last workout. Before you've posted
 * anything, it explains where the plan will appear.
 */
export const NextWorkoutCard = memo(function NextWorkoutCard({
  workout,
  isLoading,
  onStart,
}: {
  workout: RecommendedWorkout | null
  /** Nothing to show yet; renders a quiet placeholder instead of the empty state. */
  isLoading?: boolean
  onStart: () => void
}) {
  const colors = useThemedColors()
  const styles = useMemo(() => createStyles(colors), [colors])
  const { weightUnit } = useWeightUnits()

  if (!workout && isLoading) {
    return (
      <TodayCard>
        <View style={styles.emptyRow}>
          <RepBotAvatar size={44} liveliness="loading" />
          <View style={styles.emptyText}>
            <Text style={styles.emptyTitle}>Your next workout</Text>
            <Text style={styles.emptyBody}>Gym Bot is planning your session…</Text>
          </View>
        </View>
      </TodayCard>
    )
  }

  if (!workout) {
    return (
      <TodayCard>
        <View style={styles.emptyRow}>
          <RepBotAvatar size={44} liveliness="subtle" />
          <View style={styles.emptyText}>
            <Text style={styles.emptyTitle}>Your next workout</Text>
            <Text style={styles.emptyBody}>
              Post a workout and Gym Bot will plan your next session here.
            </Text>
          </View>
        </View>
      </TodayCard>
    )
  }

  const meta = [...workout.focus, `~${workout.estimated_minutes} min`].join(' · ')

  return (
    <View style={styles.shadow}>
      <LinearGradient
        colors={GRADIENT}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.card}
      >
        {/* Soft highlight, like light catching the top of the card. */}
        <LinearGradient
          colors={['rgba(253,247,224,0.30)', 'rgba(253,247,224,0)']}
          start={{ x: 0, y: 0 }}
          end={{ x: 0.6, y: 0.6 }}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />

        <View style={styles.eyebrowRow}>
          <Text style={styles.eyebrow}>Recommended next workout</Text>
        </View>

        <Text style={styles.title}>{workout.title}</Text>
        <View style={styles.metaPill}>
          <Text style={styles.metaText}>{meta}</Text>
        </View>

        <View style={styles.exercises}>
          {workout.exercises.map((exercise, index) => {
            const weight = weightLabel(exercise, workout.unit, weightUnit)
            return (
              <View key={`${exercise.exercise_id}-${index}`} style={styles.exerciseRow}>
                <Text style={styles.exerciseName} numberOfLines={1}>
                  {exercise.name}
                </Text>
                <Text style={styles.exerciseSets}>
                  {setsLabel(exercise)}
                  {weight ? <Text style={styles.exerciseWeight}>{`  ${weight}`}</Text> : null}
                </Text>
              </View>
            )
          })}
        </View>

        {workout.reason ? <Text style={styles.reason}>{workout.reason}</Text> : null}

        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() => {
            haptic('medium')
            onStart()
          }}
          style={styles.startButton}
        >
          <Text style={styles.startText}>Start workout</Text>
          <Ionicons name="arrow-forward" size={18} color="#1A1A1A" />
        </TouchableOpacity>
      </LinearGradient>
    </View>
  )
})

const createStyles = (colors: ReturnType<typeof useThemedColors>) =>
  StyleSheet.create({
    shadow: {
      marginHorizontal: TODAY_GUTTER,
      borderRadius: TODAY_CARD_RADIUS,
      shadowColor: '#4E5B68',
      shadowOpacity: 0.25,
      shadowRadius: 18,
      shadowOffset: { width: 0, height: 8 },
    },
    card: {
      borderRadius: TODAY_CARD_RADIUS,
      padding: TODAY_CARD_PADDING,
      overflow: 'hidden',
    },
    eyebrowRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    eyebrow: {
      fontSize: 13,
      fontWeight: '600',
      color: 'rgba(255,255,255,0.85)',
    },
    title: {
      fontSize: 32,
      fontWeight: '700',
      letterSpacing: -0.8,
      color: '#FFFFFF',
      marginTop: 6,
    },
    metaPill: {
      alignSelf: 'flex-start',
      marginTop: 10,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: 'rgba(255,255,255,0.18)',
    },
    metaText: {
      fontSize: 13,
      fontWeight: '600',
      color: '#FFFFFF',
    },
    exercises: {
      marginTop: 18,
      borderRadius: 16,
      backgroundColor: 'rgba(0,0,0,0.12)',
      paddingHorizontal: 14,
      paddingVertical: 6,
    },
    exerciseRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 8,
      gap: 12,
    },
    exerciseName: {
      flex: 1,
      fontSize: 15,
      fontWeight: '500',
      color: '#FFFFFF',
    },
    exerciseWeight: {
      color: '#FFFFFF',
      fontWeight: '600',
    },
    exerciseSets: {
      fontSize: 14,
      fontWeight: '500',
      color: 'rgba(255,255,255,0.8)',
      fontVariant: ['tabular-nums'],
    },
    reason: {
      marginTop: 14,
      fontSize: 13,
      lineHeight: 18,
      color: 'rgba(255,255,255,0.85)',
    },
    startButton: {
      marginTop: 16,
      height: 50,
      borderRadius: 25,
      backgroundColor: '#FFFFFF',
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
    },
    startText: {
      fontSize: 16,
      fontWeight: '700',
      color: '#1A1A1A',
    },
    emptyRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
    },
    emptyText: {
      flex: 1,
    },
    emptyTitle: {
      fontSize: 17,
      fontWeight: '600',
      color: colors.textPrimary,
    },
    emptyBody: {
      fontSize: 14,
      lineHeight: 20,
      marginTop: 2,
      color: colors.textTertiary,
    },
  })
