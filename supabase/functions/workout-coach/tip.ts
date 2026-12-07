// deno-lint-ignore-file no-explicit-any
/**
 * Gym Bot's tip of the day on the Today tab: one short, personal nudge per
 * user per local day.
 *
 *   tips_batch  pg_cron, hourly (service role). Writes tips for users whose
 *               local time is early morning, so the card is ready when they
 *               open the app. Only users who've had a tip in the last 14 days
 *               (they use the Today tab), so we don't pay for unseen tips.
 *   tip         The app (user), when it finds no tip for today: new users,
 *               anyone the batch hasn't reached, or a stale timezone.
 */
import { generateText } from 'npm:ai@7.0.162'

import { getChatModel } from '../_shared/openrouter.ts'
import type { SupabaseClient } from '../_shared/supabase.ts'
import { buildUserContextSummary, userContextToPrompt } from '../chat/user-context.ts'
import { fmt, loadActiveObjective, parseJson } from './objective.ts'
import { loadActivePlan } from './next-workout.ts'
import {
  loadTrainingSessions,
  summariseTraining,
  trainingSummaryToPrompt,
  type TrainingSummary,
} from './training-week.ts'

export const TIP_COLUMNS = 'id, tip_date, title, body, created_at'

/** Local hours the morning job covers; later hours catch anyone it missed. */
const BATCH_FROM_HOUR = 5
const BATCH_TO_HOUR = 10
const BATCH_LIMIT = 150
const BATCH_CONCURRENCY = 6
const TITLE_MAX = 60
const BODY_MAX = 280

export type DailyTip = {
  id: string
  tip_date: string
  title: string
  body: string
  created_at: string
}

type Log = (message: string, data?: unknown) => void

// ---------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------

/** The user's tip for `localDate` (YYYY-MM-DD), creating it if needed. */
export async function getOrCreateTip(options: {
  service: SupabaseClient
  userId: string
  localDate: string
  timezone?: string
  log: Log
}): Promise<DailyTip> {
  const { service, userId, localDate, log } = options

  if (options.timezone) {
    await syncTimezone(service, userId, options.timezone).catch((error) =>
      log('Timezone sync failed', String(error)),
    )
  }

  const existing = await loadTip(service, userId, localDate)
  if (existing) return existing
  return await createTip({ service, userId, localDate, source: 'on_demand', log })
}

/** Morning job: tips for everyone whose local morning it is. */
export async function runTipsBatch(options: { service: SupabaseClient; log: Log }) {
  const { service, log } = options
  const { data, error } = await (service as any).rpc('gym_bot_tip_candidates', {
    p_from_hour: BATCH_FROM_HOUR,
    p_to_hour: BATCH_TO_HOUR,
    p_limit: BATCH_LIMIT,
  })
  if (error) throw error
  const due = (data ?? []) as { user_id: string; timezone: string; local_date: string }[]

  let created = 0
  let failed = 0
  for (let i = 0; i < due.length; i += BATCH_CONCURRENCY) {
    const chunk = due.slice(i, i + BATCH_CONCURRENCY)
    const results = await Promise.allSettled(
      chunk.map((row) =>
        createTip({
          service,
          userId: row.user_id,
          localDate: row.local_date,
          source: 'scheduled',
          log,
        }),
      ),
    )
    for (const result of results) {
      if (result.status === 'fulfilled') created += 1
      else {
        failed += 1
        log('Tip failed', String(result.reason))
      }
    }
  }
  log('Tips batch done', { due: due.length, created, failed })
  return { due: due.length, created, failed }
}

// ---------------------------------------------------------------------------
// Creating a tip
// ---------------------------------------------------------------------------

async function createTip(options: {
  service: SupabaseClient
  userId: string
  localDate: string
  source: 'scheduled' | 'on_demand'
  log: Log
}): Promise<DailyTip> {
  const { service, userId, localDate, log } = options

  const sessions = await loadTrainingSessions(service, userId)
  const summary = summariseTraining(sessions)

  let tip: { title: string; body: string } | null = null
  let source: 'scheduled' | 'on_demand' | 'fallback' = options.source
  try {
    tip = await writeWithModel({ service, userId, localDate, summary, log })
  } catch (error) {
    log('Tip model call failed', String(error))
  }
  if (!tip) {
    tip = fallbackTip(summary, localDate)
    source = 'fallback'
  }

  const { data, error } = await (service as any)
    .from('gym_bot_daily_tips')
    .insert({
      user_id: userId,
      tip_date: localDate,
      title: tip.title,
      body: tip.body,
      source,
    })
    .select(TIP_COLUMNS)
    .single()
  if (error) {
    // The batch and the app raced for the same day: keep whichever landed first.
    if (error.code === '23505') {
      const existing = await loadTip(service, userId, localDate)
      if (existing) return existing
    }
    throw error
  }
  return data as DailyTip
}

const TIP_PROMPT = `You are Gym Bot, the friendly AI training coach in the Gym Bot gym app.
Write today's tip for the user: one short, specific nudge they can act on today.

Make it about THEM, using their data: e.g. a muscle group they've neglected this
week, a muscle that's had plenty and needs rest, getting back after time off,
hitting their next-session objective, sticking to their weekly commitment, a
lift that's stalled or climbing, recovery after a hard week, their goals.
If today looks like a rest day for them, a recovery or nutrition tip is fine.
Don't repeat the theme of any of their recent tips.

Rules:
- title: 2-6 words, sentence case, no full stop, no emojis.
- body: 1-2 sentences, under 220 characters, second person, plain words,
  concrete (name the lift, muscle or number). No emojis, no exclamation marks,
  no greeting, no sign-off.
- Never invent numbers you weren't given.

Reply with JSON only: {"title": "...", "body": "..."}`

