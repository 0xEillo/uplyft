// deno-lint-ignore-file no-explicit-any
/**
 * Gym Bot's recommended next workout: a full session (4-6 exercises with sets,
 * rep ranges and target weights) shown on the Today tab, planned after every
 * saved workout.
 *
 * Same split as the next-session objective (objective.ts): code does the
 * maths, the model makes the judgement calls. Code shortlists the exercises
 * the user actually does (plus a few staples for newer users), works out what
 * each muscle has had this week, and computes a safe target per lift. The
 * model picks the session type and the exercises from that list, by id. It
 * can't invent an exercise or a weight.
 */
import { generateText } from 'npm:ai@7.0.162'

import { getChatModel } from '../_shared/openrouter.ts'
import type { SupabaseClient } from '../_shared/supabase.ts'
import { buildUserContextSummary, userContextToPrompt } from '../chat/user-context.ts'
import {
  buildLifts,
  displayName,
  fmt,
  guessUnitFromSessions,
  loadActiveObjective,
  parseJson,
  targetOptions,
  typicalRepRange,
  type WeightUnit,
} from './objective.ts'
import {
  loadTrainingSessions,
  normalizeMuscle,
  summariseTraining,
  trainingSummaryToPrompt,
  type TrainingSessionRow,
  type TrainingSummary,
} from './training-week.ts'

const MIN_WORKOUTS = 1
const MAX_USER_EXERCISES = 40
const MIN_EXERCISES = 3
const MAX_EXERCISES = 7
/** Share of the plan's exercises a workout must include to count as done. */
const COMPLETION_SHARE = 0.5

/** Common lifts offered alongside the user's own, so new users get a full session. */
const STAPLES = [
  'Bench Press',
  'Incline Dumbbell Bench Press',
  'Dumbbell Bench Press',
  'Push-ups',
  'Pull-ups',
  'Lat Pulldown',
  'Bent Over Row',
  'Seated Cable Row',
  'Squat',
  'Leg Press',
  'Romanian Deadlift',
  'Leg Curl',
  'Leg Extension',
  'Calf Raise',
  'Lunges',
  'Hip Thrust',
  'Overhead Press',
  'Dumbbell Shoulder Press',
  'Lateral Raise',
  'Face Pull',
  'Barbell Curl',
  'Dumbbell Curl',
  'Tricep Pushdown',
  'Plank',
  'Hanging Leg Raise',
]

export const RECOMMENDED_COLUMNS =
  'id, title, focus, estimated_minutes, exercises, unit, reason, status, based_on_workout_id, created_at'

export type PlannedExercise = {
  exercise_id: string
  name: string
  sets: number
  reps_min: number
  reps_max: number
  /** In the plan's unit, loadable. Null for bodyweight or never-logged lifts. */
  target_weight: number | null
  target_reps: number | null
}

type Candidate = {
  exerciseId: string
  name: string
  muscle: string | null
  isStaple: boolean
  sessions: number
  daysSinceLast: number | null
  lastTopSet: string | null
  typicalReps: [number, number] | null
  target: { weight: number; reps: number } | null
}

