export type LifeFlowExperience = 'personal' | 'entertainment' | 'playflow'

export const LAST_EXPERIENCE_STORAGE_KEY = 'lifeflow_last_experience'

/**
 * Safely normalize an unknown experience value to one of the three valid
 * LifeFlow experiences, falling back cleanly when missing or invalid.
 */
export function normalizeExperience(
  value: unknown,
  fallback: LifeFlowExperience = 'personal',
): LifeFlowExperience {
  if (value === 'personal' || value === 'entertainment' || value === 'playflow') {
    return value
  }
  return fallback
}

/**
 * Return the canonical entry route for a LifeFlow experience.
 */
export function getExperienceRoute(experience: LifeFlowExperience): string {
  switch (experience) {
    case 'playflow':
      return '/playflow/home'
    case 'entertainment':
      return '/entertainment/home'
    case 'personal':
    default:
      return '/app/dashboard'
  }
}

/**
 * Return the display label for a LifeFlow experience.
 */
export function getExperienceLabel(experience: LifeFlowExperience): string {
  switch (experience) {
    case 'playflow':
      return 'PlayFlow'
    case 'entertainment':
      return 'LifeFlow Entertainment'
    case 'personal':
    default:
      return 'LifeFlow Personal'
  }
}
