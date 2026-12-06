import { RepBotAvatar } from '@/components/rep-bot-avatar'
import { useThemedColors } from '@/hooks/useThemedColors'
import { useWeightUnits } from '@/hooks/useWeightUnits'
import type { NextObjective as NextObjectiveRow } from '@/lib/api/next-objective'
import React, { memo, useMemo } from 'react'
import { StyleSheet, Text, View } from 'react-native'

const KG_PER_LB = 0.45359237

type Display = { exercise: string; weight: number; unit: 'kg' | 'lb'; reps: number }

/**
 * Gym Bot's target for the user's next session on their main lift:
 * "Next session, hit 85kg for 6 reps on Bench Press."
 */
export const NextObjectiveCard = memo(function NextObjectiveCard({
  objective: row,
}: {
  objective: NextObjectiveRow
}) {
  const colors = useThemedColors()
  const styles = useMemo(() => createStyles(colors), [colors])
  const { weightUnit } = useWeightUnits()
  const objective = useMemo(() => toDisplay(row, weightUnit), [row, weightUnit])

  return (
    <View style={styles.container}>
      <View style={styles.row}>
        <RepBotAvatar size={44} liveliness="subtle" />

        <View style={styles.body}>
          <Text style={styles.line} numberOfLines={1} adjustsFontSizeToFit>
            Next session, hit{' '}
            <Text style={styles.highlight}>
              {formatWeight(objective.weight)}
              {objective.unit} for {objective.reps}{' '}
              {objective.reps === 1 ? 'rep' : 'reps'}
            </Text>
          </Text>
          <Text style={styles.line} numberOfLines={1} adjustsFontSizeToFit>
            on {objective.exercise}.
          </Text>
        </View>
      </View>
    </View>
  )
})

/**
 * Targets are planned in the unit the user logs in. If they've since switched
 * units, convert and round to a loadable weight (2.5 kg / 5 lb).
 */
function toDisplay(row: NextObjectiveRow, unit: 'kg' | 'lb'): Display {
  let weight = row.weight
  if (row.unit !== unit) {
    const converted = unit === 'kg' ? row.weight * KG_PER_LB : row.weight / KG_PER_LB
    const step = unit === 'kg' ? 2.5 : 5
    weight = Math.max(step, Math.round(converted / step) * step)
  }
  return { exercise: row.exercise_name, weight, unit, reps: row.reps }
}

function formatWeight(weight: number) {
  return Number.isInteger(weight) ? String(weight) : weight.toFixed(1)
}

const createStyles = (colors: ReturnType<typeof useThemedColors>) =>
  StyleSheet.create({
    container: {
      paddingHorizontal: 20,
      paddingTop: 12,
      paddingBottom: 20,
      backgroundColor: colors.bg,
      // Same 8pt band the feed uses between cards.
      borderBottomWidth: 8,
      borderBottomColor: colors.separator,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
    },
    body: {
      flex: 1,
    },
    lead: {
      fontSize: 14,
      fontWeight: '500',
      color: colors.textTertiary,
      marginBottom: 2,
    },
    line: {
      fontSize: 18,
      lineHeight: 24,
      fontWeight: '400',
      color: colors.textPrimary,
    },
    highlight: {
      fontWeight: '700',
    },
  })
