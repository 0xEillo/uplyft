-- Rep AI coach comments on workouts.
--
-- After a workout finishes saving, the `workout-coach` edge function looks at
-- it and, only when there is something worth saying, leaves a short coach
-- comment. The owner can reply and the coach answers in the same thread.
--
-- Coach comments are public like any other comment (visible to whoever can
-- see the workout), but live in their own table so the bot needs no profile
-- and stays out of likes, mentions and comment notifications.

-- 1) Thread messages ---------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.workout_coach_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workout_id UUID NOT NULL REFERENCES public.workout_sessions(id) ON DELETE CASCADE,
  -- The workout owner (the only person who can reply to the coach).
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('coach', 'user')),
  content TEXT NOT NULL CHECK (
    length(trim(content)) > 0 AND length(content) <= 2000
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_workout_coach_messages_workout
  ON public.workout_coach_messages (workout_id, created_at);

CREATE INDEX IF NOT EXISTS idx_workout_coach_messages_user
  ON public.workout_coach_messages (user_id, created_at DESC);

ALTER TABLE public.workout_coach_messages ENABLE ROW LEVEL SECURITY;

-- Writes go through the edge function (service role) so the coach always
-- answers in order. Anyone who can see the workout can read the thread; the
-- owner can delete it to dismiss it.
DROP POLICY IF EXISTS "Owners read their coach threads" ON public.workout_coach_messages;
DROP POLICY IF EXISTS "Coach threads visible when workout is viewable" ON public.workout_coach_messages;
CREATE POLICY "Coach threads visible when workout is viewable"
  ON public.workout_coach_messages
  FOR SELECT
  USING (
    auth.uid() = user_id OR
    EXISTS (
      SELECT 1
      FROM public.workout_sessions ws
      WHERE ws.id = workout_coach_messages.workout_id
        AND public.can_view_user_content(ws.user_id)
    )
  );

DROP POLICY IF EXISTS "Owners delete their coach threads" ON public.workout_coach_messages;
CREATE POLICY "Owners delete their coach threads"
  ON public.workout_coach_messages
  FOR DELETE
  USING (auth.uid() = user_id);

-- 2) One review per workout --------------------------------------------------
-- Records the coach's decision (even "nothing to say") so a workout is only
-- ever judged once, however many times the trigger or client asks.

CREATE TABLE IF NOT EXISTS public.workout_coach_reviews (
  workout_id UUID PRIMARY KEY REFERENCES public.workout_sessions(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'commented', 'skipped', 'failed')
  ),
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_workout_coach_reviews_user
  ON public.workout_coach_reviews (user_id, created_at DESC);

DROP TRIGGER IF EXISTS workout_coach_reviews_set_updated_at ON public.workout_coach_reviews;
CREATE TRIGGER workout_coach_reviews_set_updated_at
  BEFORE UPDATE ON public.workout_coach_reviews
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.workout_coach_reviews ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owners read their coach reviews" ON public.workout_coach_reviews;
CREATE POLICY "Owners read their coach reviews"
  ON public.workout_coach_reviews
  FOR SELECT
  USING (auth.uid() = user_id);

-- 3) Notification type -------------------------------------------------------
-- The `proactive_coach_` prefix means push and the in-app list already render
-- it from metadata (title, body, route), including on older app builds.

ALTER TABLE public.notifications
  DROP CONSTRAINT IF EXISTS notifications_type_check;

ALTER TABLE public.notifications
  ADD CONSTRAINT notifications_type_check CHECK (
    type IN (
      'workout_like',
      'workout_comment',
      'workout_comment_reply',
      'workout_comment_like',
      'workout_comment_mention',
      'followed_workout_post',
      'follow_request_received',
      'follow_request_approved',
      'follow_request_declined',
      'follow_received',
      'trial_reminder',
      'retention_scheduled_workout',
      'retention_streak_protection',
      'retention_inactivity',
      'retention_weekly_recap',
      'retention_milestone',
      'proactive_coach_workout_day_morning',
      'proactive_coach_missed_workout',
      'proactive_coach_comeback',
      'proactive_coach_post_workout_followup',
      'proactive_coach_workout_comment'
    )
  );

-- 4) Ask the coach once a workout has finished saving ------------------------
-- parse-workout inserts the session with is_processing = true and flips it to
-- false once every exercise and set is written, so that is the moment the
-- workout is complete enough to review.

CREATE OR REPLACE FUNCTION public.request_workout_coach_review()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  project_url TEXT;
  service_role_key TEXT;
BEGIN
  -- Old workouts logged late (e.g. offline backfills) don't get comments.
  IF NEW.date IS NOT NULL AND NEW.date < NOW() - INTERVAL '3 days' THEN
    RETURN NEW;
  END IF;

  BEGIN
    SELECT decrypted_secret INTO project_url
    FROM vault.decrypted_secrets
    WHERE name IN ('project_url', 'supabase_url')
    ORDER BY CASE name WHEN 'project_url' THEN 0 ELSE 1 END
    LIMIT 1;

    SELECT decrypted_secret INTO service_role_key
    FROM vault.decrypted_secrets
    WHERE name IN ('service_role_key', 'supabase_service_role_key')
    ORDER BY CASE name WHEN 'service_role_key' THEN 0 ELSE 1 END
    LIMIT 1;

    IF coalesce(project_url, '') = '' OR coalesce(service_role_key, '') = '' THEN
      RETURN NEW;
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
      body := jsonb_build_object('action', 'review', 'workoutId', NEW.id),
      timeout_milliseconds := 60000
    );
  EXCEPTION WHEN OTHERS THEN
    -- Never let the coach break saving a workout.
    RAISE WARNING 'request_workout_coach_review failed: %', SQLERRM;
  END;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.request_workout_coach_review() FROM PUBLIC;

DROP TRIGGER IF EXISTS workout_sessions_request_coach_review ON public.workout_sessions;
CREATE TRIGGER workout_sessions_request_coach_review
  AFTER UPDATE OF is_processing ON public.workout_sessions
  FOR EACH ROW
  WHEN (OLD.is_processing IS TRUE AND NEW.is_processing IS FALSE)
  EXECUTE FUNCTION public.request_workout_coach_review();
