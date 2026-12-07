import { BodyHighlighterDual } from '@/components/BodyHighlighterDual'
import { useTheme } from '@/contexts/theme-context'
import { useBodyDiagramGender } from '@/hooks/useBodyDiagramGender'
import { useThemedColors } from '@/hooks/useThemedColors'
import type { BodyPartSlug } from '@/lib/body-mapping'
import { haptic } from '@/lib/haptics'
import { LinearGradient } from 'expo-linear-gradient'
import React, { useCallback, useMemo, useState } from 'react'
import {
  Dimensions,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native'

/**
 * Building blocks shared by the body-chart cards on Home (Last 7 days and
 * Lifter level), so both pages of the carousel have the same three rows at
 * the same sizes: a stats row, the front/back body chart, then the muscle
 * bars (five rows tall, scrolling for more). Swiping between them, only the content changes.
 */

const { width: SCREEN_WIDTH } = Dimensions.get('window')
/** BodyHighlighterDual renders ~360pt tall at full screen width. */
const BODY_FULL_HEIGHT = 360
const BODY_SCALE = 0.7
export const BODY_CARD_MAX_BARS = 5

const STAT_HEIGHT = 56
const BAR_ROW_HEIGHT = 20
const BAR_ROW_GAP = 12
/** Fixed so a card with fewer muscles doesn't end up shorter. */
const BARS_HEIGHT =
  BODY_CARD_MAX_BARS * BAR_ROW_HEIGHT + (BODY_CARD_MAX_BARS - 1) * BAR_ROW_GAP

export type BodyCardStat = {
  label: string
  value: string
  unit?: string
  valueColor?: string
  onPress?: () => void
}

/** Three headline numbers with hairline dividers. */
export function BodyCardStats({ stats }: { stats: BodyCardStat[] }) {
  const colors = useThemedColors()
  const styles = useMemo(() => createStyles(colors), [colors])
  return (
    <View style={styles.stats}>
      {stats.map((stat, index) => {
        const content = (
          <>
            <Text style={styles.statLabel} numberOfLines={1}>
              {stat.label}
            </Text>
            <Text
              style={[styles.statValue, stat.valueColor ? { color: stat.valueColor } : null]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.6}
            >
              {stat.value}
              {stat.unit ? <Text style={styles.statUnit}> {stat.unit}</Text> : null}
            </Text>
          </>
        )
        return (
          <React.Fragment key={stat.label}>
            {index > 0 ? <View style={styles.statDivider} /> : null}
            {stat.onPress ? (
              <TouchableOpacity
                style={styles.stat}
                activeOpacity={0.7}
                onPress={() => {
                  haptic('light')
                  stat.onPress?.()
                }}
              >
                {content}
              </TouchableOpacity>
            ) : (
              <View style={styles.stat}>{content}</View>
            )}
          </React.Fragment>
        )
      })}
    </View>
  )
}

/** Front and back body chart at the shared card size. */
export function BodyCardChart({
  bodyData,
  colors: chartColors,
  onBodyPartPress,
}: {
  bodyData: { slug: BodyPartSlug; intensity: number }[]
  /** Index 0 is the untrained base colour. */
  colors: string[]
  onBodyPartPress?: (bodyPart: { slug?: string }) => void
}) {
  const colors = useThemedColors()
  const { isDark } = useTheme()
  const gender = useBodyDiagramGender()
  const styles = useMemo(() => createStyles(colors), [colors])
  const noop = useCallback(() => {}, [])
  return (
    <View style={styles.bodyClip} pointerEvents={onBodyPartPress ? 'auto' : 'none'}>
      <View style={styles.bodyScaler}>
        <BodyHighlighterDual
          bodyData={bodyData}
          gender={gender}
          colors={chartColors}
          onBodyPartPress={onBodyPartPress ?? noop}
          hiddenColor={isDark ? '#111111' : '#FFFFFF'}
        />
      </View>
    </View>
  )
}

export type BodyCardBar = {
  key: string
  label: string
  /** 0–1 of the track. */
  fraction: number
  color: string
  trailing: string
  trailingColor?: string
}

/**
 * Muscle rows in a block five rows tall. Longer lists scroll inside it, with
 * the bottom edge faded until the end so it's clear there's more.
 */
export function BodyCardBars({
  bars,
  emptyText,
}: {
  bars: BodyCardBar[]
  emptyText: string
}) {
  const colors = useThemedColors()
  const { isDark } = useTheme()
  const styles = useMemo(() => createStyles(colors), [colors])
  const overflows = bars.length > BODY_CARD_MAX_BARS
  const [atEnd, setAtEnd] = useState(false)
  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent
      setAtEnd(contentOffset.y + layoutMeasurement.height >= contentSize.height - 4)
    },
    [],
  )
  // Matches the card surface (white, or the dark card over black).
  const fadeColor = isDark ? '#111111' : '#FFFFFF'

  if (bars.length === 0) {
    return (
      <View style={[styles.bars, styles.barsEmpty]}>
        <Text style={styles.emptyText}>{emptyText}</Text>
      </View>
    )
  }
  return (
    <View style={styles.bars}>
      <ScrollView
        nestedScrollEnabled
        scrollEnabled={overflows}
        showsVerticalScrollIndicator={false}
        onScroll={handleScroll}
        scrollEventThrottle={32}
        contentContainerStyle={styles.barsContent}
      >
      {bars.map((bar) => (
        <View key={bar.key} style={styles.barRow}>
          <Text style={styles.barLabel} numberOfLines={1}>
            {bar.label}
          </Text>
          <View style={styles.track}>
            <View
              style={[
                styles.fill,
                {
                  width: `${Math.max(6, Math.min(1, bar.fraction) * 100)}%`,
                  backgroundColor: bar.color,
                },
              ]}
            />
          </View>
          <Text
            style={[styles.barTrailing, bar.trailingColor ? { color: bar.trailingColor } : null]}
            numberOfLines={1}
          >
            {bar.trailing}
          </Text>
        </View>
      ))}
      </ScrollView>
      {overflows && !atEnd ? (
        <LinearGradient
          pointerEvents="none"
          colors={[`${fadeColor}00`, fadeColor]}
          style={styles.barsFade}
        />
      ) : null}
    </View>
  )
}

const createStyles = (colors: ReturnType<typeof useThemedColors>) =>
  StyleSheet.create({
    stats: {
      flexDirection: 'row',
      alignItems: 'stretch',
      height: STAT_HEIGHT,
    },
    stat: {
      flex: 1,
      justifyContent: 'center',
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
      letterSpacing: 0,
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
    bars: {
      marginTop: 14,
      height: BARS_HEIGHT,
    },
    barsContent: {
      gap: BAR_ROW_GAP,
    },
    barsFade: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      height: BAR_ROW_HEIGHT + BAR_ROW_GAP,
    },
    barsEmpty: {
      alignItems: 'center',
      justifyContent: 'center',
    },
    barRow: {
      height: BAR_ROW_HEIGHT,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },
    barLabel: {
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
    barTrailing: {
      width: 86,
      textAlign: 'right',
      fontSize: 13,
      color: colors.textTertiary,
      fontVariant: ['tabular-nums'],
    },
    emptyText: {
      textAlign: 'center',
      fontSize: 14,
      color: colors.textTertiary,
    },
  })
