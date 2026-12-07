// deno-lint-ignore-file no-explicit-any
/**
 * Gym Bot (the AI coach) comments on workouts.
 *
 *   review  Called by a DB trigger (service role) once a workout has finished
 *           saving, or by the owner. Decides whether the workout is worth a
 *           comment and, if so, posts one and notifies the user. Each workout
 *           is only ever reviewed once (workout_coach_reviews).
 *   reply   Called by the owner from the comment thread. Saves their reply and
 *           answers it with the full chat agent (snapshot + data tools).
 *   plan    Plans the "next session" objective on the home screen (see
 *           objective.ts). Also runs after every review, i.e. every saved
 *           workout; the app calls it when it has no current objective.
 *   plan_workout  Plans the recommended next workout on the Today tab (see
 *           next-workout.ts). Also runs after every review.
 *   tip     Today's Gym Bot tip for the caller (see tip.ts), created if missing.
 *   tips_batch  pg_cron, hourly (service role): morning tips for every user
 *           whose local time is early morning.
 */
import { z } from 'npm:zod@3.25.76'
import { generateText, type ModelMessage } from 'npm:ai@7.0.162'

import {
  errorResponse,
  handleCors,
  jsonResponse,
} from '../_shared/cors.ts'
import { getChatModel } from '../_shared/openrouter.ts'
import {
  checkChatRateLimit,
  FREE_CHAT_DAY_LIMIT,
  freeLimitMessage,
  rateLimitMessage,
} from '../_shared/rate-limit.ts'
import { isProSubscriber } from '../_shared/subscription.ts'
import {
  createServiceClient,
  createUserClient,
  type SupabaseClient,
} from '../_shared/supabase.ts'
import { createChatCallOptions } from '../chat/agent.ts'
import { buildUserSnapshot, type WeightUnit } from '../chat/prompt.ts'
import { createChatTools } from '../chat/tools/index.ts'
import { buildUserContextSummary } from '../chat/user-context.ts'
import {
  cleanReply,
  parseDecision,
  REVIEW_SYSTEM_PROMPT,
  THREAD_INSTRUCTIONS,
} from './prompt.ts'
import { planNextObjective } from './objective.ts'
import { planNextWorkout } from './next-workout.ts'
import { getOrCreateTip, runTipsBatch } from './tip.ts'

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined

/** Workouts older than this (by logged date) are never reviewed. */
const MAX_REVIEW_AGE_MS = 3 * 24 * 60 * 60 * 1000
/** Replies the user can send in one thread. */
const MAX_USER_REPLIES = 30
const COMMENT_MAX_CHARS = 400

const requestSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('review'),
    workoutId: z.string().uuid(),
    weightUnit: z.enum(['kg', 'lb']).optional(),
  }),
  z.object({
    action: z.literal('reply'),
    workoutId: z.string().uuid(),
    content: z.string().trim().min(1).max(500),
    weightUnit: z.enum(['kg', 'lb']).optional(),
    today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  }),
  z.object({
    action: z.literal('plan'),
    weightUnit: z.enum(['kg', 'lb']).optional(),
  }),
  z.object({
    action: z.literal('plan_workout'),
    weightUnit: z.enum(['kg', 'lb']).optional(),
  }),
  z.object({
    action: z.literal('tip'),
    /** The user's local date. */
    today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    /** IANA zone, e.g. Europe/London. */
    timezone: z.string().min(1).max(64).optional(),
  }),
  z.object({
    action: z.literal('tips_batch'),
  }),
])

type Caller =
  | { kind: 'service' }
  | { kind: 'user'; userId: string; accessToken: string }

type SessionInfo = {
  id: string
  user_id: string
  date: string | null
  created_at: string | null
  is_processing: boolean | null
  raw_text: string | null
}

type CoachMessage = {
  id: string
  workout_id: string
  role: 'coach' | 'user'
  content: string
  created_at: string
}

const MESSAGE_COLUMNS = 'id, workout_id, user_id, role, content, created_at'

