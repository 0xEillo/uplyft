import { FeedCard } from '@/components/feed-card'
import { useAuth } from '@/contexts/auth-context'
import { useProfile } from '@/contexts/profile-context'
import { useWeightUnits } from '@/hooks/useWeightUnits'
import { useWorkoutRecordHighlights } from '@/hooks/useWorkoutRecordHighlights'
import {
  database,
  OwnershipError,
  type WorkoutCommentPreviewRow,
} from '@/lib/database'
import {
  loadCoachNote,
  peekCoachNote,
  type CoachNote,
} from '@/lib/utils/coach-note-previews'
import { subscribeCoachThreadUpdates } from '@/lib/utils/coach-thread-updates'
import { getShowWarmupSets } from '@/lib/utils/create-post-settings'
import {
  loadFeedCommentPreviews,
  peekFeedCommentPreviews,
} from '@/lib/utils/feed-comment-previews'
import { formatTimeAgo, formatWorkoutForDisplay } from '@/lib/utils/formatters'
import {
  consumeWorkoutSocialUpdate,
  subscribeWorkoutSocialUpdates,
  type PendingWorkoutSocialUpdate,
  type WorkoutSocialUpdate,
} from '@/lib/utils/workout-social-updates'
import { calculateTotalVolume } from '@/lib/utils/workout-stats'
import type {
  FeedWorkoutSocial,
  Profile,
  WorkoutSessionWithDetails,
} from '@/types/database.types'
import { usePathname, useRouter } from 'expo-router'
import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import { Alert } from 'react-native'

const EMPTY_COMMENTS: WorkoutCommentPreviewRow[] = []
const EMPTY_LIKERS: Partial<Profile>[] = []

interface AsyncPrFeedCardProps {
  workout: WorkoutSessionWithDetails & {
    social?: FeedWorkoutSocial
  }
  onDeleteWorkout: (workoutId: string) => void
  isFirst?: boolean
  /** Whether a pending workout is actively being processed (vs just queued) */
  isProcessingPending?: boolean
}

/**
 * Feed card component that keeps list-item work light by consuming
 * preloaded social metadata and deferring heavier PR analysis until needed.
 */
