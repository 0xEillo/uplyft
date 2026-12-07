import { TODAY_GUTTER, useTodayCardSurface, useTodayPalette } from '@/components/Today/today-card'
import { useThemedColors } from '@/hooks/useThemedColors'
import { haptic } from '@/lib/haptics'
import { Ionicons } from '@expo/vector-icons'
import React, { memo, useMemo } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'

type Action = {
  key: string
  title: string
  subtitle: string
  icon: keyof typeof Ionicons.glyphMap
  onPress: () => void
}

/** Two half-width tiles: Measures (body log) and Library (routines). */
export const QuickActions = memo(function QuickActions({
  actions,
}: {
  actions: Action[]
}) {
  const colors = useThemedColors()
  const surface = useTodayCardSurface()
  const { accent } = useTodayPalette()
  const styles = useMemo(() => createStyles(colors, accent), [colors, accent])

  return (
    <View style={styles.row}>
      {actions.map((action) => (
        <TouchableOpacity
          key={action.key}
          activeOpacity={0.85}
          onPress={() => {
            haptic('light')
            action.onPress()
          }}
          style={[styles.tile, surface]}
        >
          <View style={styles.iconWrap}>
            <Ionicons name={action.icon} size={20} color={accent} />
          </View>
          <View style={styles.text}>
            <Text style={styles.title} numberOfLines={1}>
              {action.title}
            </Text>
            <Text style={styles.subtitle} numberOfLines={1}>
              {action.subtitle}
            </Text>
          </View>
        </TouchableOpacity>
      ))}
    </View>
  )
})

const createStyles = (colors: ReturnType<typeof useThemedColors>, accent: string) =>
  StyleSheet.create({
    row: {
      flexDirection: 'row',
      gap: 12,
      marginHorizontal: TODAY_GUTTER,
    },
    tile: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      borderRadius: 20,
      paddingHorizontal: 14,
      paddingVertical: 14,
    },
    iconWrap: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: accent + '26',
    },
    text: {
      flex: 1,
    },
    title: {
      fontSize: 15,
      fontWeight: '600',
      color: colors.textPrimary,
    },
    subtitle: {
      fontSize: 12,
      marginTop: 1,
      color: colors.textTertiary,
    },
  })
