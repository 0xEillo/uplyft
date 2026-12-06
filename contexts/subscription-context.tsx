import { FacebookEvents } from '@/lib/facebook-sdk'
import {
    cancelTrialNotification,
    checkAndRescheduleTrialNotification,
} from '@/lib/services/notification-service'
import AsyncStorage from '@react-native-async-storage/async-storage'
import Constants from 'expo-constants'
import * as Device from 'expo-device'
import React, {
    createContext,
    ReactNode,
    useContext,
    useEffect,
    useRef,
    useState,
} from 'react'
import { Platform } from 'react-native'
import type { CustomerInfoUpdateListener } from 'react-native-purchases'
import Purchases, {
    CustomerInfo,
    LOG_LEVEL,
    PACKAGE_TYPE,
    PurchasesOffering,
} from 'react-native-purchases'
import { useAuth } from './auth-context'

type SubscriptionContextValue = {
  customerInfo: CustomerInfo | null
  offerings: PurchasesOffering | null
  isProMember: boolean
  isLoading: boolean
  restorePurchases: () => Promise<CustomerInfo>
  purchasePackage: (packageId: string) => Promise<CustomerInfo>
}

const SubscriptionContext = createContext<SubscriptionContextValue | undefined>(
  undefined,
)

const LOCAL_SIMULATOR_MONTHLY_PACKAGE_ID = '$rc_monthly'
const LOCAL_SIMULATOR_YEARLY_PACKAGE_ID = '$rc_annual'
const LOCAL_SIMULATOR_PERIOD_TYPE = 'TRIAL'

const buildLocalSimulatorOffering = (): PurchasesOffering => {
  const presentedOfferingContext = {
    offeringIdentifier: 'local-simulator',
    placementIdentifier: null,
    targetingContext: null,
  }

  const monthlyPackage = {
    identifier: LOCAL_SIMULATOR_MONTHLY_PACKAGE_ID,
    packageType: PACKAGE_TYPE.MONTHLY,
    product: {
      identifier: 'repai_pro_monthly_local',
      description: 'Local simulator monthly subscription',
      title: 'Gym Bot Pro Monthly',
      price: 5.99,
      priceString: '$5.99',
      pricePerWeek: null,
      pricePerMonth: 5.99,
      pricePerYear: 71.88,
      pricePerWeekString: null,
      pricePerMonthString: '$5.99',
      pricePerYearString: '$71.88',
      currencyCode: 'USD',
      introPrice: null,
      discounts: null,
      productCategory: 'SUBSCRIPTION',
      productType: 'AUTO_RENEWABLE_SUBSCRIPTION',
      subscriptionPeriod: 'P1M',
      defaultOption: null,
      subscriptionOptions: null,
      presentedOfferingIdentifier: 'local-simulator',
      presentedOfferingContext,
    },
    offeringIdentifier: 'local-simulator',
    presentedOfferingContext,
  }

  const yearlyPackage = {
    identifier: LOCAL_SIMULATOR_YEARLY_PACKAGE_ID,
    packageType: PACKAGE_TYPE.ANNUAL,
    product: {
      identifier: 'repai_pro_yearly_local',
      description: 'Local simulator yearly subscription',
      title: 'Gym Bot Pro Yearly',
      price: 24.99,
      priceString: '$24.99',
      pricePerWeek: null,
      pricePerMonth: 2.08,
      pricePerYear: 24.99,
      pricePerWeekString: null,
      pricePerMonthString: '$2.08',
      pricePerYearString: '$24.99',
      currencyCode: 'USD',
      introPrice: null,
      discounts: null,
      productCategory: 'SUBSCRIPTION',
      productType: 'AUTO_RENEWABLE_SUBSCRIPTION',
      subscriptionPeriod: 'P1Y',
      defaultOption: null,
      subscriptionOptions: null,
      presentedOfferingIdentifier: 'local-simulator',
      presentedOfferingContext,
    },
    offeringIdentifier: 'local-simulator',
    presentedOfferingContext,
  }

  return {
    identifier: 'local-simulator',
    serverDescription: 'Local simulator purchases',
    metadata: {
      displayYearlyPrice: true,
      localSimulatorPurchases: true,
    },
    availablePackages: [monthlyPackage, yearlyPackage],
    lifetime: null,
    annual: yearlyPackage,
    sixMonth: null,
    threeMonth: null,
    twoMonth: null,
    monthly: monthlyPackage,
    weekly: null,
  } as PurchasesOffering
}

