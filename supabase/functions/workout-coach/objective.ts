// deno-lint-ignore-file no-explicit-any
/**
 * Gym Bot's "next session" objective: one target (exercise, weight, reps) for
 * the user's main lift, e.g. "Next session, hit 85kg for 6 reps on Bench Press."
 *
 * The split of work is deliberate. Code does the maths: it shortlists the
 * user's regular weighted lifts and computes a few safe, loadable targets for
 * each (one more rep, the next weight jump, or hold). The model makes the
 * judgement calls: which lift is their main one / likely next, and which of
 * the computed targets fits. It can't invent a number, so targets stay sane.
 */
import { generateText } from 'npm:ai@7.0.162'

import { getChatModel } from '../_shared/openrouter.ts'
import type { SupabaseClient } from '../_shared/supabase.ts'
import { buildUserContextSummary, userContextToPrompt } from '../chat/user-context.ts'

export type WeightUnit = 'kg' | 'lb'
export type TargetKind = 'reps' | 'weight' | 'hold'

const KG_PER_LB = 0.45359237
const LOOKBACK_DAYS = 84
const MIN_WORKOUTS = 3
const MIN_SESSIONS_PER_LIFT = 2
const MAX_CANDIDATES = 6
/** After this long away, ease back in instead of progressing. */
const COMEBACK_DAYS = 21

export const OBJECTIVE_COLUMNS =
  'id, exercise_id, exercise_name, weight, unit, reps, kind, status, based_on_workout_id, created_at'

export type SetRow = { reps: number | null; weight: number | null; is_warmup: boolean | null }
export type SessionRow = {
  id: string
  date: string
  raw_text: string | null
  workout_exercises: {
    exercise_id: string
    exercises: { id: string; name: string } | null
    sets: SetRow[]
  }[]
}

type LiftSession = {
  workoutId: string
  date: string
  /** Heaviest working set (most reps at that weight), in the user's unit. */
  top: { weight: number; reps: number }
  e1rm: number
}

export type Lift = {
  exerciseId: string
  name: string
  sessions: LiftSession[] // oldest first
}

export type TargetOption = {
  id: string
  kind: TargetKind
  weight: number
  reps: number
}

