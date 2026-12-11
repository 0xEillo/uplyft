import {
  AnalyticsEvents,
  type PaywallFeature,
} from '@/constants/analytics-events'
import { RepBotAvatar } from '@/components/rep-bot-avatar'
import { useAnalytics } from '@/contexts/analytics-context'
import { useSubscription } from '@/contexts/subscription-context'
import { useRevenueCatPackages } from '@/hooks/useRevenueCatPackages'
import { useFeatureGate } from '@/utils/analytics-helpers'
import { Ionicons } from '@expo/vector-icons'
import { StatusBar } from 'expo-status-bar'
import { useEffect, useMemo, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  Linking,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View
} from 'react-native'
import Animated, { FadeInDown } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

type PaywallProps = {
  visible: boolean
  onClose: () => void
  title?: string
  message?: string
  allowClose?: boolean
  /**
   * Tag for analytics attribution. Used to fire PAYWALL_PURCHASED with the
   * feature that drove the conversion. Optional; if omitted the purchase
   * funnel just won't be attributed to a specific feature.
   */
  feature?: PaywallFeature
}

/**
 * Paywall palette. Fixed light colours on purpose: it matches the App Store
 * screenshots (warm off-white, ink text, Gym Bot orb) in both app themes.
 */
const PW = {
  bg: '#F3F2EE',
  card: '#FFFFFF',
  ink: '#0E0F11',
  secondary: '#6B6E75',
  tertiary: '#9A9CA1',
  border: '#E4E2DC',
  chip: '#EBE9E3',
  save: '#1F8A4C',
}

/** What Pro unlocks, in the order a lifter cares about. */
const BENEFITS: { icon: keyof typeof Ionicons.glyphMap; label: string }[] = [
  { icon: 'chatbubble-ellipses-outline', label: 'Unlimited chat with Gym Bot' },
  { icon: 'flag-outline', label: 'A smart target for every next session' },
  { icon: 'barbell-outline', label: 'Workouts and programs built for you' },
  { icon: 'sparkles-outline', label: 'Post-workout reviews' },
  { icon: 'body-outline', label: 'Strength levels for every muscle' },
  { icon: 'scan-outline', label: 'AI body scan and progress tracking' },
]