Deno.serve(async (req) => {
  const correlationId = crypto.randomUUID()
  const log = (message: string, data?: unknown) =>
    console.log(`[workout-coach][${correlationId}] ${message}`, data ?? '')

  const cors = handleCors(req)
  if (cors) return cors
  if (req.method !== 'POST') return errorResponse(405, 'Method not allowed')

  try {
    const payload = requestSchema.parse(await req.json())
    const caller = await resolveCaller(req)
    if (!caller) return errorResponse(401, 'Unauthorized')

    const service = createServiceClient()

    if (payload.action === 'tips_batch') {
      if (caller.kind !== 'service') return errorResponse(403, 'Scheduler only')
      const batch = runTipsBatch({ service, log })
      if (typeof EdgeRuntime !== 'undefined') {
        EdgeRuntime.waitUntil(batch.catch((error) => log('Tips batch failed', String(error))))
        return jsonResponse({ accepted: true }, { status: 202 })
      }
      return jsonResponse(await batch)
    }

    if (payload.action === 'tip') {
      if (caller.kind !== 'user') return errorResponse(403, 'Tips need a user')
      const tip = await getOrCreateTip({
        service,
        userId: caller.userId,
        localDate: payload.today,
        timezone: payload.timezone,
        log,
      })
      return jsonResponse({ tip })
    }

    if (payload.action === 'plan_workout') {
      if (caller.kind !== 'user') return errorResponse(403, 'Planning needs a user')
      return jsonResponse(
        await planNextWorkout({
          service,
          userId: caller.userId,
          weightUnit: payload.weightUnit,
          log,
        }),
      )
    }

    if (payload.action === 'plan') {
      if (caller.kind !== 'user') return errorResponse(403, 'Planning needs a user')
      return jsonResponse(
        await planNextObjective({
          service,
          userId: caller.userId,
          weightUnit: payload.weightUnit,
          log,
        }),
      )
    }

    const session = await loadSession(service, payload.workoutId)
    if (!session || (caller.kind === 'user' && session.user_id !== caller.userId)) {
      return errorResponse(404, 'Workout not found')
    }

    if (payload.action === 'review') {
      const work = reviewWorkout({
        service,
        session,
        weightUnit: payload.weightUnit,
        log,
      })
      // A new workout also moves the next-session objective on.
      const plan = planNextObjective({
        service,
        userId: session.user_id,
        weightUnit: payload.weightUnit,
        log,
      }).catch((error) => log('Objective planning failed', String(error)))
        // The recommended workout reuses the objective, so plan it after.
        .then(() =>
          planNextWorkout({
            service,
            userId: session.user_id,
            weightUnit: payload.weightUnit,
            log,
            onlyIfPlannedBefore: true,
          }),
        )
        .catch((error) => log('Next workout planning failed', String(error)))
      // The DB trigger only needs an acknowledgement; keep working after it.
      if (caller.kind === 'service' && typeof EdgeRuntime !== 'undefined') {
        EdgeRuntime.waitUntil(work.catch((error) => log('Review failed', String(error))))
        EdgeRuntime.waitUntil(plan)
        return jsonResponse({ accepted: true }, { status: 202 })
      }
      await plan
      return jsonResponse(await work)
    }

    if (caller.kind !== 'user') return errorResponse(403, 'Replies need a user')
    return await replyInThread({
      service,
      session,
      caller,
      content: payload.content,
      weightUnit: payload.weightUnit,
      today: payload.today,
      log,
    })
  } catch (error) {
    console.error(`[workout-coach][${correlationId}] Request failed`, error)
    if (error instanceof z.ZodError) {
      return jsonResponse(
        { error: 'Invalid request', code: 'ZOD_INVALID', details: error.errors },
        { status: 400 },
      )
    }
    return jsonResponse(
      { error: 'Coach request failed', code: 'UNKNOWN', correlationId },
      { status: 500 },
    )
  }
})

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

/**
 * The gateway has already verified the JWT signature (verify_jwt). A token
 * whose role claim is service_role came from our own trigger; anything else
 * must resolve to a signed-in user.
 */
async function resolveCaller(req: Request): Promise<Caller | null> {
  const bearer = req.headers.get('Authorization')
  const token = bearer?.startsWith('Bearer ') ? bearer.slice(7).trim() : ''
  if (!token) return null

  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (token === serviceKey || jwtRole(token) === 'service_role') {
    return { kind: 'service' }
  }

  const { data, error } = await createUserClient(token).auth.getUser()
  if (error || !data?.user?.id) return null
  return { kind: 'user', userId: data.user.id, accessToken: token }
}

