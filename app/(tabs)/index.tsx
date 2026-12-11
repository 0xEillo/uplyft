import { PerfProfiler } from '@/lib/perf/interaction-probe'
import { AnimatedFire } from '@/components/animated-fire'
import { BaseNavbar, NavbarIsland } from '@/components/base-navbar'
import { BlurredHeader } from '@/components/blurred-header'
import { useFloatingTabBarInset } from '@/components/floating-tab-bar'
import { LevelBadge } from '@/components/LevelBadge'
import { LifterLevelsSheet } from '@/components/LifterLevelsSheet'
import { GymBotTipCard } from '@/components/Today/GymBotTipCard'
import { TrainingCarousel } from '@/components/Today/TrainingCarousel'
import { NextWorkoutCard } from '@/components/Today/NextWorkoutCard'
import { QuickActions } from '@/components/Today/QuickActions'
import { TODAY_GUTTER, useTodayPalette } from '@/components/Today/today-card'
import { WeekStrip } from '@/components/Today/WeekStrip'
import { AnalyticsEvents } from '@/constants/analytics-events'
import { Layout } from '@/constants/theme'
import { useAnalytics } from '@/contexts/analytics-context'
import { useAuth } from '@/contexts/auth-context'
import { useBottomAccessoryVisibility } from '@/contexts/bottom-accessory-visibility-context'
import { useProfile } from '@/contexts/profile-context'
import { useScrollToTop } from '@/contexts/scroll-to-top-context'
import { useTheme } from '@/contexts/theme-context'
import {
  selectHasActiveSession,
  useWorkoutComposerActions,
  useWorkoutComposerSelector,
} from '@/contexts/workout-composer-context'
import { useThemedColors } from '@/hooks/useThemedColors'
import { useDailyTip } from '@/hooks/useDailyTip'
import { useRecommendedWorkout } from '@/hooks/useRecommendedWorkout'
import { useTrainingWeek } from '@/hooks/useTrainingWeek'
import { useUserLevel } from '@/hooks/useUserLevel'
import { useWeightUnits } from '@/hooks/useWeightUnits'
import { database } from '@/lib/database'
import { localDateKey, type RecommendedWorkout } from '@/lib/api/gym-bot-today'
import { pickDailyTip } from '@/lib/gym-bot-tips'
import { buildStructuredDraftFromRoutineTemplate } from '@/lib/utils/routine-structured-draft'
import { Ionicons } from '@expo/vector-icons'
import { LinearGradient } from 'expo-linear-gradient'
import { useFocusEffect, useRouter } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert,
  Image,
  NativeScrollEvent,
  NativeSyntheticEvent,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

const KG_TO_LB = 2.20462

function greetingFor(date: Date) {
  const hour = date.getHours()
  if (hour < 5) return 'Good evening'
  if (hour < 12) return 'Good morning'
  if (hour < 18) return 'Good afternoon'
  return 'Good evening'
}

/**
 * The Home tab: a training "Today" page in the spirit of Oura: this
 * week at a glance, Gym Bot's tip, the next planned workout, and what the
 * last 7 days trained.
 */
export default function HomeScreenProfiled() {
  return (
    <PerfProfiler id="Home">
      <HomeScreen />
    </PerfProfiler>
  )
}

