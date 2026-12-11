import { BotEngine, type BotFrame } from '@/lib/bloub/engine'
import { DEMI_VIEWBOX, RAYON } from '@/lib/bloub/repere'
import type { StateId } from '@/lib/bloub/states'
import { RepBotDirector, type BotLiveliness } from '@/lib/rep-bot-director'
import { NavigationContext } from '@react-navigation/native'
import {
  forwardRef,
  memo,
  useContext,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
} from 'react'
import {
  AppState,
  type StyleProp,
  View,
  type ViewStyle,
} from 'react-native'
import Svg, {
  Circle,
  Defs,
  G,
  LinearGradient,
  Mask,
  Path,
  RadialGradient,
  Rect,
  Stop,
} from 'react-native-svg'
import { useReducedMotion } from 'react-native-reanimated'

const R = RAYON
const VB = DEMI_VIEWBOX
/** Body diameter as a share of `size`, matching the old orb's footprint. */
const BODY_SHARE = 0.88
const FRAME_MS = 1000 / 30
/** Colour seen through the cut-out eyes. */
const EYE_INK = '#11161C'

/* ------------------------------------------------------------ shared ticker */

/**
 * One animation loop for every bot on screen. Each subscriber re-renders at
 * ~30fps; the loop stops when nobody is listening or the app is backgrounded.
 */
type Listener = (nowSeconds: number) => void
const listeners = new Set<Listener>()
let rafId: number | null = null
let lastTick = 0
let appActive = AppState.currentState === 'active'

function loop(ts: number) {
  rafId = null
  if (!appActive || listeners.size === 0) return
  if (ts - lastTick >= FRAME_MS - 1) {
    lastTick = ts
    const now = ts / 1000
    listeners.forEach((l) => l(now))
  }
  rafId = requestAnimationFrame(loop)
}

function ensureLoop() {
  if (rafId === null && appActive && listeners.size > 0) {
    rafId = requestAnimationFrame(loop)
  }
}

AppState.addEventListener('change', (state) => {
  appActive = state === 'active'
  if (appActive) ensureLoop()
})

function subscribe(listener: Listener) {
  listeners.add(listener)
  ensureLoop()
  return () => {
    listeners.delete(listener)
  }
}

/**
 * Whether the screen hosting this avatar is the one on top. Screens stay
 * mounted underneath others (Home under the workout logger, for example), and
 * a bot animating out of sight costs ~30 React renders a second.
 */
function useIsScreenVisible(): boolean {
  const navigation = useContext(NavigationContext)
  const [visible, setVisible] = useState(
    () => navigation?.isFocused() ?? true,
  )
  useEffect(() => {
    if (!navigation) return
    setVisible(navigation.isFocused())
    const offFocus = navigation.addListener('focus', () => setVisible(true))
    const offBlur = navigation.addListener('blur', () => setVisible(false))
    return () => {
      offFocus()
      offBlur()
    }
  }, [navigation])
  return visible
}

/* ------------------------------------------------------------------ avatar */

export type RepBotState = StateId

export type RepBotAvatarHandle = {
  /** Interrupt with a short reaction state (default `wide`), e.g. on tap. */
  react: (state?: RepBotState) => void
}

type RepBotAvatarProps = {
  size?: number
  /** Resting state. `thinking` is useful while the AI is responding. */
  state?: RepBotState
  /**
   * How much it gets up to on its own. Defaults to `full` for larger avatars
   * and `subtle` (face only, no body morphs) below 30pt.
   */
  liveliness?: BotLiveliness
  /** Render a single still frame instead of animating. */
  animated?: boolean
  style?: StyleProp<ViewStyle>
}

/**
 * Gym Bot's avatar (the AI coach): a soft blob with cut-out eyes that blinks, looks around,
 * changes mood and morphs between expressive states. Geometry comes from the
 * vendored Bloub engine (`lib/bloub`), the never-twice-the-same choreography
 * from `RepBotDirector`; this file only renders frames with react-native-svg,
 * coloured like the original orb (warm cream shading to slate blue).
 */
