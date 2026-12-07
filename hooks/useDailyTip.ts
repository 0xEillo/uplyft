import { fetchTip, requestTip, type DailyTip } from '@/lib/api/gym-bot-today'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useCallback, useEffect, useState } from 'react'

const cacheKey = (userId: string) => `@gym_bot_tip:${userId}`

/**
 * Today's Gym Bot tip. Usually already written by the morning job; if not,
 * asks Gym Bot to write it now. `failed` means neither worked (offline,
 * server error), so the screen can fall back to a local tip.
 */
export function useDailyTip(userId: string | null | undefined, localDate: string) {
  const [tip, setTip] = useState<DailyTip | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [failed, setFailed] = useState(false)

  // Last seen tip, if it's still today's.
  useEffect(() => {
    setTip(null)
    setFailed(false)
    setIsLoading(true)
    if (!userId) return
    let cancelled = false
    AsyncStorage.getItem(cacheKey(userId))
      .then((raw) => {
        if (cancelled || !raw) return
        const cached = JSON.parse(raw) as DailyTip
        if (cached.tip_date === localDate) {
          setTip(cached)
          setIsLoading(false)
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [userId, localDate])

  const refresh = useCallback(async () => {
    if (!userId) return
    try {
      const next = (await fetchTip(userId, localDate)) ?? (await requestTip(localDate))
      if (next) {
        setTip(next)
        setFailed(false)
        AsyncStorage.setItem(cacheKey(userId), JSON.stringify(next)).catch(() => {})
      } else {
        setFailed(true)
      }
    } catch (error) {
      console.warn('[daily-tip] Failed to load', error)
      setFailed(true)
    } finally {
      setIsLoading(false)
    }
  }, [userId, localDate])

  return { tip, isLoading, failed, refresh }
}
