import { Ionicons } from '@expo/vector-icons'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useFocusEffect } from '@react-navigation/native'
import { FlashList, FlashListRef } from '@shopify/flash-list'
import { useRouter } from 'expo-router'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
    ActivityIndicator,
    Alert,
    Animated,
    LayoutAnimation,
    NativeScrollEvent,
    NativeSyntheticEvent,
    Platform,
    StyleSheet,
    Text,
    TouchableOpacity,
    UIManager,
    View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { AnimatedFire } from '@/components/animated-fire'
import { AnimatedFeedCard } from '@/components/animated-feed-card'
import { AppPostCard } from '@/components/app-post-card'
import { BaseNavbar, NavbarIsland } from '@/components/base-navbar'
import { Layout } from '@/constants/theme'
import { BlurredHeader } from '@/components/blurred-header'
import { FeedEmptyState } from '@/components/FeedEmptyState'
import type { ExerciseRankUpgrade } from '@/components/exercise-rank-overlay'
import { InviteFriendsPrompt } from '@/components/InviteFriendsPrompt'
import { ProfilePicPromptModal } from '@/components/ProfilePicPromptModal'
import { NotificationBadge } from '@/components/notification-badge'
import { SignInBottomSheet } from '@/components/sign-in-bottom-sheet'
import { NextObjectiveCard } from '@/components/next-objective-card'
import { WeeklySnapshot } from '@/components/WeeklySnapshot'
import { useNextObjective } from '@/hooks/useNextObjective'
import { AnalyticsEvents } from '@/constants/analytics-events'
import { useAnalytics } from '@/contexts/analytics-context'
import { useAuth } from '@/contexts/auth-context'
import { useProfile } from '@/contexts/profile-context'
import { useNotifications } from '@/contexts/notification-context'
import { useScrollToTop } from '@/contexts/scroll-to-top-context'
import { useFloatingTabBarInset } from '@/components/floating-tab-bar'
import { useBottomAccessoryVisibility } from '@/contexts/bottom-accessory-visibility-context'
import type { StrengthScoreData } from '@/contexts/success-overlay-context'
import { useSuccessOverlay } from '@/contexts/success-overlay-context'
import { APP_POSTS, type AppPost } from '@/data/app-posts'
import { useInviteFriendsPrompt } from '@/hooks/useInviteFriendsPrompt'
import { useProfilePicPrompt } from '@/hooks/useProfilePicPrompt'
import {
  schedulePushNotificationPrompt,
  shouldPromptForPushNotificationsAfterWorkout,
} from '@/hooks/usePushNotifications'
import { useSubmitWorkout } from '@/hooks/useSubmitWorkout'
import { useThemedColors } from '@/hooks/useThemedColors'
import { useWeeklyProgress } from '@/hooks/useWeeklyProgress'
import { database } from '@/lib/database'
import { scoreToOverallLevelProgress } from '@/lib/overall-strength-score'
import {
    calculateStrengthScoreDelta,
    loadStrengthScoreDeltaContext,
    STRENGTH_SCORE_DELTA_SEMANTICS,
} from '@/lib/strength-score-delta'
import type { StrengthLevel } from '@/lib/strength-standards'
import { getStrengthStandard } from '@/lib/strength-standards'
import { getAndClearDeletedWorkoutIds } from '@/lib/utils/deleted-workouts'
import {
    getPendingPlaceholderUiStatus,
    prependProcessedWorkoutToFeed,
    resolvePostedWorkoutForFeed,
    replaceWorkoutInFeedById,
    shouldHydratePostedWorkout,
    shouldInsertPostedWorkoutImmediately,
} from '@/lib/utils/posted-workout-optimizations'
import { reuseUnchangedItems } from '@/lib/utils/reuse-unchanged-items'
import { runAfterInteractions } from '@/lib/utils/run-after-interactions'
import { peekPendingWorkoutPlaceholder } from '@/lib/utils/workout-submission-queue'
import { WorkoutSessionWithDetails } from '@/types/database.types'

// Extended type to include pending workouts (placeholders)
type WorkoutWithPending = WorkoutSessionWithDetails & { isPending?: boolean }

type FeedItem =
  | { type: 'workout'; workout: WorkoutSessionWithDetails }
  | { type: 'app_post'; post: AppPost }

type AppPostState = {
  dismissed: Record<string, boolean>
  seenAtWorkoutCount: Record<string, number>
}

const DEFAULT_APP_POST_STATE: AppPostState = {
  dismissed: {},
  seenAtWorkoutCount: {},
}

const APP_POST_STORAGE_KEY = '@app_post_state'
const APP_POST_HIDE_AFTER_WORKOUTS = 6
const GUEST_SIGN_IN_PROMPT_STORAGE_KEY = '@guest_sign_in_prompt_state'
const GUEST_SIGN_IN_BASE_MILESTONES = [5, 10, 20] as const
const GUEST_SIGN_IN_REPEAT_INTERVAL = 20

const FEED_APP_POST_FIRST_AFTER = 2
const FEED_APP_POST_INTERVAL = 2
const FEED_APP_POST_BASE_COUNT = 5
const FEED_APP_POST_PER_WORKOUTS = 2
const FEED_APP_POST_MIN_WORKOUTS = 3

// BaseNavbar min-height (60) + vertical padding (8 * 2) = ~76
const NAVBAR_HEIGHT = Layout.navbarHeight

type GuestSignInPromptState = {
  lastShownMilestone: number
}

const getGuestSignInMilestone = (workoutCount: number): number | null => {
  const safeCount = Math.max(0, Math.floor(workoutCount))
  const firstMilestone = GUEST_SIGN_IN_BASE_MILESTONES[0]
  const finalBaseMilestone =
    GUEST_SIGN_IN_BASE_MILESTONES[GUEST_SIGN_IN_BASE_MILESTONES.length - 1]

  if (safeCount < firstMilestone) return null

  if (safeCount <= finalBaseMilestone) {
    let milestone: number = firstMilestone
    GUEST_SIGN_IN_BASE_MILESTONES.forEach((value) => {
      if (safeCount >= value) {
        milestone = value
      }
    })
    return milestone
  }

  const extraMilestones = Math.floor(
    (safeCount - finalBaseMilestone) / GUEST_SIGN_IN_REPEAT_INTERVAL,
  )
  return finalBaseMilestone + extraMilestones * GUEST_SIGN_IN_REPEAT_INTERVAL
}

