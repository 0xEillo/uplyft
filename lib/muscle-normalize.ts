/**
 * Map to normalize secondary muscle names to match primary muscle_group format
 * Secondary muscles in the database are lowercase and may use different naming
 * Primary muscle_group values are: Back, Biceps, Calves, Cardio, Chest, Core, Forearms, Full Body, Glutes, Hamstrings, Quads, Shoulders, Traps, Triceps
 */
const SECONDARY_MUSCLE_MAP: Record<string, string> = {
  // Direct mappings (lowercase to capitalized)
  'biceps': 'Biceps',
  'triceps': 'Triceps',
  'forearms': 'Forearms',
  'glutes': 'Glutes',
  'hamstrings': 'Hamstrings',
  'calves': 'Calves',
  'core': 'Core',
  'back': 'Back',
  'chest': 'Chest',

  // Naming differences
  'quadriceps': 'Quads',
  'quads': 'Quads',

  // Shoulder variations
  'shoulders': 'Shoulders',
  'deltoids': 'Shoulders',
  'rear deltoids': 'Shoulders',
  'front deltoids': 'Shoulders',

  // Trap variations — must map to 'Traps' to match BODY_PART_TO_DATABASE_MUSCLE['trapezius']
  'trapezius': 'Traps',
  'traps': 'Traps',
  'levator scapulae': 'Traps', // anatomically in the trap/neck region

  // Lower back — must map to 'Lower Back' to match BODY_PART_TO_DATABASE_MUSCLE['lower-back']
  'lower back': 'Lower Back',
  'erector spinae': 'Lower Back', // common secondary muscle name for the same region

  // Back variations (general upper/mid back, excluding lower back and traps)
  'lats': 'Back',
  'rhomboids': 'Back',
  'upper back': 'Back',
}

/**
 * Normalize a secondary muscle name to match the primary muscle_group format
 */
export function normalizeSecondaryMuscle(muscle: string): string | null {
  const normalized = SECONDARY_MUSCLE_MAP[muscle.toLowerCase()]
  return normalized || null
}

/**
 * Normalize any muscle name (a primary muscle_group like "Chest", or a
 * lowercase secondary like "lats") to the body-view group, e.g. "Back".
 */
export function normalizeMuscleGroup(
  muscle: string | null | undefined,
): string | null {
  if (!muscle) return null
  return normalizeSecondaryMuscle(muscle) ?? muscle
}
