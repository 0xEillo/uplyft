import type { Last7DaysSummary } from '@/hooks/useTrainingWeek'

export interface GymBotTip {
  /** Short headline, e.g. "Don't skip legs". */
  title: string
  body: string
}

/** Big groups worth nudging about when they go untrained for a week. */
const MAJOR_GROUPS = ['Chest', 'Back', 'Shoulders', 'Quads', 'Hamstrings', 'Glutes']
/** Weekly sets above which a group is getting more than it can recover from. */
const HIGH_WEEKLY_SETS = 22

const EVERGREEN_TIPS: GymBotTip[] = [
  {
    title: 'Add one rep',
    body: 'Progress doesn’t need big jumps. Beat last session by a single rep or 2.5 kg and you’re moving forward.',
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
    title: 'Warm up with intent',
    body: 'Ramp up with 2–3 lighter sets of your first lift. It primes the movement and keeps your joints happy.',
  },
  {
    title: 'Log every set',
    body: 'The more you log, the better I can plan your next session. Even the bad days count.',
  },
  {
    title: 'Control the lowering',
    body: 'Take 2–3 seconds on the way down. A slower eccentric builds more muscle for the same weight.',
  },
]

function dayOfYear(date: Date) {
  const start = new Date(date.getFullYear(), 0, 0)
  return Math.floor((date.getTime() - start.getTime()) / 86_400_000)
}

function sameDay(a: Date, b: Date) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

/**
 * Gym Bot's tip for today, from the last 7 days of training. Deterministic for
 * a given day and history, so it doesn't change every time the tab is opened.
 */
export function pickDailyTip(
  last7: Last7DaysSummary,
  streakWeeks: number,
  now: Date = new Date(),
): GymBotTip {
  if (last7.lastWorkoutAt && sameDay(last7.lastWorkoutAt, now)) {
    return {
      title: 'Nice work today',
      body: 'Recovery is where the gains happen. Get some protein in and aim for a full night’s sleep.',
    }
  }

  if (last7.workouts === 0) {
    return {
      title: 'Let’s get moving',
      body: 'It’s been a quiet week. A short 30 minute session today is all it takes to restart your momentum.',
    }
  }

  const missed = MAJOR_GROUPS.filter((g) => (last7.muscleSets[g] ?? 0) < 2)
  if (missed.length > 0 && missed.length < MAJOR_GROUPS.length) {
    const group = missed[dayOfYear(now) % missed.length]
    return {
      title: `Don’t skip ${group.toLowerCase()}`,
      body: `You haven’t trained ${group.toLowerCase()} in the last 7 days. Add 3–4 sets next session to keep things balanced.`,
    }
  }

  const overworked = Object.entries(last7.muscleSets)
    .filter(([, sets]) => sets > HIGH_WEEKLY_SETS)
    .sort((a, b) => b[1] - a[1])[0]
  if (overworked) {
    return {
      title: `${overworked[0]} is well covered`,
      body: `${Math.round(overworked[1])} sets this week is plenty. Give ${overworked[0].toLowerCase()} a break and train something else today.`,
    }
  }

  if (streakWeeks >= 2) {
    return {
      title: `${streakWeeks} week streak`,
      body: 'Consistency beats intensity. Keep showing up and the numbers will follow.',
    }
  }

  return EVERGREEN_TIPS[dayOfYear(now) % EVERGREEN_TIPS.length]
}
