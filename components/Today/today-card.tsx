import { useTheme } from '@/contexts/theme-context'
import { useThemedColors } from '@/hooks/useThemedColors'
import { haptic } from '@/lib/haptics'
import { Ionicons } from '@expo/vector-icons'
import React, { type ReactNode } from 'react'
import {
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native'

/** Horizontal page gutter shared by every Today section. */
export const TODAY_GUTTER = 16
export const TODAY_CARD_RADIUS = 24
export const TODAY_CARD_PADDING = 20

/**
 * Highlight colours for the Today page, taken from Gym Bot's body gradient
 * (cream → silver → slate) instead of the brand orange.
 */
export const TODAY_PALETTE = {
  dark: {
    accent: '#B4BEC8',
    /** Body chart / bars, untrained → most trained. */
    levels: ['#262626', '#45515D', '#7C8997', '#D5DCE3'],
    glow: ['rgba(157,168,179,0.18)', 'rgba(157,168,179,0.05)', 'rgba(0,0,0,0)'],
  },
  light: {
    accent: '#5F6E7C',
    levels: ['#E3E3E8', '#C9D0D7', '#8E9BA8', '#4E5B68'],
    glow: ['rgba(106,120,134,0.16)', 'rgba(106,120,134,0.05)', 'rgba(247,248,249,0)'],
  },
} as const

export function useTodayPalette() {
  const { isDark } = useTheme()
  return isDark ? TODAY_PALETTE.dark : TODAY_PALETTE.light
}

/**
 * Oura-style surface: soft, borderless, generously rounded. A faint lift on
 * black in dark mode; white with a whisper of shadow in light mode.
 */
export function useTodayCardSurface(): ViewStyle {
  const { isDark } = useTheme()
  return isDark
    ? {
        backgroundColor: 'rgba(255,255,255,0.065)',
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: 'rgba(255,255,255,0.06)',
      }
    : {
        backgroundColor: '#FFFFFF',
        shadowColor: '#1A1F2B',
        shadowOpacity: 0.06,
        shadowRadius: 16,
        shadowOffset: { width: 0, height: 4 },
      }
}

export function TodayCard({
  children,
  style,
  onPress,
}: {
  children: ReactNode
  style?: StyleProp<ViewStyle>
  onPress?: () => void
}) {
  const surface = useTodayCardSurface()
  const cardStyle = [styles.card, surface, style]

  if (!onPress) return <View style={cardStyle}>{children}</View>
  return (
    <TouchableOpacity
      activeOpacity={0.85}
      onPress={() => {
        haptic('light')
        onPress()
      }}
      style={cardStyle}
    >
      {children}
    </TouchableOpacity>
  )
}

/** Card header: title on the left, optional "See all ›" style action. */
export function TodayCardHeader({
  title,
  subtitle,
  actionLabel,
  onAction,
}: {
  title: string
  subtitle?: string
  actionLabel?: string
  onAction?: () => void
}) {
  const colors = useThemedColors()
  return (
    <View style={styles.header}>
      <View style={styles.headerText}>
        <Text style={[styles.title, { color: colors.textPrimary }]}>{title}</Text>
        {subtitle ? (
          <Text style={[styles.subtitle, { color: colors.textTertiary }]}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {actionLabel && onAction ? (
        <TouchableOpacity
          onPress={() => {
            haptic('light')
            onAction()
          }}
          hitSlop={12}
          style={styles.action}
        >
          <Text style={[styles.actionText, { color: colors.textTertiary }]}>
            {actionLabel}
          </Text>
          <Ionicons name="chevron-forward" size={14} color={colors.textTertiary} />
        </TouchableOpacity>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: TODAY_GUTTER,
    borderRadius: TODAY_CARD_RADIUS,
    padding: TODAY_CARD_PADDING,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  headerText: {
    flex: 1,
  },
  title: {
    fontSize: 17,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  subtitle: {
    fontSize: 13,
    marginTop: 2,
  },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingTop: 2,
  },
  actionText: {
    fontSize: 14,
    fontWeight: '500',
  },
})