export function Paywall({
  visible,
  onClose,
  title = 'Your AI gym coach,\nfully unlocked',
  allowClose = true,
  feature,
}: PaywallProps) {
  const insets = useSafeAreaInsets()
  const { height: screenHeight } = useWindowDimensions()
  const styles = createStyles(screenHeight)

  const { trackEvent } = useAnalytics()
  const { trackPaywallPurchased } = useFeatureGate()
  const { purchasePackage, restorePurchases, offerings, isLoading } =
    useSubscription()

  const [isPurchasing, setIsPurchasing] = useState(false)
  const [isRestoring, setIsRestoring] = useState(false)
  const [selectedPlanIndex, setSelectedPlanIndex] = useState(1) // Default to Yearly
  const [isReminderEnabled] = useState(false) // Reminder toggle for notifications

  const {
    monthly: monthlyPackage,
    yearly: yearlyPackage,
    available: availablePackages,
  } = useRevenueCatPackages(offerings)

  // Remote toggle: RevenueCat Offering metadata "displayYearlyPrice" (default true for app review)
  const displayYearlyPrice =
    (offerings?.metadata?.['displayYearlyPrice'] as boolean | undefined) !== false

  // PAYWALL_SHOWN is fired by each call site (via `useFeatureGate`) so we get
  // accurate per-feature attribution. Avoid double-counting from inside this
  // component.

  // Plans array matching trial-offer layout
  const plans = useMemo(() => {
    const cleanPrice = (price?: string) => price?.replace(/^US(?=\$)/, '')
    const monthlyPrice = cleanPrice(monthlyPackage?.product.priceString) || '$5.99'
    const yearlyPrice = cleanPrice(yearlyPackage?.product.priceString) || '$24.99'

    // Calculate per month price for yearly plan
    const extractPrice = (priceStr: string) => {
      const match = priceStr.match(/[\d,]+\.?\d*/)
      if (!match) return 0
      return parseFloat(match[0].replace(',', '.'))
    }

    const yearlyPriceNum = extractPrice(yearlyPrice)
    const perMonthPrice = yearlyPriceNum / 12

    // Get currency symbol from price string
    const getCurrencySymbol = (priceStr: string) => {
      const match = priceStr.match(/[^\d,.\s]+/)
      return match ? match[0] : '$'
    }

    const currencySymbol = getCurrencySymbol(yearlyPrice)
    const perMonthFormatted = `${currencySymbol}${perMonthPrice.toFixed(2)}/mo`

    const monthlyPriceNum =
      monthlyPackage?.product.price ?? extractPrice(monthlyPrice)
    const yearlyPriceNumExact = yearlyPackage?.product.price ?? yearlyPriceNum
    const savePercent =
      monthlyPriceNum > 0 && yearlyPriceNumExact > 0
        ? Math.round((1 - yearlyPriceNumExact / (monthlyPriceNum * 12)) * 100)
        : 0

    return [
      {
        type: 'monthly',
        package: monthlyPackage,
        label: 'Monthly',
        subtitle: null,
        pricePrefix: null,
        price: `${monthlyPrice} / mo.`,
        monthlyPrice: monthlyPrice,
        popular: false,
        bestValue: false,
      },
      {
        type: 'yearly',
        package: yearlyPackage,
        label: 'Yearly',
        subtitle: null,
        pricePrefix: null,
        price: displayYearlyPrice ? `${yearlyPrice} / yr.` : `${perMonthFormatted}.`,
        yearlyPrice: yearlyPrice,
        perMonthPrice: perMonthFormatted,
        savePercent,
        popular: false,
        bestValue: true,
        badge: '7 days free',
      },
    ]
  }, [yearlyPackage, monthlyPackage, displayYearlyPrice])

  useEffect(() => {
    if (yearlyPackage) {
      setSelectedPlanIndex(1)
      return
    }

    if (monthlyPackage) {
      setSelectedPlanIndex(0)
    }
  }, [monthlyPackage, yearlyPackage])

  const selectedPlan = plans[selectedPlanIndex] ?? plans[0]
  const selectedPackage =
    selectedPlan?.package ?? availablePackages[0] ?? null
  const isYearlySelected = selectedPlan?.type === 'yearly'
  const isPurchaseReady = Boolean(selectedPackage)

  // Button text based on the presence of a trial
  const buttonText = isYearlySelected ? 'Try 7 days free' : 'Continue'

  const handleSubscribe = async () => {
    if (isLoading) {
      Alert.alert(
        'Loading Subscription',
        'Subscription options are still loading. Please try again in a moment.',
      )
      return
    }

    if (!selectedPackage) {
      Alert.alert(
        'Subscription Unavailable',
        'We could not load subscription options on this device. If you are testing on the iOS simulator, make sure StoreKit/RevenueCat products are configured for the build you are running.',
      )
      return
    }

    // Track CTA tap immediately (user expressed intent to subscribe)
    trackEvent(AnalyticsEvents.PAYWALL_CTA_TAPPED, {
      feature: 'subscription',
      source_screen: 'paywall',
      plan_type: selectedPlan.type,
      product_id: selectedPackage?.identifier,
      price_string: selectedPackage?.product.priceString,
    })

    try {
      setIsPurchasing(true)

      trackEvent(AnalyticsEvents.SUBSCRIPTION_STARTED, {
        plan_type: selectedPlan.type,
        product_id: selectedPackage.identifier,
        price_string: selectedPackage.product.priceString,
        price: selectedPackage.product.price,
        currency: selectedPackage.product.currencyCode,
        trial_enabled: true,
        trial_duration_days: 7,
        reminder_enabled: isYearlySelected ? isReminderEnabled : false,
        source_screen: 'paywall',
        subscription_action: 'started',
      })

      const updatedCustomerInfo = await purchasePackage(
        selectedPackage.identifier,
      )

      // Verify the Pro entitlement was actually granted
      const hasProEntitlement = Boolean(
        updatedCustomerInfo?.entitlements.active['Pro'],
      )

      if (hasProEntitlement) {
        // Check if this is a trial start (no payment processed yet)
        const activeEntitlement = updatedCustomerInfo?.entitlements.active['Pro']
        const isTrialPeriod = activeEntitlement?.periodType === 'trial'

        if (isTrialPeriod) {
          // Track trial start separately for clear funnel analysis
          trackEvent(AnalyticsEvents.SUBSCRIPTION_TRIAL_STARTED, {
            plan_type: selectedPlan.type,
            product_id: selectedPackage.identifier,
            price_string: selectedPackage.product.priceString,
            price: selectedPackage.product.price,
            currency: selectedPackage.product.currencyCode,
            trial_enabled: true,
            trial_duration_days: 7,
            reminder_enabled: isReminderEnabled,
            source_screen: 'paywall',
          })
        }

        // Funnel: PAYWALL_SHOWN → PAYWALL_PURCHASED. Tagged with the feature
        // that triggered this paywall so we can compute per-feature CVR.
        if (feature) {
          trackPaywallPurchased(feature, 'paywall')
        }

        // Purchase successful and entitlement verified - close the paywall
        trackEvent(AnalyticsEvents.SUBSCRIPTION_COMPLETED, {
          plan_type: selectedPlan.type,
          product_id: selectedPackage.identifier,
          price_string: selectedPackage.product.priceString,
          price: selectedPackage.product.price,
          currency: selectedPackage.product.currencyCode,
          trial_enabled: true,
          trial_duration_days: 7,
          reminder_enabled: isYearlySelected ? isReminderEnabled : false,
          source_screen: 'paywall',
          subscription_action: 'completed',
          entitlement_granted: true,
          is_trial: isTrialPeriod,
        })
        Alert.alert(
          'Success!',
          'Your subscription is now active. Enjoy all premium features!',
          [{ text: 'OK', onPress: onClose }],
        )
      } else {
        // Purchase succeeded but entitlement not granted - this is rare but possible
        Alert.alert(
          'Subscription Pending',
          "Your purchase was successful, but it may take a moment to activate. Please restart the app if you still don't have access.",
          [{ text: 'OK' }],
        )
      }
    } catch (error) {
      // Handle user cancellation
      const purchaseError = error as {
        userCancelled?: boolean
        message?: string
      }
      if (purchaseError?.userCancelled) {
        trackEvent(AnalyticsEvents.SUBSCRIPTION_CANCELLED, {
          plan_type: selectedPlan.type,
          product_id: selectedPackage?.identifier,
          price_string: selectedPackage?.product.priceString,
          source_screen: 'paywall',
          subscription_action: 'cancelled',
        })
        return
      }

      trackEvent(AnalyticsEvents.SUBSCRIPTION_FAILED, {
        plan_type: selectedPlan.type,
        product_id: selectedPackage?.identifier,
        price_string: selectedPackage?.product.priceString,
        source_screen: 'paywall',
        subscription_action: 'failed',
        error_message: purchaseError?.message || 'Unknown error',
      })

      Alert.alert(
        'Purchase Failed',
        purchaseError?.message ||
          'Unable to complete purchase. Please try again.',
        [{ text: 'OK' }],
      )
    } finally {
      setIsPurchasing(false)
    }
  }

  const handleRestore = async () => {
    try {
      setIsRestoring(true)
      trackEvent(AnalyticsEvents.SUBSCRIPTION_RESTORED, {
        source_screen: 'paywall',
        subscription_action: 'restored',
        is_restore: true,
      })
      const restoredCustomerInfo = await restorePurchases()

      // Check if Pro entitlement was restored
      const hasProEntitlement = Boolean(
        restoredCustomerInfo?.entitlements.active['Pro'],
      )

      if (hasProEntitlement) {
        Alert.alert('Success!', 'Your purchases have been restored.', [
          { text: 'OK', onPress: onClose },
        ])
      } else {
        Alert.alert(
          'No Purchases Found',
          'No previous purchases were found for this account.',
          [{ text: 'OK' }],
        )
      }
    } catch {
      Alert.alert(
        'Restore Failed',
        'Unable to restore purchases. Please try again.',
        [{ text: 'OK' }],
      )
    } finally {
      setIsRestoring(false)
    }
  }

  const yearlyPlan = plans[1]
  const monthlyPlan = plans[0]
  const finePrint = isYearlySelected
    ? `7 days free, then ${yearlyPlan.yearlyPrice} per year (${yearlyPlan.perMonthPrice}). Cancel anytime.`
    : `${monthlyPlan.monthlyPrice} per month. Cancel anytime.`

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={() => {
        if (allowClose) {
          onClose()
        }
      }}
    >
      <StatusBar style="dark" />
      <View style={[styles.container, { paddingTop: insets.top }]}>
        <View style={styles.topBar}>
          {allowClose ? (
            <TouchableOpacity
              style={styles.closeButton}
              onPress={onClose}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              accessibilityLabel="Close"
            >
              <Ionicons name="close" size={20} color={PW.ink} />
            </TouchableOpacity>
          ) : (
            <View style={styles.closeButton} />
          )}
          <TouchableOpacity
            onPress={handleRestore}
            disabled={isRestoring || isPurchasing}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          >
            {isRestoring ? (
              <ActivityIndicator size="small" color={PW.secondary} />
            ) : (
              <Text style={styles.restoreText}>Restore</Text>
            )}
          </TouchableOpacity>
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          <Animated.View entering={FadeInDown.duration(400)} style={styles.hero}>
            <RepBotAvatar size={styles.bot.width} />
            <Text style={styles.title}>{title}</Text>
          </Animated.View>

          <Animated.View
            entering={FadeInDown.delay(120).duration(400)}
            style={styles.card}
          >
            <Text style={styles.cardEyebrow}>Gym Bot Pro</Text>
            <Text style={styles.cardHeadline}>Everything, no limits</Text>
            <View style={styles.divider} />
            {BENEFITS.map((b) => (
              <View key={b.label} style={styles.benefitRow}>
                <Ionicons name={b.icon} size={19} color={PW.ink} />
                <Text style={styles.benefitText}>{b.label}</Text>
              </View>
            ))}
          </Animated.View>
        </ScrollView>

        <View style={[styles.bottom, { paddingBottom: Math.max(insets.bottom, 16) }]}>
          <View style={styles.plansRow}>
            {plans.map((plan, index) => {
              const isSelected = selectedPlanIndex === index
              const isYearly = plan.type === 'yearly'
              return (
                <TouchableOpacity
                  key={plan.type}
                  activeOpacity={0.9}
                  onPress={() => setSelectedPlanIndex(index)}
                  style={[styles.planCard, isSelected && styles.planCardSelected]}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: isSelected }}
                >
                  {plan.badge && (
                    <View style={styles.planBadge}>
                      <Text style={styles.planBadgeText}>{plan.badge}</Text>
                    </View>
                  )}
                  <Text style={styles.planLabel}>{plan.label}</Text>
                  <Text style={styles.planPrice} numberOfLines={1} adjustsFontSizeToFit>
                    {isYearly
                      ? displayYearlyPrice
                        ? plan.yearlyPrice
                        : plan.perMonthPrice
                      : plan.monthlyPrice}
                    <Text style={styles.planPeriod}>
                      {isYearly ? (displayYearlyPrice ? ' /yr' : '') : ' /mo'}
                    </Text>
                  </Text>
                  <Text style={styles.planSub} numberOfLines={1}>
                    {isYearly ? (
                      <>
                        {displayYearlyPrice ? `${plan.perMonthPrice}` : 'billed yearly'}
                        {plan.savePercent && plan.savePercent > 0 ? (
                          <Text style={styles.planSave}>{`  Save ${plan.savePercent}%`}</Text>
                        ) : null}
                      </>
                    ) : (
                      'Cancel anytime'
                    )}
                  </Text>
                </TouchableOpacity>
              )
            })}
          </View>

          <TouchableOpacity
            style={[styles.cta, (!isPurchaseReady || isLoading) && styles.ctaDisabled]}
            onPress={handleSubscribe}
            disabled={isPurchasing || isRestoring}
            activeOpacity={0.85}
          >
            {isPurchasing ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.ctaText}>
                {isLoading
                  ? 'Loading...'
                  : isPurchaseReady
                    ? buttonText
                    : 'Subscription unavailable'}
              </Text>
            )}
          </TouchableOpacity>

          <Text style={styles.finePrint}>{finePrint}</Text>
          <View style={styles.legalRow}>
            <Text
              style={styles.legalLink}
              onPress={() => Linking.openURL('https://www.repaifit.app/terms')}
            >
              Terms
            </Text>
            <Text style={styles.legalDot}>·</Text>
            <Text
              style={styles.legalLink}
              onPress={() => Linking.openURL('https://www.repaifit.app/privacy')}
            >
              Privacy
            </Text>
          </View>
        </View>
      </View>
    </Modal>
  )
}

