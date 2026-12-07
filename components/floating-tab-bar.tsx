import { LiquidGlassSurface } from '@/components/liquid-glass-surface'
import {
  RepBotAvatar,
  type RepBotAvatarHandle,
} from '@/components/rep-bot-avatar'
import { useTheme } from '@/contexts/theme-context'
import { useThemedColors } from '@/hooks/useThemedColors'
import { Ionicons } from '@expo/vector-icons'
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs'
import { LinearGradient } from 'expo-linear-gradient'
import { SymbolView, type SymbolViewProps } from 'expo-symbols'
import * as Haptics from 'expo-haptics'
import React, { useRef, type ReactNode } from 'react'
import { Animated, Pressable, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

const PILL_HEIGHT = 44
const PILL_GAP = 12
const ROW_HEIGHT = 44
const SIDE_GUTTER = 20
const ICON_SIZE = 25

type TabConfig = {
  name: string
  label: string
  sf: { default: SymbolViewProps['name']; selected: SymbolViewProps['name'] }
  ionicon: { default: keyof typeof Ionicons.glyphMap; selected: keyof typeof Ionicons.glyphMap }
}

const TABS: TabConfig[] = [
  {
    name: 'index',
    label: 'Home',
    sf: { default: 'house', selected: 'house.fill' },
    ionicon: { default: 'home-outline', selected: 'home' },
  },
  {
    name: 'feed',
    label: 'Feed',
    sf: { default: 'person.2', selected: 'person.2.fill' },
    ionicon: { default: 'people-outline', selected: 'people' },
  },
  {
    name: 'analytics',
    label: 'Progress',
    sf: { default: 'chart.bar', selected: 'chart.bar.fill' },
    ionicon: { default: 'stats-chart-outline', selected: 'stats-chart' },
  },
]

function getRowBottom(safeBottom: number) {
  return Math.max(safeBottom - 8, 10)
}

/**
 * Space the floating tab bar covers at the bottom of a tab screen, so
 * scrollable content can pad itself to stay reachable above it.
 */
export function useFloatingTabBarInset() {
  const insets = useSafeAreaInsets()
  return getRowBottom(insets.bottom) + ROW_HEIGHT + PILL_GAP + PILL_HEIGHT + 16
}

type FloatingTabBarProps = BottomTabBarProps & {
  hidden: boolean
  /** 0 = pill shown, 1 = pill tucked away (driven by scroll). */
  pillHideProgress?: Animated.Value
  pill: ReactNode
  onTabReselect: (name: string) => void
  onOpenChat: () => void
}

export function FloatingTabBar({
  state,
  navigation,
  hidden,
  pillHideProgress,
  pill,
  onTabReselect,
  onOpenChat,
}: FloatingTabBarProps) {
  const colors = useThemedColors()
  const { isDark } = useTheme()
  const insets = useSafeAreaInsets()
  const botRef = useRef<RepBotAvatarHandle>(null)

  if (hidden) return null

  const rowBottom = getRowBottom(insets.bottom)
  const activeName = state.routes[state.index]?.name
  const fadeHeight = rowBottom + ROW_HEIGHT + PILL_GAP + PILL_HEIGHT + 28

  const handleTabPress = (name: string) => {
    const route = state.routes.find((r) => r.name === name)
    if (!route) return
    Haptics.selectionAsync().catch(() => {})
    if (activeName === name) {
      onTabReselect(name)
      return
    }
    const event = navigation.emit({
      type: 'tabPress',
      target: route.key,
      canPreventDefault: true,
    })
    if (!event.defaultPrevented) {
      navigation.navigate(route.name, route.params)
    }
  }

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      <LinearGradient
        pointerEvents="none"
        colors={[
          withAlpha(colors.bg, 0),
          withAlpha(colors.bg, 0.85),
          colors.bg,
        ]}
        locations={[0, 0.45, 0.75]}
        style={[styles.fade, { height: fadeHeight }]}
      />

      <Animated.View
        pointerEvents="box-none"
        style={[
          styles.pillSlot,
          {
            bottom: rowBottom + ROW_HEIGHT + PILL_GAP,
            opacity:
              pillHideProgress?.interpolate({
                inputRange: [0, 1],
                outputRange: [1, 0],
              }) ?? 1,
            transform: [
              {
                translateY:
                  pillHideProgress?.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0, ROW_HEIGHT + PILL_GAP],
                  }) ?? 0,
              },
              {
                scale:
                  pillHideProgress?.interpolate({
                    inputRange: [0, 1],
                    outputRange: [1, 0.92],
                  }) ?? 1,
              },
            ],
          },
        ]}
      >
        {/* The navbar islands sit over the frosted header; this pill sits over
            bare content, so in light mode it needs a white tint and a soft
            shadow to read the same. */}
        <View style={[styles.pillShadow, !isDark && styles.pillShadowLight]}>
          <LiquidGlassSurface
            style={styles.pill}
            tintColor={isDark ? undefined : 'rgba(255,255,255,0.72)'}
            fallbackStyle={isDark ? undefined : styles.pillFallbackLight}
            isInteractive
          >
            {pill}
          </LiquidGlassSurface>
        </View>
      </Animated.View>

      <View style={[styles.row, { bottom: rowBottom }]}>
        {TABS.map((tab) => {
          const isActive = activeName === tab.name
          const tint = isActive ? colors.textPrimary : colors.textTertiary
          return (
            <Pressable
              key={tab.name}
              accessibilityRole="tab"
              accessibilityLabel={tab.label}
              accessibilityState={{ selected: isActive }}
              onPress={() => handleTabPress(tab.name)}
              style={styles.tabHit}
            >
              <View
                style={[
                  styles.tabCapsule,
                  isActive && {
                    backgroundColor: isDark
                      ? 'rgba(255,255,255,0.12)'
                      : 'rgba(0,0,0,0.06)',
                  },
                ]}
              >
                <SymbolView
                  name={isActive ? tab.sf.selected : tab.sf.default}
                  size={ICON_SIZE}
                  tintColor={tint}
                  weight="regular"
                  fallback={
                    <Ionicons
                      name={isActive ? tab.ionicon.selected : tab.ionicon.default}
                      size={ICON_SIZE}
                      color={tint}
                    />
                  }
                />
              </View>
            </Pressable>
          )
        })}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open Gym Bot chat"
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
              () => {},
            )
            botRef.current?.react('wink')
            onOpenChat()
          }}
          style={styles.tabHit}
        >
          <View style={styles.tabCapsule}>
            <RepBotAvatar ref={botRef} size={32} />
          </View>
        </Pressable>
      </View>
    </View>
  )
}

