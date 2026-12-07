import { TodayCard } from '@/components/Today/today-card'
import type { WeekDay } from '@/hooks/useTrainingWeek'
import { useThemedColors } from '@/hooks/useThemedColors'
import { haptic } from '@/lib/haptics'
import { Ionicons } from '@expo/vector-icons'
import React, { memo, useMemo } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'

const DAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

/**
 * This week, Monday to Sunday: today in a filled pill, a dot under every day
 * you trained. Tapping anywhere opens the full workout calendar.
 */
export const WeekStrip = memo(function WeekStrip({
  days,
  onOpenCalendar,
}: {
  days: WeekDay[]
  onOpenCalendar: () => void
}) {
  const colors = useThemedColors()
  const styles = useMemo(() => createStyles(colors), [colors])

  const trainedCount = days.filter((d) => d.hasWorkout).length
  const month = (days.find((d) => d.isToday) ?? days[0]).date.toLocaleDateString(
    undefined,
    { month: 'long' },
  )

  return (
    <TodayCard onPress={onOpenCalendar} style={styles.card}>
      <View style={styles.header}>
        <View>
          <Text style={styles.month}>{month}</Text>
          <Text style={styles.summary}>
            {trainedCount === 0
              ? 'No workouts yet this week'
              : `${trainedCount} ${trainedCount === 1 ? 'day' : 'days'} trained this week`}
          </Text>
        </View>
        <TouchableOpacity
          onPress={() => {
            haptic('light')
            onOpenCalendar()
          }}
          style={styles.calendarButton}
          accessibilityLabel="Open workout calendar"
        >
          <Ionicons name="calendar-clear-outline" size={20} color={colors.textPrimary} />
        </TouchableOpacity>
      </View>

      <View style={styles.row}>
        {days.map((day, i) => (
          <View key={i} style={[styles.day, day.isToday && styles.dayToday]}>
            <Text
              style={[
                styles.dayLabel,
                day.isToday && styles.dayLabelToday,
                day.isFuture && styles.future,
              ]}
            >
              {DAY_LABELS[i]}
            </Text>
            <Text
              style={[
                styles.dayNumber,
                day.isToday && styles.dayNumberToday,
                day.isFuture && styles.future,
              ]}
            >
              {day.date.getDate()}
            </Text>
            <View
              style={[
                styles.dot,
                day.hasWorkout && { backgroundColor: colors.brandPrimary },
              ]}
            />
          </View>
        ))}
      </View>
    </TodayCard>
  )
})

const createStyles = (colors: ReturnType<typeof useThemedColors>) =>
  StyleSheet.create({
    card: {
      paddingHorizontal: 12,
      paddingBottom: 14,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 8,
      marginBottom: 14,
    },
    month: {
      fontSize: 17,
      fontWeight: '600',
      letterSpacing: -0.2,
      color: colors.textPrimary,
    },
    summary: {
      fontSize: 13,
      marginTop: 2,
      color: colors.textTertiary,
    },
    calendarButton: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.surfaceSubtle,
    },
    row: {
      flexDirection: 'row',
      justifyContent: 'space-between',
    },
    day: {
      width: 42,
      alignItems: 'center',
      paddingVertical: 8,
      borderRadius: 21,
      gap: 4,
    },
    dayToday: {
      backgroundColor: colors.textPrimary,
    },
    dayLabel: {
      fontSize: 12,
      fontWeight: '500',
      color: colors.textTertiary,
    },
    dayLabelToday: {
      color: colors.bg,
      opacity: 0.7,
    },
    dayNumber: {
      fontSize: 17,
      fontWeight: '500',
      color: colors.textPrimary,
      fontVariant: ['tabular-nums'],
    },
    dayNumberToday: {
      color: colors.bg,
      fontWeight: '700',
    },
    future: {
      opacity: 0.45,
    },
    dot: {
      width: 5,
      height: 5,
      borderRadius: 2.5,
      backgroundColor: 'transparent',
    },
  })
