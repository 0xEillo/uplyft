import type { Last7DaysSummary } from '@/hooks/useTrainingWeek'

/**
 * The session Gym Bot plans for you after you post a workout.
 *
 * UI only for now: the backend that writes these doesn't exist yet, so
 * `previewRecommendedWorkout` builds a stand-in from the last 7 days. When the
 * real recommendation lands, load it in its place with the same shape.
 */
export interface RecommendedWorkout {
  title: string
  /** Muscle groups it trains, e.g. ["Chest", "Back"]. */
  focus: string[]
  estimatedMinutes: number
  exercises: { name: string; sets: number; reps: string }[]
  /** One line from Gym Bot on why this session. */
  reason: string
}

type Template = Omit<RecommendedWorkout, 'reason'> & { muscles: string[] }

const TEMPLATES: Template[] = [
  {
    title: 'Upper body',
    focus: ['Chest', 'Back', 'Shoulders'],
    muscles: ['Chest', 'Back', 'Shoulders', 'Biceps', 'Triceps'],
    estimatedMinutes: 50,
    exercises: [
      { name: 'Bench Press', sets: 4, reps: '6–8' },
      { name: 'Barbell Row', sets: 4, reps: '8–10' },
      { name: 'Overhead Press', sets: 3, reps: '8–10' },
      { name: 'Lat Pulldown', sets: 3, reps: '10–12' },
    ],
  },
  {
    title: 'Lower body',
    focus: ['Quads', 'Hamstrings', 'Glutes'],
    muscles: ['Quads', 'Hamstrings', 'Glutes', 'Calves'],
    estimatedMinutes: 55,
    exercises: [
      { name: 'Back Squat', sets: 4, reps: '5–8' },
      { name: 'Romanian Deadlift', sets: 3, reps: '8–10' },
      { name: 'Walking Lunge', sets: 3, reps: '10 each' },
      { name: 'Standing Calf Raise', sets: 3, reps: '12–15' },
    ],
  },
  {
    title: 'Push',
    focus: ['Chest', 'Shoulders', 'Triceps'],
    muscles: ['Chest', 'Shoulders', 'Triceps'],
    estimatedMinutes: 45,
    exercises: [
      { name: 'Incline Dumbbell Press', sets: 4, reps: '8–10' },
      { name: 'Overhead Press', sets: 3, reps: '6–8' },
      { name: 'Lateral Raise', sets: 3, reps: '12–15' },
      { name: 'Tricep Pushdown', sets: 3, reps: '10–12' },
    ],
  },
  {
    title: 'Pull',
    focus: ['Back', 'Biceps'],
    muscles: ['Back', 'Biceps', 'Traps'],
    estimatedMinutes: 45,
    exercises: [
      { name: 'Pull Up', sets: 4, reps: '6–10' },
      { name: 'Seated Cable Row', sets: 3, reps: '10–12' },
      { name: 'Face Pull', sets: 3, reps: '12–15' },
      { name: 'Barbell Curl', sets: 3, reps: '8–10' },
    ],
  },
]

/** Picks the session that trains what the last 7 days hit least. */
export function previewRecommendedWorkout(
  last7: Last7DaysSummary,
): RecommendedWorkout | null {
  if (last7.workouts === 0) return null

  const setsFor = (t: Template) =>
    t.muscles.reduce((sum, m) => sum + (last7.muscleSets[m] ?? 0), 0) /
    t.muscles.length

  const best = [...TEMPLATES].sort((a, b) => setsFor(a) - setsFor(b))[0]
  const { muscles: _muscles, ...workout } = best
  return {
    ...workout,
    reason: `Your ${best.focus
      .map((f) => f.toLowerCase())
      .join(', ')
      .replace(/, ([^,]*)$/, ' and $1')} got the least work this week.`,
  }
}
