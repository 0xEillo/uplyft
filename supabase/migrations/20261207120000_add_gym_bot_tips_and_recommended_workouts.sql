-- Gym Bot on the Today (profile) tab:
--
--   gym_bot_daily_tips     One tip per user per local day. Written by the
--                          `workout-coach` edge function: in bulk each morning
--                          (pg_cron, hourly, picks up users whose local time is
--                          early morning) and on demand when the app finds no
--                          tip for today.
--   recommended_workouts   The session Gym Bot plans after every saved workout
--                          (same trigger as the coach review and next-session
--                          objective). At most one active plan per user.
--
-- Both are written with the service role only; owners can read their rows.

-- ---------------------------------------------------------------------------
-- Daily tips
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.gym_bot_daily_tips (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  -- The user's local calendar day the tip is for.
  tip_date DATE NOT NULL,
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80),
  body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 400),
  -- 'scheduled' (morning job), 'on_demand' (app asked), 'fallback' (rules, no model).
  source TEXT NOT NULL DEFAULT 'scheduled' CHECK (
    source IN ('scheduled', 'on_demand', 'fallback')
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, tip_date)
);

CREATE INDEX IF NOT EXISTS idx_gym_bot_daily_tips_user
  ON public.gym_bot_daily_tips (user_id, tip_date DESC);

ALTER TABLE public.gym_bot_daily_tips ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owners read their tips" ON public.gym_bot_daily_tips;
CREATE POLICY "Owners read their tips"
  ON public.gym_bot_daily_tips
  FOR SELECT
  USING (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- Recommended next workout
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.recommended_workouts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 60),
  -- Muscle groups it trains, e.g. {Chest,Back,Shoulders}.
  focus TEXT[] NOT NULL DEFAULT '{}',
  estimated_minutes INTEGER NOT NULL CHECK (estimated_minutes BETWEEN 10 AND 180),
  -- [{exercise_id, name, sets, reps_min, reps_max, target_weight, target_reps}]
  -- target_weight is in `unit`, already loadable; null for bodyweight/new lifts.
  exercises JSONB NOT NULL,
  unit TEXT NOT NULL CHECK (unit IN ('kg', 'lb')),
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (
    status IN ('active', 'completed', 'replaced')
  ),
  -- The latest workout when this was planned; newer workouts make it stale.
  based_on_workout_id UUID REFERENCES public.workout_sessions(id) ON DELETE SET NULL,
  -- The workout that followed it, when the user did (most of) the plan.
  completed_by_workout_id UUID REFERENCES public.workout_sessions(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  settled_at TIMESTAMPTZ
);

-- At most one active plan per user.
CREATE UNIQUE INDEX IF NOT EXISTS idx_recommended_workouts_active
  ON public.recommended_workouts (user_id)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_recommended_workouts_user
  ON public.recommended_workouts (user_id, created_at DESC);

