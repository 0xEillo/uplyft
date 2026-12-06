import { BaseNavbar, NavbarIsland } from '@/components/base-navbar'
import { CoachCommentRow, CoachTypingRow } from '@/components/coach-comment-row'
import { LiquidGlassSurface } from '@/components/liquid-glass-surface'
import { AnalyticsEvents } from '@/constants/analytics-events'
import { useAnalytics } from '@/contexts/analytics-context'
import { useAuth } from '@/contexts/auth-context'
import { useProfile } from '@/contexts/profile-context'
import { useThemedColors } from '@/hooks/useThemedColors'
import { useWeightUnits } from '@/hooks/useWeightUnits'
import {
  CoachReplyError,
  deleteCoachThread,
  fetchCoachThread,
  replyToCoach,
} from '@/lib/api/workout-coach'
import { database } from '@/lib/database'
import { supabase } from '@/lib/supabase'
import { formatTimeAgo } from '@/lib/utils/formatters'
import { subscribeCoachThreadUpdates } from '@/lib/utils/coach-thread-updates'
import { publishWorkoutSocialUpdate } from '@/lib/utils/workout-social-updates'
import {
  Profile,
  WorkoutCoachMessage,
  WorkoutComment,
} from '@/types/database.types'
import { Ionicons } from '@expo/vector-icons'
import { useNavigation } from '@react-navigation/native'
import {
  useLocalSearchParams,
  usePathname,
  useRouter,
  useSegments,
} from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

interface CommentWithProfile extends WorkoutComment {
  profile?: Profile
}

type MentionableProfile = Pick<
  Profile,
  'id' | 'display_name' | 'user_tag' | 'avatar_url'
>

interface CommentListItem {
  comment: CommentWithProfile
  depth: number
}

/**
 * Rows in the list: Gym Bot's thread (pinned first), then the other
 * comments.
 */
type ListItem =
  | { type: 'comment'; key: string; item: CommentListItem }
  | {
      type: 'coach'
      key: string
      message: WorkoutCoachMessage
      depth: 0 | 1
      pending?: boolean
    }
  | { type: 'coach-typing'; key: string }

interface ActiveMention {
  start: number
  query: string
}

const MAX_REPLY_DEPTH = 2
const MAX_MENTION_SUGGESTIONS = 5

function getActiveMention(text: string): ActiveMention | null {
  const match = /(^|\s)@([a-z0-9_]*)$/i.exec(text)
  if (!match || match.index === undefined) {
    return null
  }

  return {
    start: match.index + (match[1]?.length || 0),
    query: (match[2] || '').toLowerCase(),
  }
}

function getReplyMentionTag(comment: CommentWithProfile) {
  const preferredTag = comment.profile?.user_tag?.trim()
  if (preferredTag) {
    return preferredTag
  }

  const displayName = comment.profile?.display_name?.trim() || 'user'
  return displayName.replace(/\s+/g, '').toLowerCase()
}

function flattenComments(
  comments: CommentWithProfile[],
  maxDepth = MAX_REPLY_DEPTH,
) {
  if (!comments.length) {
    return [] as CommentListItem[]
  }

  const commentsById = new Map(comments.map((comment) => [comment.id, comment]))
  const childrenByParent = new Map<string | null, CommentWithProfile[]>()

  comments.forEach((comment) => {
    const parentId =
      comment.parent_comment_id && commentsById.has(comment.parent_comment_id)
        ? comment.parent_comment_id
        : null

    const existingChildren = childrenByParent.get(parentId) || []
    existingChildren.push(comment)
    childrenByParent.set(parentId, existingChildren)
  })

  childrenByParent.forEach((threadComments) => {
    threadComments.sort((a, b) => a.created_at.localeCompare(b.created_at))
  })

  const flattened: CommentListItem[] = []
  const visited = new Set<string>()

  const walkThread = (comment: CommentWithProfile, depth: number) => {
    if (visited.has(comment.id)) {
      return
    }

    visited.add(comment.id)
    flattened.push({
      comment,
      depth,
    })

    const children = childrenByParent.get(comment.id) || []
    children.forEach((childComment) => {
      walkThread(childComment, Math.min(depth + 1, maxDepth))
    })
  }

  ;(childrenByParent.get(null) || []).forEach((rootComment) => {
    walkThread(rootComment, 0)
  })

  // Handle any edge-cases (cycles/orphans) defensively.
  comments.forEach((comment) => {
    if (!visited.has(comment.id)) {
      walkThread(comment, 0)
    }
  })

  return flattened
}

const DEBUG_NAV = false

function logNav(_event: string, _details?: Record<string, unknown>) {
  if (!DEBUG_NAV) return
}

function normalizeReturnToParam(
  rawReturnTo: string | string[] | undefined,
): string | undefined {
  if (!rawReturnTo) return undefined

  const value = Array.isArray(rawReturnTo) ? rawReturnTo[0] : rawReturnTo
  if (!value) return undefined

  try {
    const decoded = decodeURIComponent(value)
    if (!decoded.startsWith('/')) return undefined
    if (decoded.startsWith('/workout-comments/')) return undefined
    return decoded
  } catch {
    return undefined
  }
}