export const RepBotAvatar = memo(
  forwardRef<RepBotAvatarHandle, RepBotAvatarProps>(function RepBotAvatar(
    { size = 40, state = 'idle', liveliness, animated = true, style },
    ref,
  ) {
    const id = useId().replace(/[^a-zA-Z0-9]/g, '')
    const maskId = `bot-mask-${id}`
    const bodyGradId = `bot-body-${id}`
    const highlightId = `bot-hl-${id}`

    const reduceMotion = useReducedMotion()
    const isScreenVisible = useIsScreenVisible()
    const isAnimated = animated && !reduceMotion && isScreenVisible
    const resolvedLiveliness: BotLiveliness =
      liveliness ?? (size < 30 ? 'subtle' : 'full')

    // Engine time is a pure function of this clock. A random phase keeps
    // several bots on one screen from blinking in unison.
    const phaseRef = useRef(Math.random() * 20)
    const clockRef = useRef(phaseRef.current)
    const startRef = useRef<number | null>(null)

    const engineRef = useRef<BotEngine | null>(null)
    const directorRef = useRef<RepBotDirector | null>(null)
    if (!engineRef.current) {
      engineRef.current = new BotEngine(R, state)
      directorRef.current = new RepBotDirector(
        engineRef.current,
        resolvedLiveliness,
        state,
        phaseRef.current,
      )
    }
    const engine = engineRef.current
    const director = directorRef.current!

    const [frame, setFrame] = useState<BotFrame>(() =>
      engine.sample(phaseRef.current),
    )

    useEffect(() => {
      director.setResting(state, clockRef.current)
    }, [director, state])

    useEffect(() => {
      director.setLiveliness(resolvedLiveliness)
    }, [director, resolvedLiveliness])

    useImperativeHandle(
      ref,
      () => ({
        react: (reaction: RepBotState = 'wide') => {
          director.react(reaction, clockRef.current)
        },
      }),
      [director],
    )

    useEffect(() => {
      if (!isAnimated) return
      const unsubscribe = subscribe((now) => {
        if (startRef.current === null) {
          startRef.current = now - (clockRef.current - phaseRef.current)
        }
        const t = now - startRef.current + phaseRef.current
        clockRef.current = t
        director.tick(t)
        setFrame(engine.sample(t))
      })
      return () => {
        unsubscribe()
        // Resume from where it paused instead of jumping ahead.
        startRef.current = null
      }
    }, [director, engine, isAnimated])

    const bodySize = size * BODY_SHARE
    const svgSize = (bodySize * VB) / R
    const offset = (size - svgSize) / 2

    return (
      <View
        style={[{ width: size, height: size }, style]}
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Svg
          width={svgSize}
          height={svgSize}
          viewBox={`${-VB} ${-VB} ${VB * 2} ${VB * 2}`}
          style={{ position: 'absolute', left: offset, top: offset }}
        >
          <Defs>
            {/* Eyes are holes cut through the body, so they clip themselves at its edge. */}
            <Mask
              id={maskId}
              maskUnits="userSpaceOnUse"
              x={-VB}
              y={-VB}
              width={VB * 2}
              height={VB * 2}
            >
              <Path d={frame.bodyPath} fill="#fff" />
              {frame.eyes.map((eye, i) => (
                <Path
                  key={i}
                  d={eye.d}
                  transform={eye.matrix}
                  opacity={eye.alpha}
                  fill="#000"
                />
              ))}
              {frame.notch ? (
                <Circle
                  cx={frame.notch.x}
                  cy={frame.notch.y}
                  r={frame.notch.r}
                  fill="#000"
                />
              ) : null}
            </Mask>

            <LinearGradient
              id={bodyGradId}
              gradientUnits="userSpaceOnUse"
              x1="0"
              y1={-R}
              x2="0"
              y2={R}
            >
              <Stop offset="0" stopColor="#FDF7E0" />
              <Stop offset="0.22" stopColor="#E9E5D3" />
              <Stop offset="0.48" stopColor="#9DA8B3" />
              <Stop offset="0.75" stopColor="#6A7886" />
              <Stop offset="1" stopColor="#4E5B68" />
            </LinearGradient>

            {frame.arcs.map((arc) => (
              <LinearGradient
                key={arc.id}
                id={`${id}-arc-${arc.id}`}
                gradientUnits="userSpaceOnUse"
                x1={arc.grad.x1}
                y1={arc.grad.y1}
                x2={arc.grad.x2}
                y2={arc.grad.y2}
              >
                {arc.grad.stops.map((color, i) => (
                  <Stop
                    key={i}
                    offset={i / Math.max(1, arc.grad.stops.length - 1)}
                    stopColor={color}
                  />
                ))}
              </LinearGradient>
            ))}

            <RadialGradient
              id={highlightId}
              gradientUnits="userSpaceOnUse"
              cx={-R * 0.16}
              cy={-R * 0.8}
              r={R * 0.9}
            >
              <Stop offset="0" stopColor="#FFF8DE" stopOpacity="0.8" />
              <Stop offset="1" stopColor="#FFF8DE" stopOpacity="0" />
            </RadialGradient>
          </Defs>

          {/* Back half of the orbit rings: drawn first so the body hides it. */}
          <G fill="none" strokeLinecap="round">
            {frame.arcs.map((arc) => (
              <Path
                key={`b${arc.id}`}
                d={arc.back}
                stroke={`url(#${id}-arc-${arc.id})`}
                strokeWidth={arc.width}
                opacity={arc.opacity}
              />
            ))}
          </G>
          {frame.dotsBehind ? renderDots(frame, bodyGradId) : null}

          {/* Opaque backing in the eye colour, so the cut-out eyes read the
              same on light and dark backgrounds. */}
          <Path
            d={frame.bodyPath}
            fill={EYE_INK}
            opacity={frame.bodyAlpha}
            // Slightly inset so it never peeks out as a dark rim at the body's
            // anti-aliased edge on light backgrounds.
            transform="scale(0.97)"
          />
          <G opacity={frame.bodyAlpha} mask={`url(#${maskId})`}>
            <Rect
              x={-VB}
              y={-VB}
              width={VB * 2}
              height={VB * 2}
              fill={`url(#${bodyGradId})`}
            />
            <Rect
              x={-VB}
              y={-VB}
              width={VB * 2}
              height={VB * 2}
              fill={`url(#${highlightId})`}
            />
          </G>

          {frame.dotsBehind ? null : renderDots(frame, bodyGradId)}

          {/* Front half of the orbit rings. */}
          <G fill="none" strokeLinecap="round">
            {frame.arcs.map((arc) => (
              <Path
                key={`f${arc.id}`}
                d={arc.front}
                stroke={`url(#${id}-arc-${arc.id})`}
                strokeWidth={arc.width}
                opacity={arc.opacity}
              />
            ))}
          </G>
        </Svg>
      </View>
    )
  }),
)

function renderDots(frame: BotFrame, bodyGradId: string) {
  return frame.dots.map((dot, i) => {
    // `depth` 0..1 is the engine's haze: far particles fade into the background.
    const opacity =
      dot.opacity * (dot.depth === undefined ? 1 : 0.35 + 0.65 * dot.depth)
    return dot.d ? (
      <Path
        key={i}
        d={dot.d}
        transform={`translate(${dot.x} ${dot.y}) rotate(${dot.rot ?? 0}) scale(${R})`}
        fill={dot.color ?? '#9DA8B3'}
        opacity={opacity}
      />
    ) : (
      <Circle
        key={i}
        cx={dot.x}
        cy={dot.y}
        r={dot.r}
        fill={dot.color ?? `url(#${bodyGradId})`}
        opacity={opacity}
      />
    )
  })
}