async function writeWithModel(options: {
  service: SupabaseClient
  userId: string
  localDate: string
  summary: TrainingSummary
  log: Log
}): Promise<{ title: string; body: string } | null> {
  const { service, userId, localDate, summary } = options
  const [context, objective, plan, recentTips] = await Promise.all([
    buildUserContextSummary(userId, service as any),
    loadActiveObjective(service, userId).catch(() => null),
    loadActivePlan(service, userId).catch(() => null),
    loadRecentTips(service, userId, localDate),
  ])

  const weekday = new Date(`${localDate}T12:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'long',
    timeZone: 'UTC',
  })
  const prompt = [
    `Today is ${weekday}, ${localDate}.`,
    '<user>',
    userContextToPrompt(context),
    '</user>',
    '<this_week>',
    trainingSummaryToPrompt(summary),
    objective
      ? `Next-session objective: ${objective.exercise_name} ${fmt(objective.weight)}${objective.unit} x ${objective.reps}`
      : '',
    plan ? `Recommended next workout: ${(plan as any).title}` : '',
    '</this_week>',
    recentTips.length
      ? `<recent_tips>\n${recentTips.map((t) => `- ${t.tip_date}: ${t.title}`).join('\n')}\n</recent_tips>`
      : '',
  ].filter(Boolean).join('\n')

  const result = await generateText({
    model: getChatModel(),
    instructions: TIP_PROMPT,
    messages: [{ role: 'user', content: prompt }],
    maxRetries: 1,
    timeout: { totalMs: 30_000 },
  } as any)

  const parsed = parseJson(result.text)
  const title = cleanText(parsed?.title, TITLE_MAX)
  const body = cleanText(parsed?.body, BODY_MAX)
  if (!title || !body) {
    options.log('Tip model returned an unusable tip', result.text)
    return null
  }
  return { title: title.replace(/[.!]+$/, ''), body }
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const text = value.replace(/\s+/g, ' ').trim()
  if (!text) return null
  if (text.length <= max) return text
  const cut = text.slice(0, max - 1)
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max / 2))}…`
}

// ---------------------------------------------------------------------------
// Rules fallback (model unavailable)
// ---------------------------------------------------------------------------

const MAJOR_GROUPS = ['Chest', 'Back', 'Shoulders', 'Quads', 'Hamstrings', 'Glutes']

const EVERGREEN = [
  {
    title: 'Add one rep',
    body: 'Progress doesn’t need big jumps. Beat last session by a single rep or one small weight jump and you’re moving forward.',
  },
  {
    title: 'Protect your rest',
    body: 'Rest 2–3 minutes between heavy compound sets. Shorter rests cost you reps on the sets that matter.',
  },
  {
    title: 'Sleep is a lift',
    body: 'Seven to nine hours of sleep does more for strength than any supplement. Guard it like a PR.',
  },
  {
    title: 'Hit your protein',
    body: 'Aim for around 1.6–2.2 g of protein per kg of bodyweight, spread across 3–4 meals.',
  },
  {
    title: 'Control the lowering',
    body: 'Take 2–3 seconds on the way down. A slower eccentric builds more muscle for the same weight.',
  },
]

export function fallbackTip(summary: TrainingSummary, localDate: string) {
  const day = Number(localDate.replace(/-/g, '')) || 0

  if (summary.workoutsLast7 === 0) {
    return {
      title: 'Let’s get moving',
      body: 'It’s been a quiet week. A short 30 minute session today is all it takes to restart your momentum.',
    }
  }
  const missed = MAJOR_GROUPS.filter((g) => (summary.muscleSetsLast7[g] ?? 0) < 2)
  if (missed.length > 0 && missed.length < MAJOR_GROUPS.length) {
    const group = missed[day % missed.length]!.toLowerCase()
    return {
      title: `Don’t skip ${group}`,
      body: `You haven’t trained ${group} in the last 7 days. Add 3–4 sets next session to keep things balanced.`,
    }
  }
  return EVERGREEN[day % EVERGREEN.length]!
}

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

async function loadTip(service: SupabaseClient, userId: string, localDate: string) {
  const { data, error } = await (service as any)
    .from('gym_bot_daily_tips')
    .select(TIP_COLUMNS)
    .eq('user_id', userId)
    .eq('tip_date', localDate)
    .maybeSingle()
  if (error) throw error
  return (data as DailyTip | null) ?? null
}

async function loadRecentTips(service: SupabaseClient, userId: string, localDate: string) {
  const { data } = await (service as any)
    .from('gym_bot_daily_tips')
    .select('tip_date, title')
    .eq('user_id', userId)
    .lt('tip_date', localDate)
    .order('tip_date', { ascending: false })
    .limit(7)
  return (data ?? []) as { tip_date: string; title: string }[]
}

/**
 * Keep the stored timezone current so the morning job reaches the user in
 * their morning. Most users never open notification settings, which is the
 * only other place it's set. Users without a preferences row are treated as
 * UTC by the job and get their tip on demand instead.
 */
async function syncTimezone(service: SupabaseClient, userId: string, timezone: string) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone })
  } catch {
    return
  }
  // Update only: creating a preferences row could opt the user into pushes.
  await (service as any)
    .from('retention_push_preferences')
    .update({ timezone })
    .eq('user_id', userId)
    .neq('timezone', timezone)
}