const buildLocalSimulatorCustomerInfo = (
  appUserId: string,
  productIdentifier?: string,
): CustomerInfo => {
  const now = new Date()
  const purchaseDate = now.toISOString()
  const expirationDate = new Date(now)
  expirationDate.setDate(expirationDate.getDate() + 7)
  const expirationDateIso = expirationDate.toISOString()

  const proEntitlement = productIdentifier
    ? {
        identifier: 'Pro',
        isActive: true,
        willRenew: true,
        periodType: LOCAL_SIMULATOR_PERIOD_TYPE,
        latestPurchaseDate: purchaseDate,
        latestPurchaseDateMillis: now.getTime(),
        originalPurchaseDate: purchaseDate,
        originalPurchaseDateMillis: now.getTime(),
        expirationDate: expirationDateIso,
        expirationDateMillis: expirationDate.getTime(),
        store: 'TEST_STORE',
        productIdentifier,
        productPlanIdentifier: null,
        isSandbox: true,
        unsubscribeDetectedAt: null,
        unsubscribeDetectedAtMillis: null,
        billingIssueDetectedAt: null,
        billingIssueDetectedAtMillis: null,
        ownershipType: 'PURCHASED',
        verification: 'NOT_REQUESTED',
      }
    : null

  const subscriptionsByProductIdentifier = productIdentifier
    ? {
        [productIdentifier]: {
          productIdentifier,
          purchaseDate,
          originalPurchaseDate: purchaseDate,
          expiresDate: expirationDateIso,
          store: 'TEST_STORE',
          isSandbox: true,
          unsubscribeDetectedAt: null,
          billingIssuesDetectedAt: null,
          gracePeriodExpiresDate: null,
          ownershipType: 'PURCHASED',
          periodType: LOCAL_SIMULATOR_PERIOD_TYPE,
          refundedAt: null,
          storeTransactionId: `local-simulator-${productIdentifier}`,
          isActive: true,
          willRenew: true,
        },
      }
    : {}

  return {
    entitlements: {
      all: proEntitlement ? { Pro: proEntitlement } : {},
      active: proEntitlement ? { Pro: proEntitlement } : {},
      verification: 'NOT_REQUESTED',
    },
    activeSubscriptions: productIdentifier ? [productIdentifier] : [],
    allPurchasedProductIdentifiers: productIdentifier ? [productIdentifier] : [],
    latestExpirationDate: productIdentifier ? expirationDateIso : null,
    firstSeen: purchaseDate,
    originalAppUserId: appUserId,
    requestDate: purchaseDate,
    allExpirationDates: productIdentifier
      ? { [productIdentifier]: expirationDateIso }
      : {},
    allPurchaseDates: productIdentifier ? { [productIdentifier]: purchaseDate } : {},
    originalApplicationVersion: null,
    originalPurchaseDate: productIdentifier ? purchaseDate : null,
    managementURL: null,
    nonSubscriptionTransactions: [],
    subscriptionsByProductIdentifier,
  } as CustomerInfo
}