function jwtRole(token: string): string | null {
  try {
    const payload = token.split('.')[1]
    if (!payload) return null
    const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/'))
    return (JSON.parse(json) as { role?: string }).role ?? null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Review: decide whether to comment
// ---------------------------------------------------------------------------

async function reviewWorkout(options: {
  service: SupabaseClient
  session: SessionInfo
  weightUnit?: WeightUnit
  log: (message: string, data?: unknown) => void
}) {
  const { service, session, log } = options
  const userId = session.user_id

  if (session.is_processing) return { status: 'processing' as const }
  const loggedAt = Date.parse(session.date ?? session.created_at ?? '')
  if (Number.isFinite(loggedAt) && Date.now() - loggedAt > MAX_REVIEW_AGE_MS) {
    return { status: 'skipped' as const, reason: 'too_old' }
  }

  // Claim the review. A second caller (trigger retry, client) sees the first
  // one's result instead of commenting twice.
  const { error: claimError } = await (service as any)
    .from('workout_coach_reviews')
    .insert({ workout_id: session.id, user_id: userId, status: 'pending' })
  if (claimError) {
    if (claimError.code !== '23505') throw claimError
    const { data: existing } = await (service as any)
      .from('workout_coach_reviews')
      .select('status, reason')
      .eq('workout_id', session.id)
      .maybeSingle()
    return {
      status: (existing?.status ?? 'pending') as string,
      reason: existing?.reason ?? null,
      messages: await loadThread(service, session.id),
      alreadyReviewed: true,
    }
  }

  const finish = (status: 'commented' | 'skipped' | 'failed', reason: string) =>
    (service as any)
      .from('workout_coach_reviews')
      .update({ status, reason: reason.slice(0, 200) })
      .eq('workout_id', session.id)

  try {
    const weightUnit = options.weightUnit ?? guessWeightUnit(session.raw_text)
    const [summary, history] = await Promise.all([
      buildUserContextSummary(userId, service as any),
      loadReviewHistory(service, session),
    ])
    const tools = createChatTools(service as any, userId, summary)
    const analysis = await (tools.getWorkouts as any).execute(
      { sessionId: session.id },
      { toolCallId: 'review', messages: [] },
    )
    if (!analysis?.found) {
      await finish('skipped', 'workout_not_found')
      return { status: 'skipped' as const, reason: 'workout_not_found' }
    }

    const snapshot = buildUserSnapshot(summary, { weightUnit })
    const reviewContext = [
      '<workout_review>',
      `Workout number: ${history.workoutNumber} (all time)`,
      history.daysSincePrevious === null
        ? 'This is their first logged workout.'
        : `Days since their previous workout: ${history.daysSincePrevious}`,
      history.recent.length
        ? 'Your decisions on their recent workouts (newest first):\n' +
          history.recent
            .map((entry) =>
              entry.comment
                ? `- ${entry.date}: commented "${entry.comment}"`
                : `- ${entry.date}: no comment`,
            )
            .join('\n')
        : 'You have not reviewed any of their workouts before.',
      'The workout they just logged, with comparisons against their history:',
      JSON.stringify(analysis),
      '</workout_review>',
    ].join('\n')

    const result = await generateText({
      model: getChatModel(),
      instructions: REVIEW_SYSTEM_PROMPT,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: snapshot },
            { type: 'text', text: reviewContext },
          ],
        },
      ],
      maxRetries: 1,
      timeout: { totalMs: 45_000 },
    } as any)

    const decision = parseDecision(result.text)
    log('Decision', { workoutId: session.id, decision })
    if (!decision) {
      await finish('failed', 'unparseable_decision')
      return { status: 'failed' as const }
    }
    if (!decision.comment) {
      await finish('skipped', decision.reason || 'nothing_notable')
      return { status: 'skipped' as const, reason: decision.reason }
    }

    const comment = decision.comment.slice(0, COMMENT_MAX_CHARS)
    const { data: message, error: insertError } = await (service as any)
      .from('workout_coach_messages')
      .insert({ workout_id: session.id, user_id: userId, role: 'coach', content: comment })
      .select(MESSAGE_COLUMNS)
      .single()
    if (insertError) throw insertError

    await finish('commented', decision.reason || 'commented')
    await notifyUser(service, session, comment).catch((error) =>
      log('Notification failed', String(error)),
    )
    return { status: 'commented' as const, reason: decision.reason, messages: [message] }
  } catch (error) {
    await finish('failed', error instanceof Error ? error.message : String(error))
    throw error
  }
}

