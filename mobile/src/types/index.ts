export type AppTheme = 'light' | 'dark' | 'system'

export interface AppearancePreferences {
  theme: AppTheme
  nightShiftEnabled: boolean
  nightShiftStart: string
  nightShiftEnd: string
  turnToneEnabled: boolean
  turnToneVolume: number
}

export interface MobileUser {
  _id: string
  publicId: string
  name: string
  email: string
  avatar?: string
  currency: string
  timezone: string
  upiId: string | null
  emailOtpEnabled: boolean
  twoFactorEnabled?: boolean
  twoFactorEnabledAt: string | null
  notificationPreferences: {
    taskReminders: boolean
    habitReminders: boolean
    spendingAlerts: boolean
    dailySummary: boolean
    weeklySummary?: boolean
    monthlySummary?: boolean
    savingsAlerts?: boolean
    inAppEnabled?: boolean
    browserPushEnabled?: boolean
    desktopPushEnabled?: boolean
    androidPushEnabled?: boolean
    quietHoursEnabled?: boolean
    quietHoursStart?: string
    quietHoursEnd?: string
    summaryDeliveryTime?: string
  }
  emailNotifications: {
    enabled: boolean
    taskReminders: boolean
    habitReminders: boolean
    spendingAlerts: boolean
    dailySummary: boolean
    weeklySummary: boolean
    monthlySummary?: boolean
  }
  appearancePreferences: AppearancePreferences
}

export type ExpenseCategory =
  | 'food'
  | 'transport'
  | 'shopping'
  | 'bills'
  | 'entertainment'
  | 'education'
  | 'health'
  | 'subscriptions'
  | 'salary'
  | 'freelance'
  | 'investment'
  | 'gift'
  | 'other'

export type EntryType = 'expense' | 'income'
export type PaymentMethod = 'upi' | 'cash' | 'card' | 'net_banking' | 'wallet' | 'other'
export type SyncStatus = 'synced' | 'pending_sync' | 'sync_failed' | 'conflict'

export interface TransactionRecord {
  _id: string
  userId: string
  amount: number
  entryType: EntryType
  category: ExpenseCategory
  description?: string
  date: string
  paymentMethod?: PaymentMethod
  source: 'personal' | 'group_bill' | 'subscription'
  serverRevision?: number
  syncStatus?: SyncStatus
  createdAt: string
  updatedAt: string
}

export interface BudgetSummary {
  _id: string
  category: ExpenseCategory
  amount: number
  spent: number
  remaining: number
  pct: number
  overBudget: boolean
  currency: string
  month: string
  status?: 'active' | 'paused'
}

export interface NoteRecord {
  _id: string
  userId: string
  title: string
  content: string
  tags: string[]
  pinned: boolean
  archived: boolean
  projectId?: string | null
  reminderAt?: string | null
  serverRevision?: number
  syncStatus?: SyncStatus
  createdAt: string
  updatedAt: string
}

export interface ActivityRecord {
  _id: string
  type: string
  referenceId?: string
  title: string
  metadata?: Record<string, unknown>
  createdAt: string
}

export interface NotificationItem {
  _id: string
  userId?: string
  title: string
  message: string
  type: 'habit' | 'task' | 'expense' | 'general' | 'reminder'
  read: boolean
  createdAt: string
}

export interface NotificationLogEntry {
  _id: string
  type: string
  typeLabel?: string
  module?: string
  scheduledAt: string
  sentAt: string | null
  status: string
  contentPreview: string
  emailSubject?: string | null
  forDate?: string
}

export interface DashboardPayload {
  user: { name: string; email: string }
  financeSummary: {
    month: string
    income: number
    expenses: number
    balance: number
  }
  spending: {
    today: number
    week: number
    month: number
    topCategory: { name: string; emoji: string; amount: number } | null
    weeklyChart: number[]
  }
  moneySummary?: {
    toCollectMinor: number
    toPayMinor: number
    netMinor: number
  }
  budgets: BudgetSummary[]
  recentTransactions: TransactionRecord[]
  recentNotes: Array<{ _id: string; title: string; content: string; updatedAt: string }>
  notifications: NotificationItem[]
  unreadNotifications: number
  insights: Array<{ text: string; icon: string }>
}

export type SyncEntityType = 'expense' | 'note'
export type MutationOp = 'create' | 'update' | 'delete'

export interface PendingMutation {
  id: number
  userId: string
  mutationId: string
  entityType: SyncEntityType
  entityId: string
  operation: MutationOp
  payload: Record<string, unknown>
  baseRevision: number
  attempts: number
  nextRetryAt: number
  lastError: string | null
  createdAt: string
}

export interface SyncState {
  isOnline: boolean
  phase: 'idle' | 'syncing' | 'error'
  pendingCount: number
  conflictCount: number
  lastSyncedAt: string | null
  lastError: string | null
}