export function SubscriptionProvider({ children }: { children: ReactNode }) {
  const { user, isAuthTransitioning } = useAuth()
  const [customerInfo, setCustomerInfo] = useState<CustomerInfo | null>(null)
  const [offerings, setOfferings] = useState<PurchasesOffering | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [hasConfigured, setHasConfigured] = useState(false)
  const customerInfoListenerRef = useRef<CustomerInfoUpdateListener | null>(
    null,
  )
  const localSimulatorPurchasesConfig =
    Constants.expoConfig?.extra?.revenueCatUseLocalSimulatorPurchases
  const localSimulatorPurchasesEnabled =
    Platform.OS === 'ios' &&
    !Device.isDevice &&
    localSimulatorPurchasesConfig !== false

  // Configure RevenueCat SDK once on mount
  useEffect(() => {
    let isActive = true

    const configureRevenueCat = async () => {
      try {
        console.warn(
          `[RevenueCat] purchase mode check: platform=${Platform.OS}, isDevice=${String(Device.isDevice)}, localConfig=${String(localSimulatorPurchasesConfig)}, localEnabled=${String(localSimulatorPurchasesEnabled)}`,
        )

        if (localSimulatorPurchasesEnabled) {
          console.warn(
            `[RevenueCat] Using local iOS purchase mode. No Apple account is required. isDevice=${String(Device.isDevice)}`,
          )
          setOfferings(buildLocalSimulatorOffering())
          setCustomerInfo(
            buildLocalSimulatorCustomerInfo(user?.id ?? 'local-simulator-user'),
          )
          setHasConfigured(true)
          return
        }

        // Check if running in Expo Go (not supported)
        const isExpoGo = Constants.appOwnership === 'expo'
        if (isExpoGo) {
          console.warn(
            '[RevenueCat] Running in Expo Go - RevenueCat requires a development build. Skipping initialization.',
          )
          setIsLoading(false)
          return
        }

        // Set log level for debugging (set to ERROR in production)
        Purchases.setLogLevel(LOG_LEVEL.ERROR)

        // Get API keys from config
        const testStoreKey = Constants.expoConfig?.extra
          ?.revenueCatTestStoreKey as string | undefined
        const appleApiKey = Constants.expoConfig?.extra
          ?.revenueCatAppleApiKey as string | undefined
        const googleApiKey = Constants.expoConfig?.extra
          ?.revenueCatGoogleApiKey as string | undefined

        const wantsTestStore =
          Constants.expoConfig?.extra?.revenueCatUseTestStore === true
        const shouldUseTestStore = __DEV__ && wantsTestStore

        if (wantsTestStore && !__DEV__) {
          console.warn(
            '[RevenueCat] Ignoring Test Store configuration outside a development build.',
          )
        }

        // Prioritize Test Store key for testing
        let apiKeyToUse: string | undefined
        if (shouldUseTestStore && testStoreKey) {
          apiKeyToUse = testStoreKey
        } else if (Platform.OS === 'ios' && appleApiKey) {
          apiKeyToUse = appleApiKey
        } else if (Platform.OS === 'android' && googleApiKey) {
          apiKeyToUse = googleApiKey
        }

        // Validate API key exists
        if (!apiKeyToUse) {
          console.warn('[RevenueCat] No API key configured')
          setIsLoading(false)
          return
        }

        // Configure SDK once (do NOT reconfigure on user changes)
        await Purchases.configure({ apiKey: apiKeyToUse })
        if (!isActive) {
          return
        }

        setHasConfigured(true)
        if (!isActive) {
          return
        }

        const listener: CustomerInfoUpdateListener = (info) => {
          setCustomerInfo(info)
        }
        Purchases.addCustomerInfoUpdateListener(listener)
        customerInfoListenerRef.current = listener

        const currentCustomerInfo = await Purchases.getCustomerInfo()
        const currentOfferings = await Purchases.getOfferings()

        if (!isActive) {
          if (customerInfoListenerRef.current) {
            Purchases.removeCustomerInfoUpdateListener(
              customerInfoListenerRef.current,
            )
            customerInfoListenerRef.current = null
          }
          return
        }

        setCustomerInfo(currentCustomerInfo)
        setOfferings(currentOfferings.current)
      } catch (error) {
        console.error('[RevenueCat] Configuration error:', error)
      } finally {
        if (isActive) {
          setIsLoading(false)
        }
      }
    }

    configureRevenueCat()

    return () => {
      isActive = false
      if (localSimulatorPurchasesEnabled) {
        return
      }
      if (customerInfoListenerRef.current) {
        Purchases.removeCustomerInfoUpdateListener(
          customerInfoListenerRef.current,
        )
        customerInfoListenerRef.current = null
      }
    }
  }, [
    localSimulatorPurchasesConfig,
    localSimulatorPurchasesEnabled,
    user?.id,
  ]) // Only re-run if local simulator mode context changes

  // Handle user login separately
  useEffect(() => {
    if (localSimulatorPurchasesEnabled || isLoading || !hasConfigured) {
      return
    }

    const syncRevenueCatUser = async () => {
      try {
        const currentAppUserId = await Purchases.getAppUserID()

        if (user?.id) {
          if (currentAppUserId === user.id) {
            return
          }
          const { customerInfo: info } = await Purchases.logIn(user.id)
          setCustomerInfo(info)
        } else {
          // Avoid detaching the purchaser during auth handoff.
          // Sign-in flows can briefly clear the auth user before the next
          // identified session lands, and logging out RevenueCat in that window
          // drops the just-purchased entitlement.
          if (isAuthTransitioning) {
            return
          }
          if (currentAppUserId.startsWith('$RCAnonymousID')) {
            return
          }
          const info = await Purchases.logOut()
          setCustomerInfo(info)
        }
      } catch (error) {
        console.error('[RevenueCat] User sync error:', error)
      }
    }

    syncRevenueCatUser()
  }, [
    user?.id,
    isAuthTransitioning,
    isLoading,
    hasConfigured,
    localSimulatorPurchasesEnabled,
  ]) // Run when user ID changes or initialization completes

  // Check if user has Pro entitlement (case-sensitive: must match RevenueCat dashboard)
  const proEntitlement = customerInfo?.entitlements.active['Pro']
  const isTrialing = proEntitlement?.periodType?.toLowerCase() === 'trial'
  const hasPaidEntitlement = Boolean(proEntitlement && !isTrialing)
  const isProMember = Boolean(proEntitlement)

  // Handle trial notification based on subscription status
  useEffect(() => {
    if (localSimulatorPurchasesEnabled) return
    if (!user?.id || isLoading) return

    const handleNotifications = async () => {
      try {
        if (hasPaidEntitlement) {
          // User converted to a paid subscription - clear any trial reminders
          await cancelTrialNotification(user.id)
          return
        }

        // Trial or free user - ensure the reminder is scheduled if applicable
        await checkAndRescheduleTrialNotification(
          user.id,
          hasPaidEntitlement,
          proEntitlement?.latestPurchaseDate ||
            proEntitlement?.originalPurchaseDate ||
            undefined,
        )
      } catch (error) {
        console.error('[Subscription] Notification handling error:', error)
      }
    }

    handleNotifications()
  }, [
    user?.id,
    isLoading,
    hasPaidEntitlement,
    proEntitlement,
    localSimulatorPurchasesEnabled,
  ])

  // In-app reminder 2 days before trial ends (respects user preference from paywall)
  useEffect(() => {
    const maybeCreateTrialReminderNotification = async () => {
      try {
        if (localSimulatorPurchasesEnabled) return
        if (!user?.id || isLoading) return
        if (!proEntitlement) return
        if (hasPaidEntitlement) return

        // Only relevant during trial period
        const isTrial = proEntitlement?.periodType?.toLowerCase() === 'trial'
        if (!isTrial) return

        // Check if user opted-in to reminders
        const reminderEnabled = await AsyncStorage.getItem('@trial_reminder_enabled')
        if (reminderEnabled !== '1') return

        // Determine expiration date
        let expiration: Date | null = null
        if (proEntitlement?.expirationDate) {
          expiration = new Date(proEntitlement.expirationDate)
        }

        // Fallback: if no expiration provided, derive from latest purchase/original purchase + 7 days
        if (!expiration) {
          const anchorStr =
            proEntitlement?.latestPurchaseDate ||
            proEntitlement?.originalPurchaseDate ||
            null
          if (!anchorStr) return
          const anchor = new Date(anchorStr)
          const exp = new Date(anchor)
          exp.setDate(exp.getDate() + 7)
          expiration = exp
        }

        if (!expiration) return

        const now = new Date()
        const twoDaysBefore = new Date(expiration)
        twoDaysBefore.setDate(twoDaysBefore.getDate() - 2)

        // Only create notification if we're within 2 days of expiration
        if (!(now >= twoDaysBefore && now < expiration)) return

        // Dynamically import database to avoid circular dependencies
        const { database } = await import('@/lib/database')

        // Create the in-app notification (function handles deduplication)
        await database.notifications.createTrialReminder(user.id)
      } catch (err) {
        // Non-fatal
        console.warn('[Subscription] Trial reminder notification error:', err)
      }
    }

    maybeCreateTrialReminderNotification()
  }, [
    user?.id,
    isLoading,
    hasPaidEntitlement,
    proEntitlement,
    localSimulatorPurchasesEnabled,
  ])

  // Restore purchases
  const restorePurchases = async (): Promise<CustomerInfo> => {
    if (localSimulatorPurchasesEnabled) {
      const info =
        customerInfo ??
        buildLocalSimulatorCustomerInfo(user?.id ?? 'local-simulator-user')
      setCustomerInfo(info)
      return info
    }

    try {
      const info = await Purchases.restorePurchases()
      setCustomerInfo(info)
      return info
    } catch (error) {
      console.error('[RevenueCat] Restore error:', error)
      throw error
    }
  }

  // Purchase a package
  const purchasePackage = async (packageId: string): Promise<CustomerInfo> => {
    if (localSimulatorPurchasesEnabled) {
      const selectedPackage = offerings?.availablePackages.find(
        (pkg) => pkg.identifier === packageId,
      )

      if (!selectedPackage) {
        throw new Error(`Package ${packageId} not found`)
      }

      const info = buildLocalSimulatorCustomerInfo(
        user?.id ?? 'local-simulator-user',
        selectedPackage.product.identifier,
      )
      setCustomerInfo(info)
      return info
    }

    try {
      if (!offerings) {
        throw new Error('No offerings available')
      }

      // Find the package
      const packages = offerings.availablePackages
      const selectedPackage = packages.find(
        (pkg) => pkg.identifier === packageId,
      )

      if (!selectedPackage) {
        throw new Error(`Package ${packageId} not found`)
      }

      // Log initiated checkout to Facebook
      const price = selectedPackage.product.price
      FacebookEvents.logInitiatedCheckout(price, 'USD', selectedPackage.packageType)

      // Make the purchase
      const { customerInfo: info } = await Purchases.purchasePackage(
        selectedPackage,
      )
      setCustomerInfo(info)

      // Log successful conversion to Facebook for ad attribution
      const newEntitlement = info.entitlements.active['Pro']
      if (newEntitlement) {
        // Treat all successful subscriptions as StartTrial conversions for ad optimization.
        FacebookEvents.logStartTrial(selectedPackage.packageType, 'USD', 0)

        // Keep a paid purchase signal for non-trial subscriptions.
        if (newEntitlement.periodType !== 'trial') {
          FacebookEvents.logSubscribe(price, 'USD', selectedPackage.packageType)
        }
      }

      return info
    } catch (error) {
      console.error('[RevenueCat] Purchase error:', error)
      throw error
    }
  }

  const value: SubscriptionContextValue = {
    customerInfo,
    offerings,
    isProMember,
    isLoading,
    restorePurchases,
    purchasePackage,
  }

  return (
    <SubscriptionContext.Provider value={value}>
      {children}
    </SubscriptionContext.Provider>
  )
}

export function useSubscription() {
  const context = useContext(SubscriptionContext)
  if (!context) {
    throw new Error('useSubscription must be used within SubscriptionProvider')
  }
  return context
}
