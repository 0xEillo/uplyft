/**
 * Dev-only interaction probe used to measure how snappy workout logging is.
 *
 * Off unless Metro is started with EXPO_PUBLIC_PERF_PROBE=1 (and never in a
 * release build). When on, every touch opens an "interaction window" and every
 * React commit until the UI goes quiet is attributed to it. When the window
 * closes it logs one line:
 *
 *   [perf] {"i":3,"kind":"touch","first":12.1,"settle":48.0,"commits":2,
 *           "renderMs":9.4,"by":{"CreatePost":{"n":2,"ms":8.1},...},
 *           "longFrames":0,"maxFrame":17.2}
 *
 * first     ms from touch-start to the first commit (what the user sees react)
 * settle    ms from touch-start to the last commit of the interaction
 * renderMs  total React render time (Profiler actualDuration, root)
 * by        per-area render count and render ms
 * longFrames JS frames longer than 34ms (2 dropped frames) during the window
 *
 * Commits made only by the once-a-second timers (workout duration, rest
 * countdown) are ignored, so they don't pollute the numbers.
 */
import React, { Profiler, type ProfilerOnRenderCallback } from 'react'
import { View } from 'react-native'

export const PERF_PROBE_ENABLED =
  __DEV__ && process.env.EXPO_PUBLIC_PERF_PROBE === '1'

const IDLE_MS = 450
/** Work done this soon after a touch counts as the response to it. */
const BURST_MS = 300
const OWN_AREAS = new Set([
  'CreatePost',
  'SWI',
  'Keypad',
  'SelectExercise',
  'Finalize',
])
const LONG_FRAME_MS = 34

type Bucket = { n: number; ms: number }

interface InteractionWindow {
  i: number
  /** Wall-clock start, so a test driver can match windows to its steps. */
  t: number
  kind: 'touch' | 'auto'
  start: number
  first: number | null
  last: number
  /** Last commit that touched the logging screens (not just Home/tab bar). */
  lastOwn: number | null
  commits: number
  renderMs: number
  by: Record<string, Bucket>
  burstCommits: number
  burstMs: number
  burstBy: Record<string, Bucket>
  longFrames: number
  maxFrame: number
  /** [ms after touch, frame length] of each long frame. */
  longFrameAt: [number, number][]
  /** [ms after touch, render ms] of each commit over 16ms. */
  bigCommits: [number, number][]
  /** ms after touch of the first commit that touched each area. */
  firstBy: Record<string, number>
}

let seq = 0
let current: InteractionWindow | null = null
let idleTimer: ReturnType<typeof setTimeout> | null = null
let frameHandle: number | null = null
let lastFrameAt = 0
// Profiler callbacks of one commit arrive inner-first; the root ("App") last.
let pendingCommit: { commitTime: number; parts: Record<string, number> } | null =
  null

const round = (n: number) => Math.round(n * 10) / 10

function frameLoop(now: number) {
  if (!current) {
    frameHandle = null
    return
  }
  if (lastFrameAt) {
    const gap = now - lastFrameAt
    if (gap > current.maxFrame) current.maxFrame = gap
    if (gap > LONG_FRAME_MS) {
      current.longFrames += 1
      current.longFrameAt.push([round(lastFrameAt - current.start), round(gap)])
    }
  }
  lastFrameAt = now
  frameHandle = requestAnimationFrame(frameLoop)
}

function flush() {
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = null
  const win = current
  current = null
  if (frameHandle !== null) cancelAnimationFrame(frameHandle)
  frameHandle = null
  lastFrameAt = 0
  if (!win) return
  // Auto windows with no commits carry no information. Touch windows are
  // always logged so a scripted run can line steps up with windows by order.
  if (win.commits === 0 && win.kind === 'auto') return
  const roundBuckets = (src: Record<string, Bucket>) => {
    const out: Record<string, Bucket> = {}
    for (const [id, b] of Object.entries(src)) out[id] = { n: b.n, ms: round(b.ms) }
    return out
  }
  const by = roundBuckets(win.by)
  console.log(
    `[perf] ${JSON.stringify({
      i: win.i,
      t: win.t,
      kind: win.kind,
      first: win.first === null ? null : round(win.first - win.start),
      settle: round(win.last - win.start),
      settleOwn: win.lastOwn === null ? null : round(win.lastOwn - win.start),
      commits: win.commits,
      renderMs: round(win.renderMs),
      by,
      burst: {
        commits: win.burstCommits,
        ms: round(win.burstMs),
        by: roundBuckets(win.burstBy),
      },
      longFrames: win.longFrames,
      maxFrame: round(win.maxFrame),
      longFrameAt: win.longFrameAt,
      bigCommits: win.bigCommits,
      firstBy: win.firstBy,
    })}`,
  )
}