type ActivePlan = {
  id: string
  exercises: PlannedExercise[]
  based_on_workout_id: string | null
  created_at: string
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

export async function planNextWorkout(options: {
  service: SupabaseClient
  userId: string
  weightUnit?: WeightUnit
  log: (message: string, data?: unknown) => void
  force?: boolean
  /**
   * Skip users who've never had a plan. The post-workout trigger sets this so
   * we only plan for people on an app version that shows it (the app asks for
   * their first plan on demand).
   */
  onlyIfPlannedBefore?: boolean
}) {
  const { service, userId, log } = options

  if (options.onlyIfPlannedBefore) {
    const { count } = await (service as any)
      .from('recommended_workouts')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
    if (!count) return { status: 'not_used' as const, workout: null }
  }

  const sessions = await loadTrainingSessions(service, userId)
  const latest = sessions[sessions.length - 1]
  const active = await loadActivePlan(service, userId)

  if (!latest || sessions.length < MIN_WORKOUTS) {
    return { status: 'not_enough_data' as const, workout: active }
  }
  if (!options.force && active && active.based_on_workout_id === latest.id) {
    return { status: 'current' as const, workout: active }
  }

  const unit = options.weightUnit ?? guessUnitFromSessions(sessions)
  if (active) await settlePlan(service, active, sessions, log)

  const summary = summariseTraining(sessions)
  const candidates = await buildCandidates(service, sessions, unit)
  if (candidates.length < MIN_EXERCISES) {
    return { status: 'no_candidates' as const, workout: null }
  }

  const objective = await loadActiveObjective(service, userId).catch(() => null)
  const plan =
    (await chooseWithModel({ service, userId, candidates, summary, unit, objective, log }).catch(
      (error) => {
        log('Next workout model call failed', String(error))
        return null
      },
    )) ?? fallbackPlan(candidates, summary)

  // The objective is the headline target for its lift; keep the two in step.
  if (objective?.exercise_id) {
    const match = plan.exercises.find((e) => e.exercise_id === objective.exercise_id)
    if (match && objective.unit === unit) {
      match.target_weight = objective.weight
      match.target_reps = objective.reps
    }
  }

  const { data, error } = await (service as any)
    .from('recommended_workouts')
    .insert({
      user_id: userId,
      title: plan.title.slice(0, 60),
      focus: plan.focus.slice(0, 4),
      estimated_minutes: plan.estimatedMinutes,
      exercises: plan.exercises,
      unit,
      reason: plan.reason?.slice(0, 300) ?? null,
      based_on_workout_id: latest.id,
    })
    .select(RECOMMENDED_COLUMNS)
    .single()
  if (error) {
    // Another planner won the race (unique active index): return theirs.
    if (error.code === '23505') {
      return { status: 'current' as const, workout: await loadActivePlan(service, userId) }
    }
    throw error
  }
  log('Next workout planned', { userId, title: plan.title, exercises: plan.exercises.length })
  return { status: 'planned' as const, workout: data }
}

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

export async function loadActivePlan(
  service: SupabaseClient,
  userId: string,
): Promise<ActivePlan | null> {
  const { data } = await (service as any)
    .from('recommended_workouts')
    .select(RECOMMENDED_COLUMNS)
    .eq('user_id', userId)
    .eq('status', 'active')
    .maybeSingle()
  return (data as ActivePlan | null) ?? null
}

/**
 * Completed when the next workout included at least half the planned
 * exercises, otherwise replaced (they did something else).
 */
async function settlePlan(
  service: SupabaseClient,
  plan: ActivePlan,
  sessions: TrainingSessionRow[],
  log: (message: string, data?: unknown) => void,
) {
  const basedOnIndex = sessions.findIndex((s) => s.id === plan.based_on_workout_id)
  const later = basedOnIndex >= 0
    ? sessions.slice(basedOnIndex + 1)
    : sessions.filter((s) => s.date > plan.created_at)
  const next = later[0]

  const planned = new Set(plan.exercises.map((e) => e.exercise_id))
  const done = next
    ? new Set(next.workout_exercises.map((we) => we.exercise_id).filter((id) => planned.has(id)))
    : new Set<string>()
  const completed = planned.size > 0 && done.size / planned.size >= COMPLETION_SHARE

  await (service as any)
    .from('recommended_workouts')
    .update({
      status: completed ? 'completed' : 'replaced',
      completed_by_workout_id: completed ? next!.id : null,
      settled_at: new Date().toISOString(),
    })
    .eq('id', plan.id)
  log('Next workout settled', { id: plan.id, completed })
}

async function buildCandidates(
  service: SupabaseClient,
  sessions: TrainingSessionRow[],
  unit: WeightUnit,
): Promise<Candidate[]> {
  const now = Date.now()
  const lifts = new Map(buildLifts(sessions, unit).map((lift) => [lift.exerciseId, lift]))

  // Every exercise they've logged, most frequent first.
  const usage = new Map<string, { name: string; muscle: string | null; sessions: Set<string>; last: number }>()
  for (const session of sessions) {
    for (const we of session.workout_exercises ?? []) {
      if (!we.exercise_id || !we.exercises) continue
      if (!(we.sets ?? []).some((s) => !s.is_warmup && ((s.reps ?? 0) > 0 || (s.weight ?? 0) > 0))) continue
      const entry = usage.get(we.exercise_id) ?? {
        name: we.exercises.name,
        muscle: normalizeMuscle(we.exercises.muscle_group),
        sessions: new Set<string>(),
        last: 0,
      }
      entry.sessions.add(session.id)
      entry.last = Math.max(entry.last, Date.parse(session.date))
      usage.set(we.exercise_id, entry)
    }
  }

  const own: Candidate[] = [...usage.entries()]
    .sort((a, b) => b[1].sessions.size - a[1].sessions.size || b[1].last - a[1].last)
    .slice(0, MAX_USER_EXERCISES)
    .map(([exerciseId, entry]) => {
      const lift = lifts.get(exerciseId)
      const last = lift?.sessions[lift.sessions.length - 1]
      const daysSinceLast = Math.max(0, Math.floor((now - entry.last) / 86_400_000))
      const typicalReps = lift ? typicalRepRange(lift) : null
      const option = lift && typicalReps
        ? targetOptions(lift, typicalReps, daysSinceLast, unit)[0]
        : null
      return {
        exerciseId,
        name: entry.name,
        muscle: entry.muscle,
        isStaple: false,
        sessions: entry.sessions.size,
        daysSinceLast,
        lastTopSet: last ? `${fmt(last.top.weight)}${unit} x ${last.top.reps}` : null,
        typicalReps,
        target: option ? { weight: option.weight, reps: option.reps } : null,
      }
    })

  // Staples they haven't logged, so there's always enough to build a session.
  const { data: stapleRows } = await (service as any)
    .from('exercises')
    .select('id, name, muscle_group')
    .in('name', STAPLES)
  const ownIds = new Set(own.map((c) => c.exerciseId))
  const staples: Candidate[] = ((stapleRows ?? []) as { id: string; name: string; muscle_group: string | null }[])
    .filter((row) => !ownIds.has(row.id))
    .map((row) => ({
      exerciseId: row.id,
      name: row.name,
      muscle: normalizeMuscle(row.muscle_group),
      isStaple: true,
      sessions: 0,
      daysSinceLast: null,
      lastTopSet: null,
      typicalReps: null,
      target: null,
    }))

  return [...own, ...staples]
}

// ---------------------------------------------------------------------------
// The judgement call (model)
// ---------------------------------------------------------------------------

const NEXT_WORKOUT_PROMPT = `You are Gym Bot, the AI training coach in the Gym Bot gym app.
Plan the user's NEXT workout session: the one they will most likely do next.

1. Pick the session. Follow their routine or split if they have one (routine
   names, the order they usually train in, what they did most recently).
   Otherwise balance the week: train the muscles that got the least work in the
   last 7 days and avoid the ones trained in the last ~48 hours.
2. Pick 4-6 exercises from the candidates, by exerciseId only. Strongly prefer
   exercises they already do (isStaple=false); use staples only to fill gaps.
   Start with the biggest compound lift, finish with isolation work. Match how
   many exercises and sets they usually do (see their training style).
3. For each exercise give sets (2-5) and a rep range that matches how they
   train that lift (typicalReps), e.g. 6-8 or 10-12.
4. Title: 1-3 words naming the session, e.g. "Upper body", "Push", "Legs",
   "Back and biceps", or their routine's name if you follow one.
5. Reason: one short, friendly sentence on why this session, in the second
   person, e.g. "Your legs haven't been trained since Tuesday." No emojis.

Reply with JSON only:
{"title": "...", "focus": ["Chest", "Shoulders"], "estimatedMinutes": 50,
 "reason": "...",
 "exercises": [{"exerciseId": "<id>", "sets": 4, "repsMin": 6, "repsMax": 8}]}`

async function chooseWithModel(options: {
  service: SupabaseClient
  userId: string
  candidates: Candidate[]
  summary: TrainingSummary
  unit: WeightUnit
  objective: Awaited<ReturnType<typeof loadActiveObjective>>
  log: (message: string, data?: unknown) => void
}) {
  const { candidates, summary, unit, objective } = options
  const context = await buildUserContextSummary(options.userId, options.service as any)
  const prompt = [
    '<user>',
    userContextToPrompt(context),
    '</user>',
    '<this_week>',
    trainingSummaryToPrompt(summary),
    objective
      ? `Their current next-session objective: ${objective.exercise_name} ${fmt(objective.weight)}${objective.unit} x ${objective.reps}. Include that lift if it fits the session.`
      : '',
    '</this_week>',
    `<candidates unit="${unit}">`,
    JSON.stringify(
      candidates.map((c) => ({
        exerciseId: c.exerciseId,
        name: c.name,
        muscle: c.muscle,
        isStaple: c.isStaple,
        sessionsLast12Weeks: c.sessions,
        daysSinceLast: c.daysSinceLast,
        lastTopSet: c.lastTopSet,
        typicalReps: c.typicalReps ? `${c.typicalReps[0]}-${c.typicalReps[1]}` : null,
      })),
    ),
    '</candidates>',
  ].join('\n')

  const result = await generateText({
    model: getChatModel(),
    instructions: NEXT_WORKOUT_PROMPT,
    messages: [{ role: 'user', content: prompt }],
    maxRetries: 1,
    timeout: { totalMs: 40_000 },
  } as any)

  const parsed = parseJson(result.text)
  const plan = parsed ? validatePlan(parsed, candidates) : null
  if (!plan) options.log('Next workout model returned an unusable plan', result.text)
  return plan
}

type Plan = {
  title: string
  focus: string[]
  estimatedMinutes: number
  reason: string | null
  exercises: PlannedExercise[]
}

function validatePlan(raw: Record<string, unknown>, candidates: Candidate[]): Plan | null {
  const byId = new Map(candidates.map((c) => [c.exerciseId, c]))
  const seen = new Set<string>()
  const exercises: PlannedExercise[] = []

  for (const item of Array.isArray(raw.exercises) ? raw.exercises : []) {
    const candidate = byId.get(String((item as any)?.exerciseId ?? ''))
    if (!candidate || seen.has(candidate.exerciseId)) continue
    seen.add(candidate.exerciseId)
    exercises.push(toPlannedExercise(candidate, item as any))
    if (exercises.length >= MAX_EXERCISES) break
  }
  if (exercises.length < MIN_EXERCISES) return null

  const title = typeof raw.title === 'string' && raw.title.trim()
    ? raw.title.trim()
    : 'Next workout'
  const focus = Array.isArray(raw.focus)
    ? raw.focus.map((f) => normalizeMuscle(String(f))).filter((f): f is string => !!f)
    : []
  return {
    title,
    focus: focus.length ? [...new Set(focus)] : focusFrom(exercises, byId),
    estimatedMinutes: clamp(Number(raw.estimatedMinutes) || estimateMinutes(exercises), 15, 120),
    reason: typeof raw.reason === 'string' ? raw.reason.trim() : null,
    exercises,
  }
}

function toPlannedExercise(
  candidate: Candidate,
  item: { sets?: unknown; repsMin?: unknown; repsMax?: unknown },
): PlannedExercise {
  const [typicalLow, typicalHigh] = candidate.typicalReps ?? [8, 12]
  let repsMin = clamp(Math.round(Number(item.repsMin) || typicalLow), 1, 30)
  let repsMax = clamp(Math.round(Number(item.repsMax) || typicalHigh), 1, 30)
  if (repsMax < repsMin) [repsMin, repsMax] = [repsMax, repsMin]
  return {
    exercise_id: candidate.exerciseId,
    name: displayName(candidate.name),
    sets: clamp(Math.round(Number(item.sets) || 3), 1, 6),
    reps_min: repsMin,
    reps_max: repsMax,
    target_weight: candidate.target?.weight ?? null,
    target_reps: candidate.target?.reps ?? null,
  }
}

// ---------------------------------------------------------------------------
// Fallback (no model answer): train the least-worked half of the body
// ---------------------------------------------------------------------------

const SPLITS: { title: string; muscles: string[] }[] = [
  { title: 'Upper body', muscles: ['Chest', 'Back', 'Shoulders', 'Biceps', 'Triceps'] },
  { title: 'Lower body', muscles: ['Quads', 'Hamstrings', 'Glutes', 'Calves'] },
  { title: 'Push', muscles: ['Chest', 'Shoulders', 'Triceps'] },
  { title: 'Pull', muscles: ['Back', 'Biceps', 'Traps'] },
]

function fallbackPlan(candidates: Candidate[], summary: TrainingSummary): Plan {
  const load = (muscles: string[]) =>
    muscles.reduce((sum, m) => sum + (summary.muscleSetsLast7[m] ?? 0), 0) / muscles.length
  const ranked = [...SPLITS].sort((a, b) => load(a.muscles) - load(b.muscles))

  for (const split of ranked) {
    const picked: Candidate[] = []
    for (const muscle of split.muscles) {
      const pick = candidates.find(
        (c) => c.muscle === muscle && !picked.includes(c),
      )
      if (pick) picked.push(pick)
      if (picked.length >= 5) break
    }
    if (picked.length >= MIN_EXERCISES) {
      const exercises = picked.map((c) => toPlannedExercise(c, {}))
      return {
        title: split.title,
        focus: focusFrom(exercises, new Map(candidates.map((c) => [c.exerciseId, c]))),
        estimatedMinutes: estimateMinutes(exercises),
        reason: null,
        exercises,
      }
    }
  }

  // Not enough per-split coverage: their most frequent exercises.
  const exercises = candidates.slice(0, 5).map((c) => toPlannedExercise(c, {}))
  return {
    title: 'Full body',
    focus: focusFrom(exercises, new Map(candidates.map((c) => [c.exerciseId, c]))),
    estimatedMinutes: estimateMinutes(exercises),
    reason: null,
    exercises,
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function focusFrom(exercises: PlannedExercise[], byId: Map<string, Candidate>) {
  const counts = new Map<string, number>()
  for (const e of exercises) {
    const muscle = byId.get(e.exercise_id)?.muscle
    if (muscle) counts.set(muscle, (counts.get(muscle) ?? 0) + e.sets)
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([m]) => m)
}

/** ~2.5 min per working set (work + rest) plus a 5 minute warm-up. */
function estimateMinutes(exercises: PlannedExercise[]) {
  const sets = exercises.reduce((sum, e) => sum + e.sets, 0)
  return Math.round((5 + sets * 2.5) / 5) * 5
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}
