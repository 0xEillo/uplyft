import { BodyHighlighterDual } from '@/components/BodyHighlighterDual'
import { LevelBadge } from '@/components/LevelBadge'
import { LifterLevelShareSheet } from '@/components/LifterLevelShareSheet'
import { LifterLevelsSheet } from '@/components/LifterLevelsSheet'
import { TodayCard, TodayCardHeader } from '@/components/Today/today-card'
import { useTheme } from '@/contexts/theme-context'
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
  Dimensions,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native'

export type StrengthData = ReturnType<typeof useStrengthData>

const { width: SCREEN_WIDTH } = Dimensions.get('window')
/** Same chart size as the Last 7 days card, so swiping between them doesn't jump. */
const BODY_FULL_HEIGHT = 360
const BODY_SCALE = 0.7
const PROGRESS_DELTA_WINDOW_MS = 24 * 60 * 60 * 1000

const LEGEND_LEVELS: StrengthLevel[] = [
  'Beginner',
  'Novice',
  'Intermediate',
  'Advanced',
  'Elite',
  'World Class',
]

/**
 * The lifter level, as a Home card: level and points, progress to the next
 * level, and the body chart shaded by each muscle's strength level. Tap a
 * muscle for its standards; tap the badge for every level.
 */
export const LifterLevelCard = memo(function LifterLevelCard({
  strength,
  style,
}: {
  strength: StrengthData
  style?: StyleProp<ViewStyle>
}) {
  const colors = useThemedColors()
  const { isDark } = useTheme()
  const router = useRouter()
  const gender = useBodyDiagramGender()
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

  const bodyColors = useMemo(
    () => [
      isDark ? '#2A2A2A' : '#4A4A4A',
      ...LEGEND_LEVELS.map((level) => getLevelColor(level)),
    ],
    [isDark],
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
  const isNeutral = level === 'Untrained'
  const accent = isNeutral ? colors.textPrimary : levelColor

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
    ? nextLevel
      ? `${Math.max(0, Math.ceil(LEVEL_POINT_ANCHORS[nextLevel] - overallLevel.score))} pts to ${nextLevel}`
      : 'Top level reached'
    : 'Your strength, ranked'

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
        <View style={styles.levelRow}>
          <View style={styles.levelText}>
            <Text style={[styles.levelName, { color: accent }]} numberOfLines={1}>
              {level}
            </Text>
            <Text style={styles.points}>
              <Text style={[styles.pointsValue, { color: accent }]}>
                {Math.round(overallLevel.score)}
              </Text>
              {nextLevel ? ` / ${LEVEL_POINT_ANCHORS[nextLevel]}` : ''} pts
              {showDelta ? (
                <Text style={styles.delta}>{`  +${overallLevel.progressDelta}`}</Text>
              ) : null}
            </Text>
            <View style={styles.track}>
              <View
                style={[
                  styles.fill,
                  {
                    width: `${progressPct}%`,
                    backgroundColor: isNeutral ? colors.textTertiary : levelColor,
                  },
                ]}
              />
            </View>
          </View>
          <TouchableOpacity
            onPress={() => {
              haptic('light')
              setShowLevels(true)
            }}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel="See all lifter levels"
          >
            <LevelBadge
              level={level}
              size="large"
              color={isNeutral ? colors.textPrimary : undefined}
            />
          </TouchableOpacity>
        </View>

        <View style={styles.bodyClip}>
          <View style={styles.bodyScaler}>
            <BodyHighlighterDual
              bodyData={bodyData}
              gender={gender}
              colors={bodyColors}
              onBodyPartPress={handleBodyPartPress}
              hiddenColor={isDark ? '#111111' : '#FFFFFF'}
            />
          </View>
        </View>

        <View style={styles.legend}>
          {LEGEND_LEVELS.map((item) => (
            <View key={item} style={styles.legendItem}>
              <View style={[styles.legendDot, { backgroundColor: getLevelColor(item) }]} />
              <Text style={styles.legendLabel}>{item}</Text>
            </View>
          ))}
        </View>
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
    levelRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 16,
    },
    levelText: {
      flex: 1,
    },
    levelName: {
      fontSize: 30,
      fontWeight: '300',
      letterSpacing: -0.6,
    },
    points: {
      marginTop: 2,
      fontSize: 14,
      color: colors.textTertiary,
      fontVariant: ['tabular-nums'],
    },
    pointsValue: {
      fontWeight: '600',
    },
    delta: {
      fontWeight: '600',
      color: colors.statusSuccess,
    },
    track: {
      marginTop: 10,
      height: 4,
      borderRadius: 2,
      backgroundColor: colors.surfaceSubtle,
      overflow: 'hidden',
    },
    fill: {
      height: 4,
      borderRadius: 2,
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
    legend: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'center',
      columnGap: 14,
      rowGap: 8,
      marginTop: 12,
    },
    legendItem: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
    },
    legendDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
    },
    legendLabel: {
      fontSize: 12,
      color: colors.textTertiary,
    },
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
