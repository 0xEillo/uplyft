import { RepBotAvatar } from '@/components/rep-bot-avatar'
import { useThemedColors } from '@/hooks/useThemedColors'
import { formatTimeAgo } from '@/lib/utils/formatters'
import type { WorkoutCoachMessage } from '@/types/database.types'
import { memo, useEffect, useMemo, useRef } from 'react'
import {
  Animated,
  Image,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native'

const AVATAR_SIZE = 40
const REPLY_INDENT = 18

type Author = {
  displayName?: string | null
  avatarUrl?: string | null
}

type CoachCommentRowProps = {
  message: WorkoutCoachMessage
  /** 0 for the coach's opening comment, 1 for replies in its thread. */
  depth: 0 | 1
  /** The workout owner, shown on their own replies. */
  owner?: Author
  /** Reply still being sent. */
  pending?: boolean
  /** Omitted for viewers who can't reply (only the owner talks to the coach). */
  onReply?: () => void
  onLongPress?: () => void
}

/**
 * One message in Gym Bot's thread under a workout: the coach's opening
 * comment, a coach reply, or the owner's own reply. Laid out like a regular
 * comment so the thread reads as part of the conversation.
 */
export const CoachCommentRow = memo(function CoachCommentRow({
  message,
  depth,
  owner,
  pending = false,
  onReply,
  onLongPress,
}: CoachCommentRowProps) {
  const colors = useThemedColors()
  const styles = useMemo(() => createStyles(colors), [colors])
  const isCoach = message.role === 'coach'
  const name = isCoach ? 'Gym Bot' : owner?.displayName || 'You'

  return (
    <Pressable
      onLongPress={onLongPress}
      delayLongPress={350}
      style={[
        styles.row,
        depth > 0 && styles.replyRow,
        { marginLeft: depth * REPLY_INDENT },
        pending && styles.pending,
      ]}
    >
      <View style={styles.avatarSlot}>
        {isCoach ? (
          <RepBotAvatar size={AVATAR_SIZE} liveliness="subtle" />
        ) : owner?.avatarUrl ? (
          <Image source={{ uri: owner.avatarUrl }} style={styles.avatar} />
        ) : (
          <View style={[styles.avatar, styles.avatarPlaceholder]}>
            <Text style={styles.avatarText}>
              {name[0]?.toUpperCase() || '?'}
            </Text>
          </View>
        )}
      </View>
      <View style={styles.content}>
        <View style={styles.header}>
          <Text style={styles.author}>{name}</Text>
          <Text style={styles.time}>
            {pending ? 'Sending…' : formatTimeAgo(message.created_at)}
          </Text>
        </View>
        <Text style={styles.text}>{message.content}</Text>
        {onReply ? (
          <View style={styles.actions}>
            <TouchableOpacity
              onPress={onReply}
              disabled={pending}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Text style={styles.replyText}>Reply</Text>
            </TouchableOpacity>
          </View>
        ) : null}
      </View>
    </Pressable>
  )
})

/** Gym Bot composing a reply in the thread. */
export function CoachTypingRow() {
  const colors = useThemedColors()
  const styles = useMemo(() => createStyles(colors), [colors])

  return (
    <View style={[styles.row, styles.replyRow, { marginLeft: REPLY_INDENT }]}>
      <View style={styles.avatarSlot}>
        <RepBotAvatar size={AVATAR_SIZE} liveliness="subtle" />
      </View>
      <View style={styles.content}>
        <View style={styles.header}>
          <Text style={styles.author}>Gym Bot</Text>
        </View>
        <TypingDots color={colors.textSecondary} />
      </View>
    </View>
  )
}

function TypingDots({ color }: { color: string }) {
  const progress = useRef(new Animated.Value(0)).current

  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(progress, {
        toValue: 1,
        duration: 1200,
        useNativeDriver: true,
      }),
    )
    loop.start()
    return () => loop.stop()
  }, [progress])

  return (
    <View style={dotStyles.row} accessibilityLabel="Gym Bot is typing">
      {[0, 1, 2].map((index) => {
        const start = index * 0.2
        const opacity = progress.interpolate({
          inputRange: [0, start, start + 0.2, start + 0.4, 1],
          outputRange: [0.3, 0.3, 1, 0.3, 0.3],
          extrapolate: 'clamp',
        })
        return (
          <Animated.View
            key={index}
            style={[dotStyles.dot, { backgroundColor: color, opacity }]}
          />
        )
      })}
    </View>
  )
}

const dotStyles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: 4,
    paddingVertical: 7,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
})

const createStyles = (colors: ReturnType<typeof useThemedColors>) =>
  StyleSheet.create({
    row: {
      flexDirection: 'row',
      marginBottom: 20,
    },
    replyRow: {
      marginBottom: 14,
    },
    pending: {
      opacity: 0.6,
    },
    avatarSlot: {
      marginRight: 12,
    },
    avatar: {
      width: AVATAR_SIZE,
      height: AVATAR_SIZE,
      borderRadius: AVATAR_SIZE / 2,
    },
    avatarPlaceholder: {
      backgroundColor: colors.brandPrimary,
      justifyContent: 'center',
      alignItems: 'center',
    },
    avatarText: {
      fontSize: 16,
      fontWeight: '600',
      color: colors.surface,
    },
    content: {
      flex: 1,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      marginBottom: 4,
      gap: 6,
    },
    author: {
      fontSize: 14,
      fontWeight: '600',
      color: colors.textPrimary,
    },
    time: {
      fontSize: 12,
      color: colors.textSecondary,
      marginLeft: 2,
    },
    text: {
      fontSize: 14,
      color: colors.textPrimary,
      lineHeight: 20,
    },
    actions: {
      marginTop: 8,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingRight: 8,
    },
    replyText: {
      fontSize: 13,
      fontWeight: '500',
      color: colors.textSecondary,
    },
  })