type Candidate = {
  exerciseId: string
  name: string
  sessionCount: number
  daysSinceLast: number
  recentTopSets: string[]
  typicalReps: [number, number]
  options: TargetOption[]
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

export async function planNextObjective(options: {
  service: SupabaseClient
  userId: string
  weightUnit?: WeightUnit
  log: (message: string, data?: unknown) => void
  /** Plan even if the active objective is already based on the latest workout. */
  force?: boolean
}) {
  const { service, userId, log } = options

  const sessions = await loadRecentSessions(service, userId)
  const latest = sessions[sessions.length - 1]
  const active = await loadActiveObjective(service, userId)

  if (!latest || sessions.length < MIN_WORKOUTS) {
    return { status: 'not_enough_data' as const, objective: active }
  }
  if (!options.force && active && active.based_on_workout_id === latest.id) {
    return { status: 'current' as const, objective: active }
  }

  const unit = options.weightUnit ?? guessUnitFromSessions(sessions)

  // Settle the old objective against the workouts logged since it was set.
  if (active) await settleObjective(service, active, sessions, log)

  const lifts = buildLifts(sessions, unit)
  const candidates = buildCandidates(lifts, unit)
  if (candidates.length === 0) {
    return { status: 'no_candidates' as const, objective: null }
  }

  const choice =
    (await chooseWithModel({ service, userId, candidates, unit, log }).catch((error) => {
      log('Objective model call failed', String(error))
      return null
    })) ?? fallbackChoice(candidates)

  const { data, error } = await (service as any)
    .from('next_session_objectives')
    .insert({
      user_id: userId,
      exercise_id: choice.candidate.exerciseId,
      exercise_name: displayName(choice.candidate.name),
      weight: choice.option.weight,
      unit,
      reps: choice.option.reps,
      kind: choice.option.kind,
      reason: choice.reason?.slice(0, 300) ?? null,
      based_on_workout_id: latest.id,
    })
    .select(OBJECTIVE_COLUMNS)
    .single()
  if (error) {
    // Another planner won the race (unique active index): return theirs.
    if (error.code === '23505') {
      return { status: 'current' as const, objective: await loadActiveObjective(service, userId) }
    }
    throw error
  }
  log('Objective planned', { userId, objective: data, reason: choice.reason })
  return { status: 'planned' as const, objective: data }
}

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

async function loadRecentSessions(service: SupabaseClient, userId: string) {
  const since = new Date(Date.now() - LOOKBACK_DAYS * 86_400_000).toISOString()
  const { data, error } = await (service as any)
    .from('workout_sessions')
    .select(
      'id, date, raw_text, workout_exercises(exercise_id, exercises(id, name), sets(reps, weight, is_warmup))',
    )
    .eq('user_id', userId)
    .eq('is_processing', false)
    .gte('date', since)
    .order('date', { ascending: true })
    .limit(120)
  if (error) throw error
  return (data ?? []) as SessionRow[]
}

export async function loadActiveObjective(service: SupabaseClient, userId: string) {
  const { data } = await (service as any)
    .from('next_session_objectives')
    .select(OBJECTIVE_COLUMNS)
    .eq('user_id', userId)
    .eq('status', 'active')
    .maybeSingle()
  return data as
    | {
        id: string
        exercise_id: string | null
        exercise_name: string
        weight: number
        unit: WeightUnit
        reps: number
        based_on_workout_id: string | null
        created_at: string
      }
    | null
}

/**
 * Hit if any working set in a later workout matched the target (weight and
 * reps), missed if they trained the lift but fell short, replaced if they
 * haven't trained it since.
 */
async function settleObjective(
  service: SupabaseClient,
  objective: NonNullable<Awaited<ReturnType<typeof loadActiveObjective>>>,
  sessions: SessionRow[],
  log: (message: string, data?: unknown) => void,
) {
  const basedOnIndex = sessions.findIndex((s) => s.id === objective.based_on_workout_id)
  const later = basedOnIndex >= 0
    ? sessions.slice(basedOnIndex + 1)
    : sessions.filter((s) => s.date > objective.created_at)

  const targetKg = objective.unit === 'lb' ? objective.weight * KG_PER_LB : objective.weight
  let status: 'hit' | 'missed' | 'replaced' = 'replaced'
  let settledBy: string | null = null
  for (const session of later) {
    const sets = session.workout_exercises
      .filter((we) => we.exercise_id === objective.exercise_id)
      .flatMap((we) => we.sets)
      .filter(isWorkingSet)
    if (sets.length === 0) continue
    settledBy = session.id
    const hit = sets.some(
      (set) => (set.weight ?? 0) >= targetKg - 0.3 && (set.reps ?? 0) >= objective.reps,
    )
    status = hit ? 'hit' : 'missed'
    break
  }

  await (service as any)
    .from('next_session_objectives')
    .update({
      status,
      settled_by_workout_id: settledBy,
      settled_at: new Date().toISOString(),
    })
    .eq('id', objective.id)
  log('Objective settled', { id: objective.id, status })
}

export function isWorkingSet(set: SetRow) {
  return !set.is_warmup && (set.weight ?? 0) > 0 && (set.reps ?? 0) > 0
}

// ---------------------------------------------------------------------------
// Lifts and targets (the maths)
// ---------------------------------------------------------------------------

export function buildLifts(sessions: SessionRow[], unit: WeightUnit): Lift[] {
  const lifts = new Map<string, Lift>()
  for (const session of sessions) {
    for (const we of session.workout_exercises) {
      if (!we.exercise_id || !we.exercises) continue
      const working = we.sets.filter(isWorkingSet)
      if (working.length === 0) continue
      // Top set: heaviest weight, then most reps at it.
      const top = working.reduce((best, set) =>
        (set.weight ?? 0) > (best.weight ?? 0) ||
          ((set.weight ?? 0) === (best.weight ?? 0) && (set.reps ?? 0) > (best.reps ?? 0))
          ? set
          : best
      )
      const weight = toUnit(top.weight ?? 0, unit)
      const reps = top.reps ?? 0
      const lift = lifts.get(we.exercise_id) ?? {
        exerciseId: we.exercise_id,
        name: we.exercises.name,
        sessions: [],
      }
      // One entry per workout (an exercise logged twice keeps its best).
      const existing = lift.sessions.find((s) => s.workoutId === session.id)
      const entry = { workoutId: session.id, date: session.date, top: { weight, reps }, e1rm: epley(weight, reps) }
      if (!existing) lift.sessions.push(entry)
      else if (entry.e1rm > existing.e1rm) Object.assign(existing, entry)
      lifts.set(we.exercise_id, lift)
    }
  }
  return [...lifts.values()]
}

function buildCandidates(lifts: Lift[], unit: WeightUnit): Candidate[] {
  const now = Date.now()
  return lifts
    .filter((lift) => lift.sessions.length >= MIN_SESSIONS_PER_LIFT)
    .sort((a, b) => b.sessions.length - a.sessions.length || lastE1rm(b) - lastE1rm(a))
    .slice(0, MAX_CANDIDATES)
    .map((lift) => {
      const last = lift.sessions[lift.sessions.length - 1]!
      const daysSinceLast = Math.max(0, Math.round((now - Date.parse(last.date)) / 86_400_000))
      const typicalReps = typicalRepRange(lift)
      return {
        exerciseId: lift.exerciseId,
        name: lift.name,
        sessionCount: lift.sessions.length,
        daysSinceLast,
        recentTopSets: lift.sessions
          .slice(-4)
          .map((s) => `${s.date.slice(0, 10)}: ${fmt(s.top.weight)}${unit} x ${s.top.reps}`),
        typicalReps,
        options: targetOptions(lift, typicalReps, daysSinceLast, unit),
      }
    })
}

/**
 * The few targets worth offering. All loadable (rounded to the unit's
 * increment) and modest: one rep or one plate jump, never a max attempt.
 */
export function targetOptions(
  lift: Lift,
  [low, high]: [number, number],
  daysSinceLast: number,
  unit: WeightUnit,
): TargetOption[] {
  const last = lift.sessions[lift.sessions.length - 1]!
  const prev = lift.sessions[lift.sessions.length - 2]
  const step = increment(last.top.weight, unit)
  const { weight, reps } = last.top
  const options: TargetOption[] = []

  if (daysSinceLast > COMEBACK_DAYS) {
    // Back after a break: ease in below the last working weight.
    options.push({ id: 'hold', kind: 'hold', weight: roundTo(weight * 0.9, step), reps })
    options.push({ id: 'reps', kind: 'hold', weight, reps: Math.max(1, reps - 1) })
    return dedupe(options)
  }

  const stalled = prev && last.e1rm < prev.e1rm * 0.98
  if (stalled) {
    // Went backwards last time: match the better previous session first.
    options.push({ id: 'hold', kind: 'hold', weight: prev.top.weight, reps: prev.top.reps })
  }
  if (reps < high) {
    options.push({ id: 'reps', kind: 'reps', weight, reps: reps + 1 })
  }
  options.push({
    id: 'weight',
    kind: 'weight',
    weight: roundTo(weight + step, step),
    reps: Math.max(1, Math.min(reps, Math.max(low, reps - 2))),
  })
  if (!stalled) options.push({ id: 'hold', kind: 'hold', weight, reps })
  return dedupe(options)
}

export function typicalRepRange(lift: Lift): [number, number] {
  const reps = lift.sessions.slice(-6).map((s) => s.top.reps).sort((a, b) => a - b)
  const median = reps[Math.floor(reps.length / 2)] ?? 8
  const low = Math.max(1, Math.min(...reps, median - 2))
  const high = Math.max(median + 2, Math.max(...reps))
  return [low, Math.min(high, 20)]
}

function increment(weight: number, unit: WeightUnit) {
  if (unit === 'lb') return weight < 50 ? 2.5 : 5
  return weight < 20 ? 1 : 2.5
}

function epley(weight: number, reps: number) {
  return reps <= 1 ? weight : weight * (1 + reps / 30)
}

function lastE1rm(lift: Lift) {
  return lift.sessions[lift.sessions.length - 1]?.e1rm ?? 0
}

function toUnit(kg: number, unit: WeightUnit) {
  return unit === 'lb' ? kg / KG_PER_LB : kg
}

function roundTo(value: number, step: number) {
  return Math.max(step, Math.round(value / step) * step)
}

export function fmt(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1)
}

