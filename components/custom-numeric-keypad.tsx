import { useTheme } from '@/contexts/theme-context'
import { useThemedColors } from '@/hooks/useThemedColors'
import { BlurView } from 'expo-blur'
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  BackHandler,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

type KeypadInputField = 'weight' | 'reps' | 'duration'
type KeypadKey =
  | '0'
  | '1'
  | '2'
  | '3'
  | '4'
  | '5'
  | '6'
  | '7'
  | '8'
  | '9'
  | 'dot'
  | 'backspace'

export interface CustomNumericKeypadProps {
  field: KeypadInputField
  onKeyPress: (key: KeypadKey) => void
  onNext: () => void
  onDone: () => void
  onReady?: () => void
}

const NUMBER_ROWS: (KeypadKey | null)[][] = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['dot', '0', 'backspace'],
]

type KeypadStyles = ReturnType<typeof createStyles>

/**
 * One digit key. Memoized so pressing a key, or the field changing on Next,
 * re-renders only what actually changed instead of all twelve keys.
 */
const KeypadKeyButton = memo(function KeypadKeyButton({
  keyId,
  disabled,
  styles,
  onKeyPress,
}: {
  keyId: KeypadKey
  disabled: boolean
  styles: KeypadStyles
  onKeyPress: (key: KeypadKey) => void
}) {
  const label = keyId === 'backspace' ? '⌫' : keyId === 'dot' ? '.' : keyId
  return (
    <Pressable
      style={({ pressed }) => [
        styles.keyButton,
        pressed && styles.keyButtonPressed,
        disabled && styles.keyButtonDisabled,
      ]}
      disabled={disabled}
      onPress={() => onKeyPress(keyId)}
    >
      <Text style={styles.keyButtonText}>{label}</Text>
    </Pressable>
  )
})

export const CustomNumericKeypad = memo(function CustomNumericKeypad({
  field,
  onKeyPress,
  onNext,
  onDone,
  onReady,
}: CustomNumericKeypadProps) {
  const colors = useThemedColors()
  const { isDark } = useTheme()
  const insets = useSafeAreaInsets()
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark])
  const isWeightField = field === 'weight'
  // Swallow the tail of the tap that opened the keypad (it slides up under
  // the finger). Only on open: moving between fields with Next must accept
  // the very next tap, or fast typing drops digits.
  const [buttonsReady, setButtonsReady] = useState(false)
  const buttonsReadyRef = useRef(false)

  const slideY = useSharedValue(500)

  useEffect(() => {
    slideY.set(withSpring(0, { damping: 28, stiffness: 280, mass: 0.85 }))
  }, [slideY])

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: slideY.value }],
  }))

  const animateOut = useCallback(
    (callback: () => void) => {
      slideY.set(
        withTiming(
          500,
          { duration: 220, easing: Easing.in(Easing.quad) },
          (finished) => {
            if (finished) runOnJS(callback)()
          },
        ),
      )
    },
    [slideY],
  )

  useEffect(() => {
    const timer = setTimeout(() => {
      buttonsReadyRef.current = true
      setButtonsReady(true)
    }, 180)
    return () => clearTimeout(timer)
  }, [])

  const handleKeyPress = useCallback(
    (key: KeypadKey) => {
      if (!buttonsReadyRef.current) return
      onKeyPress(key)
    },
    [onKeyPress],
  )

  const handleDone = useCallback(() => {
    if (!buttonsReadyRef.current) return
    animateOut(onDone)
  }, [animateOut, onDone])

  // Handle hardware back button on Android
  useEffect(() => {
    const backHandler = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        handleDone()
        return true
      },
    )
    return () => backHandler.remove()
  }, [handleDone])

  // Restore the input's caret once the keypad has mounted (simulating Modal
  // onShow). Only on open: when Next moves between fields the keypad is
  // already up and the new field was focused directly.
  const onReadyRef = useRef(onReady)
  useEffect(() => {
    onReadyRef.current = onReady
  })
  useEffect(() => {
    const timer = setTimeout(() => {
      onReadyRef.current?.()
    }, 50)
    return () => clearTimeout(timer)
  }, [])

  return (
    <View style={styles.wrapper} pointerEvents="box-none">
      <Animated.View
        style={[
          styles.container,
          { paddingBottom: Math.max(insets.bottom, 10) + 6 },
          animatedStyle,
        ]}
      >
        <BlurView
          pointerEvents="none"
          intensity={isDark ? 46 : 58}
          tint={isDark ? 'dark' : 'light'}
          style={StyleSheet.absoluteFill}
        />
        <View pointerEvents="none" style={styles.blurFallback} />

        <View style={styles.keypadRow}>
          <View style={styles.leftGrid}>
            {NUMBER_ROWS.map((row, rowIndex) => (
              <View key={rowIndex} style={styles.numberRow}>
                {row.map((key, keyIndex) => {
                  if (!key) {
                    return <View key={keyIndex} style={styles.keySpacer} />
                  }
                  const isDotDisabled = key === 'dot' && !isWeightField
                  return (
                    <KeypadKeyButton
                      key={key}
                      keyId={key}
                      disabled={isDotDisabled || !buttonsReady}
                      styles={styles}
                      onKeyPress={handleKeyPress}
                    />
                  )
                })}
              </View>
            ))}
          </View>

          <View style={styles.actionColumn}>
            <Pressable
              style={({ pressed }) => [
                styles.nextButton,
                pressed && styles.nextButtonPressed,
              ]}
              onPress={() => {
                if (!buttonsReadyRef.current) return
                onNext()
              }}
              disabled={!buttonsReady}
            >
              <Text style={styles.nextButtonText}>Next</Text>
            </Pressable>

            <Pressable
              style={({ pressed }) => [
                styles.closeButton,
                pressed && styles.closeButtonPressed,
              ]}
              onPress={handleDone}
              disabled={!buttonsReady}
            >
              <Text style={styles.closeButtonText}>Close</Text>
            </Pressable>
          </View>
        </View>
      </Animated.View>
    </View>
  )
})

