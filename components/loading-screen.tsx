import { RepBotAvatar } from '@/components/rep-bot-avatar'
import React from 'react'
import { StyleSheet, useColorScheme, View } from 'react-native'

/** Matches the native splash (`expo-splash-screen` in app.config.js) so the handoff is seamless. */
const SPLASH_BG = { light: '#ffffff', dark: '#000000' } as const
export const LOADING_BOT_SIZE = 140

/** Shown while auth restores: Gym Bot spinning its eyes round, on the splash background. */
export function LoadingScreen() {
  const scheme = useColorScheme()

  return (
    <View
      style={[
        styles.container,
        { backgroundColor: scheme === 'dark' ? SPLASH_BG.dark : SPLASH_BG.light },
      ]}
    >
      <RepBotAvatar size={LOADING_BOT_SIZE} liveliness="loading" />
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 9999,
  },
})
