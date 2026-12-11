import { RatingPromptModal } from '@/components/rating-prompt-modal'
import { PostWorkoutCelebration } from '@/components/post-workout-celebration'
import { RatingPromptProvider } from '@/contexts/rating-prompt-context'
import {
  useRestTimerContext,
} from '@/contexts/rest-timer-context'
import {
  ScrollToTopProvider,
  useScrollToTop,
} from '@/contexts/scroll-to-top-context'
import {
  SuccessOverlayProvider,
  useSuccessOverlay,
} from '@/contexts/success-overlay-context'
import {
  TabBarVisibilityProvider,
  useTabBarVisibility,
} from '@/contexts/tab-bar-visibility-context'
import {
  BottomAccessoryVisibilityProvider,
  useBottomAccessoryVisibility,
} from '@/contexts/bottom-accessory-visibility-context'
import { useTheme } from '@/contexts/theme-context'
import {
  selectHasActiveSession,
  useWorkoutComposerActions,
  useWorkoutComposerSelector,
  useWorkoutElapsedSeconds,
} from '@/contexts/workout-composer-context'
import { useThemedColors } from '@/hooks/useThemedColors'
import { Ionicons } from '@expo/vector-icons'
import { Tabs, useRouter, useSegments } from 'expo-router'
import React, { useEffect } from 'react'
import {
  Alert,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { FloatingTabBar } from '@/components/floating-tab-bar'
import { PerfProfiler } from '@/lib/perf/interaction-probe'

function formatAccessoryElapsed(seconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(seconds))
  if (safeSeconds < 60) return `${safeSeconds}s`

  if (safeSeconds < 3600) {
    const mins = Math.floor(safeSeconds / 60)
    const secs = safeSeconds % 60
    return secs === 0 ? `${mins}m` : `${mins}m ${secs}s`
  }

  const hours = Math.floor(safeSeconds / 3600)
  const mins = Math.floor((safeSeconds % 3600) / 60)
  return mins === 0 ? `${hours}h` : `${hours}h ${mins}m`
}

function TabLayoutContent() {
  const colors = useThemedColors()
  const { isDark } = useTheme()
  const segments = useSegments()
  const router = useRouter()
  const { scrollToTop } = useScrollToTop()
  const {
    isCelebrationVisible,
    celebrationData,
    hideCelebration,
  } = useSuccessOverlay()
  const {
    isActive: isRestTimerActive,
    stop: stopRestTimer,
  } = useRestTimerContext()
  const { discardSession } = useWorkoutComposerActions()
  const hasActiveSession = useWorkoutComposerSelector(selectHasActiveSession)
  const bottomAccessoryVisibility = useBottomAccessoryVisibility()

  useEffect(() => {
    bottomAccessoryVisibility?.resetVisibility()
  }, [segments, bottomAccessoryVisibility])

  const tabBarVisibility = useTabBarVisibility()
  const hideForFullscreenOverlay =
    tabBarVisibility?.hideForFullscreenOverlay ?? false
  const currentTab = (segments[1] as string | undefined) ?? 'index'
  const isTabBarHidden =
    hideForFullscreenOverlay ||
    currentTab === 'create-speech'
  const isWorkoutLive = isRestTimerActive || hasActiveSession
  const handleOpenCreatePost = () => router.push('/create-post')
  const getChatReturnTab = () => {
    if (currentTab === 'feed') {
      return currentTab
    }
    return 'index'
  }
  const handleDiscardWorkoutProgress = () => {
    Alert.alert(
      'Discard workout?',
      'This will clear your current workout progress.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Discard',
          style: 'destructive',
          onPress: () => {
            stopRestTimer()
            discardSession()
          },
        },
      ],
    )
  }

  const handleTabReselect = (name: string) => {
    if (name === 'index' || name === 'feed') {
      scrollToTop(name)
    }
  }
  const handleOpenChat = () => {
    router.push({
      pathname: '/chat',
      params: { returnToTab: getChatReturnTab() },
    })
  }

  return (
    <>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      <Tabs
        backBehavior="history"
        screenOptions={{
          headerShown: false,
          sceneStyle: { backgroundColor: colors.bg },
        }}
        tabBar={(props) => (
          <FloatingTabBar
            {...props}
            hidden={isTabBarHidden}
            pillHideProgress={bottomAccessoryVisibility?.hideProgress}
            onTabReselect={handleTabReselect}
            onOpenChat={handleOpenChat}
            pill={
              <TimedAccessoryAction
                textPrimary={colors.textPrimary}
                // In dark mode the idle "Start workout" label uses the primary
                // text colour so the main action doesn't look disabled.
                textSecondary={isDark ? colors.textPrimary : colors.textSecondary}
                accentColor={colors.statusSuccess}
                onOpen={handleOpenCreatePost}
                onDiscard={handleDiscardWorkoutProgress}
                isLive={isWorkoutLive}
              />
            }
          />
        )}
      >
        <Tabs.Screen name="index" />
        <Tabs.Screen name="feed" />
        <Tabs.Screen name="gemini" options={{ href: null }} />
        <Tabs.Screen name="create" options={{ href: null }} />
        <Tabs.Screen name="create-speech" options={{ href: null }} />
      </Tabs>

      <PostWorkoutCelebration
        visible={isCelebrationVisible}
        data={celebrationData}
        onClose={hideCelebration}
      />
      <RatingPromptModal />
    </>
  )
}