const buildFeedItems = (
  workouts: WorkoutSessionWithDetails[],
  appPosts: AppPost[],
): FeedItem[] => {
  if (workouts.length === 0) {
    return appPosts.map((post) => ({ type: 'app_post', post }))
  }

  const items: FeedItem[] = []
  let postIndex = 0
  let nextInsertAfter = FEED_APP_POST_FIRST_AFTER

  workouts.forEach((workout, index) => {
    items.push({ type: 'workout', workout })

    const workoutsSeen = index + 1
    if (postIndex < appPosts.length && workoutsSeen === nextInsertAfter) {
      items.push({ type: 'app_post', post: appPosts[postIndex] })
      postIndex += 1
      nextInsertAfter += FEED_APP_POST_INTERVAL
    }
  })

  return items
}

// Enable LayoutAnimation on Android
if (
  Platform.OS === 'android' &&
  UIManager.setLayoutAnimationEnabledExperimental
) {
  UIManager.setLayoutAnimationEnabledExperimental(true)
}

// Custom animation for sleek, elegant card slide-in
// Mimics high-end apps like Instagram with smooth spring physics
const CustomSlideAnimation = {
  duration: 600, // Slower, more luxurious feel
  create: {
    type: LayoutAnimation.Types.spring,
    property: LayoutAnimation.Properties.opacity,
    springDamping: 0.75, // Slightly bouncier for premium feel
  },
  update: {
    type: LayoutAnimation.Types.spring,
    springDamping: 0.75,
    delay: 0,
  },
  delete: {
    type: LayoutAnimation.Types.spring,
    property: LayoutAnimation.Properties.opacity,
    springDamping: 0.8,
  },
}

// Even smoother variant for card deletion
const CardDeleteAnimation = {
  duration: 400,
  delete: {
    type: LayoutAnimation.Types.easeOut,
    property: LayoutAnimation.Properties.opacity,
  },
  update: {
    type: LayoutAnimation.Types.spring,
    springDamping: 0.7,
  },
}

const feedKeyExtractor = (item: FeedItem) =>
  item.type === 'workout' ? `workout-${item.workout.id}` : `app-post-${item.post.id}`

const getFeedItemType = (item: FeedItem) => item.type

// Stable component type: an inline arrow here made FlashList remount every
// separator on each parent render.
const FeedSeparator = memo(function FeedSeparator() {
  const colors = useThemedColors()
  return <View style={{ height: 8, backgroundColor: colors.separator }} />
})

// --- Scroll Animations ---

