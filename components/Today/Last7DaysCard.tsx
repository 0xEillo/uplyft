import {
  BodyCardBars,
  BodyCardChart,
  BodyCardStats,
  BODY_CARD_MAX_BARS,
} from '@/components/Today/body-card-parts'
import { TodayCard, TodayCardHeader, useTodayPalette } from '@/components/Today/today-card'
import type { Last7DaysSummary } from '@/hooks/useTrainingWeek'
import { useWeightUnits } from '@/hooks/useWeightUnits'
import { BODY_PART_TO_DATABASE_MUSCLE, type BodyPartSlug } from '@/lib/body-mapping'
import React, { memo, useMemo } from 'react'
import type { StyleProp, ViewStyle } from 'react-native'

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
  style,
}: {
  summary: Last7DaysSummary
  style?: StyleProp<ViewStyle>
}) {
  const { weightUnit } = useWeightUnits()
  const palette = useTodayPalette()
  const chartColors = useMemo(() => [...palette.levels], [palette])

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

  const bars = useMemo(() => {
    const top = muscles.slice(0, BODY_CARD_MAX_BARS)
    const maxSets = top[0]?.[1] ?? 1
    return top.map(([group, sets]) => {
      const rounded = Math.round(sets)
      return {
        key: group,
        label: group,
        fraction: sets / maxSets,
        color: chartColors[intensityFor(sets) - 1],
        trailing: `${rounded} ${rounded === 1 ? 'set' : 'sets'}`,
      }
    })
  }, [muscles, chartColors])

  const volume =
    weightUnit === 'lb' ? summary.volumeKg * 2.20462 : summary.volumeKg
  const volumeText =
    volume >= 1000
      ? `${(volume / 1000).toFixed(1).replace(/\.0$/, '')}k`
      : String(Math.round(volume))

  return (
    <TodayCard style={style}>
      <TodayCardHeader
        title="Last 7 days"
        subtitle={
          summary.workouts === 0
            ? 'No workouts logged'
            : `${muscles.length} muscle ${muscles.length === 1 ? 'group' : 'groups'} trained`
        }
      />
      <BodyCardStats
        stats={[
          { label: 'Workouts', value: String(summary.workouts) },
          { label: 'Sets', value: String(summary.sets) },
          { label: 'Volume', value: volumeText, unit: weightUnit },
        ]}
      />
      <BodyCardChart bodyData={bodyData} colors={chartColors} />
      <BodyCardBars bars={bars} emptyText="Muscles you train will light up here." />
    </TodayCard>
  )
})