function HomeScreen() {
  const { user } = useAuth()
  const { profile: contextProfile } = useProfile()
  const { trackEvent } = useAnalytics()
  const router = useRouter()
  const { isDark } = useTheme()
  const colors = useThemedColors()
  const { weightUnit } = useWeightUnits()
  const { registerScrollRef } = useScrollToTop()
  const bottomAccessoryVisibility = useBottomAccessoryVisibility()
  const tabBarInset = useFloatingTabBarInset()
  const insets = useSafeAreaInsets()
  const styles = useMemo(() => createStyles(colors), [colors])
  const palette = useTodayPalette()

  const { level: userLevel, score: userScore, scoreDelta } = useUserLevel(user?.id)
  const [showLevelSheet, setShowLevelSheet] = useState(false)

  const [fetchedProfile, setFetchedProfile] = useState<any>(null)
  // Prefer the shared profile (it follows sign-in and profile edits), and only
  // ever show a profile that belongs to the signed-in user.
  const profile: any =
    [contextProfile, fetchedProfile].find((p) => p && p.id === user?.id) ?? null
  const [streakWeeks, setStreakWeeks] = useState(0)
  const [activeRoutineName, setActiveRoutineName] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [now, setNow] = useState(() => new Date())

  const training = useTrainingWeek(user?.id)
  const { refresh: refreshTraining } = training
  const dateKey = localDateKey(now)
  const dailyTip = useDailyTip(user?.id, dateKey)
  const { refresh: refreshTip } = dailyTip
  const recommended = useRecommendedWorkout(user?.id)
  const { refresh: refreshRecommended } = recommended
  const hasActiveSession = useWorkoutComposerSelector(selectHasActiveSession)
  const { seedRoutine } = useWorkoutComposerActions()

  // The scroll-to-top context expects FlatList's scrollToOffset.
  const scrollViewRef = useRef<ScrollView>(null)
  const scrollTarget = useRef({
    scrollToOffset: ({ offset, animated }: { offset: number; animated?: boolean }) =>
      scrollViewRef.current?.scrollTo({ y: offset, animated }),
  })
  useEffect(() => {
    registerScrollRef('index', scrollTarget)
  }, [registerScrollRef])

  const loadProfileData = useCallback(async () => {
    if (!user) return
    try {
      const [profileData, streak, routineName] = await Promise.all([
        database.profiles.getByIdOrNull(user.id),
        database.stats.calculateStreak(user.id),
        database.workoutRoutines.getLatestActiveName(user.id),
      ])
      if (profileData) setFetchedProfile(profileData)
      setStreakWeeks(streak.currentStreak)
      setActiveRoutineName(routineName)
    } catch (error) {
      console.error('[Profile] Failed to load profile data:', error)
    }
  }, [user])

  const loadAll = useCallback(async () => {
    setNow(new Date())
    await Promise.all([
      loadProfileData(),
      refreshTraining(),
      refreshRecommended(),
    ])
  }, [loadProfileData, refreshTraining, refreshRecommended])

  // Today's tip follows the date (a new one appears after midnight).
  useEffect(() => {
    void refreshTip()
  }, [refreshTip])

  useFocusEffect(
    useCallback(() => {
      trackEvent(AnalyticsEvents.PROFILE_VIEWED, { is_self: true })
      loadAll()
    }, [trackEvent, loadAll]),
  )

  const handleRefresh = useCallback(async () => {
    setRefreshing(true)
    await loadAll()
    setRefreshing(false)
  }, [loadAll])

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      bottomAccessoryVisibility?.reportScrollY(event.nativeEvent.contentOffset.y)
    },
    [bottomAccessoryVisibility],
  )

  // Gym Bot's tip from the server; the local rules only stand in when it
  // can't be fetched (offline, server error).
  const tip = useMemo(() => {
    if (dailyTip.tip) return dailyTip.tip
    if (dailyTip.failed) return pickDailyTip(training.last7, streakWeeks, now)
    return null
  }, [dailyTip.tip, dailyTip.failed, training.last7, streakWeeks, now])

  const openCalendar = useCallback(() => router.push('/workout-calendar'), [router])
  const openChat = useCallback(
    () => router.push({ pathname: '/chat', params: { returnToTab: 'index' } }),
    [router],
  )
  // Loads the plan into the workout composer like a routine: exercises with
  // their sets and rep targets; last time's weights fill in as hints.
  const startRecommended = useCallback(() => {
    const plan: RecommendedWorkout | null = recommended.workout
    if (!plan) return
    const start = () => {
      seedRoutine({
        title: plan.title,
        structuredData: buildStructuredDraftFromRoutineTemplate(
          plan.exercises.map((exercise, index) => ({
            id: `${plan.id}-${index}`,
            name: exercise.name,
            orderIndex: index,
            sets: Array.from({ length: exercise.sets }, (_, setIndex) => ({
              setNumber: setIndex + 1,
              repsMin: exercise.reps_min,
              repsMax: exercise.reps_max,
              restSeconds: null,
            })),
          })),
        ),
        selectedRoutineId: null,
        routineSource: 'route',
      })
      trackEvent(AnalyticsEvents.WORKOUT_CREATE_STARTED, {
        mode: 'recommended_workout',
        recommendedWorkoutId: plan.id,
      })
      router.push('/create-post')
    }
    if (!hasActiveSession) return start()
    Alert.alert(
      'Existing Workout',
      'Starting this workout will clear your current workout in progress. Do you want to continue?',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Continue', style: 'destructive', onPress: start },
      ],
    )
  }, [recommended.workout, hasActiveSession, seedRoutine, trackEvent, router])

  const weightKg: number | null = profile?.weight_kg ?? null
  const quickActions = useMemo(
    () => [
      {
        key: 'measures',
        title: 'Measures',
        subtitle:
          weightKg != null
            ? `${(weightUnit === 'lb' ? weightKg * KG_TO_LB : weightKg).toFixed(1).replace(/\.0$/, '')} ${weightUnit}`
            : 'Weight & body',
        icon: 'body-outline' as const,
        onPress: () => router.push('/body-log/' as any),
      },
      {
        key: 'library',
        title: 'Library',
        subtitle: activeRoutineName ?? 'Your routines',
        icon: 'albums-outline' as const,
        onPress: () => router.push('/routines'),
      },
    ],
    [weightKg, weightUnit, activeRoutineName, router],
  )

  const displayName =
    profile?.display_name || (profile?.user_tag ? `@${profile.user_tag}` : 'You')
  // Guests (no onboarding) have the placeholder name "Guest"; greet them plainly.
  const isGuestName = !profile?.display_name || profile.display_name.trim() === 'Guest'
  const firstName = isGuestName
    ? undefined
    : profile.display_name.trim().split(/\s+/)[0]
  const headerHeight = insets.top + Layout.navbarHeight
  const dateLabel = now.toLocaleDateString(undefined, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  })

  return (
    <View collapsable={false} style={styles.container}>
      <BlurredHeader>
        <BaseNavbar
          leftContent={
            <TouchableOpacity
              style={styles.identity}
              onPress={() => router.push('/edit-profile')}
              activeOpacity={0.7}
            >
              {profile?.avatar_url ? (
                <Image source={{ uri: profile.avatar_url }} style={styles.avatar} />
              ) : (
                <View style={[styles.avatar, styles.avatarPlaceholder]}>
                  <Ionicons name="person" size={18} color={colors.onPrimary} />
                </View>
              )}
              <Text style={styles.headerName} numberOfLines={1}>
                {displayName}
              </Text>
              {userLevel ? (
                <LevelBadge
                  level={userLevel}
                  size="small"
                  onPress={() => setShowLevelSheet(true)}
                />
              ) : null}
            </TouchableOpacity>
          }
          rightContent={
            <View style={styles.headerRight}>
              {streakWeeks > 0 ? (
                <TouchableOpacity
                  onPress={() => router.push('/workout-calendar')}
                  activeOpacity={0.7}
                  accessibilityLabel={`${streakWeeks} week streak`}
                >
                  <NavbarIsland style={styles.streakIsland}>
                    <View style={styles.streakButton}>
                      <AnimatedFire size={24} isActive style={{ marginTop: 2 }} />
                      <Text style={styles.streakCount}>{streakWeeks}</Text>
                    </View>
                  </NavbarIsland>
                </TouchableOpacity>
              ) : null}
              <NavbarIsland style={styles.actionsIsland}>
                <TouchableOpacity
                  onPress={() => router.push('/account-settings')}
                  style={styles.iconButton}
                  accessibilityLabel="Settings"
                >
                  <Ionicons name="settings-outline" size={24} color={colors.textPrimary} />
                </TouchableOpacity>
              </NavbarIsland>
            </View>
          }
        />
      </BlurredHeader>

      <ScrollView
        ref={scrollViewRef}
        contentContainerStyle={{
          paddingTop: headerHeight,
          paddingBottom: tabBarInset + 8,
        }}
        scrollIndicatorInsets={{ top: headerHeight, bottom: tabBarInset }}
        showsVerticalScrollIndicator={false}
        onScroll={handleScroll}
        scrollEventThrottle={16}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            tintColor={colors.textTertiary}
            progressViewOffset={headerHeight}
          />
        }
      >
        {/* Warm glow behind the greeting, Oura's atmospheric header. */}
        <LinearGradient
          pointerEvents="none"
          colors={[...palette.glow]}
          locations={[0, 0.45, 1]}
          style={[styles.glow, { top: -headerHeight - 200, height: headerHeight + 620 }]}
        />

        <View style={styles.greeting}>
          <Text style={styles.date}>{dateLabel}</Text>
          <Text style={styles.hello}>
            {greetingFor(now)}
            {firstName ? `, ${firstName}` : ''}
          </Text>
        </View>

        <View style={styles.sections}>
          <WeekStrip days={training.weekDays} onOpenCalendar={openCalendar} />
          <QuickActions actions={quickActions} />
          <GymBotTipCard tip={tip} onAsk={openChat} />
          <NextWorkoutCard
            workout={recommended.workout}
            isLoading={!recommended.isLoaded}
            onStart={startRecommended}
          />
          <TrainingCarousel summary={training.last7} />
        </View>
      </ScrollView>

      <LifterLevelsSheet
        isVisible={showLevelSheet}
        onClose={() => setShowLevelSheet(false)}
        currentLevel={userLevel || 'Beginner'}
        score={userScore}
        scoreDelta={scoreDelta}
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
    identity: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      flexShrink: 1,
    },
    avatar: {
      width: 36,
      height: 36,
      borderRadius: 18,
    },
    avatarPlaceholder: {
      backgroundColor: colors.brandPrimary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    // Same size and weight as the other tabs' titles so they line up.
    headerName: {
      fontSize: 20,
      fontWeight: '600',
      color: colors.textPrimary,
      flexShrink: 1,
    },
    headerRight: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    // Fire + count, same 44pt pill as the settings button.
    streakIsland: {
      height: 44,
      borderRadius: 22,
      minHeight: 44,
      width: 'auto',
      minWidth: 44,
      paddingLeft: 10,
      paddingRight: 14,
      paddingVertical: 0,
    },
    streakButton: {
      height: 44,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    streakCount: {
      fontSize: 16,
      fontWeight: '700',
      color: colors.textPrimary,
      fontVariant: ['tabular-nums'],
    },
    actionsIsland: {
      height: 44,
      borderRadius: 22,
      width: 44,
      minWidth: 44,
      paddingHorizontal: 0,
    },
    iconButton: {
      width: 44,
      height: 44,
      alignItems: 'center',
      justifyContent: 'center',
    },
    glow: {
      position: 'absolute',
      left: 0,
      right: 0,
    },
    greeting: {
      paddingHorizontal: TODAY_GUTTER + 4,
      paddingTop: 12,
      paddingBottom: 20,
    },
    date: {
      fontSize: 14,
      fontWeight: '500',
      color: colors.textTertiary,
    },
    hello: {
      marginTop: 4,
      fontSize: 32,
      fontWeight: '300',
      letterSpacing: -0.8,
      color: colors.textPrimary,
    },
    sections: {
      gap: 14,
    },
  })
