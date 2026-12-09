import mongoose, { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import FeatureUsageEvent, {
  type FeatureUsageAction,
  type FeatureUsageCategory,
  type FeatureUsagePlatform,
} from '@/models/FeatureUsageEvent'
import type { LifeFlowFeatureKey } from '@/lib/features/catalog'

export interface FeatureCatalogEntry {
  featureKey: string
  label: string
  category: FeatureUsageCategory
  /** Corresponding Profile -> My Features key for visibility checks */
  visibilityKey: LifeFlowFeatureKey
}

/**
 * Canonical mapping of real LifeFlow features into Personal, Expenses, and Academic.
 * Derived directly from lib/features/catalog.ts and existing Mongoose models.
 */
export const FEATURE_USAGE_CATALOG: FeatureCatalogEntry[] = [
  // Personal
  { featureKey: 'notes', label: 'Notes', category: 'personal', visibilityKey: 'notes' },
  { featureKey: 'tasks', label: 'Tasks', category: 'personal', visibilityKey: 'tasks' },
  { featureKey: 'habits', label: 'Habits', category: 'personal', visibilityKey: 'habits' },
  { featureKey: 'projects', label: 'Projects', category: 'personal', visibilityKey: 'projects' },
  { featureKey: 'calendar', label: 'Calendar', category: 'personal', visibilityKey: 'calendar' },
  { featureKey: 'vault', label: 'Document Vault', category: 'personal', visibilityKey: 'vault' },
  { featureKey: 'drafts', label: 'Drafts', category: 'personal', visibilityKey: 'drafts' },
  { featureKey: 'weekly_planning', label: 'Weekly Planning', category: 'personal', visibilityKey: 'weekly_planning' },

  // Expenses (Money Management)
  { featureKey: 'expenses', label: 'Expenses', category: 'expenses', visibilityKey: 'expenses' },
  { featureKey: 'subscriptions', label: 'Subscriptions', category: 'expenses', visibilityKey: 'subscriptions' },
  { featureKey: 'budgets', label: 'Budgets', category: 'expenses', visibilityKey: 'budgets' },
  { featureKey: 'savings', label: 'Savings Goals', category: 'expenses', visibilityKey: 'savings' },
  { featureKey: 'money_records', label: 'Money Tracker & Bills', category: 'expenses', visibilityKey: 'money_records' },
  { featureKey: 'people', label: 'People', category: 'expenses', visibilityKey: 'people' },

  // Academic (all existing academic sub-modules)
  { featureKey: 'academic_timetable', label: 'Timetable', category: 'academic', visibilityKey: 'academic' },
  { featureKey: 'academic_attendance', label: 'Attendance', category: 'academic', visibilityKey: 'academic' },
  { featureKey: 'academic_assignments', label: 'Assignments', category: 'academic', visibilityKey: 'academic' },
  { featureKey: 'academic_exams', label: 'Exams', category: 'academic', visibilityKey: 'academic' },
  { featureKey: 'academic_grades', label: 'Grades & GPA', category: 'academic', visibilityKey: 'academic' },
  { featureKey: 'academic_study', label: 'Study Sessions', category: 'academic', visibilityKey: 'academic' },
  { featureKey: 'academic_flashcards', label: 'Flashcards', category: 'academic', visibilityKey: 'academic' },
  { featureKey: 'academic_career', label: 'Career Prep', category: 'academic', visibilityKey: 'academic' },
  { featureKey: 'academic_placement', label: 'Placement', category: 'academic', visibilityKey: 'academic' },
]

export const FEATURE_USAGE_MAP = new Map<string, FeatureCatalogEntry>(
  FEATURE_USAGE_CATALOG.map((f) => [f.featureKey, f])
)

const SECTION_ALIAS_TO_FEATURE: Record<string, string> = {
  notes: 'notes',
  tasks: 'tasks',
  habits: 'habits',
  projects: 'projects',
  calendar: 'calendar',
  vault: 'vault',
  drafts: 'drafts',
  'weekly-planning': 'weekly_planning',
  weekly_planning: 'weekly_planning',
  goals: 'weekly_planning',
  expenses: 'expenses',
  subscriptions: 'subscriptions',
  budgets: 'budgets',
  savings: 'savings',
  money: 'money_records',
  money_records: 'money_records',
  people: 'people',
  academic: 'academic_timetable',
  academic_timetable: 'academic_timetable',
  academic_attendance: 'academic_attendance',
  academic_assignments: 'academic_assignments',
  academic_exams: 'academic_exams',
  academic_grades: 'academic_grades',
  academic_study: 'academic_study',
  academic_flashcards: 'academic_flashcards',
  academic_career: 'academic_career',
  academic_placement: 'academic_placement',
}

export function resolveTrackedFeatureKey(raw: string): FeatureCatalogEntry | null {
  const mapped = SECTION_ALIAS_TO_FEATURE[raw.trim().toLowerCase()]
  if (!mapped) return null
  return FEATURE_USAGE_MAP.get(mapped) ?? null
}

export function detectUsagePlatform(headers?: Pick<Headers, 'get'>): FeatureUsagePlatform {
  if (!headers) return 'web'
  const client = headers.get('x-lifeflow-client')?.trim().toLowerCase()
  if (client === 'mobile') return 'android'
  const ua = headers.get('user-agent') ?? ''
  if (ua.includes('LifeFlowDesktop')) return 'desktop'
  return 'web'
}

/**
 * Records a privacy-conscious feature usage event.
 * - Derives identity strictly from server-verified userId.
 * - Never stores request payloads or private content.
 * - Silently ignores E11000 duplicates (dedupKey) to prevent retry/refresh double counting.
 */
export async function recordFeatureUsage(params: {
  userId: string
  featureKey: string
  action: FeatureUsageAction
  platform?: FeatureUsagePlatform
  dedupKey?: string
  timestamp?: Date
}): Promise<void> {
  try {
    if (!isValidObjectId(params.userId)) return
    const entry = resolveTrackedFeatureKey(params.featureKey) ?? FEATURE_USAGE_MAP.get(params.featureKey)
    if (!entry) return

    await connectDB()
    const payload = {
      userId: new mongoose.Types.ObjectId(params.userId),
      featureKey: entry.featureKey,
      category: entry.category,
      action: params.action,
      platform: params.platform ?? 'web',
      ...(params.dedupKey ? { dedupKey: params.dedupKey } : {}),
      timestamp: params.timestamp ?? new Date(),
    }

    if (params.dedupKey) {
      await FeatureUsageEvent.findOneAndUpdate(
        { dedupKey: params.dedupKey },
        { $setOnInsert: payload },
        { upsert: true }
      )
    } else {
      await FeatureUsageEvent.create(payload)
    }
  } catch (err) {
    const code = (err as { code?: number })?.code
    if (code === 11000) return // Intentional dedup
  }
}
