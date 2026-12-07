import { RepBotAvatar } from '@/components/rep-bot-avatar'
import { TodayCard } from '@/components/Today/today-card'
import { useThemedColors } from '@/hooks/useThemedColors'
import { Ionicons } from '@expo/vector-icons'
import React, { memo, useMemo } from 'react'
import { StyleSheet, Text, View } from 'react-native'

type Tip = { title: string; body: string }

/** Gym Bot's tip of the day, in the spirit of Oura's Advisor card. */
export const GymBotTipCard = memo(function GymBotTipCard({
  tip,
  onAsk,
}: {
  /** Null while Gym Bot is writing today's tip. */
  tip: Tip | null
  onAsk: () => void
}) {
  const colors = useThemedColors()
  const styles = useMemo(() => createStyles(colors), [colors])

  return (
    <TodayCard onPress={onAsk}>
      <View style={styles.top}>
        <RepBotAvatar size={52} liveliness={tip ? 'subtle' : 'loading'} />
        <View style={styles.heading}>
          <Text style={styles.eyebrow}>Gym Bot · Today’s tip</Text>
          <Text style={styles.title}>{tip?.title ?? 'Thinking…'}</Text>
        </View>
      </View>

      <Text style={[styles.body, !tip && styles.placeholder]}>
        {tip?.body ?? 'Looking over your week to pick today’s tip.'}
      </Text>

      <View style={styles.askRow}>
        <View style={styles.askPill}>
          <Ionicons name="chatbubble-ellipses-outline" size={16} color={colors.textPrimary} />
          <Text style={styles.askText}>Ask Gym Bot</Text>
        </View>
      </View>
    </TodayCard>
  )
})

const createStyles = (colors: ReturnType<typeof useThemedColors>) =>
  StyleSheet.create({
    top: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      marginBottom: 14,
    },
    heading: {
      flex: 1,
    },
    eyebrow: {
      fontSize: 13,
      fontWeight: '500',
      color: colors.textTertiary,
      marginBottom: 2,
    },
    title: {
      fontSize: 20,
      fontWeight: '600',
      letterSpacing: -0.3,
      color: colors.textPrimary,
    },
    body: {
      fontSize: 15,
      lineHeight: 22,
      color: colors.textSecondary,
    },
    placeholder: {
      color: colors.textTertiary,
    },
    askRow: {
      flexDirection: 'row',
      marginTop: 16,
    },
    askPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 14,
      height: 36,
      borderRadius: 18,
      backgroundColor: colors.surfaceSubtle,
    },
    askText: {
      fontSize: 14,
      fontWeight: '600',
      color: colors.textPrimary,
    },
  })