function withAlpha(color: string, alpha: number) {
  const hex = color.replace('#', '')
  const full =
    hex.length === 3
      ? hex
          .split('')
          .map((c) => c + c)
          .join('')
      : hex.slice(0, 6)
  const r = Number.parseInt(full.slice(0, 2), 16)
  const g = Number.parseInt(full.slice(2, 4), 16)
  const b = Number.parseInt(full.slice(4, 6), 16)
  if ([r, g, b].some(Number.isNaN)) return color
  return `rgba(${r},${g},${b},${alpha})`
}

const styles = StyleSheet.create({
  fade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
  pillSlot: {
    position: 'absolute',
    left: SIDE_GUTTER,
    right: SIDE_GUTTER,
    height: PILL_HEIGHT,
  },
  pill: {
    flex: 1,
    borderRadius: PILL_HEIGHT / 2,
  },
  pillShadow: {
    flex: 1,
    borderRadius: PILL_HEIGHT / 2,
  },
  pillShadowLight: {
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 4 },
  },
  pillFallbackLight: {
    backgroundColor: 'rgba(255,255,255,0.9)',
  },
  row: {
    position: 'absolute',
    left: SIDE_GUTTER,
    right: SIDE_GUTTER,
    height: ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
  },
  tabHit: {
    height: ROW_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabCapsule: {
    width: 68,
    height: ROW_HEIGHT,
    borderRadius: ROW_HEIGHT / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
