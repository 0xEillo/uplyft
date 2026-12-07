import { BaseNavbar, NavbarIsland } from '@/components/base-navbar'
import { BlurredHeader } from '@/components/blurred-header'
import { useFloatingTabBarInset } from '@/components/floating-tab-bar'
import { StrengthBodyView } from '@/components/StrengthBodyView'
import { StrengthProgressTutorial } from '@/components/StrengthProgressTutorial'
import { AnalyticsEvents } from '@/constants/analytics-events'
import { useAnalytics } from '@/contexts/analytics-context'
import { useAuth } from '@/contexts/auth-context'
import { useBottomAccessoryVisibility } from '@/contexts/bottom-accessory-visibility-context'
import { Layout } from '@/constants/theme'
import { useThemedColors } from '@/hooks/useThemedColors'
import { Ionicons } from '@expo/vector-icons'
import { runAfterInteractions } from '@/lib/utils/run-after-interactions'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useFocusEffect } from 'expo-router'
import { useCallback, useState } from 'react'
import {
  NativeScrollEvent,
  NativeSyntheticEvent,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

export default function AnalyticsScreen() {
  const { user } = useAuth()
  const colors = useThemedColors()
  const { trackEvent } = useAnalytics()
  const [showStrengthTutorial, setShowStrengthTutorial] = useState(false)
  const [strengthScrollLocked, setStrengthScrollLocked] = useState(false)
  const [showShareSheet, setShowShareSheet] = useState(false)

  const strengthTutorialSeenKey = user?.id
    ? `strength_progress_tutorial_seen_${user.id}`
    : null

  useFocusEffect(
    useCallback(() => {
      trackEvent(AnalyticsEvents.ANALYTICS_VIEWED, {
        timestamp: Date.now(),
      })

      if (!strengthTutorialSeenKey) {
        return
      }

      let cancelled = false
      let timeoutId: ReturnType<typeof setTimeout> | null = null

      const interactionHandle = runAfterInteractions(() => {
        timeoutId = setTimeout(() => {
          AsyncStorage.getItem(strengthTutorialSeenKey).then((value) => {
            if (!cancelled && !value) {
              setShowStrengthTutorial(true)
            }
          })
        }, 450)
      })

      return () => {
        cancelled = true
        interactionHandle.cancel?.()
        if (timeoutId) clearTimeout(timeoutId)
      }
    }, [strengthTutorialSeenKey, trackEvent]),
  )

  const handleStrengthTutorialComplete = useCallback(() => {
    setShowStrengthTutorial(false)
    if (strengthTutorialSeenKey) {
      AsyncStorage.setItem(strengthTutorialSeenKey, 'true')
    }
  }, [strengthTutorialSeenKey])

  const styles = createStyles(colors)
  const insets = useSafeAreaInsets()
  // Same fixed navbar as Home and Profile, so the title sits at the same height.
  const contentTopPadding = insets.top + Layout.navbarHeight
  const tabBarInset = useFloatingTabBarInset()
  // Hide the Start workout pill on scroll, like Home and Feed.
  const bottomAccessoryVisibility = useBottomAccessoryVisibility()
  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      bottomAccessoryVisibility?.reportScrollY(event.nativeEvent.contentOffset.y)
    },
    [bottomAccessoryVisibility],
  )

  return (
    <View collapsable={false} style={styles.container}>
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[
          { paddingTop: contentTopPadding, paddingBottom: tabBarInset },
        ]}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        automaticallyAdjustsScrollIndicatorInsets={false}
        showsVerticalScrollIndicator={false}
        scrollIndicatorInsets={{ top: contentTopPadding, bottom: tabBarInset }}
        scrollEnabled={!strengthScrollLocked}
        onScroll={handleScroll}
        scrollEventThrottle={16}
      >
        <StrengthBodyView
          embedded
          hideTitle
          shareSheetVisible={showShareSheet}
          onShareSheetVisibleChange={setShowShareSheet}
          onWeightGateActiveChange={setStrengthScrollLocked}
        />
      </ScrollView>

      <BlurredHeader>
        <BaseNavbar
          leftContent={
            <Text style={styles.headerTitle} numberOfLines={1}>
              Lifter Level
            </Text>
          }
          rightContent={
            <NavbarIsland>
              <TouchableOpacity
                onPress={() => setShowShareSheet(true)}
                style={styles.headerIconButton}
                accessibilityRole="button"
                accessibilityLabel="Share lifter level"
              >
                <Ionicons
                  name="share-outline"
                  size={22}
                  color={colors.textPrimary}
                />
              </TouchableOpacity>
            </NavbarIsland>
          }
        />
      </BlurredHeader>

      <StrengthProgressTutorial
        visible={showStrengthTutorial}
        onComplete={handleStrengthTutorialComplete}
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
    scrollView: {
      flex: 1,
    },
    headerTitle: {
      fontSize: 20,
      fontWeight: '600',
      color: colors.textPrimary,
    },
    headerIconButton: {
      width: 44,
      height: 44,
      alignItems: 'center',
      justifyContent: 'center',
    },
  })
