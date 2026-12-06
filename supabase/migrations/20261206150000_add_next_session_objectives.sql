-- Gym Bot's "next session" objective: one target (exercise, weight, reps) for
-- the user's main lift next time they train it, shown on the home screen.
--
-- The `workout-coach` edge function writes these (service role): after each
-- saved workout (same trigger as the coach review) and on demand from the app
-- when there is no current objective. When a new workout comes in, the active
-- objective is closed as hit / missed / replaced and a new one is planned.

CREATE TABLE IF NOT EXISTS public.next_session_objectives (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  exercise_id UUID REFERENCES public.exercises(id) ON DELETE SET NULL,
  exercise_name TEXT NOT NULL,
  -- In `unit`, already rounded to a loadable weight.
  weight DOUBLE PRECISION NOT NULL CHECK (weight > 0),
  unit TEXT NOT NULL CHECK (unit IN ('kg', 'lb')),
  reps INTEGER NOT NULL CHECK (reps BETWEEN 1 AND 50),
  -- 'reps' (same weight, more reps), 'weight' (heavier), 'hold' (repeat/ease back)
  kind TEXT NOT NULL CHECK (kind IN ('reps', 'weight', 'hold')),
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (
    status IN ('active', 'hit', 'missed', 'replaced')
  ),
  -- The latest workout when this was planned; newer workouts make it stale.
  based_on_workout_id UUID REFERENCES public.workout_sessions(id) ON DELETE SET NULL,
  -- The workout that settled it (hit / missed).
  settled_by_workout_id UUID REFERENCES public.workout_sessions(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  settled_at TIMESTAMPTZ
);

-- At most one active objective per user.
CREATE UNIQUE INDEX IF NOT EXISTS idx_next_session_objectives_active
  ON public.next_session_objectives (user_id)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_next_session_objectives_user
  ON public.next_session_objectives (user_id, created_at DESC);

ALTER TABLE public.next_session_objectives ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owners read their objectives" ON public.next_session_objectives;
CREATE POLICY "Owners read their objectives"
  ON public.next_session_objectives
  FOR SELECT
  USING (auth.uid() = user_id);