function createStyles(screenHeight: number) {
  const small = screenHeight < 750
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: PW.bg },
    topBar: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: 20,
      paddingTop: 6,
      paddingBottom: 4,
    },
    closeButton: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: PW.chip,
      alignItems: 'center',
      justifyContent: 'center',
    },
    restoreText: { fontSize: 15, fontWeight: '500', color: PW.secondary },
    scroll: { flex: 1 },
    scrollContent: { paddingHorizontal: 20, paddingBottom: 16 },
    hero: { alignItems: 'center', paddingTop: small ? 4 : 12, paddingBottom: small ? 18 : 26 },
    bot: { width: small ? 64 : 84 },
    title: {
      marginTop: small ? 14 : 20,
      fontSize: small ? 27 : 31,
      lineHeight: small ? 32 : 37,
      fontWeight: '500',
      letterSpacing: -0.6,
      color: PW.ink,
      textAlign: 'center',
    },
    card: {
      backgroundColor: PW.card,
      borderRadius: 24,
      paddingHorizontal: 20,
      paddingTop: 20,
      paddingBottom: 8,
      shadowColor: '#1E2630',
      shadowOpacity: 0.06,
      shadowRadius: 18,
      shadowOffset: { width: 0, height: 6 },
    },
    cardEyebrow: { fontSize: 13, fontWeight: '600', color: PW.secondary, letterSpacing: 0.2 },
    cardHeadline: {
      marginTop: 4,
      fontSize: small ? 22 : 24,
      fontWeight: '600',
      letterSpacing: -0.4,
      color: PW.ink,
    },
    divider: { height: StyleSheet.hairlineWidth, backgroundColor: PW.border, marginTop: 16, marginBottom: 6 },
    benefitRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      paddingVertical: small ? 9 : 11,
    },
    benefitText: { flex: 1, fontSize: small ? 15 : 16, color: PW.ink },
    bottom: { paddingHorizontal: 20, paddingTop: 12, backgroundColor: PW.bg },
    plansRow: { flexDirection: 'row', gap: 12, marginBottom: 14 },
    planCard: {
      flex: 1,
      backgroundColor: PW.card,
      borderRadius: 18,
      borderWidth: 1.5,
      borderColor: PW.border,
      paddingHorizontal: 14,
      paddingTop: 16,
      paddingBottom: 14,
    },
    planCardSelected: { borderColor: PW.ink, borderWidth: 2 },
    planBadge: {
      position: 'absolute',
      top: -11,
      right: 12,
      backgroundColor: PW.ink,
      borderRadius: 10,
      paddingHorizontal: 8,
      paddingVertical: 3,
    },
    planBadgeText: { color: '#FFFFFF', fontSize: 11, fontWeight: '600' },
    planLabel: { fontSize: 14, fontWeight: '500', color: PW.secondary },
    planPrice: { marginTop: 4, fontSize: 21, fontWeight: '600', letterSpacing: -0.3, color: PW.ink },
    planPeriod: { fontSize: 14, fontWeight: '500', color: PW.secondary },
    planSub: { marginTop: 4, fontSize: 12.5, color: PW.tertiary },
    planSave: { color: PW.save, fontWeight: '600' },
    cta: {
      height: small ? 50 : 56,
      borderRadius: 999,
      backgroundColor: PW.ink,
      alignItems: 'center',
      justifyContent: 'center',
    },
    ctaDisabled: { opacity: 0.6 },
    ctaText: { color: '#FFFFFF', fontSize: 17, fontWeight: '600' },
    finePrint: {
      marginTop: 12,
      fontSize: 12,
      lineHeight: 16,
      color: PW.secondary,
      textAlign: 'center',
    },
    legalRow: { flexDirection: 'row', justifyContent: 'center', gap: 8, marginTop: 6 },
    legalLink: { fontSize: 12, color: PW.secondary, textDecorationLine: 'underline' },
    legalDot: { fontSize: 12, color: PW.tertiary },
  })
}
