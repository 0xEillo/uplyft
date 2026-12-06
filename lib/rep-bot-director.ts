import type { BotEngine } from '@/lib/bloub/engine'
import {
  EXPRESSION_BY_ID,
  type ExpressionId,
} from '@/lib/bloub/expressions'
import { clamp, easings } from '@/lib/bloub/math'
import { STATE_BY_ID, type StateId } from '@/lib/bloub/states'

/**
 * Keeps Gym Bot busy: strings together glances, moods, eye spins and
 * shape flourishes with randomised timing so it never loops the same way twice.
 *
 * The Bloub engine is a pure function of time; this director is the only part
 * with memory. It runs on the avatar's clock and only ever calls the engine's
 * public setters.
 */

/**
 * `loading` skips the ambient show and spins the eyes round the sphere back to
 * back, for loading screens.
 */
export type BotLiveliness = 'full' | 'subtle' | 'loading'

type Activity =
  | { kind: 'glance' | 'doubleGlance' | 'mood' | 'spin' }
  | { kind: 'state'; state: StateId }
  | { kind: 'react'; state: StateId }

type ActivityKind = Activity['kind'] | StateId

type Weighted = { weight: number; make: () => Activity }

/**
 * Moods that suit an upbeat gym coach: focused, happy, fired up, proud,
 * interested. Nothing confused, wary, sleepy, shy or negative.
 */
const MOODS: ExpressionId[] = ['attentif', 'heureux', 'excite', 'fier', 'curieux']

const state = (id: StateId, weight: number): Weighted => ({
  weight,
  make: () => ({ kind: 'state', state: id }),
})
const simple = (
  kind: 'glance' | 'doubleGlance' | 'mood' | 'spin',
  weight: number,
): Weighted => ({ weight, make: () => ({ kind }) })

/**
 * Calm on purpose: mostly the eyes looking about and an occasional change of
 * mood, with a wink or an eye spin as a rare treat. Shape-morphing states are
 * left out (too busy for a nav icon), as are `thinking` (reads as loading),
 * `sleep`, and `alert`/`exclaim`/`notify` (read as a warning or unread badge).
 */
const POOLS: Record<BotLiveliness, Weighted[]> = {
  full: [
    simple('glance', 34),
    simple('doubleGlance', 10),
    simple('mood', 34),
    state('wink', 10),
    state('wide', 4),
    simple('spin', 4),
  ],
  // Small inline avatars sit next to text: just the eyes and moods.
  subtle: [
    simple('glance', 45),
    simple('mood', 45),
    state('wink', 10),
  ],
  loading: [simple('spin', 1)],
}

/** Quiet time between beats, in seconds: long and uneven so it never feels on a loop. */
const REST_MIN = 6
const REST_MAX = 14

const NEUTRAL = EXPRESSION_BY_ID.get('neutre') ?? null
const SPIN_TIME = 1.8
/** One full turn of the loading spin; each turn eases in and out, so it reads as a whoosh. */
const LOADING_SPIN_TIME = 1.25
const LOOK_RELEASE = 0.7

const between = (min: number, max: number) => min + Math.random() * (max - min)

function pickWeighted<T extends { weight: number }>(items: T[]): T {
  const total = items.reduce((sum, i) => sum + i.weight, 0)
  let roll = Math.random() * total
  for (const item of items) {
    roll -= item.weight
    if (roll <= 0) return item
  }
  return items[items.length - 1]!
}

const kindOf = (a: Activity): ActivityKind =>
  a.kind === 'state' ? a.state : a.kind

export class RepBotDirector {
  private resting: StateId
  private current: Activity | null = null
  private startedAt = 0
  private endsAt = 0
  private nextAt: number
  private lastKind: ActivityKind | null = null
  private lastMood: ExpressionId | null = null
  /** second glance target time, for `doubleGlance` */
  private secondGlanceAt = Infinity
  private spinDir = 1

  constructor(
    private readonly engine: BotEngine,
    private liveliness: BotLiveliness,
    resting: StateId,
    now: number,
  ) {
    this.resting = resting
    engine.setExpression(NEUTRAL, now)
    // Start the first beat soon so a freshly mounted bot is visibly alive.
    this.nextAt = now + between(2.5, 6)
  }

  setLiveliness(liveliness: BotLiveliness) {
    this.liveliness = liveliness
  }

  setResting(id: StateId, now: number) {
    if (id === this.resting) return
    this.resting = id
    if (this.current?.kind !== 'react') {
      this.finish(now)
      this.engine.setState(id, now)
    }
  }