export default function FeedScreen() {
  const { user, isAnonymous } = useAuth()
  const { profile, isLoading: isProfileLoading } = useProfile()
  const router = useRouter()
  const colors = useThemedColors()
  const { trackEvent } = useAnalytics()
  const { unreadCount } = useNotifications()
  const {
    pendingStreakData,
    showCelebration,
    isCelebrationVisible,
    setPendingStreakData,
  } = useSuccessOverlay()
  const { registerScrollRef } = useScrollToTop()
  const bottomAccessoryVisibility = useBottomAccessoryVisibility()
  const flatListRef = useRef<FlashListRef<FeedItem>>(null)
  const isPresentingGuestPromptRef = useRef(false)
  const scrollY = useRef(new Animated.Value(0)).current
  const handleFeedScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const y = event.nativeEvent.contentOffset.y
      scrollY.setValue(y)
      bottomAccessoryVisibility?.reportScrollY(y)
    },
    [scrollY, bottomAccessoryVisibility],
  )
  const scrollFeedToTop = useCallback((animated = true) => {
    requestAnimationFrame(() => {
      flatListRef.current?.scrollToOffset({ offset: 0, animated })
    })
  }, [])

  const loadHydratedPostedWorkout = useCallback(async (workoutId: string) => {
    const retryDelaysMs = [0, 200, 500, 1000, 2000]

    for (const delayMs of retryDelaysMs) {
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs))
      }

      try {
        const hydratedWorkout = await database.workoutSessions.getById(workoutId)
        if (
          hydratedWorkout &&
          Array.isArray(hydratedWorkout.workout_exercises) &&
          hydratedWorkout.workout_exercises.length > 0
        ) {
          return hydratedWorkout
        }
      } catch (error) {
        console.error('Error hydrating new workout details:', error)
      }
    }

    return null
  }, [])

  // --- Navigation Header Animations ---

  const [workouts, setWorkouts] = useState<WorkoutSessionWithDetails[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isInitialLoad, setIsInitialLoad] = useState(true)
  const [newWorkoutId, setNewWorkoutId] = useState<string | null>(null)
  const [deletingWorkoutId, setDeletingWorkoutId] = useState<string | null>(
    null,
  )
  const [offset, setOffset] = useState(0)
  const [hasMore, setHasMore] = useState(true)
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [isPendingPlaceholderProcessingLatched, setIsPendingPlaceholderProcessingLatched] =
    useState(false)
  const [currentStreak, setCurrentStreak] = useState(0)
  const [isOffline, setIsOffline] = useState(false)
  const [userWorkoutCount, setUserWorkoutCount] = useState(0)
  const [hasLoadedWorkoutCount, setHasLoadedWorkoutCount] = useState(false)
  const [showGuestSignInPrompt, setShowGuestSignInPrompt] = useState(false)
  const [guestSignInPromptMilestone, setGuestSignInPromptMilestone] = useState<
    number | null
  >(null)
  const [
    pendingGuestSignInPromptMilestone,
    setPendingGuestSignInPromptMilestone,
  ] = useState<number | null>(null)
  const [appPostState, setAppPostState] = useState<AppPostState>(
    DEFAULT_APP_POST_STATE,
  )
  const [userDismissedAppPostThisSession, setUserDismissedAppPostThisSession] =
    useState(false)
  const {
    isReady: isInvitePromptReady,
    isVisible: isInvitePromptVisible,
    advancePrompt: advanceInvitePrompt,
  } = useInviteFriendsPrompt({
    userId: user?.id,
    workoutCount: userWorkoutCount,
  })
  const {
    isVisible: isProfilePicPromptVisible,
    dismiss: dismissProfilePicPrompt,
  } = useProfilePicPrompt({
    userId: user?.id,
    workoutCount: userWorkoutCount,
    hasProfilePic: !!profile?.avatar_url?.trim(),
    isProfileLoading,
  })
  const { processPendingWorkout, isProcessingPending } = useSubmitWorkout()
  // Owned here (not inside WeeklySnapshot) so the snapshot moving from the
  // loading view into the list header doesn't refetch. The token stays null
  // until the workout count is known so its first arrival doesn't refetch.
  const weeklyProgress = useWeeklyProgress(
    hasLoadedWorkoutCount ? userWorkoutCount : null,
  )
  // Gym Bot's next-session target replaces the weekly stats once it has one;
  // the stats stay as the fallback for new users.
  const { objective: nextObjective } = useNextObjective(
    user?.id,
    hasLoadedWorkoutCount ? userWorkoutCount : null,
  )
  const renderSnapshot = useCallback(
    () =>
      nextObjective ? (
        <NextObjectiveCard objective={nextObjective} />
      ) : (
        <WeeklySnapshot progress={weeklyProgress} />
      ),
    [nextObjective, weeklyProgress],
  )
  const isCelebrationUiVisible = isCelebrationVisible
  const hasPendingPlaceholder = useMemo(
    () => workouts.some((workout: WorkoutWithPending) => workout.isPending),
    [workouts],
  )
  const appPosts = useMemo(() => {
    if (userWorkoutCount < FEED_APP_POST_MIN_WORKOUTS) {
      return []
    }

    const unlockedCount = Math.min(
      APP_POSTS.length,
      FEED_APP_POST_BASE_COUNT +
        Math.floor(userWorkoutCount / FEED_APP_POST_PER_WORKOUTS),
    )
    const unlockedPosts = APP_POSTS.slice(0, unlockedCount)
    return unlockedPosts.filter((post) => {
      if (appPostState.dismissed[post.id]) return false
      const seenAt = appPostState.seenAtWorkoutCount[post.id]
      if (seenAt === undefined) return true
      return userWorkoutCount - seenAt < APP_POST_HIDE_AFTER_WORKOUTS
    })
  }, [userWorkoutCount, appPostState])

  useEffect(() => {
    if (!hasPendingPlaceholder) {
      setIsPendingPlaceholderProcessingLatched(false)
    }
  }, [hasPendingPlaceholder])

  const persistAppPostState = useCallback(
    (nextState: AppPostState) => {
      setAppPostState(nextState)
      if (!user) return
      const storageKey = `${APP_POST_STORAGE_KEY}:${user.id}`
      AsyncStorage.setItem(storageKey, JSON.stringify(nextState)).catch(
        (error) => {
          console.error('Error saving app post state:', error)
        },
      )
    },
    [user],
  )

  const loadAppPostState = useCallback(async () => {
    if (!user) {
      setAppPostState(DEFAULT_APP_POST_STATE)
      return
    }
    const storageKey = `${APP_POST_STORAGE_KEY}:${user.id}`
    try {
      const stored = await AsyncStorage.getItem(storageKey)
      if (stored) {
        const parsed = JSON.parse(stored) as Partial<AppPostState>
        setAppPostState({
          dismissed: parsed.dismissed ?? {},
          seenAtWorkoutCount: parsed.seenAtWorkoutCount ?? {},
        })
      } else {
        setAppPostState(DEFAULT_APP_POST_STATE)
      }
    } catch (error) {
      console.error('Error loading app post state:', error)
      setAppPostState(DEFAULT_APP_POST_STATE)
    }
  }, [user])

  const handleAppPostCta = useCallback(
    (postId: string) => {
      const nextState: AppPostState = {
        dismissed: { ...appPostState.dismissed, [postId]: true },
        seenAtWorkoutCount: { ...appPostState.seenAtWorkoutCount },
      }
      persistAppPostState(nextState)
    },
    [appPostState, persistAppPostState],
  )

  const handleAppPostDismiss = useCallback(
    (post: AppPost) => {
      setUserDismissedAppPostThisSession(true)
      LayoutAnimation.configureNext(CardDeleteAnimation)
      handleAppPostCta(post.id)
    },
    [handleAppPostCta],
  )

  const maybeQueueGuestSignInPrompt = useCallback(
    async (workoutCount: number) => {
      if (!user || !isAnonymous) return

      const milestone = getGuestSignInMilestone(workoutCount)
      if (!milestone) return

      const storageKey = `${GUEST_SIGN_IN_PROMPT_STORAGE_KEY}:${user.id}`

      try {
        const stored = await AsyncStorage.getItem(storageKey)
        const parsed = stored
          ? (JSON.parse(stored) as Partial<GuestSignInPromptState>)
          : null
        const lastShownMilestone =
          typeof parsed?.lastShownMilestone === 'number'
            ? parsed.lastShownMilestone
            : 0

        if (milestone <= lastShownMilestone) {
          return
        }

        setPendingGuestSignInPromptMilestone((current) => {
          if (typeof current === 'number' && current >= milestone) {
            return current
          }
          return milestone
        })
      } catch (error) {
        console.error('Error checking guest sign-in prompt state:', error)
      }
    },
    [user, isAnonymous],
  )

  useEffect(() => {
    if (
      !user ||
      !isAnonymous ||
      showGuestSignInPrompt ||
      isCelebrationUiVisible ||
      pendingGuestSignInPromptMilestone === null
    ) {
      return
    }

    if (isPresentingGuestPromptRef.current) {
      return
    }
    isPresentingGuestPromptRef.current = true

    const milestoneToShow = pendingGuestSignInPromptMilestone
    const storageKey = `${GUEST_SIGN_IN_PROMPT_STORAGE_KEY}:${user.id}`

    void (async () => {
      try {
        const stored = await AsyncStorage.getItem(storageKey)
        const parsed = stored
          ? (JSON.parse(stored) as Partial<GuestSignInPromptState>)
          : null
        const lastShownMilestone =
          typeof parsed?.lastShownMilestone === 'number'
            ? parsed.lastShownMilestone
            : 0

        if (milestoneToShow > lastShownMilestone) {
          await AsyncStorage.setItem(
            storageKey,
            JSON.stringify({ lastShownMilestone: milestoneToShow }),
          )
        }

        setGuestSignInPromptMilestone(milestoneToShow)
        setShowGuestSignInPrompt(true)
      } catch (error) {
        console.error('Error presenting guest sign-in prompt:', error)
      } finally {
        setPendingGuestSignInPromptMilestone((current) =>
          current === milestoneToShow ? null : current,
        )
        isPresentingGuestPromptRef.current = false
      }
    })()
  }, [
    user,
    isAnonymous,
    showGuestSignInPrompt,
    isCelebrationUiVisible,
    pendingGuestSignInPromptMilestone,
  ])

  const loadUserWorkoutCount = useCallback(async () => {
    if (!user) return
    try {
      const count = await database.workoutSessions.getCountByUserId(user.id)
      setUserWorkoutCount(count)
      setHasLoadedWorkoutCount(true)
    } catch (error) {
      console.error('Error loading workout count:', error)
    }
  }, [user])

  const loadStreak = useCallback(async () => {
    if (!user) return
    try {
      const { currentStreak } = await database.stats.calculateStreak(user.id)
      setCurrentStreak(currentStreak)
    } catch {
      // Silently fail - streak is not critical and may fail offline
    }
  }, [user])

  // Register FlatList ref for scroll-to-top functionality
  useEffect(() => {
    registerScrollRef('index', flatListRef)
  }, [registerScrollRef])

  useEffect(() => {
    loadUserWorkoutCount()
  }, [loadUserWorkoutCount])

  useEffect(() => {
    loadAppPostState()
  }, [loadAppPostState])

  // Latest values for loadWorkouts, read through refs so its identity stays
  // stable. It is a useFocusEffect dependency, and every identity change used
  // to re-run the focus effect (streak + count requests, analytics event).
  const offsetRef = useRef(offset)
  offsetRef.current = offset
  const isInitialLoadRef = useRef(isInitialLoad)
  isInitialLoadRef.current = isInitialLoad
  const workoutsLengthRef = useRef(workouts.length)
  workoutsLengthRef.current = workouts.length
  const isLoadingMoreRef = useRef(false)

  const loadWorkouts = useCallback(
    async (showLoading = false, loadMore = false) => {
      if (!user) return

      // Prevent concurrent load-more operations (but allow initial loads)
      if (loadMore && isLoadingMoreRef.current) {
        return
      }

      try {
        if (loadMore) {
          isLoadingMoreRef.current = true
          setIsLoadingMore(true)
        } else if (showLoading) {
          setIsLoading(true)
        }

        const currentOffset = loadMore ? offsetRef.current : 0
        const limit = 10
        const data = await database.workoutSessions.getSocialFeed(
          user.id,
          limit,
          currentOffset,
        )

        // Check if we have more workouts to load
        const hasMoreWorkouts = data.length === limit

        if (loadMore) {
          // Append new workouts to existing list
          setWorkouts((prev) => {
            // Filter out placeholder before appending
            const filtered = prev.filter((w: WorkoutWithPending) => !w.isPending)

            // Deduplicate: only add workouts that aren't already in the list
            const existingIds = new Set(filtered.map((w) => w.id))
            const newWorkouts = data.filter((w) => !existingIds.has(w.id))

            return [...filtered, ...newWorkouts]
          })
          const nextOffset = currentOffset + data.length
          setOffset(nextOffset)
          setHasMore(hasMoreWorkouts)
        } else {
          // Initial load or refresh
          // Load placeholder workout if it exists
          const placeholder = await peekPendingWorkoutPlaceholder()

          // Use animation when updating existing list
          if (!isInitialLoadRef.current && workoutsLengthRef.current > 0) {
            LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut)
          }

          // Add placeholder at the top if it exists
          const workoutsWithPlaceholder: WorkoutSessionWithDetails[] = placeholder
            ? prependProcessedWorkoutToFeed(
                data,
                (placeholder as unknown) as WorkoutSessionWithDetails,
              )
            : data

          // Keep unchanged workouts' object identity so their cards don't re-render
          setWorkouts((prev) => reuseUnchangedItems(prev, workoutsWithPlaceholder))
          setOffset(data.length)
          setHasMore(hasMoreWorkouts)
          setIsInitialLoad(false)
          setIsOffline(false) // Clear offline state on successful load
        }
      } catch (error) {
        console.error('Error loading workouts:', error)
        // Detect network errors
        const isNetworkError =
          error instanceof Error &&
          (error.message.includes('Network request failed') ||
            error.message.includes('network') ||
            error.message.includes('fetch') ||
            error.message.includes('Failed to fetch'))
        setIsOffline(isNetworkError)

        // Even when offline, show placeholder if it exists (from AsyncStorage)
        if (isNetworkError) {
          try {
            const placeholder = await peekPendingWorkoutPlaceholder()
            if (placeholder) {
              setWorkouts([
                (placeholder as unknown) as WorkoutSessionWithDetails,
              ])
            }
          } catch {
            // Placeholder load failed, that's fine
          }
        }
      } finally {
        if (loadMore) isLoadingMoreRef.current = false
        setIsLoading(false)
        setIsLoadingMore(false)
      }
    },
    [user],
  )

  const handlePendingPost = useCallback(async () => {
    if (!user || isProcessingPending) return

    try {
      const hasPlaceholderBeforeProcessing = Boolean(
        await peekPendingWorkoutPlaceholder(),
      )

      if (hasPlaceholderBeforeProcessing) {
        setIsPendingPlaceholderProcessingLatched(true)
      }

      const result = await processPendingWorkout()

      if (
        result.status === 'none' ||
        result.status === 'skipped' ||
        result.status === 'offline'
      ) {
        if (result.status === 'none' || result.status === 'offline') {
          setIsPendingPlaceholderProcessingLatched(false)
        }
        // 'offline' - pending workout kept for retry, placeholder stays showing "Queued"
        return
      }

      if (result.status === 'success') {
        const pendingCelebrationData = pendingStreakData
        let { workout } = result
        let cachedProfile = workout.profile ?? null
        const insertImmediately = shouldInsertPostedWorkoutImmediately(workout)

        const prependPostedWorkout = (nextWorkout: WorkoutSessionWithDetails) => {
          setNewWorkoutId(nextWorkout.id)
          LayoutAnimation.configureNext(CustomSlideAnimation)
          setWorkouts((prev) => prependProcessedWorkoutToFeed(prev, nextWorkout))
          setOffset((prev) => prev + 1)
        }

        const replacePostedWorkout = (nextWorkout: WorkoutSessionWithDetails) => {
          LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut)
          setWorkouts((prev) => replaceWorkoutInFeedById(prev, nextWorkout))
        }

        const buildCelebrationPayload = (
          nextWorkout: WorkoutSessionWithDetails,
          pointsData?: StrengthScoreData,
          exerciseUpgrades?: ExerciseRankUpgrade[],
        ) => ({
          workout: nextWorkout,
          workoutTitle:
            pendingCelebrationData?.workoutTitle ||
            nextWorkout.type ||
            nextWorkout.notes?.split('\n')[0] ||
            undefined,
          workoutNumber: pendingCelebrationData?.workoutNumber || 1,
          streakData: pendingCelebrationData
            ? {
                currentStreak: pendingCelebrationData.currentStreak || 0,
                previousStreak: pendingCelebrationData.previousStreak || 0,
                isMilestone: !!pendingCelebrationData.streakMilestone,
              }
            : undefined,
          pointsData,
          exerciseUpgrades,
        })

        if (insertImmediately) {
          prependPostedWorkout(workout)
        }

        // Hydrate full workout details if the server returned a lightweight
        // payload (workout_exercises omitted for faster parse-workout response).
        try {
          const needsWorkoutHydration = shouldHydratePostedWorkout(workout)

          const [hydratedWorkout, fetchedProfile] = await Promise.all([
            needsWorkoutHydration
              ? loadHydratedPostedWorkout(workout.id)
              : Promise.resolve(null),
            cachedProfile
              ? Promise.resolve(cachedProfile)
              : database.profiles.getById(user.id).catch((error) => {
                  console.error('Error fetching profile for new workout:', error)
                  return null
                }),
          ])

          if (fetchedProfile) {
            cachedProfile = fetchedProfile
          }

          workout = resolvePostedWorkoutForFeed(
            workout,
            hydratedWorkout as WorkoutSessionWithDetails | null,
            cachedProfile,
          )

          if (insertImmediately) {
            if (hydratedWorkout || fetchedProfile) {
              replacePostedWorkout(workout)
            }
          }
        } catch (error) {
          console.error('Error hydrating newly posted workout:', error)
        }

        if (!insertImmediately) {
          prependPostedWorkout(workout)
        }

        await new Promise<void>((resolve) => {
          requestAnimationFrame(() => resolve())
        })

        const baseCelebrationPayload = buildCelebrationPayload(workout)

        console.log('[Feed] showCelebration called with base payload:', {
          workoutId: workout.id,
          workoutNumber: baseCelebrationPayload.workoutNumber,
          hasStreakData: !!baseCelebrationPayload.streakData,
          hadPendingStreakData: !!pendingCelebrationData,
        })

        showCelebration(baseCelebrationPayload)
        setPendingStreakData(null)

        // We will collect the data for the combined celebration modal
        let finalPointsData: StrengthScoreData | undefined = undefined
        let finalExerciseUpgrades: ExerciseRankUpgrade[] | undefined = undefined

        // Compute strength score delta for points gain overlay
        try {
          const strengthContext = await loadStrengthScoreDeltaContext(user.id, {
            profileOverride: cachedProfile ?? workout.profile ?? undefined,
          })
          const prof = strengthContext.profile
          if (prof && !cachedProfile) {
            cachedProfile = prof
          }
          const { strengthGender } = strengthContext

          if (strengthGender && prof?.weight_kg) {
            const exerciseData = strengthContext.exercises
            const snapshots = strengthContext.best1RMSnapshotByExerciseId

            if (exerciseData.length > 0) {
              const scoreDelta = calculateStrengthScoreDelta({
                semantics: STRENGTH_SCORE_DELTA_SEMANTICS.postedWorkoutSession,
                postedWorkoutSessionId: workout.id,
                context: strengthContext,
              })
              if (scoreDelta) {
                const {
                  currentResult,
                  baselineResult,
                  pointsGained,
                } = scoreDelta

                // Detect per-exercise rank upgrades
                const exerciseUpgrades: ExerciseRankUpgrade[] = []
                const genderKey = strengthGender === 'male' ? 'male' : ('female' as 'male' | 'female')
                for (const ex of exerciseData) {
                  const snapshot = snapshots[ex.exerciseId]
                  const isNewPR = snapshot?.lastIncreaseSessionId === workout.id
                  const skipReason = !isNewPR ? 'not a new PR' : snapshot?.previousBest1RM == null ? 'no previousBest1RM snapshot' : null
                  if (skipReason) continue

                  const LEVEL_ORDER = ['Untrained', 'Beginner', 'Novice', 'Intermediate', 'Advanced', 'Elite', 'World Class']
                  const currentStd = getStrengthStandard(ex.exerciseName, genderKey, prof.weight_kg, ex.max1RM)
                  // previousBest1RM can be 0 (never tracked before = Untrained)
                  const prevStd = snapshot.previousBest1RM > 0
                    ? getStrengthStandard(ex.exerciseName, genderKey, prof.weight_kg, snapshot.previousBest1RM)
                    : null
                  const prevLevel = prevStd?.level ?? 'Untrained'
                  const currLevel = currentStd?.level

                  if (currentStd && currLevel && currLevel !== prevLevel) {
                    const prevIdx = LEVEL_ORDER.indexOf(prevLevel)
                    const currIdx = LEVEL_ORDER.indexOf(currLevel)
                    if (currIdx > prevIdx) {
                      exerciseUpgrades.push({
                        exerciseName: ex.exerciseName,
                        previousLevel: prevLevel as StrengthLevel,
                        currentLevel: currLevel as StrengthLevel,
                      })
                    }
                  }
                }

                if (pointsGained > 0 && currentResult.liftsTracked > 0) {
                  const levelProgress = scoreToOverallLevelProgress(currentResult.score)
                  const baselineLevelProgress = scoreToOverallLevelProgress(baselineResult.score)
                  const scoreData: StrengthScoreData = {
                    previousScore: baselineResult.score,
                    currentScore: currentResult.score,
                    pointsGained,
                    previousLevel: baselineLevelProgress.level,
                    currentLevel: levelProgress.level,
                    nextLevel: levelProgress.nextLevel,
                    progress: levelProgress.progress,
                  }
                  if (exerciseUpgrades.length > 0) {
                    finalExerciseUpgrades = exerciseUpgrades
                  }
                  finalPointsData = scoreData
                } else if (exerciseUpgrades.length > 0) {
                  finalExerciseUpgrades = exerciseUpgrades
                }
              }
            }
          }
        } catch (err) {
          console.error('[Feed] Error computing strength score delta:', err)
        }

        if (finalPointsData || (finalExerciseUpgrades?.length ?? 0) > 0) {
          const enrichedCelebrationPayload = buildCelebrationPayload(
            workout,
            finalPointsData,
            finalExerciseUpgrades,
          )
          console.log('[Feed] showCelebration enriched payload:', {
            workoutId: workout.id,
            workoutNumber: enrichedCelebrationPayload.workoutNumber,
            hasPointsData: !!enrichedCelebrationPayload.pointsData,
            pointsGained: enrichedCelebrationPayload.pointsData?.pointsGained,
            exerciseUpgradesCount:
              enrichedCelebrationPayload.exerciseUpgrades?.length ?? 0,
          })
          showCelebration(enrichedCelebrationPayload)
        }

        // Check if this is the first workout and prompt for push notifications
        try {
          const [profile, workoutCount] = await Promise.all([
            cachedProfile
              ? Promise.resolve(cachedProfile)
              : database.profiles.getById(user.id),
            database.workoutSessions.getCountByUserId(user.id),
          ])
          if (profile && !cachedProfile) {
            cachedProfile = profile
          }
          setUserWorkoutCount(workoutCount)
          await maybeQueueGuestSignInPrompt(workoutCount)

          if (
            profile &&
            shouldPromptForPushNotificationsAfterWorkout(profile, workoutCount)
          ) {
            schedulePushNotificationPrompt({
              userId: user.id,
              delayMs: 1500,
            })
          }
        } catch (error) {
          console.error('Error checking for push notification prompt:', error)
        }

        setTimeout(() => setNewWorkoutId(null), 1000)
        return
      }

      const { error } = result
      setIsPendingPlaceholderProcessingLatched(false)
      setWorkouts((prev) => prev.filter((w: WorkoutWithPending) => !w.isPending))

      if (error instanceof Error && error.message.includes('idempotency')) {
        // Silent fail for idempotency errors - they mean it's already working
        return
      }

      Alert.alert(
        'Submission Failed',
        'We couldn\'t save your workout right now. We\'ve saved a draft so you don\'t lose your work.',
        [{ text: 'OK' }]
      )
    } catch (error) {
      console.error('Error processing pending post:', error)
      setIsPendingPlaceholderProcessingLatched(false)
      // Also ensure placeholder is removed if an unexpected error occurs
      setWorkouts((prev) => prev.filter((w: WorkoutWithPending) => !w.isPending))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loadWorkouts intentionally omitted to prevent re-creation
  }, [
    user,
    isProcessingPending,
    processPendingWorkout,
    showCelebration,
    pendingStreakData,
    setPendingStreakData,
    maybeQueueGuestSignInPrompt,
    loadHydratedPostedWorkout,
    scrollFeedToTop,
  ])

  const handleRefresh = useCallback(async () => {
    if (!user || isRefreshing || isLoading) return

    trackEvent(AnalyticsEvents.FEED_REFRESHED)
    setIsRefreshing(true)
    try {
      // Reset pagination and reload from scratch
      setOffset(0)
      setHasMore(true)
      await loadWorkouts(false, false)

      // Also retry any pending workout (manual retry via pull-to-refresh)
      handlePendingPost()
    } finally {
      setIsRefreshing(false)
    }
  }, [user, isRefreshing, isLoading, loadWorkouts, trackEvent, handlePendingPost])

  const handleLoadMore = useCallback(() => {
    if (!isLoadingMore && hasMore && !isLoading) {
      loadWorkouts(false, true)
    }
  }, [isLoadingMore, hasMore, isLoading, loadWorkouts])

  useFocusEffect(
    useCallback(() => {
      trackEvent(AnalyticsEvents.FEED_VIEWED, {
        timestamp: Date.now(),
        workoutCount: workouts.length,
      })

      // Remove any workouts that were deleted from detail pages
      const deletedIds = getAndClearDeletedWorkoutIds()
      if (deletedIds.length > 0) {
        LayoutAnimation.configureNext(CardDeleteAnimation)
        setWorkouts((prev) => prev.filter((w) => !deletedIds.includes(w.id)))
        setUserWorkoutCount((prev) => Math.max(0, prev - deletedIds.length))
      }

      // Check for placeholder and load it before processing
      const checkAndLoadPlaceholder = async () => {
        const placeholder = await peekPendingWorkoutPlaceholder()
        if (placeholder) {
          LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut)
          setWorkouts((prev) => {
            return prependProcessedWorkoutToFeed(
              prev,
              (placeholder as unknown) as WorkoutSessionWithDetails,
            )
          })
          // Ensure the pending card at the top of the feed is visible
          scrollFeedToTop()
        }
      }

      // Only load on initial mount, don't reload on every focus
      if (isInitialLoadRef.current) {
        loadWorkouts(true)
      } else {
        // When returning from create-post, check for placeholder
        checkAndLoadPlaceholder()
      }

      // Always refresh streak when screen is focused
      loadStreak()
      loadUserWorkoutCount()

      // Process pending post in background (non-blocking)
      // CreateButton spinner in tab bar responds via shared pending status
      const pendingPostHandle = runAfterInteractions(() => {
        void handlePendingPost()
      })

      return () => {
        pendingPostHandle.cancel?.()
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [
      handlePendingPost,
      loadWorkouts,
      scrollFeedToTop,
      trackEvent,
      loadUserWorkoutCount,
    ]),
  )

  const styles = useMemo(() => createStyles(colors), [colors])
  const handleInvitePromptDismiss = useCallback(() => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut)
    advanceInvitePrompt()
  }, [advanceInvitePrompt])
  const handleInvitePromptConnect = useCallback(() => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut)
    advanceInvitePrompt()
    router.push('/search')
  }, [advanceInvitePrompt, router])
  const appPostsToShow = useMemo(
    () => (userDismissedAppPostThisSession ? [] : appPosts),
    [appPosts, userDismissedAppPostThisSession],
  )
  const feedItems = useMemo(
    () => buildFeedItems(workouts, appPostsToShow),
    [workouts, appPostsToShow],
  )

  useEffect(() => {
    if (!user || appPosts.length === 0) return
    const unseenPosts = appPosts.filter(
      (post) =>
        appPostState.seenAtWorkoutCount[post.id] === undefined &&
        !appPostState.dismissed[post.id],
    )
    if (unseenPosts.length === 0) return

    const nextState: AppPostState = {
      dismissed: { ...appPostState.dismissed },
      seenAtWorkoutCount: { ...appPostState.seenAtWorkoutCount },
    }

    unseenPosts.forEach((post) => {
      nextState.seenAtWorkoutCount[post.id] = userWorkoutCount
    })

    persistAppPostState(nextState)
  }, [appPosts, appPostState, persistAppPostState, user, userWorkoutCount])

  const handleDeleteWorkout = useCallback(
    (workoutId: string) => {
      if (workoutId === deletingWorkoutId) {
        LayoutAnimation.configureNext(CardDeleteAnimation)
        setWorkouts((prev) => prev.filter((w) => w.id !== workoutId))
        setDeletingWorkoutId(null)
        setUserWorkoutCount((prev) => Math.max(0, prev - 1))

        trackEvent(AnalyticsEvents.WORKOUT_DELETE_CONFIRMED, {
          workout_id: workoutId,
        })
        return
      }

      setDeletingWorkoutId(workoutId)
      trackEvent(AnalyticsEvents.WORKOUT_DELETE_REQUESTED, {
        workout_id: workoutId,
      })
    },
    [deletingWorkoutId, trackEvent],
  )

  const handleAppPostCtaPress = useCallback(
    (post: AppPost) => handleAppPostCta(post.id),
    [handleAppPostCta],
  )

  const renderFeedItem = useCallback(
    ({ item, index }: { item: FeedItem; index: number }) => {
      if (item.type === 'app_post') {
        return (
          <AppPostCard
            post={item.post}
            isFirst={index === 0}
            onCtaPress={handleAppPostCtaPress}
            onDismiss={handleAppPostDismiss}
          />
        )
      }

      const workout = item.workout
      const pendingPlaceholderUiStatus = getPendingPlaceholderUiStatus({
        hasPendingPlaceholder: (workout as WorkoutWithPending).isPending === true,
        isProcessingPending,
        isProcessingLatched: isPendingPlaceholderProcessingLatched,
      })
      return (
        <AnimatedFeedCard
          key={workout.id}
          workout={workout}
          index={index}
          isNew={workout.id === newWorkoutId}
          isDeleting={workout.id === deletingWorkoutId}
          isFirst={index === 0}
          isProcessingPending={
            pendingPlaceholderUiStatus === 'processing'
          }
          onDeleteWorkout={handleDeleteWorkout}
        />
      )
    },
    [
      newWorkoutId,
      deletingWorkoutId,
      isProcessingPending,
      isPendingPlaceholderProcessingLatched,
      handleAppPostCtaPress,
      handleAppPostDismiss,
      handleDeleteWorkout,
    ],
  )

  const renderFooter = useCallback(() => {
    if (!isLoadingMore) return null
    return (
      <View style={styles.loadingMoreContainer}>
        <ActivityIndicator size="small" color={colors.brandPrimary} />
      </View>
    )
  }, [isLoadingMore, colors.brandPrimary, styles.loadingMoreContainer])

  const insets = useSafeAreaInsets()
  const headerTotalHeight = insets.top + NAVBAR_HEIGHT
  const tabBarInset = useFloatingTabBarInset()

  const listHeader = useMemo(
    () =>
      isInvitePromptReady && isInvitePromptVisible ? (
        <InviteFriendsPrompt
          onConnect={handleInvitePromptConnect}
          onDismiss={handleInvitePromptDismiss}
        />
      ) : (
        renderSnapshot()
      ),
    [
      isInvitePromptReady,
      isInvitePromptVisible,
      handleInvitePromptConnect,
      handleInvitePromptDismiss,
      renderSnapshot,
    ],
  )
  const isFeedEmpty = feedItems.length === 0
  const listContentContainerStyle = useMemo(
    () => [
      styles.feed,
      { paddingTop: headerTotalHeight, paddingBottom: tabBarInset },
      isFeedEmpty && styles.emptyFeed,
    ],
    [styles, headerTotalHeight, tabBarInset, isFeedEmpty],
  )
  const scrollIndicatorInsets = useMemo(
    () => ({ top: headerTotalHeight, bottom: tabBarInset }),
    [headerTotalHeight, tabBarInset],
  )
  const listEmpty = useMemo(
    () => (isFeedEmpty ? <FeedEmptyState isOffline={isOffline} /> : null),
    [isFeedEmpty, isOffline],
  )

  return (
    <View
      collapsable={false}
      style={styles.container}
    >
      {/* Blurred navbar overlay */}
      <BlurredHeader>
        <BaseNavbar
          leftContent={
            <View style={styles.headerTitleContainer}>
              <Text style={styles.headerTitle} numberOfLines={1}>
                Home
              </Text>
              {currentStreak > 0 && (
                <View>
                  <TouchableOpacity
                    onPress={() => router.push('/workout-calendar')}
                    activeOpacity={0.7}
                  >
                    <NavbarIsland style={styles.circleActionIsland}>
                      <View style={styles.streakButton}>
                        <AnimatedFire
                          size={24}
                          isActive
                          style={{ marginTop: 2 }}
                        />
                      </View>
                    </NavbarIsland>
                    <View style={styles.streakBadge}>
                      <Text style={styles.streakBadgeText}>{currentStreak}</Text>
                    </View>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          }
          rightContent={
            <NavbarIsland style={styles.actionsIsland}>
              <View style={styles.headerActions}>
                <TouchableOpacity
                  onPress={() => router.push('/search')}
                  style={styles.iconButton}
                >
                  <Ionicons name="person-add-outline" size={24} color={colors.textPrimary} />
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => router.push('/notifications')}
                  style={styles.notificationButton}
                >
                  <Ionicons
                    name={
                      unreadCount > 0 ? 'notifications' : 'notifications-outline'
                    }
                    size={24}
                    color={colors.textPrimary}
                  />
                  <NotificationBadge count={unreadCount} />
                </TouchableOpacity>
              </View>
            </NavbarIsland>
          }
        />
      </BlurredHeader>

      {isLoading ? (
        <View style={[styles.loadingContent, { paddingTop: headerTotalHeight }]}>
          {renderSnapshot()}
          <View style={styles.loadingContainer}>
            <ActivityIndicator size="large" color={colors.brandPrimary} />
          </View>
        </View>
      ) : (
        <FlashList<FeedItem>
          ref={flatListRef}
          data={feedItems}
          getItemType={getFeedItemType}
          ItemSeparatorComponent={FeedSeparator}
          renderItem={renderFeedItem}
          keyExtractor={feedKeyExtractor}
          contentContainerStyle={listContentContainerStyle}
          scrollIndicatorInsets={scrollIndicatorInsets}
          showsVerticalScrollIndicator={false}
          onEndReached={handleLoadMore}
          onEndReachedThreshold={0.5}
          onScroll={handleFeedScroll}
          scrollEventThrottle={16}
          ListHeaderComponent={listHeader}
          ListEmptyComponent={listEmpty}
          ListFooterComponent={renderFooter}
          refreshing={isRefreshing}
          onRefresh={handleRefresh}
          progressViewOffset={headerTotalHeight}
        />
      )}
      <SignInBottomSheet
        visible={showGuestSignInPrompt}
        onClose={() => setShowGuestSignInPrompt(false)}
        title="Save your workouts"
        subtitle={
          guestSignInPromptMilestone
            ? `You've logged ${guestSignInPromptMilestone} workouts as a guest. Sign in to keep your progress synced and protected.`
            : 'Sign in to keep your progress synced and protected.'
        }
      />
      <ProfilePicPromptModal
        visible={isProfilePicPromptVisible}
        onDismiss={dismissProfilePicPrompt}
      />
    </View>
  )
}

