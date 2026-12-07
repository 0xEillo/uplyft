import { LifterLevelShareSheet } from '@/components/LifterLevelShareSheet'
import { LifterLevelsSheet } from '@/components/LifterLevelsSheet'
import {
  BodyCardBars,
  BodyCardChart,
  BodyCardStats,
} from '@/components/Today/body-card-parts'
import { TodayCard, TodayCardHeader, useTodayPalette } from '@/components/Today/today-card'
import { useBodyDiagramGender } from '@/hooks/useBodyDiagramGender'
import {
  getLevelColor,
  getLevelIntensity,
  type MuscleGroupData,
  type useStrengthData,
} from '@/hooks/useStrengthData'
import { useThemedColors } from '@/hooks/useThemedColors'
import {
  BODY_PART_TO_DATABASE_MUSCLE,
  getBodyPartDisplayName,
  getPrimaryMuscleForBodyPart,
  type BodyPartSlug,
} from '@/lib/body-mapping'
import { coerceBodyweightKg } from '@/lib/bodyweight'
import { haptic } from '@/lib/haptics'
import { LEVEL_POINT_ANCHORS } from '@/lib/overall-strength-score'
import type { StrengthLevel } from '@/lib/strength-standards'
import { useRouter } from 'expo-router'
import React, { memo, useCallback, useMemo, useState } from 'react'
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native'

export type StrengthData = ReturnType<typeof useStrengthData>

const PROGRESS_DELTA_WINDOW_MS = 24 * 60 * 60 * 1000

/** Body chart colours by intensity (index = intensity - 1), after the base. */
const RANKED_LEVELS: StrengthLevel[] = [
  'Beginner',
  'Novice',
  'Intermediate',
  'Advanced',
  'Elite',
  'World Class',
]

/**
 * The lifter level, laid out exactly like the Last 7 days card next to it:
 * three numbers, the body chart shaded by each muscle's strength level, and
 * the strongest muscles as bars. Tap a muscle for its standards, or the
 * level for every level.
 */
