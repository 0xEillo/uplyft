import { BodyHighlighterDual } from '@/components/BodyHighlighterDual'
import { TodayCard, TodayCardHeader } from '@/components/Today/today-card'
import { useTheme } from '@/contexts/theme-context'
import { useBodyDiagramGender } from '@/hooks/useBodyDiagramGender'
import type { Last7DaysSummary } from '@/hooks/useTrainingWeek'
import { useThemedColors } from '@/hooks/useThemedColors'
import { useWeightUnits } from '@/hooks/useWeightUnits'
import { BODY_PART_TO_DATABASE_MUSCLE, type BodyPartSlug } from '@/lib/body-mapping'
import React, { memo, useCallback, useMemo } from 'react'
import { Dimensions, StyleSheet, Text, View } from 'react-native'

const { width: SCREEN_WIDTH } = Dimensions.get('window')
/** BodyHighlighterDual renders ~360pt tall at full screen width. */
const BODY_FULL_HEIGHT = 360
const BODY_SCALE = 0.7
const MAX_MUSCLE_ROWS = 5

/** Weekly sets → highlight level (2–4; 1 is the untrained base colour). */
function intensityFor(sets: number) {
  if (sets >= 10) return 4
  if (sets >= 4) return 3
  return 2
}

/** Every body-chart slug that belongs to a muscle group ("Core" → abs, obliques). */
const SLUGS_BY_GROUP = Object.entries(BODY_PART_TO_DATABASE_MUSCLE).reduce<
  Record<string, BodyPartSlug[]>
>((acc, [slug, group]) => {
  if (group) (acc[group] ??= []).push(slug as BodyPartSlug)
  return acc
}, {})

/**
 * Oura-style weekly summary: three headline numbers, a front/back body chart
 * shaded by how much each muscle was trained, and the top muscles as
 * contributor bars.
 */
export const Last7DaysCard = memo(function Last7DaysCard({
  summary,
  onSeeAll,
}: {
  summary: Last7DaysSummary
  onSeeAll: () => void
}) {
  const colors = useThemedColors()
  const { isDark } = useTheme()
  const gender = useBodyDiagramGender()
  const { weightUnit } = useWeightUnits()
  const styles = useMemo(() => createStyles(colors), [colors])

  const chartColors = useMemo(
    () =>
      isDark
        ? ['#262626', '#6B3218', '#B9501F', '#FF6B35']
        : ['#E3E3E8', '#FFC9AE', '#FF9566', '#FF6B35'],
    [isDark],
  )

  const muscles = useMemo(
    () =>
      Object.entries(summary.muscleSets)
        .filter(([group, sets]) => sets >= 1 && SLUGS_BY_GROUP[group])
        .sort((a, b) => b[1] - a[1]),
    [summary.muscleSets],
  )

  const bodyData = useMemo(
    () =>
      muscles.flatMap(([group, sets]) =>
        SLUGS_BY_GROUP[group].map((slug) => ({
          slug,
          intensity: intensityFor(sets),
        })),
      ),
    [muscles],
  )

  const topMuscles = muscles.slice(0, MAX_MUSCLE_ROWS)
  const maxSets = topMuscles[0]?.[1] ?? 1
  const noop = useCallback(() => {}, [])

  const volume =
    weightUnit === 'lb' ? summary.volumeKg * 2.20462 : summary.volumeKg
  const volumeText =
    volume >= 1000
      ? `${(volume / 1000).toFixed(1).replace(/\.0$/, '')}k`
      : String(Math.round(volume))

  return (
    <TodayCard>
      <TodayCardHeader
        title="Last 7 days"
        subtitle={
          summary.workouts === 0
            ? 'No workouts logged'
            : `${muscles.length} muscle ${muscles.length === 1 ? 'group' : 'groups'} trained`
        }
        actionLabel="History"
        onAction={onSeeAll}
      />

      <View style={styles.stats}>
        <Stat label="Workouts" value={String(summary.workouts)} styles={styles} />
        <View style={styles.statDivider} />
        <Stat label="Sets" value={String(summary.sets)} styles={styles} />
        <View style={styles.statDivider} />
        <Stat label="Volume" value={volumeText} unit={weightUnit} styles={styles} />
      </View>

      <View style={styles.bodyClip} pointerEvents="none">
        <View style={styles.bodyScaler}>
          <BodyHighlighterDual
            bodyData={bodyData}
            gender={gender}
            colors={chartColors}
            onBodyPartPress={noop}
            hiddenColor={isDark ? '#111111' : '#FFFFFF'}
          />
        </View>
      </View>

      {topMuscles.length > 0 ? (
        <View style={styles.muscles}>
          {topMuscles.map(([group, sets]) => (
            <View key={group} style={styles.muscleRow}>
              <Text style={styles.muscleName}>{group}</Text>
              <View style={styles.track}>
                <View
                  style={[
                    styles.fill,
                    {
                      width: `${Math.max(6, (sets / maxSets) * 100)}%`,
                      backgroundColor: chartColors[intensityFor(sets) - 1],
                    },
                  ]}
                />
              </View>
              <Text style={styles.muscleSets}>
                {Math.round(sets)} {Math.round(sets) === 1 ? 'set' : 'sets'}
              </Text>
            </View>
          ))}
        </View>
      ) : (
        <Text style={styles.emptyText}>
          Muscles you train will light up here.
        </Text>
      )}
    </TodayCard>
  )
})

function Stat({
  label,
  value,
  unit,
  styles,
}: {
  label: string
  value: string
  unit?: string
  styles: ReturnType<typeof createStyles>
}) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.statValue}>
        {value}
        {unit ? <Text style={styles.statUnit}> {unit}</Text> : null}
      </Text>
    </View>
  )
}

const createStyles = (colors: ReturnType<typeof useThemedColors>) =>
  StyleSheet.create({
    stats: {
      flexDirection: 'row',
      alignItems: 'stretch',
    },
    stat: {
      flex: 1,
    },
    statDivider: {
      width: StyleSheet.hairlineWidth,
      backgroundColor: colors.border,
      marginHorizontal: 14,
    },
    statLabel: {
      fontSize: 13,
      fontWeight: '500',
      color: colors.textTertiary,
      marginBottom: 2,
    },
    // Oura's light, airy numerals.
    statValue: {
      fontSize: 30,
      fontWeight: '300',
      letterSpacing: -0.6,
      color: colors.textPrimary,
      fontVariant: ['tabular-nums'],
    },
    statUnit: {
      fontSize: 15,
      fontWeight: '400',
      color: colors.textTertiary,
    },
    bodyClip: {
      height: BODY_FULL_HEIGHT * BODY_SCALE - 16,
      marginTop: 8,
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
    },
    bodyScaler: {
      width: SCREEN_WIDTH,
      transform: [{ scale: BODY_SCALE }],
    },
    muscles: {
      marginTop: 14,
      gap: 12,
    },
    muscleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },
    muscleName: {
      width: 92,
      fontSize: 14,
      fontWeight: '500',
      color: colors.textPrimary,
    },
    track: {
      flex: 1,
      height: 4,
      borderRadius: 2,
      backgroundColor: colors.surfaceSubtle,
      overflow: 'hidden',
    },
    fill: {
      height: 4,
      borderRadius: 2,
    },
    muscleSets: {
      width: 52,
      textAlign: 'right',
      fontSize: 13,
      color: colors.textTertiary,
      fontVariant: ['tabular-nums'],
    },
    emptyText: {
      marginTop: 12,
      textAlign: 'center',
      fontSize: 14,
      color: colors.textTertiary,
    },
  })