  /** Interrupt whatever is happening with a short reaction (e.g. on tap). */
  react(id: StateId, now: number) {
    this.finish(now)
    this.current = { kind: 'react', state: id }
    this.startedAt = now
    this.endsAt = now + Math.min(STATE_BY_ID.get(id)?.duration ?? 1.2, 1.3)
    this.engine.setState(id, now)
  }

  tick(now: number) {
    const current = this.current
    if (current) {
      if (now >= this.endsAt) {
        // Loading: chain the next turn straight on. A turn ends where it
        // started, so there is no seam and no need to release the look.
        if (this.liveliness === 'loading' && current.kind === 'spin') {
          this.startedAt = now
          this.endsAt = now + LOADING_SPIN_TIME
          this.update(current, now)
          return
        }
        this.finish(now)
        this.nextAt = now + between(REST_MIN, REST_MAX)
        return
      }
      this.update(current, now)
      return
    }

    // Only the resting idle pose runs the ambient show; an explicit resting
    // state like `thinking` is left to play on its own.
    if (this.resting !== 'idle') return
    if (this.liveliness === 'loading') {
      this.current = { kind: 'spin' }
      this.lastKind = 'spin'
      this.spinDir = 1
      this.startedAt = now
      this.endsAt = now + LOADING_SPIN_TIME
      return
    }
    if (now >= this.nextAt) this.begin(now)
  }

  private begin(now: number) {
    const pool = POOLS[this.liveliness].filter(
      (w) => kindOf(w.make()) !== this.lastKind,
    )
    const activity = pickWeighted(pool).make()
    this.current = activity
    this.lastKind = kindOf(activity)
    this.startedAt = now

    switch (activity.kind) {
      case 'glance': {
        this.lookAt(now)
        this.endsAt = now + between(1.6, 3)
        break
      }
      case 'doubleGlance': {
        this.lookAt(now)
        this.secondGlanceAt = now + between(1.3, 2)
        this.endsAt = this.secondGlanceAt + between(1.3, 2.2)
        break
      }
      case 'mood': {
        const options = MOODS.filter((m) => m !== this.lastMood)
        const mood = options[Math.floor(Math.random() * options.length)]!
        this.lastMood = mood
        this.engine.setExpression(EXPRESSION_BY_ID.get(mood) ?? NEUTRAL, now)
        // Half the time, pair the mood with a look in some direction.
        if (Math.random() < 0.4) this.lookAt(now, 0.6)
        this.endsAt = now + between(2.8, 4.5)
        break
      }
      case 'spin': {
        this.spinDir = Math.random() < 0.5 ? -1 : 1
        this.endsAt = now + SPIN_TIME
        break
      }
      case 'state': {
        const def = STATE_BY_ID.get(activity.state)
        this.engine.setState(activity.state, now)
        this.endsAt = now + Math.min(def?.duration ?? 1.6, 2)
        break
      }
      case 'react':
        break
    }
  }

  private update(activity: Activity, now: number) {
    if (activity.kind === 'doubleGlance' && now >= this.secondGlanceAt) {
      this.secondGlanceAt = Infinity
      this.lookAt(now)
    } else if (activity.kind === 'spin') {
      // The eyes travel all the way round the sphere and land where they
      // started (-360deg is the same angle as 0).
      const p = clamp((now - this.startedAt) / (this.endsAt - this.startedAt))
      this.engine.setLook(
        {
          yaw: 0,
          pitch: 0,
          mix: 0,
          spin: this.spinDir * 360 * (1 - easings.easeInOutCubic(p)),
          wander: 1,
        },
        now,
        0.0001,
      )
    }
  }

  private finish(now: number) {
    const activity = this.current
    this.current = null
    this.secondGlanceAt = Infinity
    if (!activity) return
    switch (activity.kind) {
      case 'glance':
      case 'doubleGlance':
      case 'spin':
        this.engine.setLook(null, now, LOOK_RELEASE)
        break
      case 'mood':
        this.engine.setExpression(NEUTRAL, now)
        this.engine.setLook(null, now, LOOK_RELEASE)
        break
      case 'state':
      case 'react':
        this.engine.setState(this.resting, now)
        break
    }
  }

  private lookAt(now: number, mix = 1) {
    this.engine.setLook(
      {
        yaw: between(-32, 32),
        pitch: between(-6, 30),
        mix,
        spin: 0,
        wander: 0.25,
      },
      now,
      between(0.3, 0.5),
    )
  }
}
