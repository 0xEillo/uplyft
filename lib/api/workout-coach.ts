import { supabase } from '@/lib/supabase'
import { callSupabaseFunction } from '@/lib/supabase-functions-client'
import { publishCoachThreadUpdate } from '@/lib/utils/coach-thread-updates'
import type { WorkoutCoachMessage } from '@/types/database.types'

/**
 * Gym Bot's (the AI coach's) comments on the user's workouts. The coach reviews a workout
 * once it has saved (server side, from a DB trigger) and only comments when
 * there is something worth saying; the owner can reply in the thread.
 * The comments are public; only the workout owner can reply to the coach.
 */

const MESSAGE_COLUMNS = 'id, workout_id, user_id, role, content, created_at'

export class CoachReplyError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message)
    this.name = 'CoachReplyError'
  }
}

/** Every message in a workout's coach thread, oldest first. */
export async function fetchCoachThread(
  workoutId: string,
): Promise<WorkoutCoachMessage[]> {
  const { data, error } = await supabase
    .from('workout_coach_messages')
    .select(MESSAGE_COLUMNS)
    .eq('workout_id', workoutId)
    .order('created_at', { ascending: true })
  if (error) throw error
  return (data ?? []) as WorkoutCoachMessage[]
}

/**
 * The coach's opening comment (and reply count) for each workout that has
 * one, for previews under feed cards.
 */
export async function fetchCoachNotes(
  workoutIds: string[],
): Promise<Record<string, { comment: WorkoutCoachMessage; replyCount: number }>> {
  if (workoutIds.length === 0) return {}
  const { data, error } = await supabase
    .from('workout_coach_messages')
    .select(MESSAGE_COLUMNS)
    .in('workout_id', workoutIds)
    .order('created_at', { ascending: true })
  if (error) throw error

  const notes: Record<string, { comment: WorkoutCoachMessage; replyCount: number }> = {}
  for (const message of (data ?? []) as WorkoutCoachMessage[]) {
    const note = notes[message.workout_id]
    if (!note) {
      if (message.role === 'coach') {
        notes[message.workout_id] = { comment: message, replyCount: 0 }
      }
    } else {
      note.replyCount += 1
    }
  }
  return notes
}

/** Sends the user's reply and returns it with the coach's answer. */
export async function replyToCoach(options: {
  workoutId: string
  content: string
  weightUnit?: 'kg' | 'lb'
}): Promise<{ userMessage: WorkoutCoachMessage; coachMessage: WorkoutCoachMessage }> {
  const {
    data: { session },
  } = await supabase.auth.getSession()
  const response = await callSupabaseFunction(
    'workout-coach',
    'POST',
    {
      action: 'reply',
      workoutId: options.workoutId,
      content: options.content,
      weightUnit: options.weightUnit,
      today: localDate(),
    },
    undefined,
    session?.access_token,
  )
  const payload = await response.json().catch(() => ({}))
  if (!response.ok || !payload?.coachMessage) {
    throw new CoachReplyError(
      typeof payload?.error === 'string'
        ? payload.error
        : "Gym Bot couldn't reply just now. Try again in a moment.",
      typeof payload?.code === 'string' ? payload.code : undefined,
    )
  }
  publishCoachThreadUpdate(options.workoutId)
  return payload
}

/** Removes the whole coach thread from a workout. */
export async function deleteCoachThread(workoutId: string): Promise<void> {
  const { error } = await supabase
    .from('workout_coach_messages')
    .delete()
    .eq('workout_id', workoutId)
  if (error) throw error
  publishCoachThreadUpdate(workoutId)
}

/**
 * After the user logs a workout the coach reviews it in the background. Poll
 * its decision for a minute so the feed can show the comment as soon as it
 * lands, without waiting for a refresh.
 */
export function watchForCoachComment(workoutId: string): () => void {
  let cancelled = false
  let attempts = 0
  let timer: ReturnType<typeof setTimeout> | null = null

  const check = async () => {
    if (cancelled) return
    attempts += 1
    try {
      const { data } = await supabase
        .from('workout_coach_reviews')
        .select('status')
        .eq('workout_id', workoutId)
        .maybeSingle()
      const status = (data as { status?: string } | null)?.status
      if (status === 'commented') {
        publishCoachThreadUpdate(workoutId)
        return
      }
      if (status === 'skipped' || status === 'failed') return
    } catch {
      // Keep trying until the attempts run out.
    }
    if (attempts < 15) timer = setTimeout(check, 4000)
  }

  timer = setTimeout(check, 5000)
  return () => {
    cancelled = true
    if (timer) clearTimeout(timer)
  }
}

function localDate() {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}