export const LifterLevelCard = memo(function LifterLevelCard({
  strength,
  style,
}: {
  strength: StrengthData
  style?: StyleProp<ViewStyle>
}) {
  const colors = useThemedColors()
  const router = useRouter()
  const gender = useBodyDiagramGender()
  const palette = useTodayPalette()
  const styles = useMemo(() => createStyles(colors), [colors])
  const { profile, isLoading, overallLevel, muscleGroups, exerciseData } = strength

  const [showLevels, setShowLevels] = useState(false)
  const [showShare, setShowShare] = useState(false)

  const needsBodyweight = Boolean(profile && !coerceBodyweightKg(profile.weight_kg))

  const muscleGroupMap = useMemo(() => {
    const map = new Map<string, MuscleGroupData>()
    muscleGroups.forEach((group) => map.set(group.name.toLowerCase(), group))
    return map
  }, [muscleGroups])

  // Same untrained base as the Last 7 days chart, then the level colours.
  const bodyColors = useMemo(
    () => [palette.levels[0], ...RANKED_LEVELS.map((level) => getLevelColor(level))],
    [palette],
  )

  const bodyData = useMemo(() => {
    const data: { slug: BodyPartSlug; intensity: number }[] = []
    Object.entries(BODY_PART_TO_DATABASE_MUSCLE).forEach(([slug, muscle]) => {
      if (!muscle) return
      const group = muscleGroupMap.get(muscle.toLowerCase())
      if (group) {
        data.push({ slug: slug as BodyPartSlug, intensity: getLevelIntensity(group.level) })
      }
    })
    return data
  }, [muscleGroupMap])

  const bars = useMemo(() => {
    const top = [...muscleGroups].sort((a, b) => b.averageScore - a.averageScore)
    return top.map((group) => {
      const color = getLevelColor(group.level)
      return {
        key: group.name,
        label: group.name,
        // How far through its level the muscle is, so a full bar means
        // it's about to reach the next one (not just "your strongest").
        fraction: group.progress / 100,
        color,
        trailing: group.level,
        trailingColor: color,
      }
    })
  }, [muscleGroups])

  const handleBodyPartPress = useCallback(
    (bodyPart: { slug?: string }) => {
      if (!bodyPart.slug) return
      const slug = bodyPart.slug as BodyPartSlug
      const muscle = getPrimaryMuscleForBodyPart(slug)
      if (!muscle) return
      haptic('light')
      const groupData: MuscleGroupData = muscleGroupMap.get(muscle.toLowerCase()) ?? {
        name: muscle,
        level: 'Beginner',
        progress: 0,
        averageScore: 0,
        exercises: [],
      }
      router.push({
        pathname: '/muscle-group-detail',
        params: {
          groupDisplayName: getBodyPartDisplayName(slug) ?? slug,
          bodyPartSlug: slug,
          groupDataJson: JSON.stringify(groupData),
        },
      })
    },
    [muscleGroupMap, router],
  )

  const level = overallLevel?.balancedLevel ?? 'Untrained'
  const nextLevel = overallLevel?.balancedNextLevel ?? null
  const levelColor = getLevelColor(level)
  // Untrained's grey reads as disabled, so use plain text until a real level.
  const accent = level === 'Untrained' ? colors.textPrimary : levelColor

  const progressPct = useMemo(() => {
    if (!overallLevel) return 0
    const current = LEVEL_POINT_ANCHORS[overallLevel.balancedLevel] ?? 0
    if (!overallLevel.balancedNextLevel) return 100
    const next = LEVEL_POINT_ANCHORS[overallLevel.balancedNextLevel]
    if (!next || next <= current) return 100
    return Math.max(0, Math.min(100, ((overallLevel.score - current) / (next - current)) * 100))
  }, [overallLevel])

  const showDelta = useMemo(() => {
    if (!overallLevel?.lastIncreaseAt || overallLevel.progressDelta <= 0) return false
    const at = new Date(overallLevel.lastIncreaseAt).getTime()
    return Number.isFinite(at) && Date.now() - at <= PROGRESS_DELTA_WINDOW_MS
  }, [overallLevel])

  const subtitle = overallLevel
    ? showDelta
      ? `+${overallLevel.progressDelta} pts from your latest session`
      : `${muscleGroups.length} ${muscleGroups.length === 1 ? 'muscle' : 'muscles'} ranked`
    : 'Your strength, ranked'

  const openLevels = () => setShowLevels(true)

  const renderBody = () => {
    if (isLoading && !profile) {
      return (
        <View style={styles.empty}>
          <ActivityIndicator color={colors.textTertiary} />
        </View>
      )
    }
    if (needsBodyweight) {
      return (
        <EmptyState
          styles={styles}
          text="Add your body weight so Gym Bot can rank your lifts."
          actionLabel="Add body weight"
          onAction={() => router.push('/body-log/' as any)}
        />
      )
    }
    if (exerciseData.length === 0 || !overallLevel) {
      return (
        <EmptyState
          styles={styles}
          text="Log a workout with a main lift like bench, squat or deadlift to get your level."
        />
      )
    }

    return (
      <>
        <BodyCardStats
          stats={[
            { label: 'Level', value: level, valueColor: accent, onPress: openLevels },
            { label: 'Points', value: String(Math.round(overallLevel.score)) },
            nextLevel
              ? {
                  label: 'To next level',
                  value: String(
                    Math.max(0, Math.ceil(LEVEL_POINT_ANCHORS[nextLevel] - overallLevel.score)),
                  ),
                  unit: 'pts',
                }
              : { label: 'Next level', value: 'Top' },
          ]}
        />
        <BodyCardChart
          bodyData={bodyData}
          colors={bodyColors}
          onBodyPartPress={handleBodyPartPress}
        />
        <BodyCardBars bars={bars} emptyText="Your strongest muscles will show here." />
      </>
    )
  }

  return (
    <TodayCard style={style}>
      <TodayCardHeader
        title="Lifter level"
        subtitle={subtitle}
        actionLabel={overallLevel ? 'Share' : undefined}
        onAction={overallLevel ? () => setShowShare(true) : undefined}
      />
      {renderBody()}

      <LifterLevelsSheet
        isVisible={showLevels}
        onClose={() => setShowLevels(false)}
        currentLevel={level}
        score={overallLevel?.score ?? 0}
      />
      <LifterLevelShareSheet
        visible={showShare}
        onClose={() => setShowShare(false)}
        level={overallLevel?.balancedLevel ?? 'Unranked'}
        score={overallLevel?.score ?? 0}
        nextLevel={nextLevel}
        levelProgressPct={progressPct}
        levelColor={levelColor}
        progressDelta={overallLevel?.progressDelta}
        showProgressDelta={showDelta}
        bodyData={bodyData}
        bodyColors={bodyColors}
        bodyGender={gender}
        userTag={profile?.user_tag}
        displayName={profile?.display_name}
      />
    </TodayCard>
  )
})

function EmptyState({
  styles,
  text,
  actionLabel,
  onAction,
}: {
  styles: ReturnType<typeof createStyles>
  text: string
  actionLabel?: string
  onAction?: () => void
}) {
  return (
    <View style={styles.empty}>
      <Text style={styles.emptyText}>{text}</Text>
      {actionLabel && onAction ? (
        <TouchableOpacity
          style={styles.emptyButton}
          onPress={() => {
            haptic('light')
            onAction()
          }}
          activeOpacity={0.8}
        >
          <Text style={styles.emptyButtonText}>{actionLabel}</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  )
}

const createStyles = (colors: ReturnType<typeof useThemedColors>) =>
  StyleSheet.create({
    empty: {
      flex: 1,
      minHeight: 160,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 12,
      gap: 14,
    },
    emptyText: {
      textAlign: 'center',
      fontSize: 15,
      lineHeight: 21,
      color: colors.textSecondary,
    },
    emptyButton: {
      paddingHorizontal: 18,
      paddingVertical: 10,
      borderRadius: 20,
      backgroundColor: colors.surfaceSubtle,
    },
    emptyButtonText: {
      fontSize: 15,
      fontWeight: '600',
      color: colors.textPrimary,
    },
  })