const createStyles = (
  colors: ReturnType<typeof useThemedColors>,
  isDark: boolean,
) =>
  StyleSheet.create({
    wrapper: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      top: 0,
      justifyContent: 'flex-end',
    },
    dismissArea: {
      flex: 1,
    },
    dismissAreaLight: {
      backgroundColor: 'transparent',
    },
    dismissAreaDark: {
      backgroundColor: 'transparent',
    },
    container: {
      position: 'relative',
      overflow: 'hidden',
      backgroundColor: 'transparent',
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: isDark
        ? 'rgba(255, 255, 255, 0.2)'
        : 'rgba(255, 255, 255, 0.88)',
      paddingHorizontal: 12,
      paddingTop: 16,
      gap: 10,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: -8 },
      shadowOpacity: isDark ? 0.28 : 0.14,
      shadowRadius: 20,
      elevation: 20,
    },
    blurFallback: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: isDark
        ? 'rgba(255, 255, 255, 0.04)'
        : 'rgba(255, 255, 255, 0.2)',
    },
    keypadRow: {
      flexDirection: 'row',
      alignItems: 'stretch',
      gap: 10,
      zIndex: 1,
    },
    leftGrid: {
      flex: 1,
      gap: 8,
    },
    actionColumn: {
      width: 64,
      alignItems: 'stretch',
      justifyContent: 'space-between',
    },
    numberRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    keySpacer: {
      flex: 1,
    },
    keyButton: {
      flex: 1,
      minHeight: 52,
      borderRadius: 18,
      alignItems: 'center',
      justifyContent: 'center',
    },
    keyButtonPressed: {
      backgroundColor: isDark
        ? 'rgba(255, 255, 255, 0.14)'
        : 'rgba(0, 0, 0, 0.08)',
      transform: [{ scale: 0.97 }],
    },
    keyButtonDisabled: {
      opacity: 0.28,
    },
    keyButtonText: {
      fontSize: 24,
      color: colors.textPrimary,
      fontWeight: '500',
    },
    nextButton: {
      minHeight: 44,
      paddingHorizontal: 12,
      borderRadius: 22,
      backgroundColor: colors.brandPrimary,
      alignItems: 'center',
      justifyContent: 'center',
      shadowColor: colors.brandPrimary,
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: isDark ? 0.35 : 0.22,
      shadowRadius: 8,
      elevation: 3,
    },
    nextButtonPressed: {
      opacity: 0.92,
      transform: [{ scale: 0.98 }],
    },
    nextButtonText: {
      fontSize: 15,
      fontWeight: '600',
      color: '#FFFFFF',
    },
    closeButton: {
      minHeight: 52,
      paddingHorizontal: 10,
      borderRadius: 22,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: isDark
        ? 'rgba(255, 255, 255, 0.32)'
        : 'rgba(0, 0, 0, 0.12)',
      backgroundColor: isDark
        ? 'rgba(255, 255, 255, 0.12)'
        : 'rgba(255, 255, 255, 0.78)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    closeButtonPressed: {
      backgroundColor: isDark
        ? 'rgba(255, 255, 255, 0.18)'
        : 'rgba(255, 255, 255, 0.92)',
      transform: [{ scale: 0.98 }],
    },
    closeButtonText: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.textPrimary,
    },
  })
