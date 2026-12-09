export type LifeFlowFeatureCategory = 'Personal' | 'Money' | 'Academic' | 'System'

export const LIFEFLOW_FEATURES = [
  {
    key: 'vault',
    label: 'Document Vault',
    description: 'Encrypted private file storage with PIN locks and Quick Look preview.',
    category: 'Personal',
    href: '/app/vault',
    aiDataDescription: 'encrypted vault document titles, tags, and contents',
  },
  {
    key: 'notes',
    label: 'Notes',
    description: 'Rich personal notes and quick capture.',
    category: 'Personal',
    href: '/app/notes',
    aiDataDescription: 'your personal notes, titles, and content',
  },
  {
    key: 'tasks',
    label: 'Tasks',
    description: 'To-do lists, priorities, and due dates.',
    category: 'Personal',
    href: '/app/tasks',
    aiDataDescription: 'your tasks, priorities, due dates, and completion status',
  },
  {
    key: 'habits',
    label: 'Habits',
    description: 'Daily habit tracking, streaks, and reminders.',
    category: 'Personal',
    href: '/app/habits',
    aiDataDescription: 'your habits, streaks, and daily completion logs',
  },
  {
    key: 'projects',
    label: 'Projects',
    description: 'Collaborative projects, members, and shared milestones.',
    category: 'Personal',
    href: '/app/projects',
    aiDataDescription: 'your projects, descriptions, and member updates',
  },
  {
    key: 'invitations',
    label: 'Invitations',
    description: 'Project and collaboration invitations.',
    category: 'Personal',
    href: '/app/invitations',
    aiDataDescription: 'your pending and accepted collaboration invitations',
  },
  {
    key: 'drafts',
    label: 'Drafts',
    description: 'Unfinished notes and drafts.',
    category: 'Personal',
    href: '/app/drafts',
    aiDataDescription: 'your saved draft entries',
  },
  {
    key: 'calendar',
    label: 'Calendar',
    description: 'Schedule, events, and time-blocked reminders.',
    category: 'Personal',
    href: '/app/calendar',
    aiDataDescription: 'your calendar events, times, and schedules',
  },
  {
    key: 'activity',
    label: 'Activity',
    description: 'Personal productivity activity feed.',
    category: 'Personal',
    href: '/app/activity',
    aiDataDescription: 'your recent LifeFlow activity log',
  },
  {
    key: 'weekly_planning',
    label: 'Weekly Planning',
    description: 'Weekly goals, focus areas, and reviews.',
    category: 'Personal',
    href: '/app/weekly-planning',
    aiDataDescription: 'your weekly plans and focus priorities',
  },
  {
    key: 'expenses',
    label: 'Expenses',
    description: 'Income and expense tracking with receipt scan.',
    category: 'Money',
    href: '/app/expenses',
    aiDataDescription: 'your income, expense transactions, categories, and amounts',
  },
  {
    key: 'subscriptions',
    label: 'Subscriptions',
    description: 'Recurring subscriptions and renewal reminders.',
    category: 'Money',
    href: '/app/subscriptions',
    aiDataDescription: 'your recurring subscriptions, billing cycles, and amounts',
  },
  {
    key: 'savings',
    label: 'Savings Goals',
    description: 'Savings targets and contribution progress.',
    category: 'Money',
    href: '/app/savings',
    aiDataDescription: 'your savings goals, targets, and contributions',
  },
  {
    key: 'budgets',
    label: 'Budgets',
    description: 'Monthly category spending limits and alerts.',
    category: 'Money',
    href: '/app/budgets',
    aiDataDescription: 'your category budgets and spending utilization',
  },
  {
    key: 'people',
    label: 'People',
    description: 'Contacts and shared money relationships.',
    category: 'Money',
    href: '/app/people',
    aiDataDescription: 'your contacts and people balances',
  },
  {
    key: 'money_records',
    label: 'Money Tracker',
    description: 'Money lent, borrowed, and group bills.',
    category: 'Money',
    href: '/app/money',
    aiDataDescription: 'your money lent/borrowed records, payments, and group bills',
  },
  {
    key: 'financial_review',
    label: 'Financial Review',
    description: 'Monthly financial health summaries.',
    category: 'Money',
    href: '/app/financial-review',
    aiDataDescription: 'your financial review summaries and net cash flow',
  },
  {
    key: 'analytics',
    label: 'Analytics',
    description: 'Spending and productivity charts.',
    category: 'Money',
    href: '/app/analytics',
    aiDataDescription: 'your financial and productivity analytics',
  },
  {
    key: 'academic',
    label: 'Academic',
    description: 'Timetable, attendance, assignments, exams, GPA, and career.',
    category: 'Academic',
    href: '/app/academic',
    aiDataDescription: 'your academic timetable, attendance, assignments, exams, and GPA',
  },
  {
    key: 'notifications',
    label: 'Notifications',
    description: 'In-app and email alerts.',
    category: 'System',
    href: '/app/notifications',
    aiDataDescription: 'your notification preferences and history',
  },
] as const

export type LifeFlowFeatureKey = (typeof LIFEFLOW_FEATURES)[number]['key']

export const ALL_FEATURE_KEYS: LifeFlowFeatureKey[] = LIFEFLOW_FEATURES.map((f) => f.key)

export const FEATURE_MAP = new Map<string, (typeof LIFEFLOW_FEATURES)[number]>(
  LIFEFLOW_FEATURES.map((f) => [f.key, f]),
)

export function isValidFeatureKey(key: unknown): key is LifeFlowFeatureKey {
  return typeof key === 'string' && FEATURE_MAP.has(key)
}

export function normalizeEnabledFeatures(raw: unknown): LifeFlowFeatureKey[] {
  if (!Array.isArray(raw)) return [...ALL_FEATURE_KEYS]
  return Array.from(new Set(raw.filter(isValidFeatureKey)))
}

export function getFeatureByHref(href: string): (typeof LIFEFLOW_FEATURES)[number] | undefined {
  return LIFEFLOW_FEATURES.find((f) => href === f.href || href.startsWith(`${f.href}/`))
}