async function loadReviewHistory(service: SupabaseClient, session: SessionInfo) {
  const sessionDate = session.date ?? session.created_at ?? new Date().toISOString()
  const [countResult, previousResult, reviewsResult] = await Promise.all([
    (service as any)
      .from('workout_sessions')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', session.user_id)
      .eq('is_processing', false)
      .lte('date', sessionDate),
    (service as any)
      .from('workout_sessions')
      .select('date')
      .eq('user_id', session.user_id)
      .eq('is_processing', false)
      .lt('date', sessionDate)
      .order('date', { ascending: false })
      .limit(1),
    (service as any)
      .from('workout_coach_reviews')
      .select('workout_id, status, created_at')
      .eq('user_id', session.user_id)
      .neq('workout_id', session.id)
      .in('status', ['commented', 'skipped'])
      .order('created_at', { ascending: false })
      .limit(6),
  ])

  const reviews = (reviewsResult.data ?? []) as {
    workout_id: string
    status: string
    created_at: string
  }[]
  const commentedIds = reviews
    .filter((review) => review.status === 'commented')
    .map((review) => review.workout_id)
  const comments = new Map<string, string>()
  if (commentedIds.length) {
    const { data } = await (service as any)
      .from('workout_coach_messages')
      .select('workout_id, content, created_at')
      .in('workout_id', commentedIds)
      .eq('role', 'coach')
      .order('created_at', { ascending: true })
    for (const row of (data ?? []) as { workout_id: string; content: string }[]) {
      if (!comments.has(row.workout_id)) comments.set(row.workout_id, row.content)
    }
  }

  const previousDate = previousResult.data?.[0]?.date as string | undefined
  const daysSincePrevious = previousDate
    ? Math.max(
        0,
        Math.round((Date.parse(sessionDate) - Date.parse(previousDate)) / 86_400_000),
      )
    : null

  return {
    workoutNumber: countResult.count ?? 1,
    daysSincePrevious,
    recent: reviews.map((review) => ({
      date: review.created_at.slice(0, 10),
      comment: comments.get(review.workout_id) ?? null,
    })),
  }
}

async function notifyUser(
  service: SupabaseClient,
  session: SessionInfo,
  comment: string,
) {
  const { data: preferences } = await (service as any)
    .from('retention_push_preferences')
    .select('proactive_coach_enabled')
    .eq('user_id', session.user_id)
    .maybeSingle()
  if (preferences?.proactive_coach_enabled === false) return

  const preview = comment.length > 140 ? `${comment.slice(0, 137)}...` : comment
  const { error } = await (service as any).from('notifications').upsert(
    {
      recipient_id: session.user_id,
      type: 'proactive_coach_workout_comment',
      workout_id: session.id,
      actors: [],
      comment_preview: preview,
      metadata: {
        title: 'Gym Bot commented on your workout',
        body: preview,
        route: `/workout-comments/${session.id}`,
      },
      read: false,
    },
    { onConflict: 'recipient_id,workout_id,type' },
  )
  if (error) throw error
}

// ---------------------------------------------------------------------------
// Reply: continue the thread
// ---------------------------------------------------------------------------

