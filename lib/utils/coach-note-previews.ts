import { fetchCoachNotes } from '@/lib/api/workout-coach'
import { subscribeCoachThreadUpdates } from '@/lib/utils/coach-thread-updates'
import type { WorkoutCoachMessage } from '@/types/database.types'

/**
 * Batches and caches Gym Bot's comment previews for feed
 * cards: every card that asks in the same tick shares one query, and results
 * are cached briefly so list recycling doesn't refetch them. A coach thread
 * update drops that workout's entry so the next read is fresh.
 */

export type CoachNote = { comment: WorkoutCoachMessage; replyCount: number }

const CACHE_TTL_MS = 60_000

const cache = new Map<string, { note: CoachNote | null; fetchedAt: number }>()
const pending = new Map<string, ((note: CoachNote | null) => void)[]>()
let flushScheduled = false

subscribeCoachThreadUpdates((workoutId) => {
  cache.delete(workoutId)
})

async function flush() {
  flushScheduled = false
  const batch = new Map(pending)
  pending.clear()
  const ids = [...batch.keys()]
  let notes: Record<string, CoachNote> = {}
  try {
    notes = await fetchCoachNotes(ids)
  } catch (error) {
    console.warn('[coach-notes] Failed to load previews', error)
  }
  const fetchedAt = Date.now()
  batch.forEach((resolvers, workoutId) => {
    const note = notes[workoutId] ?? null
    cache.set(workoutId, { note, fetchedAt })
    resolvers.forEach((resolve) => resolve(note))
  })
}

/** Cached note, or undefined when it must be fetched. */
export function peekCoachNote(workoutId: string): CoachNote | null | undefined {
  const entry = cache.get(workoutId)
  if (!entry || Date.now() - entry.fetchedAt > CACHE_TTL_MS) return undefined
  return entry.note
}

export function loadCoachNote(workoutId: string): Promise<CoachNote | null> {
  const cached = peekCoachNote(workoutId)
  if (cached !== undefined) return Promise.resolve(cached)

  return new Promise((resolve) => {
    const resolvers = pending.get(workoutId) ?? []
    resolvers.push(resolve)
    pending.set(workoutId, resolvers)
    if (!flushScheduled) {
      flushScheduled = true
      setTimeout(() => void flush(), 0)
    }
  })
}