function dedupe(options: TargetOption[]) {
  const seen = new Set<string>()
  return options
    .map((option) => ({ ...option, weight: Math.round(option.weight * 10) / 10 }))
    .filter((option) => {
      const key = `${option.weight}x${option.reps}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
}

export function guessUnitFromSessions(sessions: SessionRow[]): WeightUnit {
  let pounds = 0
  let kilos = 0
  for (const session of sessions.slice(-10)) {
    const text = session.raw_text ?? ''
    pounds += text.match(/\d\s*(lbs?|pounds?)\b/gi)?.length ?? 0
    kilos += text.match(/\d\s*(kgs?|kilos?)\b/gi)?.length ?? 0
  }
  return pounds > kilos ? 'lb' : 'kg'
}

/** "Bench Press (Barbell)" reads as "Bench Press" on the card. */
export function displayName(name: string) {
  return name.replace(/\s*\((barbell)\)\s*$/i, '').trim() || name
}

// ---------------------------------------------------------------------------
// The judgement call (model)
// ---------------------------------------------------------------------------

const OBJECTIVE_PROMPT = `You are Gym Bot, the AI training coach in the Gym Bot gym app.
Pick ONE objective for the user's next session: their main lift and a target for it.

1. Pick the lift. Prefer the big lift they care about most: usually a compound
   barbell or dumbbell lift they train often and have progressed on (bench press,
   squat, deadlift, overhead press, rows, pull-ups...), not an isolation movement
   like a triceps extension, unless that clearly is their focus. Prefer a lift
   that fits the session they are most likely to do next (routine order, their
   usual split, what they trained most recently).
2. Pick the target. Choose one of the lift's option ids. They are already
   computed and loadable. "reps" = same weight, one more rep. "weight" = next
   weight jump. "hold" = repeat or ease back (after a break or a bad session).
   Aim for a realistic improvement, not a max attempt; use their notes, rep
   drop-off and recent trend.

Reply with JSON only:
{"exerciseId": "<id from the candidates>", "optionId": "<option id>", "reason": "<one short sentence>"}`

async function chooseWithModel(options: {
  service: SupabaseClient
  userId: string
  candidates: Candidate[]
  unit: WeightUnit
  log: (message: string, data?: unknown) => void
}) {
  const { candidates, unit } = options
  const summary = await buildUserContextSummary(options.userId, options.service as any)
  const context = [
    '<user>',
    userContextToPrompt(summary),
    '</user>',
    `<candidates unit="${unit}">`,
    JSON.stringify(
      candidates.map((c) => ({
        exerciseId: c.exerciseId,
        name: c.name,
        sessionsLast12Weeks: c.sessionCount,
        daysSinceLast: c.daysSinceLast,
        recentTopSets: c.recentTopSets,
        typicalReps: `${c.typicalReps[0]}-${c.typicalReps[1]}`,
        options: c.options.map((o) => ({
          id: o.id,
          kind: o.kind,
          target: `${fmt(o.weight)}${unit} x ${o.reps}`,
        })),
      })),
    ),
    '</candidates>',
  ].join('\n')

  const result = await generateText({
    model: getChatModel(),
    instructions: OBJECTIVE_PROMPT,
    messages: [{ role: 'user', content: context }],
    maxRetries: 1,
    timeout: { totalMs: 30_000 },
  } as any)

  const parsed = parseJson(result.text)
  const candidate = candidates.find((c) => c.exerciseId === parsed?.exerciseId)
  const option = candidate?.options.find((o) => o.id === parsed?.optionId)
  if (!candidate || !option) {
    options.log('Objective model returned an unknown choice', result.text)
    return null
  }
  return { candidate, option, reason: typeof parsed?.reason === 'string' ? parsed.reason : null }
}

/** No model answer: most-trained lift, first (most progressive) option. */
function fallbackChoice(candidates: Candidate[]) {
  const candidate = candidates[0]!
  return { candidate, option: candidate.options[0]!, reason: 'fallback' }
}

export function parseJson(text: string): Record<string, unknown> | null {
  const match = text.match(/\{[\s\S]*\}/)
  if (!match) return null
  try {
    return JSON.parse(match[0])
  } catch {
    return null
  }
}