const createStyles = (colors: ReturnType<typeof useThemedColors>) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.bg,
    },
    headerTitleContainer: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    headerTitle: {
      fontSize: 20,
      fontWeight: '600',
      color: colors.textPrimary,
    },
    largeTitleContainer: {
      paddingHorizontal: 20,
      paddingTop: 6,
      paddingBottom: 10,
    },
    largeTitleText: {
      fontSize: 34,
      fontWeight: '800',
      color: colors.textPrimary,
      letterSpacing: -0.5,
    },
    streakButton: {
      width: 44,
      height: 44,
      alignItems: 'center',
      justifyContent: 'center',
    },
    circleActionIsland: {
      width: 44,
      height: 44,
      borderRadius: 22,
      minWidth: 44,
      minHeight: 44,
      paddingHorizontal: 0,
      paddingVertical: 0,
    },
    streakBadge: {
      position: 'absolute',
      bottom: 4,
      right: 4,
    },
    streakBadgeText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.textPrimary,
    },
    headerActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 2,
    },
    actionsIsland: {
      height: 44,
      borderRadius: 22,
      paddingHorizontal: 10,
      width: 'auto',
      minWidth: 0,
      overflow: 'visible',
    },
    iconButton: {
      width: 44,
      height: 44,
      alignItems: 'center',
      justifyContent: 'center',
    },
    notificationButton: {
      position: 'relative',
      width: 44,
      height: 44,
      alignItems: 'center',
      justifyContent: 'center',
    },
    content: {
      flex: 1,
    },
    feed: {
      paddingTop: 2,
    },
    loadingContent: {
      flex: 1,
    },
    loadingContainer: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },
    loadingMoreContainer: {
      paddingVertical: 20,
      alignItems: 'center',
      justifyContent: 'center',
    },
    emptyFeed: {
      flexGrow: 1,
    },
    emptyState: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 100,
    },
    emptyButton: {
      backgroundColor: colors.brandPrimary,
      paddingHorizontal: 24,
      paddingVertical: 14,
      borderRadius: 12,
      shadowColor: colors.brandPrimary,
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.2,
      shadowRadius: 8,
      elevation: 4,
    },
    emptyButtonText: {
      color: '#FFFFFF',
      fontSize: 16,
      fontWeight: '700',
    },
  })