export default function WorkoutCommentsScreen() {
  const { workoutId, returnTo } = useLocalSearchParams<{
    workoutId: string
    returnTo?: string | string[]
  }>()
  const { user, isAnonymous } = useAuth()
  const { profile } = useProfile()
  const { trackEvent } = useAnalytics()
  const router = useRouter()
  const pathname = usePathname()
  const segments = useSegments()
  const navigation = useNavigation()
  const colors = useThemedColors()
  const insets = useSafeAreaInsets()
  const normalizedReturnTo = normalizeReturnToParam(returnTo)
  const backAttemptRef = useRef(0)
  const inputRef = useRef<TextInput>(null)

  const [comments, setComments] = useState<CommentWithProfile[]>([])
  const [commentLikeCounts, setCommentLikeCounts] = useState<
    Record<string, number>
  >({})
  const [likedCommentIds, setLikedCommentIds] = useState<Set<string>>(
    new Set(),
  )
  const [isLoading, setIsLoading] = useState(true)
  const [isPosting, setIsPosting] = useState(false)
  const [commentText, setCommentText] = useState('')
  const [mentionableFollowers, setMentionableFollowers] = useState<
    MentionableProfile[]
  >([])
  const [inputHeight, setInputHeight] = useState(0)
  const [replyTarget, setReplyTarget] = useState<CommentWithProfile | null>(
    null,
  )
  const [isKeyboardVisible, setIsKeyboardVisible] = useState(false)
  const { weightUnit } = useWeightUnits()
  const listRef = useRef<FlatList<ListItem>>(null)
  // Gym Bot's thread on this workout (empty unless the coach commented).
  const [coachMessages, setCoachMessages] = useState<WorkoutCoachMessage[]>([])
  const [pendingCoachReply, setPendingCoachReply] =
    useState<WorkoutCoachMessage | null>(null)
  const [coachReplySelected, setIsCoachReplyActive] = useState(false)
  const [coachThreadLoaded, setCoachThreadLoaded] = useState(false)
  // Guests can only talk to the coach.
  const isCoachReplyActive = coachReplySelected || isAnonymous
  const flattenedComments = useMemo(
    () => flattenComments(comments),
    [comments],
  )
  const hasCoachThread = coachMessages.some((m) => m.role === 'coach')
  // Anyone can read the coach's comments; only the workout owner replies.
  const canReplyToCoach =
    hasCoachThread && Boolean(user?.id) && coachMessages[0]?.user_id === user?.id
  const listItems = useMemo<ListItem[]>(() => {
    const items: ListItem[] = []
    if (hasCoachThread) {
      coachMessages.forEach((message, index) => {
        items.push({
          type: 'coach',
          key: `coach-${message.id}`,
          message,
          depth: index === 0 ? 0 : 1,
        })
      })
      if (pendingCoachReply) {
        items.push({
          type: 'coach',
          key: `coach-${pendingCoachReply.id}`,
          message: pendingCoachReply,
          depth: 1,
          pending: true,
        })
        items.push({ type: 'coach-typing', key: 'coach-typing' })
      }
    }
    if (!isAnonymous) {
      flattenedComments.forEach((item) => {
        items.push({ type: 'comment', key: item.comment.id, item })
      })
    }
    return items
  }, [
    coachMessages,
    flattenedComments,
    hasCoachThread,
    isAnonymous,
    pendingCoachReply,
  ])
  const activeMention = useMemo(
    () => getActiveMention(commentText),
    [commentText],
  )
  const mentionSuggestions = useMemo(() => {
    if (!activeMention) {
      return []
    }

    const query = activeMention.query
    return mentionableFollowers
      .filter((mentionable) => {
        const tag = mentionable.user_tag.toLowerCase()
        const displayName = mentionable.display_name.toLowerCase()
        return !query || tag.startsWith(query) || displayName.includes(query)
      })
      .slice(0, MAX_MENTION_SUGGESTIONS)
  }, [activeMention, mentionableFollowers])

  const styles = createStyles(colors)

  // Guests can't use social comments, but they can read and reply to Gym Bot's
  // comments on their own workout. Send them to sign up only when
  // there's no coach thread here.
  useEffect(() => {
    if (isAnonymous && coachThreadLoaded && !hasCoachThread) {
      logNav('Anonymous user redirecting to create-account', {
        pathname,
        segments: segments.join('/'),
      })
      router.replace('/(auth)/create-account')
    }
  }, [
    coachThreadLoaded,
    hasCoachThread,
    isAnonymous,
    pathname,
    router,
    segments,
  ])

  useEffect(() => {
    logNav('Mounted comments screen', {
      workoutId,
      returnTo,
      normalizedReturnTo,
      pathname,
      segments: segments.join('/'),
      canGoBack: router.canGoBack(),
    })
    return () => {
      logNav('Unmounted comments screen', {
        workoutId,
        pathname,
      })
    }
  }, [normalizedReturnTo, pathname, returnTo, router, segments, workoutId])

  useEffect(() => {
    logNav('Route changed while comments mounted', {
      pathname,
      segments: segments.join('/'),
      canGoBack: router.canGoBack(),
    })
  }, [pathname, router, segments])

  useEffect(() => {
    const unsubscribeState = navigation.addListener('state', () => {
      const navState = navigation.getState()
      if (!navState || !navState.routes) return
      const activeRoute = navState.routes[navState.index]
      logNav('Navigation state event', {
        activeRouteName: (activeRoute as any)?.name,
        activeRouteKey: (activeRoute as any)?.key,
        index: navState.index,
        routeCount: navState.routes.length,
        routeNames: navState.routes.map((route: any) => route.name),
      })
    })
    const unsubscribeBeforeRemove = navigation.addListener(
      'beforeRemove',
      (event) => {
        logNav('beforeRemove event', {
          actionType: event.data.action.type,
          target: event.target,
        })
      },
    )
    const unsubscribeFocus = navigation.addListener('focus', () => {
      logNav('focus event', {
        pathname,
        segments: segments.join('/'),
      })
    })
    const unsubscribeBlur = navigation.addListener('blur', () => {
      logNav('blur event', {
        pathname,
        segments: segments.join('/'),
      })
    })

    return () => {
      unsubscribeState()
      unsubscribeBeforeRemove()
      unsubscribeFocus()
      unsubscribeBlur()
    }
  }, [navigation, pathname, segments])

  useEffect(() => {
    const keyboardWillShowListener = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      () => setIsKeyboardVisible(true),
    )
    const keyboardWillHideListener = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => setIsKeyboardVisible(false),
    )

    return () => {
      keyboardWillShowListener.remove()
      keyboardWillHideListener.remove()
    }
  }, [])

  // Fetch comments
  useEffect(() => {
    if (workoutId) {
      trackEvent(AnalyticsEvents.WORKOUT_COMMENTS_VIEWED, { workout_id: workoutId })
    }
  }, [workoutId, trackEvent])

  useEffect(() => {
    if (!workoutId) return

    const fetchComments = async () => {
      try {
        logNav('Fetching comments start', {
          workoutId,
        })
        setIsLoading(true)
        const commentsData = await database.workoutComments.listByWorkout(
          workoutId,
        )

        // Fetch profiles for all comment authors
        const uniqueUserIds = [...new Set(commentsData.map((c) => c.user_id))]
        const commentIds = commentsData.map((comment) => comment.id)

        const profilesPromise = uniqueUserIds.length
          ? supabase.from('profiles').select('*').in('id', uniqueUserIds)
          : Promise.resolve({ data: [] as Profile[], error: null })

        const [profilesResult, commentLikeCountMap, likedCommentIdsResult] =
          await Promise.all([
            profilesPromise,
            database.workoutCommentLikes.getCounts(commentIds),
            user?.id
              ? database.workoutCommentLikes.getLikedCommentIds(
                  commentIds,
                  user.id,
                )
              : Promise.resolve([] as string[]),
          ])

        if (profilesResult.error) {
          throw profilesResult.error
        }

        const profileMap = new Map(
          ((profilesResult.data as Profile[] | null) || []).map((p) => [
            p.id,
            p,
          ]),
        )

        const commentsWithProfiles = commentsData.map((comment) => ({
          ...comment,
          profile: profileMap.get(comment.user_id),
        }))

        setComments(commentsWithProfiles)
        setCommentLikeCounts(commentLikeCountMap)
        setLikedCommentIds(new Set(likedCommentIdsResult))
        setReplyTarget((currentReplyTarget) => {
          if (!currentReplyTarget) {
            return null
          }

          return commentsWithProfiles.some(
            (comment) => comment.id === currentReplyTarget.id,
          )
            ? currentReplyTarget
            : null
        })
        logNav('Fetching comments success', {
          workoutId,
          commentCount: commentsWithProfiles.length,
          uniqueAuthors: uniqueUserIds.length,
        })
      } catch (error) {
        logNav('Fetching comments failed', {
          workoutId,
          error: error instanceof Error ? error.message : String(error),
        })
        console.error('Error fetching comments:', error)
        Alert.alert('Error', 'Failed to load comments')
      } finally {
        setIsLoading(false)
      }
    }

    fetchComments()
  }, [workoutId, user?.id])

  // Gym Bot's thread: loaded alongside the comments and refreshed when a new
  // coach comment lands while the screen is open.
  useEffect(() => {
    if (!workoutId || !user?.id) return
    let isCancelled = false

    const loadCoachThread = () => {
      fetchCoachThread(workoutId)
        .then((messages) => {
          if (!isCancelled) setCoachMessages(messages)
        })
        .catch((error) => {
          console.warn('Error fetching coach thread:', error)
        })
        .finally(() => {
          if (!isCancelled) setCoachThreadLoaded(true)
        })
    }

    loadCoachThread()
    const unsubscribe = subscribeCoachThreadUpdates((updatedWorkoutId) => {
      if (updatedWorkoutId === workoutId) loadCoachThread()
    })

    return () => {
      isCancelled = true
      unsubscribe()
    }
  }, [workoutId, user?.id])

  useEffect(() => {
    if (!user?.id) {
      setMentionableFollowers([])
      return
    }

    let isCancelled = false

    const fetchMentionableFollowers = async () => {
      try {
        const rows = await database.follows.listFollowers(user.id, 100)
        if (isCancelled) {
          return
        }

        const seen = new Set<string>()
        const followers = rows
          .map((row) => row.follower)
          .filter((follower): follower is MentionableProfile =>
            Boolean(follower?.id && follower.user_tag),
          )
          .filter((follower) => {
            if (seen.has(follower.id)) {
              return false
            }

            seen.add(follower.id)
            return true
          })

        setMentionableFollowers(followers)
      } catch (error) {
        console.error('Error fetching mentionable followers:', error)
        if (!isCancelled) {
          setMentionableFollowers([])
        }
      }
    }

    fetchMentionableFollowers()

    return () => {
      isCancelled = true
    }
  }, [user?.id])

  const handleStartCoachReply = useCallback(() => {
    setReplyTarget(null)
    setIsCoachReplyActive(true)
    // Replies to the coach don't carry an @mention.
    setCommentText((previousText) =>
      previousText.replace(/^@[a-z0-9_]+\s*/i, ''),
    )
    requestAnimationFrame(() => {
      inputRef.current?.focus()
    })
  }, [])

  const handleCancelCoachReply = useCallback(() => {
    setIsCoachReplyActive(false)
  }, [])

  const handleRemoveCoachThread = useCallback(() => {
    if (!workoutId) return
    Alert.alert(
      "Remove Gym Bot's comment?",
      'This deletes the coach comment and your replies to it.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            const previous = coachMessages
            setCoachMessages([])
            setIsCoachReplyActive(false)
            try {
              await deleteCoachThread(workoutId)
            } catch (error) {
              console.error('Error removing coach thread:', error)
              setCoachMessages(previous)
              Alert.alert('Error', "Couldn't remove the comment")
            }
          },
        },
      ],
    )
  }, [coachMessages, workoutId])

  const handleStartReply = useCallback((comment: CommentWithProfile) => {
    const mentionPrefix = `@${getReplyMentionTag(comment)}`
    setIsCoachReplyActive(false)
    setReplyTarget(comment)
    setCommentText((previousText) => {
      const trimmed = previousText.trim()
      if (!trimmed) {
        return `${mentionPrefix} `
      }

      if (
        trimmed.startsWith(`${mentionPrefix} `) ||
        trimmed === mentionPrefix
      ) {
        return previousText
      }

      return `${mentionPrefix} ${trimmed}`
    })

    requestAnimationFrame(() => {
      inputRef.current?.focus()
    })
  }, [])

  const handleCommentTextChange = useCallback(
    (value: string) => {
      setCommentText(value)
      if (replyTarget && !value.trim()) {
        setReplyTarget(null)
      }
    },
    [replyTarget],
  )

  const handleSelectMention = useCallback(
    (mentionable: MentionableProfile) => {
      const currentMention = getActiveMention(commentText)
      if (!currentMention) {
        return
      }

      const nextText = `${commentText.slice(
        0,
        currentMention.start,
      )}@${mentionable.user_tag} `
      setCommentText(nextText)

      requestAnimationFrame(() => {
        inputRef.current?.focus()
      })
    },
    [commentText],
  )

  const handleToggleCommentLike = useCallback(
    async (commentId: string) => {
      if (!user) return

      const alreadyLiked = likedCommentIds.has(commentId)

      // Optimistic update
      setLikedCommentIds((previousLikedIds) => {
        const nextLikedIds = new Set(previousLikedIds)
        if (alreadyLiked) {
          nextLikedIds.delete(commentId)
        } else {
          nextLikedIds.add(commentId)
        }
        return nextLikedIds
      })
      setCommentLikeCounts((previousCounts) => ({
        ...previousCounts,
        [commentId]: Math.max(
          0,
          (previousCounts[commentId] || 0) + (alreadyLiked ? -1 : 1),
        ),
      }))

      try {
        if (alreadyLiked) {
          await database.workoutCommentLikes.unlike(commentId, user.id)
        } else {
          await database.workoutCommentLikes.like(commentId, user.id)
        }
      } catch (error) {
        console.error('Error toggling comment like:', error)

        // Revert optimistic update
        setLikedCommentIds((previousLikedIds) => {
          const nextLikedIds = new Set(previousLikedIds)
          if (alreadyLiked) {
            nextLikedIds.add(commentId)
          } else {
            nextLikedIds.delete(commentId)
          }
          return nextLikedIds
        })
        setCommentLikeCounts((previousCounts) => ({
          ...previousCounts,
          [commentId]: Math.max(
            0,
            (previousCounts[commentId] || 0) + (alreadyLiked ? 1 : -1),
          ),
        }))
        Alert.alert('Error', 'Failed to update comment like')
      }
    },
    [user, likedCommentIds],
  )

  const handlePostCoachReply = useCallback(async () => {
    const content = commentText.trim()
    if (!user || !workoutId || !content || isPosting) return

    const optimistic: WorkoutCoachMessage = {
      id: `pending-${Date.now()}`,
      workout_id: workoutId,
      user_id: user.id,
      role: 'user',
      content,
      created_at: new Date().toISOString(),
    }
    setIsPosting(true)
    setPendingCoachReply(optimistic)
    setCommentText('')
    setInputHeight(0)
    trackEvent(AnalyticsEvents.WORKOUT_COACH_REPLY_SENT, {
      workout_id: workoutId,
    })
    // Bring the typing indicator into view.
    requestAnimationFrame(() => {
      const index = coachMessages.length + 1
      listRef.current?.scrollToIndex({ index, viewPosition: 1, animated: true })
    })

    try {
      const { userMessage, coachMessage } = await replyToCoach({
        workoutId,
        content,
        weightUnit,
      })
      setCoachMessages((previous) => [...previous, userMessage, coachMessage])
    } catch (error) {
      console.error('Error replying to coach:', error)
      setCommentText((current) => current || content)
      Alert.alert(
        'Gym Bot',
        error instanceof CoachReplyError
          ? error.message
          : "Gym Bot couldn't reply just now. Try again in a moment.",
      )
      // The reply may have been saved before the coach failed to answer.
      fetchCoachThread(workoutId)
        .then(setCoachMessages)
        .catch(() => {})
    } finally {
      setPendingCoachReply(null)
      setIsPosting(false)
    }
  }, [
    coachMessages.length,
    commentText,
    isPosting,
    trackEvent,
    user,
    weightUnit,
    workoutId,
  ])

  const handlePostComment = useCallback(async () => {
    if (isCoachReplyActive) {
      void handlePostCoachReply()
      return
    }
    if (!user || !workoutId || !commentText.trim() || isPosting) return

    let finalContent = commentText.trim()
    let parentCommentId: string | null = null
    let replyToUserId: string | null = null

    if (replyTarget) {
      const mentionPrefix = `@${getReplyMentionTag(replyTarget)}`
      if (!finalContent.startsWith(mentionPrefix)) {
        finalContent = `${mentionPrefix} ${finalContent}`.trim()
      }

      const replyBody = finalContent.slice(mentionPrefix.length).trim()
      if (!replyBody) {
        Alert.alert('Reply cannot be empty', 'Add text after the @mention.')
        return
      }

      parentCommentId = replyTarget.id
      replyToUserId = replyTarget.user_id
    }

    try {
      setIsPosting(true)

      // Post comment
      const newComment = await database.workoutComments.add(
        workoutId,
        user.id,
        finalContent,
        parentCommentId,
        replyToUserId,
      )

      // Fetch user profile
      const userProfile = await database.profiles.getById(user.id)

      // Optimistically add to list
      const commentWithProfile: CommentWithProfile = {
        ...newComment,
        profile: userProfile,
      }

      setComments((prev) => [...prev, commentWithProfile])
      publishWorkoutSocialUpdate({
        workoutId,
        commentCountDelta: 1,
      })
      setCommentText('')
      setInputHeight(0)
      setReplyTarget(null)
      Keyboard.dismiss()
    } catch (error) {
      console.error('Error posting comment:', error)
      Alert.alert('Error', 'Failed to post comment')
    } finally {
      setIsPosting(false)
    }
  }, [
    user,
    workoutId,
    commentText,
    isPosting,
    replyTarget,
    isCoachReplyActive,
    handlePostCoachReply,
  ])

  const renderComment = useCallback(
    ({ item }: { item: CommentListItem }) => {
      const comment = item.comment
      const likeCount = commentLikeCounts[comment.id] || 0
      const isLiked = likedCommentIds.has(comment.id)
      const indentation = item.depth > 0 ? item.depth * 18 : 0

      return (
        <View
          style={[
            styles.commentItem,
            item.depth > 0 && styles.replyCommentItem,
            { marginLeft: indentation },
          ]}
        >
          <View style={styles.commentAvatar}>
            {comment.profile?.avatar_url ? (
              <Image
                source={{ uri: comment.profile.avatar_url }}
                style={styles.avatar}
              />
            ) : (
              <View style={[styles.avatar, styles.avatarPlaceholder]}>
                <Text style={styles.avatarText}>
                  {comment.profile?.display_name?.[0]?.toUpperCase() || '?'}
                </Text>
              </View>
            )}
          </View>
          <View style={styles.commentContent}>
            <View style={styles.commentHeader}>
              <Text style={styles.commentAuthor}>
                {comment.profile?.display_name || 'User'}
              </Text>
              <Text style={styles.commentTime}>
                {formatTimeAgo(comment.created_at)}
              </Text>
            </View>
            <Text style={styles.commentText}>{comment.content}</Text>
            <View style={styles.commentActionsRow}>
              <TouchableOpacity
                onPress={() => handleStartReply(comment)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Text style={styles.replyActionText}>Reply</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.commentLikeButton}
                onPress={() => handleToggleCommentLike(comment.id)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons
                  name={isLiked ? 'heart' : 'heart-outline'}
                  size={16}
                  color={isLiked ? colors.brandPrimary : colors.textSecondary}
                />
                {likeCount > 0 && (
                  <Text
                    style={[
                      styles.commentLikeCount,
                      isLiked && styles.commentLikeCountActive,
                    ]}
                  >
                    {likeCount}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      )
    },
    [
      styles,
      commentLikeCounts,
      likedCommentIds,
      colors.brandPrimary,
      colors.textSecondary,
      handleStartReply,
      handleToggleCommentLike,
    ],
  )

  const renderListItem = useCallback(
    ({ item }: { item: ListItem }) => {
      switch (item.type) {
        case 'comment':
          return renderComment({ item: item.item })
        case 'coach':
          return (
            <CoachCommentRow
              message={item.message}
              depth={item.depth}
              pending={item.pending}
              owner={{
                displayName: profile?.display_name,
                avatarUrl: profile?.avatar_url,
              }}
              // Every reply continues the same conversation with the coach,
              // so only its messages offer Reply.
              onReply={
                canReplyToCoach && item.message.role === 'coach'
                  ? handleStartCoachReply
                  : undefined
              }
              onLongPress={
                canReplyToCoach && !item.pending
                  ? handleRemoveCoachThread
                  : undefined
              }
            />
          )
        case 'coach-typing':
          return <CoachTypingRow />
      }
    },
    [
      canReplyToCoach,
      handleRemoveCoachThread,
      handleStartCoachReply,
      profile?.avatar_url,
      profile?.display_name,
      renderComment,
    ],
  )

  const renderEmptyState = useCallback(
    () => (
      <View style={styles.emptyState}>
        {user && (
          <View style={styles.emptyAvatar}>
            {profile?.avatar_url ? (
              <Image
                source={{ uri: profile.avatar_url }}
                style={styles.avatar}
              />
            ) : (
              <View style={[styles.avatar, styles.avatarPlaceholder]}>
                <Text style={styles.avatarText}>
                  {profile?.display_name?.[0]?.toUpperCase() || 'U'}
                </Text>
              </View>
            )}
          </View>
        )}
        <Text style={styles.emptyText}>Be the first to comment</Text>
      </View>
    ),
    [user, profile, styles],
  )

  const renderMentionSuggestion = useCallback(
    (mentionable: MentionableProfile) => (
      <TouchableOpacity
        key={mentionable.id}
        style={styles.mentionSuggestionItem}
        onPress={() => handleSelectMention(mentionable)}
        activeOpacity={0.75}
      >
        {mentionable.avatar_url ? (
          <Image
            source={{ uri: mentionable.avatar_url }}
            style={styles.mentionSuggestionAvatar}
          />
        ) : (
          <View
            style={[
              styles.mentionSuggestionAvatar,
              styles.avatarPlaceholder,
            ]}
          >
            <Text style={styles.mentionSuggestionAvatarText}>
              {mentionable.display_name?.[0]?.toUpperCase() || '?'}
            </Text>
          </View>
        )}
        <View style={styles.mentionSuggestionText}>
          <Text style={styles.mentionSuggestionName} numberOfLines={1}>
            {mentionable.display_name}
          </Text>
          <Text style={styles.mentionSuggestionTag} numberOfLines={1}>
            @{mentionable.user_tag}
          </Text>
        </View>
      </TouchableOpacity>
    ),
    [handleSelectMention, styles],
  )

  const handleBack = useCallback(() => {
    backAttemptRef.current += 1
    const attempt = backAttemptRef.current
    const canGoBack = router.canGoBack()
    const target = normalizedReturnTo ?? '/(tabs)'
    const navState = navigation.getState()
    const activeRoute = navState?.routes
      ? navState.routes[navState.index]
      : null
    logNav('Back pressed', {
      attempt,
      workoutId,
      returnTo,
      normalizedReturnTo,
      pathname,
      segments: segments.join('/'),
      routerCanGoBack: canGoBack,
      navIndex: navState?.index,
      navRouteCount: navState?.routes?.length,
      navRouteNames: navState?.routes?.map((route: any) => route.name),
      activeRouteName: (activeRoute as any)?.name,
      activeRouteKey: (activeRoute as any)?.key,
      resolvedTarget: target,
    })

    Keyboard.dismiss()
    if (canGoBack) {
      logNav('Back attempt using router.back()', {
        attempt,
      })
      requestAnimationFrame(() => {
        router.back()
        setTimeout(() => {
          logNav('Post-router.back check', {
            attempt,
            pathname,
            segments: segments.join('/'),
            routerCanGoBack: router.canGoBack(),
          })
        }, 300)
      })
      return
    }

    logNav('Back attempt using replace fallback', {
      attempt,
      target,
    })
    requestAnimationFrame(() => {
      router.replace(target as Parameters<typeof router.replace>[0])
      setTimeout(() => {
        logNav('Post-replace check', {
          attempt,
          target,
          pathname,
          segments: segments.join('/'),
          routerCanGoBack: router.canGoBack(),
        })
      }, 300)
    })
  }, [
    navigation,
    normalizedReturnTo,
    pathname,
    returnTo,
    router,
    segments,
    workoutId,
  ])

  // Early return for anonymous users (after all hooks)
  if (isAnonymous && !hasCoachThread) return null

  return (
    <View style={[styles.safeArea, { paddingTop: insets.top }]}>
      <View style={styles.container}>
        <KeyboardAvoidingView
          style={styles.keyboardAvoid}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          keyboardVerticalOffset={Platform.OS === 'ios' ? insets.top : 0}
        >
          {/* Header */}
          <BaseNavbar
            leftContent={
              <NavbarIsland>
                <TouchableOpacity
                  onPress={handleBack}
                  style={styles.backButton}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                >
                  <Ionicons
                    name="chevron-back"
                    size={24}
                    color={colors.textPrimary}
                  />
                </TouchableOpacity>
              </NavbarIsland>
            }
            centerContent={<Text style={styles.headerTitle}>Comments</Text>}
          />

          {/* Comments List */}
          {isLoading ? (
            <View style={styles.loadingContainer}>
              <ActivityIndicator size="large" color={colors.brandPrimary} />
            </View>
          ) : (
            <FlatList
              ref={listRef}
              data={listItems}
              renderItem={renderListItem}
              keyExtractor={(item) => item.key}
              contentContainerStyle={styles.commentsList}
              ListEmptyComponent={renderEmptyState}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              onScrollToIndexFailed={() => {
                listRef.current?.scrollToEnd({ animated: true })
              }}
            />
          )}

          <View
            style={[
              styles.inputContainer,
              {
                paddingBottom: isKeyboardVisible
                  ? 20
                  : Math.max(insets.bottom, 14),
              },
            ]}
          >
            {isCoachReplyActive && (
              <View style={styles.replyBanner}>
                <Text style={styles.replyBannerText} numberOfLines={1}>
                  Replying to <Text style={styles.replyBannerName}>Gym Bot</Text>
                </Text>
                {!isAnonymous && (
                  <TouchableOpacity
                    onPress={handleCancelCoachReply}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                    accessibilityLabel="Stop replying to Gym Bot"
                  >
                    <Ionicons
                      name="close"
                      size={16}
                      color={colors.textSecondary}
                    />
                  </TouchableOpacity>
                )}
              </View>
            )}
            {!isCoachReplyActive && mentionSuggestions.length > 0 && (
              <View style={styles.mentionSuggestionsContainer}>
                {mentionSuggestions.map(renderMentionSuggestion)}
              </View>
            )}
            <View style={styles.inputWrapper}>
              <View style={styles.shadowWrapper}>
                <LiquidGlassSurface
                  style={styles.textInputGlass}
                  debugLabel="comments-input"
                >
                  <View style={styles.textInputContainer}>
                    <View style={styles.inputInnerWrapper}>
                      <TextInput
                        ref={inputRef}
                        style={styles.inputField}
                        value={commentText}
                        onChangeText={handleCommentTextChange}
                        placeholder={
                          isCoachReplyActive
                            ? 'Reply to Gym Bot...'
                            : 'Add a comment...'
                        }
                        placeholderTextColor={colors.textPlaceholder}
                        multiline
                        maxLength={500}
                        returnKeyType="send"
                        onSubmitEditing={handlePostComment}
                        blurOnSubmit={false}
                        editable={!isPosting}
                        onContentSizeChange={(event) => {
                          const height = event.nativeEvent.contentSize.height
                          setInputHeight(Math.min(Math.max(height, 22), 120))
                        }}
                        scrollEnabled={inputHeight >= 120}
                      />
                    </View>
                    <TouchableOpacity
                      style={[
                        styles.sendButton,
                        (!commentText.trim() || isPosting) &&
                          styles.sendButtonDisabled,
                      ]}
                      onPress={handlePostComment}
                      disabled={!commentText.trim() || isPosting}
                    >
                      {isPosting ? (
                        <ActivityIndicator
                          size="small"
                          color={colors.textPlaceholder}
                        />
                      ) : (
                        <Ionicons
                          name="arrow-up"
                          size={17}
                          color={colors.surface}
                        />
                      )}
                    </TouchableOpacity>
                  </View>
                </LiquidGlassSurface>
              </View>
            </View>
          </View>
        </KeyboardAvoidingView>
      </View>
    </View>
  )
}

const createStyles = (colors: ReturnType<typeof useThemedColors>) =>
  StyleSheet.create({
    safeArea: {
      flex: 1,
      backgroundColor: colors.bg,
    },
    container: {
      flex: 1,
      backgroundColor: colors.bg,
    },
    keyboardAvoid: {
      flex: 1,
    },
    backButton: {
      zIndex: 1,
    },
    headerTitle: {
      fontSize: 20,
      fontWeight: '600',
      color: colors.textPrimary,
      textAlign: 'center',
    },
    loadingContainer: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
    },
    commentsList: {
      padding: 16,
      flexGrow: 1,
    },
    commentItem: {
      flexDirection: 'row',
      marginBottom: 20,
    },
    replyCommentItem: {
      marginBottom: 14,
    },
    commentAvatar: {
      marginRight: 12,
    },
    avatar: {
      width: 40,
      height: 40,
      borderRadius: 20,
    },
    avatarPlaceholder: {
      backgroundColor: colors.brandPrimary,
      justifyContent: 'center',
      alignItems: 'center',
    },
    avatarText: {
      fontSize: 16,
      fontWeight: '600',
      color: colors.surface,
    },
    commentContent: {
      flex: 1,
    },
    commentHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      marginBottom: 4,
      gap: 8,
    },
    commentAuthor: {
      fontSize: 14,
      fontWeight: '600',
      color: colors.textPrimary,
    },
    commentTime: {
      fontSize: 12,
      color: colors.textSecondary,
    },
    commentText: {
      fontSize: 14,
      color: colors.textPrimary,
      lineHeight: 20,
    },
    commentActionsRow: {
      marginTop: 8,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingRight: 8,
    },
    replyActionText: {
      fontSize: 13,
      fontWeight: '500',
      color: colors.textSecondary,
    },
    commentLikeButton: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    commentLikeCount: {
      fontSize: 12,
      color: colors.textSecondary,
      fontWeight: '500',
    },
    commentLikeCountActive: {
      color: colors.brandPrimary,
    },
    replyBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 6,
      paddingBottom: 8,
      gap: 8,
    },
    replyBannerText: {
      flex: 1,
      fontSize: 13,
      color: colors.textSecondary,
    },
    replyBannerName: {
      fontWeight: '600',
      color: colors.textPrimary,
    },
    emptyState: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      paddingVertical: 60,
    },
    emptyAvatar: {
      marginBottom: 16,
    },
    emptyText: {
      fontSize: 16,
      color: colors.textSecondary,
    },
    inputContainer: {
      backgroundColor: 'transparent',
      borderTopWidth: 0,
      paddingHorizontal: 16,
      paddingTop: 8,
    },
    mentionSuggestionsContainer: {
      marginBottom: 8,
      borderRadius: 16,
      backgroundColor: colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      overflow: 'hidden',
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.08,
      shadowRadius: 8,
      elevation: 3,
    },
    mentionSuggestionItem: {
      minHeight: 54,
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 12,
      paddingVertical: 8,
      gap: 10,
    },
    mentionSuggestionAvatar: {
      width: 34,
      height: 34,
      borderRadius: 17,
    },
    mentionSuggestionAvatarText: {
      fontSize: 14,
      fontWeight: '600',
      color: colors.surface,
    },
    mentionSuggestionText: {
      flex: 1,
      minWidth: 0,
    },
    mentionSuggestionName: {
      fontSize: 14,
      fontWeight: '600',
      color: colors.textPrimary,
    },
    mentionSuggestionTag: {
      marginTop: 2,
      fontSize: 12,
      color: colors.textSecondary,
    },
    inputWrapper: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: 8,
    },
    shadowWrapper: {
      flex: 1,
      borderRadius: 20,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.1,
      shadowRadius: 4,
      elevation: 2,
    },
    textInputGlass: {
      borderRadius: 20,
    },
    textInputContainer: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      paddingLeft: 14,
      paddingRight: 4,
      paddingBottom: 4,
      paddingTop: 4,
      minHeight: 40,
    },
    inputInnerWrapper: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'flex-end',
    },
    inputField: {
      flex: 1,
      fontSize: 16,
      lineHeight: 22,
      color: colors.textPrimary,
      minHeight: 32,
      maxHeight: 120,
      textAlignVertical: 'top',
      paddingTop: Platform.OS === 'ios' ? 5 : 0,
      paddingBottom: Platform.OS === 'ios' ? 5 : 0,
      marginRight: 6,
    },
    sendButton: {
      width: 32,
      height: 32,
      borderRadius: 16,
      backgroundColor: colors.textPrimary,
      justifyContent: 'center',
      alignItems: 'center',
      flexShrink: 0,
    },
    sendButtonDisabled: {
      backgroundColor: colors.textPlaceholder,
      opacity: 0.5,
    },
  })