function armIdle() {
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = setTimeout(flush, IDLE_MS)
}

function begin(kind: InteractionWindow['kind'], at: number) {
  flush()
  seq += 1
  current = {
    i: seq,
    t: Date.now(),
    kind,
    start: at,
    first: null,
    last: at,
    lastOwn: null,
    commits: 0,
    renderMs: 0,
    by: {},
    burstCommits: 0,
    burstMs: 0,
    burstBy: {},
    longFrames: 0,
    maxFrame: 0,
    longFrameAt: [],
    bigCommits: [],
    firstBy: {},
  }
  lastFrameAt = 0
  frameHandle = requestAnimationFrame(frameLoop)
  armIdle()
}

function finishCommit(parts: Record<string, number>, rootMs: number) {
  // Timer-only commit (duration label / rest countdown ticking): skip.
  const tickMs = parts.Tick ?? 0
  if (tickMs > 0 && rootMs - tickMs < Math.max(1, rootMs * 0.25)) return

  const now = performance.now()
  if (!current) begin('auto', now)
  const win = current!
  if (win.first === null) win.first = now
  win.last = now
  if (Object.keys(parts).some((id) => OWN_AREAS.has(id))) win.lastOwn = now
  win.commits += 1
  win.renderMs += rootMs
  if (rootMs > 16) win.bigCommits.push([round(now - win.start), round(rootMs)])
  const inBurst = now - win.start <= BURST_MS
  if (inBurst) {
    win.burstCommits += 1
    win.burstMs += rootMs
  }
  for (const [id, ms] of Object.entries(parts)) {
    if (id === 'Tick') continue
    if (!(id in win.firstBy)) win.firstBy[id] = round(now - win.start)
    const bucket = (win.by[id] ??= { n: 0, ms: 0 })
    bucket.n += 1
    bucket.ms += ms
    if (inBurst) {
      const b = (win.burstBy[id] ??= { n: 0, ms: 0 })
      b.n += 1
      b.ms += ms
    }
  }
  armIdle()
}

const onRender: ProfilerOnRenderCallback = (
  id,
  _phase,
  actualDuration,
  _baseDuration,
  _startTime,
  commitTime,
) => {
  if (!pendingCommit || pendingCommit.commitTime !== commitTime) {
    pendingCommit = { commitTime, parts: {} }
  }
  if (id === 'App') {
    const parts = pendingCommit.parts
    pendingCommit = null
    finishCommit(parts, actualDuration)
    return
  }
  pendingCommit.parts[id] = (pendingCommit.parts[id] ?? 0) + actualDuration
}

/** Measure render work of a subtree under `id`. No-op when the probe is off. */
export function PerfProfiler({
  id,
  children,
}: {
  id: string
  children: React.ReactNode
}) {
  if (!PERF_PROBE_ENABLED) return <>{children}</>
  return (
    <Profiler id={id} onRender={onRender}>
      {children}
    </Profiler>
  )
}

/** Root wrapper: opens an interaction window on every touch. */
export function PerfProbeRoot({ children }: { children: React.ReactNode }) {
  if (!PERF_PROBE_ENABLED) return <>{children}</>
  return (
    <View
      style={{ flex: 1 }}
      // touchstart bubbles to the root for every touch, whoever handles it.
      onTouchStart={() => begin('touch', performance.now())}
    >
      <Profiler id="App" onRender={onRender}>
        {children}
      </Profiler>
    </View>
  )
}

/** Mark a non-touch interaction start (e.g. typed text). */
export function perfMark() {
  if (PERF_PROBE_ENABLED) begin('touch', performance.now())
}