export const AsyncPrFeedCard = memo(function AsyncPrFeedCard({
  workout,
  onDeleteWorkout,
  isFirst = false,
  isProcessingPending = false,
}: AsyncPrFeedCardProps) {
  const { user, isAnonymous } = useAuth()
  const { profile } = useProfile()
  const router = useRouter()
  const pathname = usePathname()
  const { weightUnit } = useWeightUnits()

  // Determine if this workout belongs to the current user
  const isOwnWorkout = user?.id === workout.user_id

  // Get user display info from the workout's profile data
  const userName = isOwnWorkout
    ? 'You'
    : workout.profile?.display_name || 'User'
  const avatarUrl = workout.profile?.avatar_url || null
  const userLevel =
    (isOwnWorkout
      ? profile?.overall_strength_level ?? workout.profile?.overall_strength_level
      : workout.profile?.overall_strength_level) ?? null

  // Social interaction states
  const [likeCount, setLikeCount] = useState(workout.social?.likeCount ?? 0)
  const [commentCount, setCommentCount] = useState(
    workout.social?.commentCount ?? 0,
  )
  const [isLiked, setIsLiked] = useState(workout.social?.isLiked ?? false)
  const [recentLikers, setRecentLikers] = useState<Partial<Profile>[]>(
    EMPTY_LIKERS,
  )
  const viewerId = user?.id ?? null
  // When the feed query already told us the comment count we can skip the
  // preview request entirely for posts without comments.
  const hasKnownSocial = workout.social != null
  // Keyed by workout id so a recycled list cell never shows the previous
  // workout's comments while the new preview loads.
  const [commentsState, setCommentsState] = useState<{
    workoutId: string
    comments: WorkoutCommentPreviewRow[]
  }>(() => ({
    workoutId: workout.id,
    comments:
      peekFeedCommentPreviews(workout.id, viewerId, commentCount) ??
      EMPTY_COMMENTS,
  }))
  const comments =
    commentsState.workoutId === workout.id
      ? commentsState.comments
      : peekFeedCommentPreviews(workout.id, viewerId, commentCount) ??
        EMPTY_COMMENTS

  useEffect(() => {
    if (!workout.id || workout.isPending) return
    const setForWorkout = (next: WorkoutCommentPreviewRow[]) =>
      setCommentsState((prev) =>
        prev.workoutId === workout.id && prev.comments === next
          ? prev
          : { workoutId: workout.id, comments: next },
      )

    if (hasKnownSocial && commentCount === 0) {
      setForWorkout(EMPTY_COMMENTS)
      return
    }
    const cached = peekFeedCommentPreviews(workout.id, viewerId, commentCount)
    if (cached) {
      setForWorkout(cached)
      return
    }

    let isMounted = true
    loadFeedCommentPreviews(workout.id, viewerId, commentCount)
      .then((fetched) => {
        if (isMounted) setForWorkout(fetched)
      })
      .catch((error) => {
        console.error('Error fetching comments for feed card:', error)
      })
    return () => {
      isMounted = false
    }
  }, [workout.id, workout.isPending, commentCount, viewerId, hasKnownSocial])

  // Gym Bot's comment, shown under the workout like any other comment.
  const canHaveCoachNote = !workout.isPending
  const [coachNoteState, setCoachNoteState] = useState<{
    workoutId: string
    note: CoachNote | null
  }>(() => ({
    workoutId: workout.id,
    note: canHaveCoachNote ? peekCoachNote(workout.id) ?? null : null,
  }))
  const coachNote =
    coachNoteState.workoutId === workout.id ? coachNoteState.note : null

  useEffect(() => {
    if (!canHaveCoachNote) return
    let isCancelled = false
    const load = () => {
      loadCoachNote(workout.id).then((note) => {
        if (!isCancelled) setCoachNoteState({ workoutId: workout.id, note })
      })
    }
    load()
    const unsubscribe = subscribeCoachThreadUpdates((updatedWorkoutId) => {
      if (updatedWorkoutId === workout.id) load()
    })
    return () => {
      isCancelled = true
      unsubscribe()
    }
  }, [canHaveCoachNote, workout.id])

  const coachNotePreview = useMemo(
    () =>
      coachNote
        ? {
            text: coachNote.comment.content,
            timeAgo: formatTimeAgo(coachNote.comment.created_at),
            replyCount: coachNote.replyCount,
          }
        : null,
    [coachNote],
  )

  const currentUserAsLiker = useMemo<Partial<Profile> | null>(() => {
    if (!user?.id) return null

    return {
      id: user.id,
      display_name: profile?.display_name ?? undefined,
      user_tag: profile?.user_tag ?? undefined,
      avatar_url: profile?.avatar_url ?? null,
    }
  }, [profile?.avatar_url, profile?.display_name, profile?.user_tag, user?.id])

  useEffect(() => {
    setLikeCount(workout.social?.likeCount ?? 0)
    setCommentCount(workout.social?.commentCount ?? 0)
    setIsLiked(workout.social?.isLiked ?? false)
  }, [
    workout.id,
    workout.social?.commentCount,
    workout.social?.isLiked,
    workout.social?.likeCount,
  ])

  useEffect(() => {
    // Functional update avoids an extra render on mount (list is already empty).
    setRecentLikers((prev) => (prev.length === 0 ? prev : EMPTY_LIKERS))
  }, [workout.id])

  const applySocialUpdate = useCallback(
    (
      update:
        | Pick<
            WorkoutSocialUpdate,
            | 'likeCountDelta'
            | 'commentCountDelta'
            | 'isLiked'
            | 'likerToAdd'
            | 'likerIdToRemove'
          >
        | PendingWorkoutSocialUpdate,
    ) => {
      const likeCountDelta =
        typeof update.likeCountDelta === 'number' ? update.likeCountDelta : 0
      if (likeCountDelta !== 0) {
        setLikeCount((prev) => Math.max(0, prev + likeCountDelta))
      }
      const commentCountDelta =
        typeof update.commentCountDelta === 'number'
          ? update.commentCountDelta
          : 0
      if (commentCountDelta !== 0) {
        setCommentCount((prev) => Math.max(0, prev + commentCountDelta))
      }
      if (typeof update.isLiked === 'boolean') {
        setIsLiked(update.isLiked)
      }
      if (update.likerIdToRemove) {
        setRecentLikers((prev) =>
          prev.filter((liker) => liker.id !== update.likerIdToRemove),
        )
      }
      if (update.likerToAdd?.id) {
        setRecentLikers((prev) => {
          const filtered = prev.filter((liker) => liker.id !== update.likerToAdd?.id)
          return [update.likerToAdd!, ...filtered].slice(0, 3)
        })
      }
    },
    [],
  )

  // Keep this card in sync with social changes made from other screens
  useEffect(() => {
    if (!workout.id || workout.isPending) return

    const pendingUpdate = consumeWorkoutSocialUpdate(workout.id)
    if (pendingUpdate) {
      applySocialUpdate(pendingUpdate)
    }

    const unsubscribe = subscribeWorkoutSocialUpdates((update) => {
      if (update.workoutId !== workout.id) return
      applySocialUpdate(update)
    })

    return unsubscribe
  }, [applySocialUpdate, workout.id, workout.isPending])

  // Handle like toggle
  const handleLike = useCallback(async () => {
    if (!user || !workout.id) return

    // Block anonymous users from liking
    if (isAnonymous) {
      router.push('/(auth)/create-account')
      return
    }

    try {
      if (isLiked) {
        await database.workoutLikes.unlike(workout.id, user.id)
        setIsLiked(false)
        setLikeCount((prev) => Math.max(0, prev - 1))
        setRecentLikers((prev) =>
          prev.filter((liker) => liker.id !== user.id),
        )
      } else {
        await database.workoutLikes.like(workout.id, user.id)
        setIsLiked(true)
        setLikeCount((prev) => prev + 1)
        if (currentUserAsLiker?.id) {
          setRecentLikers((prev) => {
            const filtered = prev.filter(
              (liker) => liker.id !== currentUserAsLiker.id,
            )
            return [currentUserAsLiker, ...filtered].slice(0, 3)
          })
        }
      }
    } catch (error) {
      console.error('Error toggling like:', error)
    }
  }, [
    user,
    workout.id,
    isLiked,
    isAnonymous,
    router,
    currentUserAsLiker,
  ])

  // Handle comment - navigate to comments screen
  const handleComment = useCallback(() => {
    router.push({
      pathname: '/workout-comments/[workoutId]',
      params: {
        workoutId: workout.id,
        returnTo: pathname,
      },
    })
  }, [workout.id, pathname, router])

  const exercises = useMemo(
    () =>
      formatWorkoutForDisplay(workout, weightUnit, {
        hideWarmupSets: !getShowWarmupSets(),
        limit: 5,
        includeSetDetails: false,
      }),
    [weightUnit, workout],
  )

  const totalSetCount = useMemo(
    () =>
      workout.feed_preview?.totalSetCount ??
      workout.workout_exercises?.reduce(
        (sum, exercise) => sum + (exercise.sets?.length || 0),
        0,
      ) ??
      0,
    [workout.feed_preview?.totalSetCount, workout.workout_exercises],
  )

  const feedStats = useMemo(
    () => ({
      sets: totalSetCount,
      records:
        typeof workout.record_count === 'number' ? workout.record_count : 0,
      durationSeconds: workout.duration ?? undefined,
      volume:
        workout.feed_preview?.totalVolumeKg ??
        calculateTotalVolume(workout, 'kg'),
    }),
    [totalSetCount, workout],
  )

  const handleUserPress = useCallback(() => {
    if (!workout.user_id) return
    router.push(`/user/${workout.user_id}`)
  }, [workout.user_id, router])

  const handleEdit = useCallback(() => {
    if (!isOwnWorkout) return
    router.push(`/edit-workout/${workout.id}`)
  }, [isOwnWorkout, workout.id, router])

  const handleDelete = useCallback(async () => {
    if (!isOwnWorkout || !user?.id) return

    // FeedCard already shows confirmation - this is the "confirmed" callback
    try {
      await database.workoutSessions.delete(workout.id, user.id)
      onDeleteWorkout(workout.id)
    } catch (error) {
      console.error('Error deleting workout:', error)
      if (error instanceof OwnershipError) {
        Alert.alert('Access denied', error.message)
        return
      }
      Alert.alert('Error', 'Failed to delete workout. Please try again.')
    }
  }, [isOwnWorkout, onDeleteWorkout, user?.id, workout.id])

  const handleCreateRoutine = useCallback(() => {
    router.push({
      pathname: '/create-routine',
      params: { from: workout.id },
    })
  }, [workout.id, router])

  const handleCardPress = useCallback(() => {
    router.push({
      pathname: '/workout/[workoutId]',
      params: {
        workoutId: workout.id,
        returnTo: pathname,
      },
    })
  }, [workout.id, router, pathname])

  const handleRoutinePress = useCallback(() => {
    if (workout.routine?.id) {
      router.push({
        pathname: '/routine/[routineId]',
        params: { routineId: workout.routine.id },
      })
    }
  }, [workout.routine, router])

  const commentPreviews = useMemo(() => {
    return comments.map((c) => ({
      id: c.id,
      username: c.profile?.display_name || c.profile?.user_tag || 'User',
      userAvatar: c.profile?.avatar_url,
      text: c.content,
      timeAgo: formatTimeAgo(c.created_at),
      likeCount: c.likeCount ?? 0,
      isLiked: c.isLiked ?? false,
    }))
  }, [comments])

  // Check if this is a pending placeholder workout
  const isPending = workout.isPending === true

  // Record details are only computed once the user shows intent to see them
  // (swiping the card or tapping the Records stat).
  const [recordsRequested, setRecordsRequested] = useState(false)
  useEffect(() => {
    setRecordsRequested(false)
  }, [workout.id])
  const handleRecordsRequested = useCallback(() => {
    setRecordsRequested(true)
  }, [])
  const recordHighlights = useWorkoutRecordHighlights(
    workout,
    recordsRequested,
  )

  return (
    <FeedCard
      userName={userName}
      userAvatar={avatarUrl || ''}
      userLevel={userLevel}
      timeAgo={isPending ? 'Just now' : formatTimeAgo(workout.created_at)}
      workoutTitle={
        isPending
          ? (workout as any).title || 'Workout'
          : workout.type || workout.notes?.split('\n')[0] || 'Workout Session'
      }
      workoutDescription={isPending ? null : workout.notes}
      workoutImageUrl={
        isPending ? (workout as any).imageUrl || null : workout.image_url
      }
      workoutSong={workout.song ?? null}
      exercises={exercises}
      totalExerciseCount={
        workout.feed_preview?.totalExerciseCount ||
        workout.workout_exercises?.length ||
        0
      }
      stats={feedStats}
      userId={workout.user_id}
      workoutId={workout.id}
      workout={isPending ? undefined : workout}
      onUserPress={workout.user_id ? handleUserPress : undefined}
      onCardPress={isPending ? undefined : handleCardPress}
      onEdit={isPending || !isOwnWorkout ? undefined : handleEdit}
      onDelete={isPending || !isOwnWorkout ? undefined : handleDelete}
      onCreateRoutine={isPending ? undefined : handleCreateRoutine}
      onRoutinePress={handleRoutinePress}
      isPending={isPending}
      isProcessingPending={isProcessingPending}
      likeCount={likeCount}
      commentCount={
        commentCount + (coachNote ? 1 + coachNote.replyCount : 0)
      }
      isLiked={isLiked}
      onLike={handleLike}
      onComment={handleComment}
      isFirst={isFirst}
      recentLikers={recentLikers}
      comments={commentPreviews}
      coachNote={coachNotePreview}
      currentUserAvatar={profile?.avatar_url}
      recordHighlights={recordHighlights}
      onRecordsRequested={
        isPending || feedStats.records <= 0 ? undefined : handleRecordsRequested
      }
    />
  )
})
