import { Last7DaysCard } from '@/components/Today/Last7DaysCard'
import { LeaderboardCard } from '@/components/Today/LeaderboardCard'
import { LifterLevelCard } from '@/components/Today/LifterLevelCard'
import { useTodayPalette } from '@/components/Today/today-card'
import { useStrengthData } from '@/hooks/useStrengthData'
import type { Last7DaysSummary } from '@/hooks/useTrainingWeek'
import { useThemedColors } from '@/hooks/useThemedColors'
import { haptic } from '@/lib/haptics'
import React, { useCallback, useRef, useState } from 'react'
import {
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native'

const PAGES = ['Last 7 days', 'Lifter level', 'Leaderboard'] as const

/**
 * The last Home card, swipeable between three pages: the last 7 days, the
 * lifter level, and the friends leaderboard. Every page is a full-width card
 * stretched to the tallest one, so the dots below stay put while swiping.
 */
export function TrainingCarousel({ summary }: { summary: Last7DaysSummary }) {
  const { width } = useWindowDimensions()
  const colors = useThemedColors()
  const palette = useTodayPalette()
  const strength = useStrengthData()
  const scrollRef = useRef<ScrollView>(null)
  const [page, setPage] = useState(0)

  const handleMomentumEnd = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const next = Math.round(event.nativeEvent.contentOffset.x / width)
      setPage((current) => {
        if (current !== next) haptic('light')
        return next
      })
    },
    [width],
  )

  const goTo = useCallback(
    (index: number) => {
      scrollRef.current?.scrollTo({ x: index * width, animated: true })
      setPage(index)
    },
    [width],
  )

  return (
    <View>
      <ScrollView
        ref={scrollRef}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        decelerationRate="fast"
        onMomentumScrollEnd={handleMomentumEnd}
        // Keep the vertical page scroll from fighting a sideways swipe.
        directionalLockEnabled
      >
        <View style={[styles.page, { width }]}>
          <Last7DaysCard summary={summary} style={styles.card} />
        </View>
        <View style={[styles.page, { width }]}>
          <LifterLevelCard strength={strength} style={styles.card} />
        </View>
        <View style={[styles.page, { width }]}>
          <LeaderboardCard strength={strength} style={styles.card} />
        </View>
      </ScrollView>

      <View style={styles.dots} accessibilityRole="tablist">
        {PAGES.map((label, index) => {
          const active = index === page
          return (
            <TouchableOpacity
              key={label}
              onPress={() => goTo(index)}
              hitSlop={8}
              accessibilityRole="tab"
              accessibilityLabel={label}
              accessibilityState={{ selected: active }}
            >
              <View
                style={[
                  styles.dot,
                  active && styles.dotActive,
                  {
                    backgroundColor: active ? palette.accent : colors.textTertiary,
                    opacity: active ? 1 : 0.35,
                  },
                ]}
              />
            </TouchableOpacity>
          )
        })}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  page: {
    // Stretch each card to the tallest page.
    alignSelf: 'stretch',
  },
  card: {
    flex: 1,
  },
  dots: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
    marginTop: 12,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  dotActive: {
    width: 18,
  },
})
