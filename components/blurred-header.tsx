import { useTheme } from '@/contexts/theme-context'
import MaskedView from '@react-native-masked-view/masked-view'
import { BlurView } from 'expo-blur'
import { LinearGradient } from 'expo-linear-gradient'
import { ReactNode } from 'react'
import { Platform, StyleProp, StyleSheet, View, ViewStyle } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

const DEFAULT_FADE_EXTENSION = 40

/**
 * Mask for `softEdge`: full blur only at the very top, then a cosine ease-out
 * across the rest of the header so there is no point where the blur visibly
 * starts or stops.
 */
const SOFT_FADE_START = 0.15
const SOFT_FADE_STEPS = 12
const SOFT_MASK = (() => {
  const colors: string[] = ['rgba(0,0,0,1)']
  const locations: number[] = [0]
  for (let i = 0; i <= SOFT_FADE_STEPS; i++) {
    const u = i / SOFT_FADE_STEPS
    const opacity = 0.5 * (1 + Math.cos(Math.PI * u))
    colors.push(`rgba(0,0,0,${opacity.toFixed(3)})`)
    locations.push(SOFT_FADE_START + (1 - SOFT_FADE_START) * u)
  }
  return {
    colors: colors as unknown as readonly [string, string, ...string[]],
    locations: locations as unknown as readonly [number, number, ...number[]],
  }
})()

interface BlurredHeaderProps {
  children: ReactNode
  style?: StyleProp<ViewStyle>
  /** Blur intensity (0-100). Default 80. */
  intensity?: number
  disableBlur?: boolean
  /** Extra pixels the blur extends below the header. Default 40. Use smaller when content sits close below. */
  fadeExtension?: number
  /**
   * Fade the blur out gradually across the whole header (eased) instead of
   * holding it at full strength and fading only near the bottom. Pair with a
   * longer `fadeExtension` so the tail has room.
   */
  softEdge?: boolean
}

/**
 * Translucent blurred header with a **seamless fade-out** at the bottom.
 *
 * The trick: we wrap a full-height `BlurView` inside a `MaskedView` whose
 * mask is a `LinearGradient` going from opaque → transparent.  The blur
 * itself fades out smoothly — no hard edge, no visible line.
 */
export function BlurredHeader({
  children,
  style,
  intensity = 20,
  disableBlur = false,
  fadeExtension = DEFAULT_FADE_EXTENSION,
  softEdge = false,
}: BlurredHeaderProps) {
  const { isDark } = useTheme()
  const insets = useSafeAreaInsets()

  if (disableBlur || Platform.OS === 'android') {
    return (
      <View
        pointerEvents="box-none"
        style={[
          styles.outerContainer,
          { paddingTop: insets.top },
          isDark ? styles.fallbackDark : styles.fallbackLight,
          style,
        ]}
      >
        {children}
      </View>
    )
  }

  return (
    <View style={[styles.outerContainer, style]} pointerEvents="box-none">
      {/* MaskedView makes the BlurView + gradient fade out smoothly */}
      <MaskedView
        pointerEvents="none"
        style={StyleSheet.absoluteFill}
        maskElement={
          softEdge ? (
            <LinearGradient
              colors={SOFT_MASK.colors}
              locations={SOFT_MASK.locations}
              style={StyleSheet.absoluteFill}
            />
          ) : (
            <LinearGradient
              colors={['black', 'black', 'transparent']}
              locations={[0, 0.65, 1]}
              style={StyleSheet.absoluteFill}
            />
          )
        }
      >
        <BlurView
          pointerEvents="none"
          intensity={intensity}
          tint="default"
          style={StyleSheet.absoluteFill}
        />
      </MaskedView>

      {/* The actual header content, positioned in the safe area */}
      <View style={{ paddingTop: insets.top }} pointerEvents="box-none">
        {children}
      </View>

      {/* Extra transparent spacer for the fade zone — no interaction */}
      <View style={{ height: fadeExtension }} pointerEvents="none" />
    </View>
  )
}

const styles = StyleSheet.create({
  outerContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 10,
  },
  fallbackDark: {
    backgroundColor: 'rgba(17, 17, 17, 0.88)',
  },
  fallbackLight: {
    backgroundColor: 'rgba(255, 255, 255, 0.88)',
  },
})