/**
 * Subscribes to the workout timer itself so only this small component
 * re-renders every second, not the whole tab layout.
 */
function TimedAccessoryAction(
  props: Omit<React.ComponentProps<typeof WorkoutPillContent>, 'title'>,
) {
  const { isLive } = props
  const title = useWorkoutElapsedSeconds((seconds) =>
    isLive ? `Workout ${formatAccessoryElapsed(seconds)}` : 'Start workout',
  )
  return (
    <PerfProfiler id="Tick">
      <WorkoutPillContent {...props} title={title} />
    </PerfProfiler>
  )
}

function WorkoutPillContent({
  title,
  textPrimary,
  textSecondary,
  accentColor,
  onOpen,
  onDiscard,
  isLive,
}: {
  title: string
  textPrimary: string
  textSecondary: string
  accentColor: string
  onOpen: () => void
  onDiscard: () => void
  isLive: boolean
}) {
  return (
    <View style={pillStyles.container}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={isLive ? 'Resume workout' : 'Start new workout'}
        onPress={onOpen}
        style={({ pressed }) => [
          pillStyles.mainHit,
          pressed && { opacity: 0.6 },
        ]}
      >
        <View style={pillStyles.sideSlot}>
          {isLive ? (
            <Ionicons name="chevron-up" size={19} color={textPrimary} />
          ) : null}
        </View>

        <View style={pillStyles.center}>
          {isLive ? (
            <View
              style={[pillStyles.liveDot, { backgroundColor: accentColor }]}
            />
          ) : null}
          <Text
            numberOfLines={1}
            style={[
              pillStyles.title,
              { color: isLive ? textPrimary : textSecondary },
              isLive && pillStyles.liveTitle,
            ]}
          >
            {title}
          </Text>
        </View>

        <View style={pillStyles.sideSlot} />
      </Pressable>

      {isLive ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Discard workout"
          onPress={onDiscard}
          hitSlop={8}
          style={({ pressed }) => [
            pillStyles.trailingHit,
            pressed && { opacity: 0.6 },
          ]}
        >
          <Ionicons name="trash-outline" size={19} color="#ff5a5f" />
        </Pressable>
      ) : null}
    </View>
  )
}

const pillStyles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
  },
  mainHit: {
    ...StyleSheet.absoluteFillObject,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
  },
  sideSlot: {
    width: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  center: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 999,
  },
  title: {
    fontSize: 16,
    fontWeight: '500',
    letterSpacing: -0.2,
  },
  liveTitle: {
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  trailingHit: {
    position: 'absolute',
    right: 6,
    top: 0,
    bottom: 0,
    width: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
})

export default function TabLayout() {
  return (
    <ScrollToTopProvider>
      <SuccessOverlayProvider>
        <RatingPromptProvider>
          <TabBarVisibilityProvider>
            <BottomAccessoryVisibilityProvider>
              <PerfProfiler id="Tabs">
                <TabLayoutContent />
              </PerfProfiler>
            </BottomAccessoryVisibilityProvider>
          </TabBarVisibilityProvider>
        </RatingPromptProvider>
      </SuccessOverlayProvider>
    </ScrollToTopProvider>
  )
}