ALTER TABLE public.recommended_workouts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owners read their recommended workouts" ON public.recommended_workouts;
CREATE POLICY "Owners read their recommended workouts"
  ON public.recommended_workouts
  FOR SELECT
  USING (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- Morning tip job
-- ---------------------------------------------------------------------------

-- Users due a tip right now: trained in the last 30 days, have had a tip in
-- the last 14 days (i.e. they open the Today tab on an app version that shows
-- it; their first tip is written on demand), their local hour is within
-- [p_from_hour, p_to_hour], and they have no tip for their local today.
-- Timezone comes from retention_push_preferences (kept fresh by the app when
-- it asks for a tip); unknown or invalid zones fall back to UTC.
CREATE OR REPLACE FUNCTION public.gym_bot_tip_candidates(
  p_from_hour INTEGER,
  p_to_hour INTEGER,
  p_limit INTEGER
)
RETURNS TABLE (user_id UUID, timezone TEXT, local_date DATE)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH active AS (
    SELECT DISTINCT ws.user_id
    FROM public.workout_sessions ws
    WHERE ws.date >= NOW() - INTERVAL '30 days'
      AND ws.is_processing = false
      AND EXISTS (
        SELECT 1
        FROM public.gym_bot_daily_tips recent
        WHERE recent.user_id = ws.user_id
          AND recent.created_at >= NOW() - INTERVAL '14 days'
      )
  ),
  zoned AS (
    SELECT
      a.user_id,
      CASE
        WHEN p.timezone IS NOT NULL
          AND EXISTS (SELECT 1 FROM pg_timezone_names z WHERE z.name = p.timezone)
        THEN p.timezone
        ELSE 'UTC'
      END AS timezone
    FROM active a
    LEFT JOIN public.retention_push_preferences p ON p.user_id = a.user_id
  ),
  local_now AS (
    SELECT z.user_id, z.timezone, (NOW() AT TIME ZONE z.timezone) AS local_ts
    FROM zoned z
  )
  SELECT l.user_id, l.timezone, l.local_ts::date AS local_date
  FROM local_now l
  WHERE EXTRACT(HOUR FROM l.local_ts) BETWEEN p_from_hour AND p_to_hour
    AND NOT EXISTS (
      SELECT 1
      FROM public.gym_bot_daily_tips t
      WHERE t.user_id = l.user_id
        AND t.tip_date = l.local_ts::date
    )
  ORDER BY l.user_id
  LIMIT p_limit;
$$;

REVOKE ALL ON FUNCTION public.gym_bot_tip_candidates(INTEGER, INTEGER, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.gym_bot_tip_candidates(INTEGER, INTEGER, INTEGER) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gym_bot_tip_candidates(INTEGER, INTEGER, INTEGER) TO service_role;

-- Same vault secrets and auth as the other schedulers
-- (see 20260505143000_scheduler_service_role_only.sql).
CREATE OR REPLACE FUNCTION public.invoke_gym_bot_tips_scheduler()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  project_url TEXT;
  service_role_key TEXT;
BEGIN
  SELECT decrypted_secret
  INTO project_url
  FROM vault.decrypted_secrets
  WHERE name IN ('project_url', 'supabase_url')
  ORDER BY CASE name WHEN 'project_url' THEN 0 ELSE 1 END
  LIMIT 1;

  IF project_url IS NULL OR project_url = '' THEN
    RAISE EXCEPTION 'Missing vault secret: project_url (or supabase_url).';
  END IF;

  SELECT decrypted_secret
  INTO service_role_key
  FROM vault.decrypted_secrets
  WHERE name IN ('service_role_key', 'supabase_service_role_key')
  ORDER BY CASE name WHEN 'service_role_key' THEN 0 ELSE 1 END
  LIMIT 1;

  IF service_role_key IS NULL OR service_role_key = '' THEN
    RAISE EXCEPTION 'Missing vault secret: service_role_key (or supabase_service_role_key).';
  END IF;

  IF RIGHT(project_url, 1) = '/' THEN
    project_url := LEFT(project_url, LENGTH(project_url) - 1);
  END IF;

  PERFORM net.http_post(
    url := project_url || '/functions/v1/workout-coach',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || service_role_key
    ),
    body := jsonb_build_object('action', 'tips_batch')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.invoke_gym_bot_tips_scheduler() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.invoke_gym_bot_tips_scheduler() FROM anon, authenticated;

DO $$
DECLARE
  existing_job_id BIGINT;
BEGIN
  SELECT jobid
  INTO existing_job_id
  FROM cron.job
  WHERE jobname = 'gym-bot-daily-tips-hourly'
  LIMIT 1;

  IF existing_job_id IS NOT NULL THEN
    PERFORM cron.unschedule(existing_job_id);
  END IF;
END;
$$;

-- Hourly, so every timezone gets its tip in its own early morning.
SELECT cron.schedule(
  'gym-bot-daily-tips-hourly',
  '17 * * * *',
  $$SELECT public.invoke_gym_bot_tips_scheduler();$$
);
