import { FriendLeaderboardRow } from '@/components/FriendLeaderboardRow'
import {
  TODAY_CARD_PADDING,
  TodayCard,
  TodayCardHeader,
} from '@/components/Today/today-card'
import { useFriendLeaderboard } from '@/hooks/useFriendLeaderboard'
import type { StrengthData } from '@/components/Today/LifterLevelCard'
import { useThemedColors } from '@/hooks/useThemedColors'
import { haptic } from '@/lib/haptics'
import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import React, { memo, useMemo } from 'react'
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native'

/** Rows shown before collapsing to "… you". */
const TOP_ROWS = 5

/** Friends ranked by lifter level points, as a Home card. */
export const LeaderboardCard = memo(function LeaderboardCard({
  strength,
  style,
}: {
  strength: StrengthData
  style?: StyleProp<ViewStyle>
}) {
  const colors = useThemedColors()
  const router = useRouter()
  const styles = useMemo(() => createStyles(colors), [colors])
  const { profile, overallLevel } = strength
  const { entries, currentUserEntry, isEligible, isLoading } = useFriendLeaderboard({
    currentUserScore: overallLevel?.score ?? null,
    currentUserLevel: overallLevel?.balancedLevel ?? null,
    currentUserDisplayName: profile?.display_name ?? null,
    currentUserAvatarUrl: profile?.avatar_url ?? null,
  })

  const topEntries = entries.slice(0, TOP_ROWS)
  const showYouBelow = currentUserEntry && currentUserEntry.rank > TOP_ROWS

  const subtitle =
    isEligible && currentUserEntry
      ? `You're #${currentUserEntry.rank} of ${entries.length}`
      : 'You and the people you follow'

  const findFriends = () => {
    haptic('light')
    router.push('/search')
  }

  const renderBody = () => {
    if (isLoading) {
      return (
        <View style={styles.empty}>
          <ActivityIndicator color={colors.textTertiary} />
        </View>
      )
    }
    if (!isEligible) {
      return (
        <View style={styles.empty}>
          <Ionicons name="people-outline" size={30} color={colors.textTertiary} />
          <Text style={styles.emptyText}>
            Follow a couple of friends to see how your lifter level stacks up.
          </Text>
          <TouchableOpacity style={styles.emptyButton} onPress={findFriends} activeOpacity={0.8}>
            <Text style={styles.emptyButtonText}>Find friends</Text>
          </TouchableOpacity>
        </View>
      )
    }
    return (
      <View>
        {topEntries.map((entry) => (
          <FriendLeaderboardRow
            key={entry.userId}
            entry={entry}
            compact
            insetBleed={TODAY_CARD_PADDING}
          />
        ))}
        {showYouBelow ? (
          <>
            <View style={styles.gap}>
              <Ionicons name="ellipsis-horizontal" size={14} color={colors.textTertiary} />
            </View>
            <FriendLeaderboardRow
              entry={currentUserEntry}
              compact
              insetBleed={TODAY_CARD_PADDING}
            />
          </>
        ) : null}
      </View>
    )
  }

  return (
    <TodayCard style={style}>
      <TodayCardHeader
        title="Leaderboard"
        subtitle={subtitle}
        actionLabel={isEligible ? 'Add friends' : undefined}
        onAction={isEligible ? findFriends : undefined}
      />
      {renderBody()}
    </TodayCard>
  )
})

const createStyles = (colors: ReturnType<typeof useThemedColors>) =>
  StyleSheet.create({
    gap: {
      alignItems: 'center',
      paddingVertical: 2,
    },
    empty: {
      flex: 1,
      minHeight: 160,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 12,
      gap: 12,
    },
    emptyText: {
      textAlign: 'center',
      fontSize: 15,
      lineHeight: 21,
      color: colors.textSecondary,
    },
    emptyButton: {
      paddingHorizontal: 18,
      paddingVertical: 10,
      borderRadius: 20,
      backgroundColor: colors.surfaceSubtle,
    },
    emptyButtonText: {
      fontSize: 15,
      fontWeight: '600',
      color: colors.textPrimary,
    },
  })