async function replyInThread(options: {
  service: SupabaseClient
  session: SessionInfo
  caller: Extract<Caller, { kind: 'user' }>
  content: string
  weightUnit?: WeightUnit
  today?: string
  log: (message: string, data?: unknown) => void
}) {
  const { service, session, caller, content, log } = options
  const userId = caller.userId

  const thread = await loadThread(service, session.id)
  if (!thread.some((message) => message.role === 'coach')) {
    return errorResponse(409, 'There is no coach comment on this workout')
  }
  if (thread.filter((message) => message.role === 'user').length >= MAX_USER_REPLIES) {
    return jsonResponse(
      { error: 'This thread is full. Carry on in the Gym Bot chat.', code: 'THREAD_FULL' },
      { status: 429 },
    )
  }

  const limited = await enforceRateLimit(userId)
  if (limited) return limited

  const { data: userMessage, error: insertError } = await (service as any)
    .from('workout_coach_messages')
    .insert({ workout_id: session.id, user_id: userId, role: 'user', content })
    .select(MESSAGE_COLUMNS)
    .single()
  if (insertError) throw insertError

  const userClient = createUserClient(caller.accessToken)
  const summary = await buildUserContextSummary(userId, userClient as any)
  const tools = createChatTools(userClient as any, userId, summary)
  const analysis = await (tools.getWorkouts as any)
    .execute({ sessionId: session.id }, { toolCallId: 'thread', messages: [] })
    .catch(() => null)

  const weightUnit = options.weightUnit ?? guessWeightUnit(session.raw_text)
  const today = options.today ?? new Date().toISOString().slice(0, 10)
  const threadContext = [
    '<comment_thread>',
    THREAD_INSTRUCTIONS,
    `Today: ${today}`,
    `The workout (session ID ${session.id}), with comparisons against their history:`,
    JSON.stringify(analysis ?? { sessionId: session.id }),
    '</comment_thread>',
  ].join('\n')

  // [snapshot + thread context] → coach comment → user → coach → ... → user
  const [opening, ...rest] = [...thread, userMessage as CoachMessage]
  const messages: ModelMessage[] = [
    {
      role: 'user',
      content: [
        { type: 'text', text: buildUserSnapshot(summary, { weightUnit }) },
        { type: 'text', text: threadContext },
      ],
    },
    ...(opening.role === 'coach'
      ? [{ role: 'assistant' as const, content: opening.content }]
      : []),
    ...mergeConsecutive(opening.role === 'coach' ? rest : [opening, ...rest]),
  ]

  const result = await generateText(
    createChatCallOptions({
      messages,
      tools,
      onUsage: (usage) => log('Usage', usage),
    }) as any,
  )
  const reply = cleanReply(result.text) ||
    "Sorry, I couldn't come up with a reply just now. Try asking again in a moment."

  const { data: coachMessage, error: replyError } = await (service as any)
    .from('workout_coach_messages')
    .insert({ workout_id: session.id, user_id: userId, role: 'coach', content: reply })
    .select(MESSAGE_COLUMNS)
    .single()
  if (replyError) throw replyError

  return jsonResponse({ userMessage, coachMessage })
}

/** Model turns must alternate; join back-to-back messages from one side. */
function mergeConsecutive(messages: CoachMessage[]): ModelMessage[] {
  const merged: { role: 'user' | 'assistant'; content: string }[] = []
  for (const message of messages) {
    const role = message.role === 'coach' ? 'assistant' : 'user'
    const last = merged[merged.length - 1]
    if (last && last.role === role) last.content += `\n\n${message.content}`
    else merged.push({ role, content: message.content })
  }
  return merged
}

async function enforceRateLimit(userId: string): Promise<Response | null> {
  let isPro = await isProSubscriber(userId)
  let rate = await checkChatRateLimit({
    userId,
    dayLimit: isPro ? undefined : FREE_CHAT_DAY_LIMIT,
  })
  if (!rate.allowed && !isPro && rate.reason === 'day') {
    isPro = await isProSubscriber(userId, { forceRefresh: true })
    if (isPro) rate = await checkChatRateLimit({ userId })
  }
  if (rate.allowed) return null

  const isFreeLimit = !isPro && rate.reason === 'day'
  return jsonResponse(
    {
      error: isFreeLimit ? freeLimitMessage() : rateLimitMessage(rate.reason),
      code: isFreeLimit ? 'FREE_LIMIT_REACHED' : 'RATE_LIMITED',
    },
    { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } },
  )
}

// ---------------------------------------------------------------------------
// Data helpers
// ---------------------------------------------------------------------------

async function loadSession(
  service: SupabaseClient,
  workoutId: string,
): Promise<SessionInfo | null> {
  const { data, error } = await (service as any)
    .from('workout_sessions')
    .select('id, user_id, date, created_at, is_processing, raw_text')
    .eq('id', workoutId)
    .maybeSingle()
  if (error) throw error
  return data as SessionInfo | null
}

async function loadThread(
  service: SupabaseClient,
  workoutId: string,
): Promise<CoachMessage[]> {
  const { data, error } = await (service as any)
    .from('workout_coach_messages')
    .select(MESSAGE_COLUMNS)
    .eq('workout_id', workoutId)
    .order('created_at', { ascending: true })
  if (error) throw error
  return (data ?? []) as CoachMessage[]
}

/** The logged text spells out the unit ("80 kg x 7", "185 lbs x 5"). */
function guessWeightUnit(rawText: string | null): WeightUnit {
  if (!rawText) return 'kg'
  const pounds = rawText.match(/\d\s*(lbs?|pounds?)\b/gi)?.length ?? 0
  const kilos = rawText.match(/\d\s*(kgs?|kilos?)\b/gi)?.length ?? 0
  return pounds > kilos ? 'lb' : 'kg'
}
