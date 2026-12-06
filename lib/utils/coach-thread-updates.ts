/**
 * Tells screens that a workout's Gym Bot thread changed (a new coach
 * comment landed, the user replied, or the thread was removed) so feed cards
 * and the comments screen can refetch it.
 */

type Listener = (workoutId: string) => void

const listeners = new Set<Listener>()

export function publishCoachThreadUpdate(workoutId: string): void {
  if (!workoutId) return
  listeners.forEach((listener) => listener(workoutId))
}

export function subscribeCoachThreadUpdates(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
